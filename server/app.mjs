import http from 'node:http';
import {randomBytes,createHash,scrypt as scryptCallback,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {workbook,requestSelection} from './services/engine.mjs';
import {sheetId} from './sources/google-sheets.mjs';
import {StaticAssets} from './static.mjs';
import {CalendarService} from './services/calendar.mjs';
import {bitrixEntry,bearerToken} from './bitrix/http.mjs';
import {loadHttpSecurityConfig} from './config.mjs';
import {clientAddress,trustedProxyMatcher,WindowLimiter,publicCsvRequest} from './http-security.mjs';
const scrypt=promisify(scryptCallback);
const digest=value=>createHash('sha256').update(value).digest('hex');
export const sessionCookieName=origin=>'smena_session_'+digest(origin).slice(0,16);
const fail=(message,status=400)=>Object.assign(Error(message),{status});

export function createApp({db,dashboards,csv,settings,origin='http://localhost:3000',adminHash,exportWorkbook=workbook,bitrix=null,diagnostics=()=>({}),security={},calendar=new CalendarService(settings,(url,sheet,query,year)=>csv(sheetId(url),sheet,query,{year}))}) {
 const policy={...loadHttpSecurityConfig({}),...security},isTrustedProxy=trustedProxyMatcher(policy.trustedProxyCidrs),assets=new StaticAssets();
 // Browsers share cookies between ports; keep local and VPS logins independent.
 const cookieName=sessionCookieName(origin),cookiePattern=new RegExp(`(?:^|;\\s*)${cookieName}=([a-zA-Z0-9_-]+)`);
 const sessionToken=req=>(req.headers.cookie||'').match(cookiePattern)?.[1];
 const attempts=new WindowLimiter({limit:10,windowMs:600000,maxEntries:policy.limiterMaxClients});
 const loginGlobal=new WindowLimiter({limit:policy.loginRequestsPerMinute,windowMs:60000,maxEntries:1});
 const bitrixAttempts=new WindowLimiter({limit:20,windowMs:60000,maxEntries:policy.limiterMaxClients});
 const readClients=new WindowLimiter({limit:policy.readRequestsPerMinute,windowMs:60000,maxEntries:policy.limiterMaxClients});
 const readGlobal=new WindowLimiter({limit:policy.readGlobalRequestsPerMinute,windowMs:60000,maxEntries:1});
 let activeLogins=0;
 const cleanup=setInterval(()=>{if(bitrix?.enabled)bitrix.cleanup().catch(()=>console.error('Не удалось очистить сессии Битрикс24.'));db.query('DELETE FROM sessions WHERE expires<now()').catch(console.error);for(const limiter of [attempts,bitrixAttempts,loginGlobal,readClients,readGlobal])limiter.cleanup();},60000).unref();
async function body(req){
 const chunks=[];let size=0;
 for await(const chunk of req){
  size+=chunk.byteLength;
  if(size>100000)throw fail('Слишком большой запрос',413);
  chunks.push(chunk);
 }
 let value;
 try{value=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');}catch{throw fail('Некорректный JSON');}
 if(!value||typeof value!=='object'||Array.isArray(value))throw fail('Ожидается объект JSON');
 return value;
}
async function admin(req){if(req.headers.authorization)return (await bitrixIdentity(req)).admin;const token=sessionToken(req);if(!token)return false;return (await db.query('SELECT 1 FROM sessions WHERE hash=$1 AND expires>now()',[digest(token)])).rowCount>0;}
async function bitrixIdentity(req){if(!bitrix?.enabled)throw fail('Авторизация Битрикс24 недоступна',401);return req.bitrixIdentity||(req.bitrixIdentity=await bitrix.authenticate(bearerToken(req)));}
const server=http.createServer(async(req,res)=>{const send=(value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');try{const url=new URL(req.url,origin);
 if(['/bitrix/app','/bitrix/install'].includes(url.pathname)){
  if(req.method==='POST'){const retry=bitrixAttempts.consume(clientAddress(req,isTrustedProxy))||loginGlobal.consume('login');if(retry){res.setHeader('Retry-After',String(retry));throw fail('Слишком много запросов авторизации. Попробуйте позже',429);}if(activeLogins>=policy.loginConcurrency)throw fail('Сервер занят проверкой входа',429);activeLogins++;try{return await bitrixEntry(req,res,url,{bitrix,assets});}finally{activeLogins--;}}
  return await bitrixEntry(req,res,url,{bitrix,assets});
 }
 if(req.method!=='GET'&&req.headers.origin!==origin)throw fail('Недопустимый источник запроса',403);
 if(url.pathname==='/api/bitrix/session'&&req.method==='POST'){
  if(!bitrix?.enabled)throw fail('Интеграция с Битрикс24 пока не настроена.',503);
  const retry=bitrixAttempts.consume(clientAddress(req,isTrustedProxy))||loginGlobal.consume('login');if(retry||activeLogins>=policy.loginConcurrency)throw fail('Слишком много запросов авторизации. Попробуйте позже',429);
  activeLogins++;try{return send(await bitrix.renew(bearerToken(req),await body(req)));}finally{activeLogins--;}
 }
 if(req.headers.authorization&&url.pathname.startsWith('/api/'))await bitrixIdentity(req);
 if(req.method==='GET'&&['/api/dashboard','/api/calendar','/api/export','/api/csv','/api/shipments/pending'].includes(url.pathname)){
  const retry=readClients.consume(clientAddress(req,isTrustedProxy))||readGlobal.consume('read');
  if(retry){res.setHeader('Retry-After',String(retry));throw fail('Слишком много запросов к данным. Попробуйте позже',429);}
 }
 if(url.pathname==='/api/dashboard'&&req.method==='GET'){const input=Object.fromEntries(url.searchParams);const result=await dashboards.get(input,false,{background:true});if(input.etag===result.etag&&!result.stale&&!result.errors.length)return send({unchanged:true,updatedAt:result.updatedAt});return send(result);}
 if(url.pathname==='/api/calendar'&&req.method==='GET')return send(await calendar.get(Object.fromEntries(url.searchParams)));
 if(url.pathname==='/api/shipments/pending'&&req.method==='GET'){if(!await admin(req))throw fail('Требуется вход администратора',401);return send(await dashboards.getCarrierPending(Object.fromEntries(url.searchParams)));}
 if(url.pathname==='/api/sync/status'&&req.method==='GET'){if(!await admin(req))throw fail('Требуется вход администратора',401);return send({...dashboards.lastStatus,rebuilding:dashboards.rebuilding,...diagnostics()});}
 if(url.pathname==='/api/sync'&&req.method==='POST'){if(!await admin(req))throw fail('Требуется вход администратора',401);return send(await dashboards.get(await body(req),true));}
 if(url.pathname==='/api/export'&&req.method==='GET'){const input=Object.fromEntries(url.searchParams);const result=await dashboards.get(input,false,{includeProgress:false});const bytes=await exportWorkbook(result,requestSelection(input),input.scope||'selected',input.category||'summary');res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');res.setHeader('Content-Disposition','attachment; filename="butylochnitsa-report.xlsx"');return res.end(bytes);}
 if(url.pathname==='/api/health'){await db.query('SELECT 1');return send({ok:true});}
 if(url.pathname==='/api/bootstrap'&&req.method==='GET')return send({...await settings(),admin:await admin(req),...(req.bitrixIdentity?{user:req.bitrixIdentity,authMode:'bitrix'}:{})});
 if(url.pathname==='/api/login'&&req.method==='POST'){
  if(req.headers.authorization)throw fail('Права приложения назначаются администратором по ID сотрудника.',403);
  const ip=clientAddress(req,isTrustedProxy),retry=attempts.consume(ip)||loginGlobal.consume('login');
  if(retry){res.setHeader('Retry-After',String(retry));throw fail('Слишком много попыток входа. Попробуйте позже',429);}
  const {password}=await body(req);
  if(typeof password!=='string'||Buffer.byteLength(password)>1024)throw fail('Некорректный пароль');
  if(activeLogins>=policy.loginConcurrency){res.setHeader('Retry-After','1');throw fail('Сервер занят проверкой входа. Попробуйте ещё раз',429);}
  activeLogins++;
  try{
   const [salt,hex]=adminHash.split(':');const actual=await scrypt(password,salt,64);
   if(!timingSafeEqual(actual,Buffer.from(hex,'hex')))throw fail('Неверный пароль',401);
   const token=randomBytes(32).toString('base64url');await db.query('INSERT INTO sessions VALUES($1,now()+interval \'12 hours\')',[digest(token)]);
   res.setHeader('Set-Cookie',`${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${origin.startsWith('https:')?'; Secure':''}`);
   attempts.clear(ip);return send({ok:true});
  }finally{activeLogins--;}
 }
 if(url.pathname==='/api/logout'&&req.method==='POST'){if(req.headers.authorization){await bitrix.logout(bearerToken(req));return send({ok:true});}const token=sessionToken(req);if(token)await db.query('DELETE FROM sessions WHERE hash=$1',[digest(token)]);res.setHeader('Set-Cookie',`${cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${origin.startsWith('https:')?'; Secure':''}`);return send({ok:true});}
 if(url.pathname==='/api/arrivals'&&req.method==='GET'){const config=(await settings()).config;return send((await db.query('SELECT carrier,day,arrived FROM arrivals WHERE source=$1 AND arrived>now()-interval \'2 days\'',[config.sheetUrl||''])).rows);}
 if(url.pathname==='/api/arrivals'&&req.method==='PUT'){if(!await admin(req))throw fail('Требуется вход администратора',401);const {carrier,day,arrived}=await body(req);const today=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date());if(!['yandex','integral'].includes(carrier)||day!==today)throw fail('Допустимы только сегодняшние отметки Яндекса и Интеграла');const source=(await settings()).config.sheetUrl||'';if(arrived)await db.query('INSERT INTO arrivals VALUES($1,$2,$3,now()) ON CONFLICT(source,day,carrier) DO UPDATE SET arrived=now()',[source,day,carrier]);else await db.query('DELETE FROM arrivals WHERE source=$1 AND day=$2 AND carrier=$3',[source,day,carrier]);return send({ok:true});}
 if(url.pathname==='/api/settings'&&req.method==='PUT'){if(!await admin(req))throw fail('Требуется вход администратора',401);const input=await body(req);const current=await settings();if(input.config){for(const key of ['sheetUrl','wholesaleSheetUrl'])if(input.config[key])sheetId(input.config[key]);current.config=input.config;}if(input.weights)current.weights=input.weights;const patch={};if(input.config)patch.config=current.config;if(input.weights)patch.weights=current.weights;await db.query('UPDATE settings SET value=value||$1::jsonb WHERE id=1',[JSON.stringify(patch)]);dashboards.requestRebuild();return send({ok:true});}
 if(url.pathname==='/api/csv'&&req.method==='GET'){
  const config=(await settings()).config||{},id=sheetId(url.searchParams.get('url'));
  const sheet=url.searchParams.get('sheet')||'',query=url.searchParams.get('query')||'',yearText=url.searchParams.get('year');
  if(sheet.length>100||query.length>500)throw fail('Некорректный запрос');
  if(yearText!==null&&!/^\d{4}$/.test(yearText))throw fail('Неверный год');
  let year=yearText===null?Number(new Intl.DateTimeFormat('en',{timeZone:'Europe/Moscow',year:'numeric'}).format(new Date())):Number(yearText);
  if(year<2000||year>2100)throw fail('Неверный год');
  // A dated tab owns its year. Browser weeks crossing New Year may use the
  // selection's year, and callers must not create duplicate cache generations.
  const dated=/^\d{2}\.\d{2}\.(\d{4})$/.exec(sheet);if(dated)year=Number(dated[1]);
  if(year<2000||year>2100)throw fail('Неверный год');
  const ordinary=publicCsvRequest({id,config,sheet,query,year,sourceId:sheetId});
  if(!ordinary&&!await admin(req))throw fail('Запрос доступен только администратору',403);
  const result=await csv(id,sheet,query,{year,...(!ordinary?{transient:true}:{})});
  res.setHeader('Content-Type','text/csv; charset=utf-8');if(result.stale)res.setHeader('X-Smena-Stale','1');return res.end(result.body);
 }
 if(url.pathname.startsWith('/api/'))throw fail('Маршрут не найден',404);
 if(req.method!=='GET')throw fail('Метод не поддерживается',405);
 const filename=url.pathname==='/'?'index.html':url.pathname.slice(1);if(!/^(?:index\.html|js\/[\w-]+\.js|css\/[\w-]+\.css|fonts\/[\w-]+\.woff2|assets\/[\w-]+\.svg)$/.test(filename)||filename==='build.mjs')throw fail('Файл не найден',404);const asset=await assets.get(filename);res.setHeader('Content-Type',asset.type);if(!filename.endsWith('.html')){res.setHeader('Cache-Control','no-cache');res.setHeader('ETag',asset.etag);if(req.headers['if-none-match']===asset.etag){res.writeHead(304);return res.end();}}res.end(asset.file);
 }catch(error){if(!error.status)console.error(error);send({error:error.status?error.message:'Сервер временно недоступен'},error.status||500);}});
 server.stop=()=>clearInterval(cleanup);
 server.drain=()=>calendar.drain();
 return server;
}
