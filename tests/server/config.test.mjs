import assert from 'node:assert/strict';
import {loadResourceConfig} from '../../server/config.mjs';
import {CalculationCache} from '../../server/services/calculation-cache.mjs';
import {EnginePool} from '../../server/services/engine-pool.mjs';
import {requestSelection} from '../../server/services/engine.mjs';

const MIB=1024*1024;
assert.deepEqual(loadResourceConfig({}),{
 workerCount:2,engineQueueCapacity:32,workerCacheBytes:64*MIB,mainCacheBytes:64*MIB,
 pgPoolMax:8,exportCacheBytes:64*MIB,exportCacheTtlMs:86400*1000,exportCacheEntries:64
});
assert(Object.isFrozen(loadResourceConfig({})));
assert.deepEqual(loadResourceConfig({ENGINE_WORKERS:'1',ENGINE_QUEUE_CAPACITY:'2',WORKER_CACHE_MIB:'0',MAIN_CACHE_MIB:'16',PG_POOL_MAX:'4',EXPORT_CACHE_MIB:'8',EXPORT_CACHE_TTL_SECONDS:'60',EXPORT_CACHE_ENTRIES:'3'}),{
 workerCount:1,engineQueueCapacity:2,workerCacheBytes:0,mainCacheBytes:16*MIB,
 pgPoolMax:4,exportCacheBytes:8*MIB,exportCacheTtlMs:60000,exportCacheEntries:3
});
const ranges={ENGINE_WORKERS:[1,32],ENGINE_QUEUE_CAPACITY:[1,4096],WORKER_CACHE_MIB:[0,1024],MAIN_CACHE_MIB:[0,1024],PG_POOL_MAX:[1,100],EXPORT_CACHE_MIB:[0,1024],EXPORT_CACHE_TTL_SECONDS:[1,604800],EXPORT_CACHE_ENTRIES:[1,4096]};
for(const [name,[min,max]] of Object.entries(ranges)) {
 for(const value of ['', ' ', '-1', '1.5', 'Infinity', 'NaN', '1e3', 'true',String(max+1),'9007199254740992'])assert.throws(()=>loadResourceConfig({[name]:value}),new RegExp(name));
 if(min>0)assert.throws(()=>loadResourceConfig({[name]:'0'}),new RegExp(name));
 assert.doesNotThrow(()=>loadResourceConfig({[name]:String(min)}));
 assert.doesNotThrow(()=>loadResourceConfig({[name]:String(max)}));
}

for(const budget of [-1,1.5,Infinity,NaN,'64'])assert.throws(()=>new CalculationCache(budget),/budget/);
const cache=new CalculationCache(3);
cache.memo('first',1,()=>1);cache.memo('second',1,()=>2);cache.memo('third',1,()=>3);
assert.equal(cache.memo('first',1,()=>99),1);
cache.memo('fourth',1,()=>4);
assert(!cache.entries.has('second'),'least recently used entry is evicted');
for(let i=0;i<100;i++)cache.memo('zero-'+i,0,()=>i);
assert.equal(cache.entries.size,3,'zero-size estimates cannot create an unbounded entry count');
assert.equal(cache.stats().estimatedBytes,3);
cache.memo('oversized',4,()=>5);assert.equal(cache.entries.size,3);
for(const bytes of [-1,Infinity,NaN,'1'])assert.throws(()=>cache.memo('invalid',bytes,()=>0),/entry size/);
const disabled=new CalculationCache(0);let computations=0;
disabled.memo('same',0,()=>++computations);disabled.memo('same',0,()=>++computations);
assert.equal(computations,2);assert.equal(disabled.stats().entries,0);
for(const options of [{size:0},{size:1.5},{size:33},{capacity:0},{capacity:4097},{cacheBytes:-1},{cacheBytes:NaN}])assert.throws(()=>new EnginePool(options),RangeError);

const settings={config:{sheetUrl:'im',nameCol:'0',statusCol:'1',grindCol:'2'},weights:{}};
const selection=requestSelection({live:false,anchor:'05.10.2026',type:'today'});
const body='ФИО Сборщика,Статус,Помол,Код\nАнна,Собран,,A1';
const pool=new EnginePool({size:1,capacity:1,cacheBytes:0});
const gate=Promise.withResolvers(),started=Promise.withResolvers();
const reader=async()=>{started.resolve();await gate.promise;return {body};};
try {
 const first=pool.calculate(settings,selection,reader,{includeShipments:false});
 await started.promise;
 const second=pool.calculate(settings,selection,reader,{includeShipments:false});
 await assert.rejects(pool.calculate(settings,selection,reader,{includeShipments:false}),error=>error.status===503);
 assert.equal(pool.workers.length,1);assert.equal(pool.queue.length,1);
 gate.resolve();
 for(const result of await Promise.all([first,second])){
  assert.equal(result.calculationMetrics.cache.budgetBytes,0);
  assert.equal(result.calculationMetrics.cache.entries,0);
  assert.equal(result.dashboard.main.today.data[0].score,1);
 }
}finally{gate.resolve();await pool.close();}
await assert.rejects(pool.calculate(settings,selection,reader),/останавливается/);

const cachedPool=new EnginePool({size:1,cacheBytes:MIB});
try {
 const result=await cachedPool.calculate(settings,selection,async()=>({body}),{includeShipments:false});
 assert.equal(result.calculationMetrics.cache.budgetBytes,MIB);
 assert(result.calculationMetrics.cache.entries>0);
 assert(result.calculationMetrics.cache.estimatedBytes<=MIB);
}finally{await cachedPool.close();}
console.log('PASS: resource defaults, bounded environment values, disabled/bounded caches and worker queue limits');
