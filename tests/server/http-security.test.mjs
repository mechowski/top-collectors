import assert from 'node:assert/strict';
import http from 'node:http';
import {scryptSync} from 'node:crypto';
import {once} from 'node:events';
import {clientAddress,trustedProxyMatcher,WindowLimiter,publicCsvRequest} from '../../server/http-security.mjs';
import {loadHttpSecurityConfig} from '../../server/config.mjs';
import {createApp} from '../../server/app.mjs';
import {sheetId} from '../../server/sources/google-sheets.mjs';

const trusted=trustedProxyMatcher(['172.31.250.2/32','2001:db8:12::/48','127.0.0.1']);
assert(trusted('172.31.250.2'));assert(trusted('::ffff:172.31.250.2'));assert(trusted('::ffff:ac1f:fa02'));
assert(!trusted('172.31.250.3'));assert(trusted('2001:db8:12::ab'));assert(!trusted('2001:db8:13::ab'));
assert(!trusted('::1'));assert(!trusted('invalid'));
assert(trustedProxyMatcher(['::ffff:127.0.0.1/128'])('127.0.0.1'));
for(const value of ['0.0.0.0/0','::/0','127.0.0.1/33','::1/129','example.com','127.0.0.1/-1','127.0.0.1/32/32','fe80::1%eth0'])assert.throws(()=>trustedProxyMatcher([value]),/TRUSTED_PROXY_CIDRS/);
const request=(remote,forwarded)=>({socket:{remoteAddress:remote},headers:{'x-forwarded-for':forwarded}});
assert.equal(clientAddress(request('172.31.250.2','198.51.100.3'),trusted),'198.51.100.3');
assert.equal(clientAddress(request('::ffff:172.31.250.2','::ffff:c633:6403'),trusted),'198.51.100.3');
assert.equal(clientAddress(request('172.31.250.3','198.51.100.3'),trusted),'172.31.250.3');
assert.equal(clientAddress(request('127.0.0.1','198.51.100.3')),'127.0.0.1','direct connections never trust forwarding by default');
for(const header of ['198.51.100.1, 198.51.100.2','not-an-ip','fe80::1%eth0',['198.51.100.1','198.51.100.2']])assert.equal(clientAddress(request('172.31.250.2',header),trusted),'172.31.250.2');
assert.equal(clientAddress(request('172.31.250.2','2001:0DB8:0:0::1'),trusted),clientAddress(request('172.31.250.2','2001:db8::1'),trusted));

let now=0;const limiter=new WindowLimiter({limit:2,windowMs:1000,maxEntries:2,clock:()=>now});
assert.equal(limiter.consume('a'),0);assert.equal(limiter.consume('a'),0);assert.equal(limiter.consume('a'),1);
assert.equal(limiter.consume('b'),0);assert.equal(limiter.consume('c'),1);assert.equal(limiter.entries.size,2,'new clients cannot evict and bypass a full limiter');
now=1000;assert.equal(limiter.consume('c'),0);assert.equal(limiter.entries.size,1);limiter.clear('c');assert.equal(limiter.entries.size,0);
for(const options of [{limit:0,windowMs:1},{limit:1,windowMs:Infinity},{limit:1,windowMs:1,maxEntries:0}])assert.throws(()=>new WindowLimiter(options),RangeError);
const security=loadHttpSecurityConfig({TRUSTED_PROXY_CIDRS:'127.0.0.1/32, 2001:db8::/48',API_READ_REQUESTS_PER_MINUTE:'80',API_READ_GLOBAL_REQUESTS_PER_MINUTE:'240'});
assert.deepEqual(security.trustedProxyCidrs,['127.0.0.1/32','2001:db8::/48']);assert.equal(security.readRequestsPerMinute,80);assert.equal(security.readGlobalRequestsPerMinute,240);assert(Object.isFrozen(security.trustedProxyCidrs));
for(const key of ['API_READ_REQUESTS_PER_MINUTE','API_READ_GLOBAL_REQUESTS_PER_MINUTE','LOGIN_REQUESTS_PER_MINUTE','LOGIN_CONCURRENT_REQUESTS','RATE_LIMIT_MAX_CLIENTS'])assert.throws(()=>loadHttpSecurityConfig({[key]:'-1'}),new RegExp(key));
assert.throws(()=>loadHttpSecurityConfig({TRUSTED_PROXY_CIDRS:'0.0.0.0/0'}),/TRUSTED_PROXY_CIDRS/);

