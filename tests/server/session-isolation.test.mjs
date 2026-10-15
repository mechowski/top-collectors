import assert from 'node:assert/strict';
import {scryptSync} from 'node:crypto';
import {once} from 'node:events';
import {createApp} from '../../server/app.mjs';

const password='isolated-test-password',salt='session-isolation';
const adminHash=salt+':'+scryptSync(password,salt,64).toString('hex');
async function serve(origin) {
 const sessions=new Set();
 const db={async query(sql,args=[]) {
  if(sql.startsWith('INSERT INTO sessions'))sessions.add(args[0]);
  if(sql.startsWith('DELETE FROM sessions WHERE hash='))sessions.delete(args[0]);
  return {rows:[],rowCount:sql.startsWith('SELECT 1 FROM sessions')&&sessions.has(args[0])?1:0};
 }};
 const server=createApp({db,origin,adminHash,settings:async()=>({config:{},weights:{}}),dashboards:{lastStatus:{}},csv:async()=>{throw Error('Unexpected source read');}});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 return {
  async login() {
   const response=await fetch(base+'/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({password})});
   assert.equal(response.status,200);
   const cookie=response.headers.get('set-cookie');
   assert(cookie.includes('HttpOnly'));assert(cookie.includes('SameSite=Strict'));assert(cookie.includes('Max-Age=43200'));
   return cookie.split(';')[0];
  },
  status:cookie=>fetch(base+'/api/sync/status',{headers:{Cookie:cookie}}),
  logout:cookie=>fetch(base+'/api/logout',{method:'POST',headers:{Origin:origin,Cookie:cookie}}),
  async close(){server.stop();await new Promise(resolve=>server.close(resolve));await server.drain();}
 };
}

const local=await serve('http://localhost:3000'),vps=await serve('http://localhost:8080');
try {
 const localCookie=await local.login(),vpsCookie=await vps.login();
 assert.notEqual(localCookie.split('=')[0],vpsCookie.split('=')[0],'logins on different ports cannot overwrite the same browser cookie');
 const jar=localCookie+'; '+vpsCookie+'; smena_session=legacy-server-token';
 assert.equal((await local.status(jar)).status,200);
 assert.equal((await vps.status(jar)).status,200);
 assert.equal((await local.status(vpsCookie)).status,401);
 assert.equal((await vps.status(localCookie)).status,401);
 assert.equal((await local.status('smena_session='+localCookie.split('=')[1])).status,401,'legacy VPS cookies cannot authenticate the local app');
 const logout=await local.logout(jar);assert.equal(logout.status,200);
 assert(logout.headers.get('set-cookie').startsWith(localCookie.split('=')[0]+'=;'));
 assert.equal((await local.status(jar)).status,401);
 assert.equal((await vps.status(jar)).status,200,'local logout leaves the VPS login valid');
 assert.equal((await vps.logout(jar)).status,200);
 assert.equal((await vps.status(jar)).status,401);
}finally{await local.close();await vps.close();}
console.log('PASS: independent localhost port logins, shared browser cookies, legacy-cookie rejection and isolated logout');
