import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
const digest=value=>createHash('sha256').update(value).digest('hex');
const fail=(message,status=403)=>Object.assign(Error(message),{status});
const sessionMs=30*60*1000,renewGraceMs=5*60*1000;
export class BitrixService {
 constructor(db,config,{fetcher=fetch,now=Date.now}={}){this.db=db;this.config=config;this.enabled=config.enabled;this.fetcher=fetcher;this.now=now;}
 async call(endpoint,method,token){
  let response,data;
  try{
   response=await this.fetcher(endpoint+'/rest/'+method+'.json',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({auth:token}),redirect:'error',signal:AbortSignal.timeout(10000)});
   const body=await response.text();if(body.length>100000)throw Error('size');data=JSON.parse(body);
  }catch{throw fail('Не удалось проверить авторизацию в Битрикс24. Повторите открытие приложения.',502);}
  if(!response.ok||data.error||!Object.hasOwn(data,'result'))throw fail('Битрикс24 отклонил авторизацию. Откройте приложение заново.',401);
  return data.result;
 }
 validate(input){
  if(!this.enabled)throw fail('Интеграция с Битрикс24 пока не настроена.',503);
  if(input.domain!==this.config.domain)throw fail('Этот портал Битрикс24 не разрешён.');
  if(typeof input.memberId!=='string'||! /^[a-zA-Z0-9_-]{8,128}$/.test(input.memberId)||typeof input.accessToken!=='string'||! /^[a-zA-Z0-9._-]{10,2048}$/.test(input.accessToken))throw fail('Не переданы данные авторизации Битрикс24.',400);
 }
 async installation(memberId){
  const row=(await this.db.query('SELECT member_id,application_token_hash FROM bitrix_installations WHERE portal=$1 AND client_id=$2 AND key_hash=$3',[this.config.portal,this.config.clientId,this.config.keyHash])).rows[0];
  if(!row||row.member_id!==memberId)throw fail('Приложение ещё не установлено для этого портала.');
  return row;
 }
 async user(input){
  // app.info is checked on the fixed OAuth host, never a URL supplied by a caller.
  const app=await this.call('https://oauth.bitrix24.tech','app.info',input.accessToken);
  if(app.CODE!==this.config.clientId||app.STATUS!=='L')throw fail('Авторизация выдана другому приложению.');
  const user=await this.call(this.config.portal,'user.current',input.accessToken);
  if(!/^[1-9]\d*$/.test(String(user.ID))||![true,'Y',1,'1'].includes(user.ACTIVE)||typeof user.USER_TYPE==='string'&&user.USER_TYPE!=='employee')throw fail('Доступ разрешён только активным сотрудникам портала.');
  return {id:String(user.ID),name:[user.NAME,user.LAST_NAME].filter(value=>typeof value==='string').join(' ').slice(0,200)||'Сотрудник'};
 }
 async install(input){
  this.validate(input);
  if(typeof input.applicationToken!=='string'||! /^[a-zA-Z0-9_-]{16,256}$/.test(input.applicationToken))throw fail('Не передан токен установки Битрикс24.',400);
  await this.user(input);
  if(await this.call(this.config.portal,'user.admin',input.accessToken)!==true)throw fail('Установку должен завершить администратор Битрикс24.');
  const client=await this.db.connect();
  try{
   await client.query('BEGIN');
   await client.query(`INSERT INTO bitrix_installations(portal,client_id,key_hash,member_id,application_token_hash) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(portal) DO UPDATE SET client_id=excluded.client_id,key_hash=excluded.key_hash,member_id=excluded.member_id,application_token_hash=excluded.application_token_hash,installed_at=now()`,[this.config.portal,this.config.clientId,this.config.keyHash,input.memberId,digest(input.applicationToken)]);
   await client.query('DELETE FROM bitrix_sessions WHERE portal=$1',[this.config.portal]);
   await client.query('COMMIT');
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
 }
 async issue(user,memberId,installationHash){
  const token=randomBytes(32).toString('base64url'),expiresAt=this.now()+sessionMs;
  await this.db.query('INSERT INTO bitrix_sessions(hash,portal,key_hash,installation_token_hash,member_id,user_id,user_name,expires) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[digest(token),this.config.portal,this.config.keyHash,installationHash,memberId,user.id,user.name,new Date(expiresAt)]);
  return {token,expiresAt,user:{...user,admin:this.config.adminIds.includes(user.id)}};
 }
 async open(input){
  this.validate(input);const installation=await this.installation(input.memberId);
  if(typeof input.applicationToken!=='string'||!timingSafeEqual(Buffer.from(digest(input.applicationToken),'hex'),Buffer.from(installation.application_token_hash,'hex')))throw fail('Недопустимый источник открытия приложения.');
  return this.issue(await this.user(input),input.memberId,installation.application_token_hash);
 }
 async authenticate(token,{renew=false}={}){
  if(!this.enabled||typeof token!=='string'||! /^[a-zA-Z0-9_-]{43}$/.test(token))throw fail('Сеанс Битрикс24 завершён. Откройте приложение заново.',401);
  const row=(await this.db.query(`SELECT s.user_id,s.user_name,s.member_id,s.expires FROM bitrix_sessions s
   JOIN bitrix_installations i ON i.portal=s.portal AND i.key_hash=s.key_hash AND i.member_id=s.member_id AND i.application_token_hash=s.installation_token_hash
   WHERE s.hash=$1 AND s.portal=$2 AND s.key_hash=$3 AND i.client_id=$4 AND s.expires>$5`,[digest(token),this.config.portal,this.config.keyHash,this.config.clientId,new Date(this.now()-(renew?renewGraceMs:0))])).rows[0];
  if(!row)throw fail('Сеанс Битрикс24 завершён. Откройте приложение заново.',401);
  return {id:row.user_id,name:row.user_name,memberId:row.member_id,admin:this.config.adminIds.includes(row.user_id)};
 }
 async renew(token,input){
  const current=await this.authenticate(token,{renew:true});this.validate(input);const installation=await this.installation(input.memberId);
  if(input.memberId!==current.memberId)throw fail('Портал авторизации изменился.');
  const user=await this.user(input);if(user.id!==current.id)throw fail('Сотрудник авторизации изменился.');
  const result=await this.issue(user,input.memberId,installation.application_token_hash);await this.logout(token);return result;
 }
 logout(token){return this.db.query('DELETE FROM bitrix_sessions WHERE hash=$1',[digest(token)]);}
 cleanup(){return this.db.query('DELETE FROM bitrix_sessions WHERE expires<$1',[new Date(this.now()-renewGraceMs)]);}
}