const config={sheetUrl:'https://docs.google.com/spreadsheets/d/im/edit',wholesaleSheetUrl:'https://docs.google.com/spreadsheets/d/way/edit'};
const allowed=values=>publicCsvRequest({id:'im',config,sheet:'05.10.2026',query:'',year:2026,sourceId:sheetId,...values});
assert(allowed({}));assert(allowed({sheet:'29.02.2024',year:2024}));assert(!allowed({sheet:'29.02.2026'}));assert(!allowed({sheet:'31.02.2026'}));
assert(!allowed({sheet:'5.10.2026'}));assert(!allowed({year:2025}));assert(!allowed({id:'other'}));assert(!allowed({query:'select A'}));
assert(allowed({id:'way',sheet:'Путевой лист Октябрь'}));assert(!allowed({id:'way',sheet:'Other'}));assert(!allowed({id:'im',sheet:'Путевой лист Октябрь'}));

const origin='http://localhost:3000',salt='http-security-test',password='test-password',adminHash=salt+':'+scryptSync(password,salt,64).toString('hex');
async function serve(security={},hooks={}) {
 const sessions=new Set(),csvCalls=[],writes=[];
 const db={async query(sql,args=[]){
  if(sql.startsWith('SELECT 1 FROM sessions'))return {rowCount:sessions.has(args[0])?1:0,rows:[]};
  if(sql.startsWith('INSERT INTO sessions')){await hooks.onLogin?.();sessions.add(args[0]);}
  if(sql.startsWith('DELETE FROM sessions WHERE hash='))sessions.delete(args[0]);
  if(sql.startsWith('UPDATE settings'))writes.push(JSON.parse(args[0]));
  return {rowCount:1,rows:[]};
 }};
 const server=createApp({db,settings:async()=>({config,weights:{}}),dashboards:{lastStatus:{finishedAt:'today'},get:async()=>({dashboard:{},etag:'1',errors:[]}),requestRebuild(){}},csv:async(...args)=>{csvCalls.push(args);return {body:'ФИО,Код\nАнна,A1'};},calendar:{get:async()=>({main:[],waybill:[]}),drain:async()=>{}},origin,adminHash,exportWorkbook:async()=>Buffer.from('PK-test'),security});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const get=(path,headers={})=>fetch(base+path,{headers});
 const login=(password,forwarded)=>fetch(base+'/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(forwarded?{'X-Forwarded-For':forwarded}:{})},body:JSON.stringify({password})});
 const close=async()=>{server.stop();await new Promise(resolve=>server.close(resolve));await server.drain();};
 return {server,base,get,login,close,csvCalls,writes};
}

const plain=await serve();
try{
 for(let i=0;i<10;i++)assert.equal((await plain.login('wrong','198.51.100.'+(i+1))).status,401);
 const blocked=await plain.login(password,'198.51.100.20');assert.equal(blocked.status,429);assert(Number(blocked.headers.get('retry-after'))>0&&Number(blocked.headers.get('retry-after'))<=600);
 assert.equal((await plain.get('/api/bootstrap')).status,200);assert.equal((await plain.get('/api/sync/status')).status,401);
 assert.equal((await plain.get('/api/dashboard')).status,200,'public dashboard stays open');assert.equal((await plain.get('/api/export')).status,200,'public report stays open');
}finally{await plain.close();}

const proxied=await serve({trustedProxyCidrs:['127.0.0.1/32']});
try{
 for(let i=0;i<10;i++)assert.equal((await proxied.login('wrong','198.51.100.1')).status,401);
 assert.equal((await proxied.login(password,'198.51.100.1')).status,429);
 const signed=await proxied.login(password,'198.51.100.2');assert.equal(signed.status,200,'another client behind the trusted proxy keeps its own login budget');
 const cookie=signed.headers.get('set-cookie').split(';')[0];
 assert.equal((await proxied.get('/api/sync/status',{Cookie:cookie})).status,200);
 const path=values=>'/api/csv?'+new URLSearchParams({url:config.sheetUrl,sheet:'05.10.2026',year:'2026',...values});
 assert.equal((await proxied.get(path({}))).status,200);
 assert.equal((await proxied.get(path({year:'2025'}))).status,200);assert.equal(proxied.csvCalls.at(-1)[3].year,2026,'dated tabs normalize the cache year even across browser New Year selections');
 assert.equal((await proxied.get(path({sheet:'31.02.2026'}))).status,403);
 assert.equal((await proxied.get(path({sheet:'Employees'}))).status,403);
 assert.equal((await proxied.get(path({query:'select A'}))).status,403);
 assert.equal((await proxied.get(path({url:'https://docs.google.com/spreadsheets/d/draft/edit'}))).status,403);
 assert.equal((await proxied.get(path({year:'2e3'}))).status,400);
 assert.equal((await proxied.get(path({url:config.wholesaleSheetUrl,sheet:'Путевой лист Октябрь'}))).status,200);
 assert.equal((await proxied.get(path({query:'select A'}),{Cookie:cookie})).status,200);assert.equal(proxied.csvCalls.at(-1)[3].transient,true,'administrator queries use the bounded transient source cache');
 assert.equal((await proxied.get(path({url:'https://docs.google.com/spreadsheets/d/draft/edit',sheet:'Draft'}),{Cookie:cookie})).status,200);assert.equal(proxied.csvCalls.at(-1)[3].transient,true,'source checks do not create durable historical snapshots');

 // HTTP chunks split the first Cyrillic code point between byte boundaries.
 const payload=Buffer.from(JSON.stringify({config:{...config,columnHeaders:['Сборщик','Помол']}})),split=payload.indexOf(Buffer.from('Сборщик'))+1;
 const sent=await new Promise((resolve,reject)=>{
  const req=http.request(proxied.base+'/api/settings',{method:'PUT',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie}},response=>{response.resume();response.on('end',()=>resolve(response.statusCode));});
  req.on('error',reject);req.write(payload.subarray(0,split));req.end(payload.subarray(split));
 });
 assert.equal(sent,200);assert.deepEqual(proxied.writes.at(-1).config.columnHeaders,['Сборщик','Помол'],'split UTF-8 bytes must be decoded after buffering the complete JSON');
 const tooLarge=await fetch(proxied.base+'/api/settings',{method:'PUT',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify({value:'a'.repeat(100000)})});assert.equal(tooLarge.status,413);
 for(const body of ['null','[]','true','"text"','{"invalid":'])assert.equal((await fetch(proxied.base+'/api/settings',{method:'PUT',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},body})).status,400,'malformed JSON shapes return a client error instead of an internal failure');
}finally{await proxied.close();}

