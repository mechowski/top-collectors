import assert from 'node:assert/strict';
import {scryptSync} from 'node:crypto';
import {once} from 'node:events';
import {PGlite} from '@electric-sql/pglite';
import {initializeDatabase} from '../../server/database.mjs';
import {createApp} from '../../server/app.mjs';

// Disposable in-memory database only; never connect to production or Google.
const pg=new PGlite();
const db={async query(sql,args){
 const result=!args&&sql.split(';').filter(s=>s.trim()).length>1?(await pg.exec(sql)).at(-1):await pg.query(sql,args);
 return {...result,rowCount:result.rows.length||result.affectedRows||0};
},async connect(){return {...this,release(){}};}};
const origin='https://stats.company.ru',password='https-fixture-password',salt='https-fixture';
const adminHash=salt+':'+scryptSync(password,salt,64).toString('hex');
const settings=async()=>(await db.query('SELECT value FROM settings WHERE id=1')).rows[0].value;
let rebuilds=0,server,base;
async function start(){
 server=createApp({db,origin,adminHash,settings,dashboards:{requestRebuild(){rebuilds++;}},csv:async()=>{throw Error('Unexpected source access');}});
 server.listen(0,'127.0.0.1');await once(server,'listening');base='http://127.0.0.1:'+server.address().port;
}
async function stop(){server.stop();await new Promise(resolve=>server.close(resolve));await server.drain();server=undefined;}
function request(path,{method='GET',cookie,requestOrigin=origin,value}={}){
 return fetch(base+path,{method,headers:{Origin:requestOrigin,...(cookie?{Cookie:cookie}:{}),...(value?{'Content-Type':'application/json'}:{})},...(value?{body:JSON.stringify(value)}:{})});
}
try {
 await initializeDatabase(db);await start();
 const value={config:{sheetUrl:'',nameCol:'0'},weights:{multipliers:{coffee:7}}};
 assert.equal((await request('/api/settings',{method:'PUT',value})).status,401);
 assert.equal((await request('/api/login',{method:'POST',requestOrigin:'http://localhost:8080',value:{password}})).status,403);
 const login=await request('/api/login',{method:'POST',value:{password}});assert.equal(login.status,200);
 const header=login.headers.get('set-cookie'),cookie=header.split(';')[0];
 for(const flag of ['Secure','HttpOnly','SameSite=Strict'])assert(header.includes('; '+flag));
 assert.equal((await (await request('/api/bootstrap',{cookie})).json()).admin,true);
 assert.equal((await request('/api/settings',{method:'PUT',requestOrigin:'https://other.company.ru',cookie,value})).status,403);
 assert.equal((await request('/api/settings',{method:'PUT',cookie,value})).status,200);
 assert.equal(rebuilds,1);assert.deepEqual(await settings(),value);
 await stop();await start();
 const restored=await (await request('/api/bootstrap',{cookie})).json();
 assert.equal(restored.admin,true);assert.deepEqual(restored.config,value.config);assert.deepEqual(restored.weights,value.weights);
 assert.equal((await request('/api/logout',{method:'POST',cookie})).status,200);
 assert.equal((await request('/api/settings',{method:'PUT',cookie,value})).status,401);
 assert.deepEqual(await settings(),value);
}finally{if(server)await stop();await pg.close();}
console.log('PASS: HTTPS login, Secure cookie, origin protection, persisted settings after app restart and logout, using an isolated database');
