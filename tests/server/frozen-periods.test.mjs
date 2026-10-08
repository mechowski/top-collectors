import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {DashboardService} from '../../server/services/service.mjs';
import {calculate,requestSelection} from '../../server/services/engine.mjs';
import {MonthArchives,sourceIdentity} from '../../server/repositories/month-archives.mjs';

const pg=new PGlite();
const db={async query(sql,args){return !args&&sql.split(';').filter(s=>s.trim()).length>1?(await pg.exec(sql)).at(-1):pg.query(sql,args)},async connect(){return {...this,release(){}}}};
const IM='https://docs.google.com/spreadsheets/d/im/edit',OPT='https://docs.google.com/spreadsheets/d/opt/edit';
let settings={config:{sheetUrl:IM,wholesaleSheetUrl:OPT,nameCol:'0',statusCol:'1',grindCol:'2',wholesaleNameCol:'0',wholesaleQtyCol:'1',fbsTypeCol:3},weights:{multipliers:{кофе:2},columnIndex:3,columnHeader:'Раздел'}};
let reads=0,offline=false,extra=false,ambiguous=false,calcCalls=0,now=Date.parse('2026-10-08T09:00:00Z');
const source=async(url,sheet,query,year)=>{
 reads++;if(offline)throw Object.assign(Error('offline'),{status:502});
 if(url===IM){return {body:'ФИО Сборщика,Статус,Помол,Раздел,Доставка,Код\nАнна,Собран,,Кофе,Яндекс,001\nАнна,Собран,,Кофе,Яндекс,001\nАлексей,Собран,,Кофе,Яндекс,A2'+(extra?'\nАнна,Собран,,Кофе,Яндекс,NEW':'')};}
 const month=sheet.includes('Август')?8:sheet.includes('Сентябрь')?9:10;
 const rows=['ФИО,Кол-во шт в заказе,Статус,Тип,Код'];
 for(let day=1;day<=31;day++){
  const date=new Date(year,month-1,day);if(date.getMonth()!==month-1)break;
  rows.push(`${String(day).padStart(2,'0')}.${String(month).padStart(2,'0')}.${year},,,,`,'Анна,5,Собран,Опт,O1','Анна,0,Собран,Опт,','Алексей,3,Собран,ФБС,F1');
 }
 return {body:rows.join('\n')};
};
const engine=async(...args)=>{calcCalls++;const result=await calculate(...args);if(ambiguous)result.reportOrders.periods.month.main.warnings.push('Неоднозначный столбец ID');return result};
const service=new DashboardService(db,async()=>settings,source,{engine,clock:()=>now,progress:async()=>({carriers:{},wholesaleProgress:{},errors:[]})});
await service.initialize();
const month={live:false,anchor:'15.09.2026',type:'month'};
try {
 const baseline=await calculate(settings,requestSelection(month),source,{includeShipments:false});
 const [initial,initialOther]=await Promise.all([service.get(month,false,{includeProgress:false}),service.get({...month,anchor:'29.09.2026'},false,{includeProgress:false})]);
 assert.equal(calcCalls,1,'parallel first reads share one monthly bake');assert.deepEqual(initialOther.dashboard,initial.dashboard);
 assert.deepEqual(initial.dashboard,baseline.dashboard);assert.deepEqual(initial.reportOrders,baseline.reportOrders);
 assert.equal(initial.reportOrders.periods.month.main.total,2,'monthly IM counts union IDs across all dates');
 assert.equal(initial.reportOrders.periods.month.main.people['анна'],1);
 const afterBake=reads,afterCalculating=calcCalls;
 settings={...settings,weights:{...settings.weights,multipliers:{кофе:9}}};
 offline=true;
 const [frozenA,frozenB]=await Promise.all([service.get(month,false,{includeProgress:false}),service.get({...month,anchor:'29.09.2026'},false,{includeProgress:false})]);
 assert.deepEqual(frozenA.dashboard,initial.dashboard);assert.deepEqual(frozenB.reportOrders,initial.reportOrders);
 assert.equal(reads,afterBake);assert.equal(calcCalls,afterCalculating,'ready month must not invoke calculation engine');
 const restored=new DashboardService(db,async()=>settings,source,{engine,clock:()=>now,progress:async()=>({carriers:{},wholesaleProgress:{},errors:[]})});
 const restarted=await restored.get(month,false,{includeProgress:false});assert.deepEqual(restarted.dashboard,initial.dashboard);
 let releaseProgress;const progressHeld=new Promise(resolve=>releaseProgress=resolve);
 const cold=new DashboardService(db,async()=>settings,source,{clock:()=>now,progress:async()=>{await progressHeld;return {carriers:{date:'08.10.2026',stats:null,error:'offline'},wholesaleProgress:{},errors:['Отгрузки ИМ: offline']}}});
 let replyTimer;const immediate=await Promise.race([cold.get(month,false,{background:true}),new Promise((resolve,reject)=>{replyTimer=setTimeout(()=>{releaseProgress();reject(Error('Ready archive waited for live shipments'))},2000)})]).finally(()=>clearTimeout(replyTimer));assert.deepEqual(immediate.errors,[]);assert.deepEqual(immediate.dashboard,initial.dashboard);assert.equal(immediate.carriers.stats,null,'a ready month responds while first live progress is still pending');
 releaseProgress();await cold.drain();const liveFailure=await cold.get(month,false,{background:true});assert.deepEqual(liveFailure.errors,['Отгрузки ИМ: offline'],'the unchanged client must still display live shipment warnings');assert.deepEqual(liveFailure.shipmentErrors,['Отгрузки ИМ: offline']);cold.stop();
 const beforeForced=await service.archives.get(sourceIdentity(settings.config),'2026-09');
 const failed=await service.get(month,true,{includeProgress:false});assert.equal(failed.stale,true);assert.deepEqual(failed.dashboard,initial.dashboard);
 const preserved=await service.archives.get(sourceIdentity(settings.config),'2026-09');assert.equal(preserved.generation,beforeForced.generation);
 offline=false;extra=true;now+=61000;
 const corrected=await service.get(month,true,{includeProgress:false});assert(corrected.dashboard.main.month.data[0].score>initial.dashboard.main.month.data[0].score);
 assert.equal((await service.archives.get(sourceIdentity(settings.config),'2026-09')).settings.weights.multipliers.кофе,2,'forced corrections retain original archive weights');
 assert.equal(corrected.settings.weights.multipliers.кофе,9,'viewing a frozen month must not overwrite current admin settings');
 assert.equal(corrected.reportOrders.periods.month.main.total,3);
 const beforeAmbiguous=await service.archives.get(sourceIdentity(settings.config),'2026-09');ambiguous=true;
 const invalid=await service.get(month,true,{includeProgress:false});assert.equal(invalid.stale,true);assert(invalid.errors.includes('Неоднозначный столбец ID'));
 assert.equal((await service.archives.get(sourceIdentity(settings.config),'2026-09')).generation,beforeAmbiguous.generation,'incomplete report counters cannot replace a valid archive');ambiguous=false;
 const countBeforeSettingsRebuild=calcCalls;await service.rebuildArchives();assert.equal(calcCalls,countBeforeSettingsRebuild,'settings rebuild never recalculates frozen months');
 const relocated={...settings,config:{...settings.config,sheetUrl:IM+'#gid=123'}};settings=relocated;
 const moved=await service.get(month,false,{includeProgress:false});assert.deepEqual(moved.dashboard,corrected.dashboard,'URL fragment does not discard frozen history');
 assert.equal((await db.query('SELECT count(*)::int AS total FROM month_archives')).rows[0].total,1);
 // A report already stored before the upgrade retains its original weights.
 const other='2026-08',oldInput={live:false,anchor:'15.08.2026',type:'month'},oldSettings={...initial.settings,weights:{...initial.settings.weights,multipliers:{кофе:3}}};
 const old=await calculate(oldSettings,requestSelection(oldInput),source,{includeShipments:false});delete old.daily;
 Object.assign(old,{settings:oldSettings,version:'old-server',updatedAt:now,selection:oldInput,etag:'old-result'});
 await db.query('INSERT INTO period_results(key,version,result) VALUES($1,$2,$3)',['legacy','old-server',JSON.stringify(old)]);
 settings={...initial.settings,weights:{...initial.settings.weights,multipliers:{кофе:10}}};
 offline=true;
 const failedImport=await service.get(oldInput,false,{includeProgress:false});
 assert.equal(failedImport.stale,true);assert(failedImport.errors.length>0);assert.deepEqual(failedImport.dashboard,old.dashboard,'an unavailable source cannot hide a previously successful month with older weights');
 assert.equal(failedImport.settings.weights.multipliers.кофе,10);assert.equal(await service.archives.get(sourceIdentity(settings.config),other),undefined,'a failed import must not publish an archive without verified sources');
 offline=false;
 const imported=await service.get(oldInput,false,{includeProgress:false});assert.deepEqual(imported.dashboard,old.dashboard);assert.equal((await service.archives.get(sourceIdentity(settings.config),other)).settings.weights.multipliers.кофе,3);
 assert(await new MonthArchives(db).get(sourceIdentity(settings.config),other));
 const liveSeed={...old,version:'previous-live-month',settings:oldSettings,selection:{live:true,type:'today',anchor:'31.07.2026'}};
 await db.query('INSERT INTO period_results(key,version,result) VALUES($1,$2,$3)',['legacy-live','previous-live-month',JSON.stringify(liveSeed)]);
 await service.get({live:false,anchor:'15.07.2026',type:'month'},false,{includeProgress:false});
 assert.equal((await service.archives.get(sourceIdentity(settings.config),'2026-07')).settings.weights.multipliers.кофе,3,'closing a month reuses weights from its last successful live calculation');
}finally{service.stop();await service.drain();await pg.close()}
console.log('PASS: frozen month parity, exact order union, no source/calculation on reuse, restart, forced correction, frozen weights and old archive import');
