const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {parseHTML}=require('linkedom');
const root=require('node:path').resolve(__dirname,'../..')+'/';
const markup=fs.readFileSync(root+'public/index.html','utf8');
const fixedNow=Date.parse('2026-10-05T12:00:00Z');
class TestDate extends Date{constructor(...args){super(...(args.length?args:[fixedNow]));}static now(){return fixedNow;}}
const storage=()=>{const values=new Map();return{getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};};
const flush=async()=>{for(let i=0;i<100;i++)await Promise.resolve();};

async function setup(payload,{bootstrapFailure=false}={}){
 const {window}=parseHTML(markup),document=window.document,el=id=>document.getElementById(id);
 Object.defineProperty(window.HTMLSelectElement.prototype,'value',{get(){return [...this.options].find(option=>option.hasAttribute('selected'))?.getAttribute('value')??this.options[0]?.getAttribute('value')??'';},set(value){for(const option of this.options)option.toggleAttribute('selected',option.getAttribute('value')===String(value));}});
 const calls=[],requests=[],timers=new Map();let nextTimer=0,failed=bootstrapFailure,settingsFailed=false;
 const context=vm.createContext({document,window,location:{hash:'#collectors'},console,Date:TestDate,localStorage:storage(),sessionStorage:storage(),crypto:require('node:crypto').webcrypto,TextEncoder,AbortController,Event:window.Event,MutationObserver:window.MutationObserver,URL,URLSearchParams,Blob,queueMicrotask,
  setTimeout(fn,ms){const id=++nextTimer;timers.set(id,{fn,ms});return id;},clearTimeout(id){timers.delete(id);},setInterval:()=>1,clearInterval(){},alert:message=>{throw Error(message);},
  fetch:async(path,options={})=>{
   calls.push(path);requests.push({path,options});
   if(path==='/api/bootstrap')return failed?{ok:false,status:503,json:async()=>({error:'Сервер временно недоступен'})}:{ok:true,json:async()=>({...payload.settings,admin:false})};
   if(path==='/api/arrivals')return{ok:true,json:async()=>[]};
   if(path==='/api/settings'){
    if(settingsFailed)return{ok:false,status:503,json:async()=>({error:'Настройки не сохранены'})};
    const input=JSON.parse(options.body);Object.assign(payload.settings,input);return{ok:true,json:async()=>({ok:true})};
   }
   if(path.startsWith('/api/dashboard?'))return{ok:true,json:async()=>payload};
   throw Error('Unexpected request '+path);
  }
 });
 const run=source=>vm.runInContext(source,context);
 for(const file of ['date-utils.js','calculations.js','sheets.js','cache.js','weight.js','carriers.js','app.js','people-overall.js','sanitize-stats.js','local-client.js','portal.js','history.js','export.js']){
  let source=fs.readFileSync(root+'public/js/'+file,'utf8');
  if(file==='app.js')source=source.replace(/loadConfig\(\);\s*loadWeightSettings\(\);\s*updateWeightButtonVisibility\(\);\s*renderCachedDashboard\(loadDashboardData\(\)\);\s*startTimer\(\);\s*loadAll\(\);\s*$/,'');
  run(source);
 }
 document.dispatchEvent(new window.Event('DOMContentLoaded'));await flush();
 return{window,document,el,run,calls,requests,timers,recover(){failed=false;},failSettings(){settingsFailed=true;}};
}

