import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {ExportCache} from '../../server/services/export-cache.mjs';
import {REPORT_ORDERS_VERSION,workbook} from '../../server/services/engine.mjs';

const pg=new PGlite();
const db={async query(sql,args){return !args&&sql.split(';').filter(s=>s.trim()).length>1?(await pg.exec(sql)).at(-1):pg.query(sql,args);},async connect(){return {...this,release(){}};}};
const selection={live:false,type:'month',anchor:new Date(2025,7,15)};
const rows={name:'Анна',assembled:3,grinds:1,score:7,qty:5,shifts:2,average:1.5};
const result={updatedAt:'2025-09-01T12:00:00.000Z',errors:[],settings:{weights:{multiplier:1}},version:'original',
  dashboard:{main:{month:{data:[rows]}},wholesale:{month:{data:[rows]}},fbs:{month:{data:[rows]}},summary:{month:[{name:'Анна',total:17,shifts:2,average:8.5}]}},
  reportOrders:{version:REPORT_ORDERS_VERSION,periods:{month:{main:{people:{анна:2},total:2,warnings:[]},wholesale:{people:{анна:3},total:3,warnings:[]},summary:{people:{анна:5},total:5,warnings:[]}}}}};
const clone=value=>structuredClone(value);
let calls=0,now=Date.now();
const generate=(...args)=>{calls++;return workbook(...args);};
const cache=new ExportCache(db,generate,{bytes:1024*1024,ttlMs:1000,maxEntries:8,clock:()=>now});
await cache.initialize();
const direct=Buffer.from(workbook(result,selection));
const cached=await cache.get(result,selection);assert.deepEqual(cached,direct,'cached workbook is identical to existing exporter');assert.equal(calls,1);
assert.deepEqual(await cache.get(result,selection),direct);assert.equal(calls,1,'memory cache avoids regeneration');
const incidental={...clone(result),settings:{weights:{multiplier:999}},version:'new-code',etag:'new-progress',carriers:{stats:[1]},wholesaleProgress:{ready:100}};
assert.deepEqual(await cache.get(incidental,{...selection,anchor:new Date(2025,7,27)}),direct);assert.equal(calls,1,'frozen month settings and current shipments do not change workbook inputs');
const milliseconds={...result,updatedAt:'2025-09-01T12:00:00.999Z'};await cache.get(milliseconds,selection);assert.equal(calls,1,'key matches the displayed timestamp precision');

const restarted=new ExportCache(db,generate,{bytes:1024*1024,ttlMs:1000,maxEntries:8,clock:()=>now});await restarted.initialize();
const reordered=Object.fromEntries(Object.entries(result).reverse());reordered.dashboard=Object.fromEntries(Object.entries(result.dashboard).reverse());
assert.deepEqual(await restarted.get(reordered,selection),direct);assert.equal(calls,1,'durable bytes survive restart and JSON object ordering');assert.equal(restarted.stats().durableHits,1);
const changed=clone(result);changed.dashboard.summary.month[0].total=99;await cache.get(changed,selection);assert.equal(calls,2,'changed calculated points invalidate the file');
const changedOrders=clone(result);changedOrders.reportOrders.periods.month.main.total=8;await cache.get(changedOrders,selection);assert.equal(calls,3,'changed unique order totals invalidate the file');
await cache.get(result,selection,'selected','main');assert.equal(calls,4,'category has its own workbook');
await cache.get(result,selection,'all','summary');assert.equal(calls,5);await cache.get(result,selection,'all','main');assert.equal(calls,5,'all-sheets workbook ignores the selected category');
await cache.get(result,{...selection,anchor:new Date(2025,6,15)});assert.equal(calls,6,'a different month never reuses the file');
await cache.get({...result,updatedAt:'2025-09-01T12:00:01.000Z'},selection);assert.equal(calls,7,'displayed update time remains accurate');

for(const broken of [{...result,stale:true},{...result,errors:['Источник недоступен']}]){
  const before=calls;await cache.get(broken,selection);await cache.get(broken,selection);assert.equal(calls,before+2,'stale or incomplete exports bypass all caches');
}
const warnings=clone(result);warnings.reportOrders.periods.month.main.warnings=['Не найден ID'];const beforeWarnings=calls;
const warningFile=await cache.get(warnings,selection);await cache.get(warnings,selection);assert.equal(calls,beforeWarnings+2);assert.deepEqual(warningFile,Buffer.from(workbook(warnings,selection)),'warning content is preserved');
await assert.rejects(cache.get(result,selection,'bad'),{status:400});
now+=1001;const beforeExpired=calls;await cache.get(result,selection);assert.equal(calls,beforeExpired+1,'TTL expiry requires a new file');

