import assert from 'node:assert/strict';
import {scryptSync} from 'node:crypto';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {Pool} from 'pg';
import {initializeDatabase} from '../../server/database.mjs';
import {createApp} from '../../server/app.mjs';
import {Snapshots} from '../../server/repositories/snapshots.mjs';
import {GoogleSheets,sheetId} from '../../server/sources/google-sheets.mjs';
import {DashboardService} from '../../server/services/service.mjs';
import {EnginePool} from '../../server/services/engine-pool.mjs';
import {ExportCache} from '../../server/services/export-cache.mjs';
import {withSheetCatalog} from './sheet-fixture.mjs';
const real=Boolean(process.env.TEST_DATABASE_URL),pg=real?new Pool({connectionString:process.env.TEST_DATABASE_URL}):new PGlite();let failPublish=false;
async function query(target,sql,args){
 if(failPublish&&sql.startsWith('INSERT INTO period_results'))throw Error('simulated transaction failure');
 const result=!real&&!args&&sql.split(';').filter(s=>s.trim()).length>1?(await pg.exec(sql)).at(-1):await target.query(sql,args);
 return {...result,rowCount:result.rows?.length||0};
}
const db={query:(...args)=>query(pg,...args),async connect(){if(!real)return {...this,release(){}};const client=await pg.connect();return {query:(...args)=>query(client,...args),release:()=>client.release()}}};
await initializeDatabase(db);
const config={sheetUrl:'https://docs.google.com/spreadsheets/d/test/edit',nameCol:'0',statusCol:'1',grindCol:'2'};
await db.query('UPDATE settings SET value=$1 WHERE id=1',[JSON.stringify({config,weights:{}})]);
const settings=async()=>(await db.query('SELECT value FROM settings WHERE id=1')).rows[0].value;
let requests=0,missing=false,extra=false;
const body='ФИО Сборщика,Статус,Помол,Доставка,Код\nАнна,Собран,,Яндекс,A1';
const today=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Moscow'}).format(new Date()).replaceAll('/','.');
const catalogNames=[...new Set([today,...[9,10].flatMap(month=>Array.from({length:30},(_,i)=>`${String(i+1).padStart(2,'0')}.${String(month).padStart(2,'0')}.2026`))])];
const source=new GoogleSheets(new Snapshots(db),{fetcher:withSheetCatalog(async(_url,_options,name)=>{requests++;const absent=missing&&name==='05.10.2026';return new Response(absent?'missing':body+(extra?'\nАнна,Собран,,Яндекс,A2':''),{status:absent?404:200})},catalogNames)});
const pool=new EnginePool({size:1});
const exports=new ExportCache(db,pool.workbook);await exports.initialize();
const service=new DashboardService(db,settings,(url,sheet,query,year,options)=>source.read(sheetId(url),sheet,query,{year,...options}),{engine:pool.calculate,progress:pool.shipments});await service.initialize();
const origin='http://localhost:3000',salt='test-salt',adminHash=salt+':'+scryptSync('test-password',salt,64).toString('hex');
const server=createApp({db,settings,dashboards:service,csv:(...args)=>source.read(...args),origin,adminHash,exportWorkbook:(...args)=>exports.get(...args)});server.listen(0,'127.0.0.1');await once(server,'listening');const base='http://127.0.0.1:'+server.address().port;
const get=path=>fetch(base+path);let cookie;
const post=(path,value,authenticated=true)=>fetch(base+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(authenticated&&cookie?{Cookie:cookie}:{})},body:JSON.stringify(value)});
try {
 assert.equal((await get('/api/health')).status,200);assert.equal((await (await get('/api/bootstrap')).json()).admin,false);
 assert.equal((await get('/api/sync/status')).status,401,'operational diagnostics require an administrator');
 assert.equal((await fetch(base+'/api/sync',{method:'POST'})).status,403);assert.equal((await post('/api/sync',{},false)).status,401);
 assert.equal((await post('/api/login',{password:'wrong'},false)).status,401);
 const login=await post('/api/login',{password:'test-password'},false);assert.equal(login.status,200);cookie=login.headers.get('set-cookie').split(';')[0];assert(login.headers.get('set-cookie').includes('HttpOnly'));
 assert.equal((await fetch(base+'/api/sync/status',{headers:{Cookie:cookie}})).status,200);
 const query='?live=false&anchor=05.10.2026&type=today';const initial=await (await get('/api/dashboard'+query)).json();assert.equal(initial.dashboard.main.today.data[0].score,1);
 const unchanged=await (await get('/api/dashboard'+query+'&etag='+initial.etag)).json();assert.equal(unchanged.unchanged,true);
 const ordinaryGet=service.get.bind(service);
 service.get=async(...args)=>({...await ordinaryGet(...args),errors:['Отгрузки ИМ: временно недоступны']});
 try {
  const warning=await (await get('/api/dashboard'+query+'&etag='+initial.etag)).json();
  assert.equal(warning.unchanged,undefined,'an unchanged response must not hide warnings in the existing client');assert.deepEqual(warning.errors,['Отгрузки ИМ: временно недоступны']);
 }finally{service.get=ordinaryGet;}
 const html=await (await get('/')).text();assert(html.includes('js/local-client.js'));const asset=await get('/js/app.js');const etag=asset.headers.get('etag');assert(etag);assert(!(await asset.text()).trim().endsWith('loadAll();'));assert.equal((await fetch(base+'/js/app.js',{headers:{'If-None-Match':etag}})).status,304);
 for(const name of ['manrope-latin-wght-normal.woff2','manrope-cyrillic-wght-normal.woff2']){
  const response=await get('/fonts/'+name);assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'font/woff2');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),await readFile(new URL('../../public/fonts/'+name,import.meta.url)),'font responses preserve the original binary bytes');
  assert.equal((await fetch(base+'/fonts/'+name,{headers:{'If-None-Match':response.headers.get('etag')}})).status,304);
 }
 assert.equal((await get('/fonts/nonexistent.woff2')).status,404);assert.equal((await get('/fonts/font.svg')).status,404);
 assert.equal((await get('/api/csv?url='+encodeURIComponent('https://docs.google.com/spreadsheets/d/other/edit'))).status,403);
 const exported=await get('/api/export'+query),exportedBytes=Buffer.from(await exported.arrayBuffer());assert.equal(exportedBytes.readUInt32LE(0),0x04034b50);
 assert.deepEqual(Buffer.from(await (await get('/api/export'+query)).arrayBuffer()),exportedBytes);assert.equal(exports.stats().builds,1,'HTTP repeated export reuses stored workbook');
 const input={live:false,anchor:'05.10.2026',type:'today'},before=requests;
 const syncResponse=await post('/api/sync',input),synced=await syncResponse.json();assert.equal(syncResponse.status,200,JSON.stringify(synced));assert.equal(synced.dashboard.main.today.data[0].score,1);assert(requests>before);
 missing=true;const failed=await (await post('/api/sync',input)).json();assert.equal(failed.stale,true);assert.equal(failed.dashboard.main.today.data[0].score,1);assert(failed.errors.some(text=>text.includes('устаревшие')));
 missing=false;extra=true;failPublish=true;
 await assert.rejects(service.get(input,true),/simulated transaction failure/);failPublish=false;
 assert.equal((await db.query("SELECT data FROM daily_totals WHERE day='05.10.2026'")).rows[0].data[0].score,1,'failed generation rolls back daily updates');
 const monthQuery='?live=false&anchor=15.09.2026&type=month',archived=await (await get('/api/dashboard'+monthQuery)).json();
 assert.equal(archived.archived.frozen,true);assert.equal(archived.reportOrders.periods.month.main.total,2);
 assert.equal((await db.query('SELECT count(*)::int AS total FROM month_archives')).rows[0].total,1);
 const monthBytes=Buffer.from(await (await get('/api/export'+monthQuery)).arrayBuffer()),built=exports.stats().builds;
 const update=await fetch(base+'/api/settings',{method:'PUT',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify({weights:{multipliers:{кофе:9}}})});assert.equal(update.status,200);
 const frozen=await (await get('/api/dashboard'+monthQuery)).json();assert.deepEqual(frozen.dashboard,archived.dashboard);assert.deepEqual(frozen.settings.weights,{multipliers:{кофе:9}});
 assert.notEqual(frozen.etag,archived.etag,'current admin settings changes must invalidate the dashboard response, while archive points stay fixed');
 assert.deepEqual(Buffer.from(await (await get('/api/export'+monthQuery)).arrayBuffer()),monthBytes);assert.equal(exports.stats().builds,built,'new current weights cannot invalidate frozen monthly workbook');
}finally{server.stop();service.stop();await new Promise(resolve=>server.close(resolve));await service.drain();await exports.drain();await pool.close();if(real)await pg.end();else await pg.close()}
console.log('PASS: real HTTP routes, sessions/origin, cached worker exports, frozen compressed month, current admin settings, forced sync and transactional rollback');
