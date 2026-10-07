import assert from 'node:assert/strict';
import {CalculationCache} from '../../server/services/calculation-cache.mjs';
import {calculate,requestSelection} from '../../server/services/engine.mjs';
import {EnginePool} from '../../server/services/engine-pool.mjs';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
const golden=JSON.parse(readFileSync(new URL('../fixtures/calculation-golden.json',import.meta.url),'utf8'));
const recipe=golden.input,rows=Array.from({length:recipe.count},(_,i)=>[recipe.names[i%recipe.names.length],recipe.statuses[i%recipe.statuses.length],recipe.grinds[i%recipe.grinds.length],recipe.sections[i%recipe.sections.length]]);
const norm=v=>String(v||'').trim().toLowerCase().replace(/ё/g,'е');
const createCalculations=createRequire(import.meta.url)('../../public/js/calculations.js');
const native=createCalculations({norm,getState:()=>({headers:golden.headers}),getWeights:()=>({columnIndex:3,columnHeader:'Раздел'})});
const sheets=[{headers:golden.headers,rows}];assert.deepEqual(native.collectMainStats(sheets,golden.config,golden.weights),golden.expected,'native rules match frozen results from before the refactor');
const browser=vm.createContext({norm,state:{headers:golden.headers},weightState:{columnIndex:3,columnHeader:'Раздел'},sheets,config:golden.config,weights:golden.weights});
vm.runInContext(readFileSync('public/js/calculations.js','utf8'),browser);assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('collectMainStats(sheets,config,weights)',browser))),golden.expected,'browser rules match the same frozen results');
const cache=new CalculationCache(),selection=requestSelection({live:false,anchor:'05.10.2026',type:'today'});
const settings={config:{sheetUrl:'im',nameCol:'0',statusCol:'1',grindCol:'2'},weights:{}};
let body='ФИО Сборщика,Статус,Помол,Код\nАнна,Собран,,A1';
const reader=async()=>({body});
const cold=await calculate(settings,selection,reader,{includeShipments:false,cache});
const misses=cache.misses;const warm=await calculate(settings,selection,reader,{includeShipments:false,cache});
assert.deepEqual(warm.dashboard,cold.dashboard);assert.deepEqual(warm.reportOrders,cold.reportOrders);assert.equal(cache.misses,misses);assert(cache.hits>0);
body+='\nАнна,Собран,,A2';const changed=await calculate(settings,selection,reader,{includeShipments:false,cache});assert.equal(changed.dashboard.main.today.data[0].score,2);assert.equal(changed.reportOrders.periods.today.main.total,2);
const weighted=await calculate({...settings,weights:{multipliers:{a1:3,a2:3},columnIndex:3,columnHeader:'Код'}},selection,reader,{includeShipments:false,cache});assert.equal(weighted.dashboard.main.today.data[0].score,6);
const small=new CalculationCache(2);small.memo('a',2,()=>1);small.memo('b',2,()=>2);assert.equal(small.entries.size,1);assert.equal(small.memo('a',2,()=>3),3);
const pool=new EnginePool({size:1});
try {
 const threaded=await pool.calculate(settings,selection,reader,{includeShipments:false});assert.deepEqual(threaded.dashboard,changed.dashboard);assert.deepEqual(threaded.reportOrders,changed.reportOrders);
 const bytes=await pool.workbook({...threaded,updatedAt:Date.now()},selection,'all');assert.equal(Buffer.from(bytes).readUInt32LE(0),0x04034b50);
 let ticks=0;const timer=setInterval(()=>ticks++,1);body='ФИО Сборщика,Статус,Помол,Код\n'+Array.from({length:30000},(_,i)=>`Анна,Собран,,${i}`).join('\n');
 try{await pool.calculate(settings,selection,reader,{includeShipments:false});assert(ticks>0,'HTTP event loop remains responsive during calculation');}finally{clearInterval(timer)}
}finally{await pool.close()}
console.log('PASS: unchanged and changed snapshots, bounded cache, worker parity, XLSX and event loop responsiveness');