const namedOnly=clone(result);namedOnly.reportOrders.periods.month.wholesale.people['елкин петр']=1;namedOnly.reportOrders.periods.month.wholesale.total++;namedOnly.reportOrders.periods.month.summary.people['елкин петр']=1;namedOnly.reportOrders.periods.month.summary.total++;namedOnly.reportOrders.periods.month.names={'елкин петр':'Ёлкин Пётр'};
const beforeNames=calls,namedFile=await cache.get(namedOnly,selection);assert(namedFile.includes(Buffer.from('Ёлкин Пётр')));await cache.get(namedOnly,selection);assert.equal(calls,beforeNames+1);
const renamedOnly=clone(namedOnly);renamedOnly.reportOrders.periods.month.names['елкин петр']='ЕЛКИН ПЕТР';const renamedFile=await cache.get(renamedOnly,selection);assert.equal(calls,beforeNames+2,'export-only display names are part of the workbook cache key');assert(renamedFile.includes(Buffer.from('ЕЛКИН ПЕТР')));assert(!renamedFile.includes(Buffer.from('Ёлкин Пётр')));

await db.query('DELETE FROM export_files');
let release,parallelCalls=0;
const waiting=new Promise(resolve=>{release=resolve;});
const parallel=new ExportCache(db,async(...args)=>{parallelCalls++;await waiting;return workbook(...args);},{bytes:1024*1024,clock:()=>now});await parallel.initialize();
const requests=Array.from({length:8},()=>parallel.get(result,selection));
await new Promise(resolve=>setImmediate(resolve));release();
const files=await Promise.all(requests);assert.equal(parallelCalls,1,'concurrent identical downloads share one build');files.forEach(file=>assert.deepEqual(file,direct));await parallel.drain();

await db.query('DELETE FROM export_files');
const budget=new ExportCache(db,(_result,_selection,_scope,category)=>Buffer.alloc(50,category==='main'?1:2),{bytes:100,ttlMs:1000,maxEntries:2,clock:()=>now});await budget.initialize();
await budget.get(result,selection,'selected','main');now++;
await budget.get(result,selection,'selected','wholesale');now++;
await budget.get(result,selection,'selected','fbs');
assert.equal(budget.stats().memoryBytes,100);assert.equal(budget.stats().memoryEntries,2);
const sizes=(await db.query('SELECT count(*) AS count,sum(size_bytes) AS bytes FROM export_files')).rows[0];assert.equal(Number(sizes.count),2);assert.equal(Number(sizes.bytes),100,'durable bytes are bounded separately');
now+=1001;await budget.cleanup();assert.equal(budget.stats().memoryBytes,0);assert.equal((await db.query('SELECT * FROM export_files')).rows.length,0,'cleanup removes expired files');

let oversizedCalls=0;
const oversized=new ExportCache(db,()=>{oversizedCalls++;return Buffer.alloc(101);},{bytes:100,clock:()=>now});await oversized.initialize();
assert.equal((await oversized.get(result,selection)).length,101);await oversized.get(result,selection);assert.equal(oversizedCalls,2);assert.equal((await db.query('SELECT * FROM export_files')).rows.length,0,'oversized downloads succeed without being cached');
let failedCalls=0;
const failing=new ExportCache(db,()=>{failedCalls++;throw Error('export failed');});await failing.initialize();
await assert.rejects(failing.get(result,selection),/export failed/);await assert.rejects(failing.get(result,selection),/export failed/);assert.equal(failedCalls,2);assert.equal((await db.query('SELECT * FROM export_files')).rows.length,0,'failed generation cannot poison the cache');
const unavailable=new ExportCache({query:async()=>{throw Error('cache unavailable');}},generate);
assert.deepEqual(await unavailable.get(result,selection),direct,'cache storage errors do not prevent an export');assert.equal(unavailable.stats().cacheErrors,2);
for(const options of [{bytes:-1},{ttlMs:1.5},{maxEntries:NaN}])assert.throws(()=>new ExportCache(db,generate,options),RangeError);
await pg.close();console.log('PASS: XLSX parity, durable reuse, invalidation, frozen settings, warnings, shared builds, bounded bytes and TTL');