(async()=>{
 const {calculate,requestSelection}=await import(root+'server/services/engine.mjs');
 const settings={config:{sheetUrl:'im',nameCol:'0',statusCol:'1',grindCol:'2',refreshSec:90},weights:{}};
 const OriginalDate=globalThis.Date;let payload;
 try{globalThis.Date=TestDate;payload=await calculate(settings,requestSelection({live:true}),async()=>({body:'ФИО Сборщика,Статус,Помол,Раздел,Доставка,Код\nФёдор Иванов,Собран,,Кофе,яндекс,1'}));}finally{globalThis.Date=OriginalDate;}
 Object.assign(payload,{settings,updatedAt:fixedNow,etag:'frontend-fixture'});
 payload.dashboard.summary.month[0]={...payload.dashboard.summary.month[0],name:' ФЕДОР   ИВАНОВ ',total:20,main:{assembled:20,grinds:0,points:20},shifts:2,average:10};
 const test=await setup(payload,{bootstrapFailure:true}),{el,run,calls}=test;
 assert.equal(run('state.serverBootstrapStatus'),'error');
 assert.equal(run('state.busy'),false);
 assert.equal(el('error').style.display,'block');
 assert(el('error').textContent.includes('Не удалось подключиться к серверу'));
 assert(el('error').textContent.includes('Нажмите «Обновить»'));
 assert(el('syncStatus').textContent.includes('Сервер недоступен'));
 assert.equal(el('connectBanner').hidden,true,'a failed bootstrap must not masquerade as unconfigured sources');
 assert.equal(el('refreshNow').disabled,false,'manual recovery remains available');
 assert.equal(calls.filter(path=>path.startsWith('/api/dashboard?')).length,0);
 assert.equal(test.timers.get(run('state.timer')).ms,60000,'bootstrap failures retain automatic retry');

 test.recover();await el('refreshNow').onclick();await flush();
 assert.equal(calls.filter(path=>path==='/api/bootstrap').length,2,'manual refresh retries bootstrap before knowing any source URLs');
 assert.equal(calls.filter(path=>path.startsWith('/api/dashboard?')).length,1);
 assert.equal(run('state.serverBootstrapStatus'),'ready');
 assert.equal(run('state.lastError'),'');
 assert.equal(el('error').style.display,'none');
 assert.equal(el('connectBanner').hidden,true);
 assert.equal(el('adminModal').classList.contains('open'),false,'recovery must not divert the viewer into admin login');
 assert.equal(el('rowsToday').querySelector('.score').textContent,'1');
 assert.equal(el('adminLoginHint').textContent,'Введите пароль администратора, заданный при настройке сервера.');
 assert(el('settingsStorageHint').textContent.includes('Настройки сохраняются на сервере'));
 assert([...el('refreshSec').options].every(option=>Number(option.value)>=60));
 assert.equal(el('refreshSec').value,'90','a saved supported custom interval is preserved');
 assert(el('settingsView').textContent.includes('Итоги закрытых месяцев и их веса остаются зафиксированы'));
 assert(!el('settingsView').textContent.includes('пересчитывает архив с текущими весами'));

 const row=el('peopleOverallToday').querySelector('.people-overall-row');
 assert(row.getAttribute('aria-label').includes('Общие баллы: 1'));
 assert(row.getAttribute('aria-label').includes('Доля: 100%'));
 row.click();
 const periods=el('peopleDetailPeriods').children;
 assert(periods[2].textContent.includes('Итого баллов20'),'details match a person across case, whitespace and ё/е differences');
 const monthRow=el('peopleOverallMonth').querySelector('.people-overall-row');
 assert(monthRow.getAttribute('aria-label').includes('Смены: 2. Баллов за смену: 10.'));
 const card=el('overallToday'),described=card.getAttribute('aria-describedby').split(' ').map(id=>el(id).textContent).join(' ');
 assert.equal(described,'1 общие баллы');
 el('overallTodayValue').textContent='42';
 assert.equal(card.getAttribute('aria-describedby').split(' ').map(id=>el(id).textContent).join(' '),'42 общие баллы','the numeric description follows live updates without duplicated state');
 for(const head of test.document.querySelectorAll('.table-head,.wholesale-table-head')){
  assert.equal(head.getAttribute('role'),'row');
  assert([...head.children].every(cell=>cell.getAttribute('role')==='columnheader'));
 }
 const mainRow=el('rowsToday').querySelector('.row');
 assert.equal(mainRow.getAttribute('role'),'row');
 assert.equal(mainRow.parentElement.getAttribute('role'),'rowgroup');
 assert([...mainRow.children].every(cell=>cell.getAttribute('role')==='cell'));

 let savedEvents=0;test.document.addEventListener('config-saved',()=>savedEvents++);
 run("state.config.extraSetting='keep';state.config.fbsTypeCol=4;showSettings()");
 el('sheetUrl').value='https://docs.google.com/spreadsheets/d/fixture-main/edit';
 el('wholesaleSheetUrl').value='https://docs.google.com/spreadsheets/d/fixture-waybill/edit';
 el('fbsTypeCol').innerHTML='<option value="3">Не выбран</option><option value="5" selected>Тип</option>';
 el('showMain').checked=false;el('showWholesale').checked=true;el('showFbs').checked=false;
 await el('saveBtn').onclick();await flush();
 const configWrite=JSON.parse(test.requests.find(request=>request.path==='/api/settings').options.body).config;
 assert.equal(configWrite.showMain,false);assert.equal(configWrite.showWholesale,true);assert.equal(configWrite.showFbs,false);
 assert.equal(configWrite.fbsTypeCol,5,'the selected FBS column must not be reset to D');
 assert.equal(configWrite.extraSetting,'keep');
 assert.equal(run('state.config.showMain'),false);assert.equal(run('state.config.showFbs'),false);
 assert.equal(run('state.config.extraSetting'),'keep');
 assert.equal(savedEvents,1,'server settings success emits one update after persistence');
 assert.equal(test.document.querySelector('.category-tabs [data-category="main"]').hidden,true);
 const savedConfig=run('JSON.stringify(state.config)');
 test.failSettings();el('showMain').checked=true;el('showFbs').checked=true;el('fbsTypeCol').value='3';
 await el('saveBtn').onclick();await flush();
 assert.equal(run('JSON.stringify(state.config)'),savedConfig,'a failed write preserves the current applied config');
 assert.equal(savedEvents,1,'a failed write must not announce success');
 assert.equal(el('configInfo').textContent,'Настройки не сохранены');

 const emptySettings={config:{sheetUrl:'',wholesaleSheetUrl:''},weights:{}};
 const empty=await calculate(emptySettings,requestSelection({live:true},new TestDate()),async()=>{throw Error('Unconfigured sources must not be fetched');});
 Object.assign(empty,{settings:emptySettings,updatedAt:fixedNow,etag:'empty-fixture'});
 const unconfigured=await setup(empty);
 assert.equal(unconfigured.run('state.serverBootstrapStatus'),'ready');
 assert.equal(unconfigured.el('connectBanner').hidden,false,'a successful bootstrap with no sources still offers setup');
 assert.equal(unconfigured.el('error').style.display,'none');
 assert.equal(unconfigured.el('syncStatus').textContent,'Таблицы не подключены');
 const original=parseHTML(markup).window.document;
 assert(original.getElementById('adminLoginHint').textContent.includes('При первом входе'));
 assert(original.getElementById('settingsStorageHint').textContent.includes('в этом браузере'),'static deployment retains its browser-only settings behavior');
 assert([...original.getElementById('refreshSec').options].some(option=>option.getAttribute('value')==='15'));
 console.log('PASS: bootstrap failure/recovery, configured-empty state, server/static copy and intervals, normalized detail, live accessible metrics/table semantics, visibility/FBS/custom settings persistence and failed-write preservation');
})().catch(error=>{console.error(error);process.exitCode=1;});