const bounded=await serve({readRequestsPerMinute:2,readGlobalRequestsPerMinute:3,trustedProxyCidrs:['127.0.0.1/32']});
try{
 const headers={'X-Forwarded-For':'198.51.100.1'};
 assert.equal((await bounded.get('/api/dashboard',headers)).status,200);assert.equal((await bounded.get('/api/calendar',headers)).status,200);
 const limited=await bounded.get('/api/export',headers);assert.equal(limited.status,429);assert(Number(limited.headers.get('retry-after'))>0&&Number(limited.headers.get('retry-after'))<=60);
 assert.equal((await bounded.get('/api/dashboard',{'X-Forwarded-For':'198.51.100.2'})).status,200);
 assert.equal((await bounded.get('/api/dashboard',{'X-Forwarded-For':'198.51.100.3'})).status,429,'rotating clients cannot bypass the service-wide read limit');
 assert.equal((await bounded.get('/api/health',headers)).status,200);assert.equal((await bounded.get('/api/bootstrap',headers)).status,200,'health/bootstrap remain available after a data rate limit');
}finally{await bounded.close();}

const globalLogin=await serve({loginRequestsPerMinute:2,trustedProxyCidrs:['127.0.0.1/32']});
try{
 assert.equal((await globalLogin.login('wrong','198.51.100.1')).status,401);assert.equal((await globalLogin.login('wrong','198.51.100.2')).status,401);
 assert.equal((await globalLogin.login(password,'198.51.100.3')).status,429,'rotating clients cannot schedule unbounded expensive password checks');
}finally{await globalLogin.close();}

const loginRelease=Promise.withResolvers(),twoChecks=Promise.withResolvers(),threeBodies=Promise.withResolvers();let checks=0,headersSeen=0;
const concurrent=await serve({loginConcurrency:2},{onLogin:async()=>{if(++checks===2)twoChecks.resolve();await loginRelease.promise;}});
concurrent.server.on('request',req=>{if(req.url==='/api/login'&&++headersSeen===3)threeBodies.resolve();});
const held=Array.from({length:3},()=>{
 const completion=Promise.withResolvers();
 const req=http.request(concurrent.base+'/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'}},response=>{response.resume();response.on('end',()=>completion.resolve(response.statusCode));});
 req.on('error',completion.reject);req.write('{"password":"');return {req,completion:completion.promise};
});
async function within(promise){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timed out waiting for concurrent login protection')),5000);})]);}finally{clearTimeout(timer);}}
try{
 await within(threeBodies.promise);
 for(const item of held)item.req.end(password+'"}');
 const blocked=await within(Promise.race(held.map(item=>item.completion)));assert.equal(blocked,429,'the capacity check must run after slow request bodies arrive');
 await within(twoChecks.promise);assert.equal(checks,2,'only two concurrent valid logins reach the database');
 loginRelease.resolve();assert.deepEqual((await Promise.all(held.map(item=>item.completion))).sort(),[200,200,429]);
}finally{loginRelease.resolve();for(const item of held)if(!item.req.writableEnded)item.req.end(password+'"}');await Promise.allSettled(held.map(item=>item.completion));await concurrent.close();}
console.log('PASS: explicit proxy trust, spoof-resistant bounded request/login limits, public ratings, protected diagnostics, constrained transient CSV probes and chunk-safe JSON');
