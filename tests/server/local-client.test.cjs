const bitrixStorageBlocked=process.argv.includes('--bitrix-storage-blocked');
const {parseHTML}=require('linkedom');const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');const root=require('node:path').resolve(__dirname,'../..')+'/';
const clock=require('../fixtures/clock.cjs').createClock();
globalThis.Date=clock.Date;
const {window}=parseHTML(fs.readFileSync(root+'public/index.html','utf8'));const elements=window.document;const el=id=>elements.getElementById(id);
Object.defineProperty(window.HTMLSelectElement.prototype,'value',{get(){return [...this.options].find(o=>o.hasAttribute('selected'))?.getAttribute('value')??this.options[0]?.getAttribute('value')??''},set(value){for(const o of this.options)o.toggleAttribute('selected',o.getAttribute('value')===String(value))}});
const store=()=>{if(bitrixStorageBlocked)return {getItem(){throw Error('Storage blocked');},setItem(){throw Error('Storage blocked');},removeItem(){throw Error('Storage blocked');}};const data=new Map();return{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)}};
let payload,hidden=false,arrivalGate,arrivalFailure=false,arrivalRows=[];
const calls=[],timers=new Map();let nextTimer=0,searchScans=0,tableScans=0;
const TestDate=clock.Date;
Object.defineProperty(elements,'hidden',{get:()=>hidden,configurable:true});
const originalQuery=window.Element.prototype.querySelectorAll;
window.Element.prototype.querySelectorAll=function(selector){if(selector==='.people-overall-row,.row,.wholesale-row')searchScans++;if(selector==='.row'||selector==='.wholesale-row')tableScans++;return originalQuery.call(this,selector);};
const ctx=vm.createContext({document:elements,window,location:{hash:'#collectors',pathname:'/',search:''},history:{replaceState(a,b,url){ctx.location.hash=url.slice(url.indexOf('#'));}},console,Date:TestDate,localStorage:store(),sessionStorage:store(),crypto:require('node:crypto').webcrypto,TextEncoder,AbortController,Event:window.Event,MutationObserver:window.MutationObserver,URL,URLSearchParams,Blob,queueMicrotask,
 setTimeout(fn,ms){const id=++nextTimer;timers.set(id,{fn,ms});return id;},clearTimeout(id){timers.delete(id);},setInterval:()=>1,clearInterval(){},alert:message=>{throw Error(message)},
 fetch:async(path,options={})=>{
  calls.push(path);
  if(bitrixStorageBlocked&&path==='/api/settings'){Object.assign(payload.settings,JSON.parse(options.body));return {ok:true,json:async()=>({ok:true})};}
  if(path==='/api/bootstrap')return {ok:true,json:async()=>({...payload.settings,admin:true})};
  if(path==='/api/arrivals'){
   if(options.method==='PUT'){const body=JSON.parse(options.body);arrivalRows=body.arrived?[{carrier:body.carrier,day:body.day,arrived:new TestDate().toISOString()}]:[];return {ok:true,json:async()=>({ok:true})};}
   if(arrivalGate)await arrivalGate.promise;
   return arrivalFailure?{ok:false,status:502,json:async()=>({error:'arrival offline'})}:{ok:true,json:async()=>arrivalRows};
  }
  if(path==='/api/sync/status')return {ok:true,json:async()=>({finishedAt:clock.now})};
  if(path.startsWith('/api/dashboard?'))return {ok:true,json:async()=>new URL(path,'http://localhost').searchParams.get('etag')===payload.etag?{unchanged:true,updatedAt:payload.updatedAt}:payload};
  throw Error('Unexpected request '+path);
 }
});
if(bitrixStorageBlocked){elements.body.setAttribute('data-bitrix-frame','true');window.ButyBitrix={request:ctx.fetch,close(){},user:{id:'7',name:'Тестовый',admin:true}};}
const run=code=>vm.runInContext(code,ctx);const flush=async()=>{for(let i=0;i<100;i++)await Promise.resolve()};
(async()=>{const {calculate,requestSelection}=await import(root+'server/services/engine.mjs');const settings={config:{sheetUrl:'im',nameCol:'0',statusCol:'1',grindCol:'2'},weights:{}};payload=await calculate(settings,requestSelection({live:true}),async()=>({body:'ФИО Сборщика,Статус,Помол,Раздел,Доставка,Код\nАнна,Собран,,Кофе,яндекс,1'}));Object.assign(payload,{settings,updatedAt:Date.now(),etag:'fixture'});
for(const file of ['theme.js','date-utils.js','calculations.js','sheets.js','cache.js','weight.js','carriers.js','app.js','people-overall.js','sanitize-stats.js','local-client.js','portal.js','history.js','export.js']){let source=fs.readFileSync(root+'public/js/'+file,'utf8');if(file==='app.js')source=source.replace(/loadConfig\(\);\s*loadWeightSettings\(\);\s*updateWeightButtonVisibility\(\);\s*renderCachedDashboard\(loadDashboardData\(\)\);\s*startTimer\(\);\s*loadAll\(\);\s*$/,'');run(source);}elements.dispatchEvent(new window.Event('DOMContentLoaded'));await flush();
assert.equal(run('state.busy'),false);assert.equal(el('rowsToday').querySelector('.score').textContent,'1');assert.equal(run('state.loadedPeriod'),'all');assert.equal(el('peopleOverallToday').querySelector('.name').textContent,'Анна');el('peopleOverallToday').querySelector('.people-overall-row').click();assert(el('peopleDetailModal').classList.contains('open'));assert(el('peopleDetailPeriods').textContent.includes('Сборка ИМ'));assert(el('serverResync'));assert.equal(el('downloadStats').disabled,false);
const nodes=elements.querySelectorAll('*').length,rankRow=el('peopleOverallToday').querySelector('.people-overall-row'),card=el('carrierCards').firstElementChild,scansBefore=searchScans,tableScansBefore=tableScans;
for(let i=0;i<100;i++)await run('loadAll()');await flush();
assert.equal(elements.querySelectorAll('*').length,nodes);assert.equal(el('peopleOverallToday').querySelector('.people-overall-row'),rankRow);assert.equal(el('carrierCards').firstElementChild,card);
assert.equal(searchScans,scansBefore,'unchanged responses must not scan employee rows');
assert.equal(tableScans,tableScansBefore,'unchanged responses must not clean or recount existing tables');
assert.equal(calls.filter(path=>path==='/api/arrivals').length,1,'rapid refreshes reuse arrival data for one minute');
assert.equal(calls.filter(path=>path==='/api/sync/status').length,0,'a closed admin panel must not poll server diagnostics');
assert(!calls.some(url=>url.startsWith('https://docs.google.com')));assert.equal(run('state.lastError'),'');
assert.equal(timers.get(run('state.timer')).ms,60000);
run('state.dashboard=null');await run('loadAll()');assert(run('state.dashboard'));assert.equal(el('downloadStats').disabled,false,'reselecting the same archive must reload a cleared dashboard instead of accepting unchanged');
run('state.config.refreshSec=15;scheduleRefresh()');assert.equal(timers.get(run('state.timer')).ms,60000,'local browser interval cannot bypass the server minute');

el('adminOpen').click();await flush();assert.equal(calls.filter(path=>path==='/api/sync/status').length,1);
await run('loadAll()');assert.equal(calls.filter(path=>path==='/api/sync/status').length,1,'diagnostics within the same minute are cached');el('adminClose').click();

const requestsBeforePause=calls.length;hidden=true;elements.dispatchEvent(new window.Event('visibilitychange'));
assert.equal(run('state.timer'),null);await run('loadAll()');assert.equal(calls.length,requestsBeforePause);
hidden=false;elements.dispatchEvent(new window.Event('visibilitychange'));await flush();assert.equal(calls.length,requestsBeforePause+1,'returning to a visible collector page immediately refreshes it once');
for(const legacyRoute of ['#home','#drips']){
 run(`location.hash='${legacyRoute}'`);window.dispatchEvent(new window.Event('hashchange'));await flush();
 assert.equal(run('location.hash'),'#collectors');assert.equal(el('collectorsView').hidden,false);
 assert.notEqual(run('state.timer'),null,'old module links keep statistics polling active');
 const before=calls.filter(path=>path.startsWith('/api/dashboard?')).length;
 await run('loadAll()');assert.equal(calls.filter(path=>path.startsWith('/api/dashboard?')).length,before+1);
}
assert.equal(elements.title,'Бутылочница — соревнование сборщиков');
assert.equal(el('homeView'),null);assert.equal(el('dripsView'),null);

clock.now+=61000;arrivalGate=Promise.withResolvers();arrivalFailure=true;
payload=structuredClone(payload);payload.etag='changed';payload.dashboard.main.today.data[0].score=2;payload.dashboard.summary.today[0].total=2;payload.dashboard.summary.today[0].main.points=2;
let deadline;await Promise.race([run('loadAll()'),new Promise((_,reject)=>{deadline=setTimeout(()=>reject(Error('Dashboard waited for arrival request')),2000);})]).finally(()=>clearTimeout(deadline));await flush();
assert.equal(run('state.busy'),false);assert.equal(el('rowsToday').querySelector('.score').textContent,'2');assert.equal(el('peopleOverallToday').querySelector('.people-overall-score').textContent,'2');
arrivalGate.resolve();await flush();assert(run('state.lastError').includes('arrival offline'));assert.equal(el('peopleOverallToday').querySelector('.people-overall-score').textContent,'2');
const failedCalls=calls.filter(path=>path==='/api/arrivals').length;await run('loadAll()');assert.equal(calls.filter(path=>path==='/api/arrivals').length,failedCalls);assert(run('state.lastError').includes('arrival offline'),'an unchanged dashboard cannot clear arrival warnings');
clock.now+=61000;arrivalFailure=false;arrivalGate=null;arrivalRows=[{day:run('carrierToday()'),carrier:'yandex',arrived:new TestDate().toISOString()}];await run('loadAll()');await flush();assert.equal(run('state.lastError'),'');assert(el('carrierCards').textContent.includes('Отменить отметку'));
await el('carrierCards').querySelector('.carrier-arrival').onclick();await flush();assert.equal(arrivalRows.length,0);assert(el('carrierCards').textContent.includes('Машина приехала'),'a write immediately refreshes arrival state even inside the cache TTL');
if(bitrixStorageBlocked){
 el('sheetUrl').value='https://docs.google.com/spreadsheets/d/fixture-im/edit';el('wholesaleSheetUrl').value='https://docs.google.com/spreadsheets/d/fixture-waybill/edit';
 await run('saveConfig()');await flush();assert(calls.includes('/api/settings'));assert(el('configInfo').textContent.includes('Настройки сохранены'));
 await run('saveWeightColumn(3);saveWeightSettings();weightSave');assert.equal(payload.settings.weights.columnIndex,3);
}
console.log('PASS: local ratings/detail, 100 unchanged refreshes without row scans or card replacement, cached auxiliary requests, 60-second polling, visibility/routes, independent arrival failure/recovery and immediate writes');
})().catch(error=>{console.error(error);process.exitCode=1;});
