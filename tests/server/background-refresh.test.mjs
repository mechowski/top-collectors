import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {DashboardService,revision} from '../../server/services/service.mjs';
import {calculate} from '../../server/services/engine.mjs';

const turn=()=>new Promise(resolve=>setImmediate(resolve));
async function deadline(promise,message) {
 let timer;
 try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(message)),3000);})]);}
 finally{clearTimeout(timer);}
}
const gates=[];
function heldWork() {
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const gate={entered:entered.promise,release:release.resolve,async hold(){entered.resolve();await release.promise;}};
 gates.push(gate);return gate;
}

const pg=new PGlite();let rebuildGate,rebuildQueries=0;
const db={
 async query(sql,args){
  if(sql.startsWith('SELECT DISTINCT')&&rebuildGate){rebuildQueries++;await rebuildGate.hold();}
  return !args&&sql.split(';').filter(s=>s.trim()).length>1?(await pg.exec(sql)).at(-1):pg.query(sql,args);
 },
 async connect(){return {...this,release(){}};}
};
const settings={config:{sheetUrl:'im',nameCol:'0',statusCol:'1',grindCol:'2'},weights:{}};
const input={live:false,anchor:'05.10.2026',type:'today'};
const background={background:true,includeProgress:false};
const noProgress={includeProgress:false};
let now=Date.parse('2026-10-08T09:00:00Z'),count=1,offline=false,calculations=0;
const engineGates=[],sourceCalls=[];
const reader=async(...args)=>{
 sourceCalls.push({force:Boolean(args[4]?.force),count});
 if(offline)throw Object.assign(Error('source offline'),{status:502});
 return {body:'ФИО Сборщика,Статус,Помол,Код\n'+Array.from({length:count},(_,i)=>`Анна,Собран,,A${i}`).join('\n')};
};
const engine=async(...args)=>{
 calculations++;const gate=engineGates.shift();if(gate)await gate.hold();
 return calculate(...args);
};
const service=new DashboardService(db,async()=>settings,reader,{clock:()=>now,engine});
let progressService;
async function cacheAge(age=0){await db.query('UPDATE period_results SET updated_at=$1',[new Date(now-age)]);}
const score=result=>result.dashboard.main.today.data[0].score;

try {
 await service.initialize();
 assert.equal(score(await service.get(input,false,noProgress)),1);
 assert.equal(calculations,1);

 count=2;await cacheAge(60000);
 const refresh=heldWork();engineGates.push(refresh);
 assert.equal(score(await deadline(service.get(input,false,background),'background cached read waited for fresh calculation')),1);
 await deadline(refresh.entered,'background refresh was not scheduled');
 const repeated=await deadline(Promise.all(Array.from({length:4},()=>service.get(input,false,background))),'parallel cached reads joined the held calculation');
 assert(repeated.every(result=>score(result)===1));
 assert.equal(calculations,2,'parallel background requests schedule exactly one calculation');
 assert.equal(service.background.size,1);
 refresh.release();await service.drain();await cacheAge();
 assert.equal(score(await service.get(input,false,noProgress)),2,'subsequent direct read sees published fresh data');
 assert.equal(calculations,2,'fresh cache does not calculate again');

 const storedBeforeFailure=(await db.query('SELECT result FROM period_results')).rows[0].result;
 offline=true;await cacheAge(60000);
 const failedRefresh=heldWork();engineGates.push(failedRefresh);
 assert.equal(score(await service.get(input,false,background)),2);
 await deadline(failedRefresh.entered,'failed source refresh was not scheduled');
 failedRefresh.release();await service.drain();
 assert.deepEqual((await db.query('SELECT result FROM period_results')).rows[0].result,storedBeforeFailure,'failed background refresh preserves the previous successful persisted result');
 assert(service.lastStatus.errors.length>0);
 const failureStillVisible=await service.get(input,false,background);
 assert.equal(score(failureStillVisible),2);assert.equal(failureStillVisible.stale,true);assert(failureStillVisible.errors.length>0,'cached dashboard responses must retain the failed refresh warning');
 await service.drain();
 const fallback=await service.get(input,true,noProgress);
 assert.equal(score(fallback),2);assert.equal(fallback.stale,true);assert(fallback.errors.length>0);
 offline=false;

 count=2;await cacheAge(60000);
 const ordinary=heldWork(),forced=heldWork();engineGates.push(ordinary,forced);
 const beforeForce=calculations;
 await service.get(input,false,background);await deadline(ordinary.entered,'ordinary background calculation did not start');
 let forceResolved=false;
 const forceRequest=service.get(input,true,noProgress).then(result=>{forceResolved=true;return result;});
 await turn();assert.equal(forceResolved,false);assert.equal(calculations,beforeForce+1);
 ordinary.release();await deadline(forced.entered,'forced request did not run a follow-up calculation');
 assert.equal(forceResolved,false,'forced request waits for its own calculation');
 count=3;forced.release();
 assert.equal(score(await deadline(forceRequest,'forced follow-up did not complete')),3);
 await service.drain();
 assert.equal(calculations,beforeForce+2,'force after background work performs a separate calculation');
 assert.equal(sourceCalls.at(-1).force,true,'follow-up source read receives force=true');
 const recovered=await service.get(input,false,background);assert.deepEqual(recovered.errors,[]);assert.equal(recovered.stale,undefined,'a successful refresh clears the warning');
 for(let i=0;i<70;i++)service.rememberPeriodFailure('bounded-failure:'+i,['failure']);
 assert.equal(service.periodFailures.size,64,'failure metadata has a bounded entry count');

 let progressCalls=0,ready=0;
 const progressGates=[];
 const progress=async(_settings,source)=>{
  progressCalls++;const gate=progressGates.shift();if(gate)await gate.hold();
  await source('im','08.10.2026','',2026);
  return {carriers:{date:'08.10.2026',stats:[],error:''},wholesaleProgress:{date:'08.10.2026',stats:{total:2,assembled:ready,percent:ready*50},error:''},errors:[]};
 };
 progressService=new DashboardService(db,async()=>settings,reader,{clock:()=>now,progress});
 const version=revision(settings),assembled=result=>result.wholesaleProgress.stats.assembled;
 assert.equal(assembled(await progressService.getProgress(settings,version,false)),0);
 now+=59999;assert.equal(assembled(await progressService.getProgress(settings,version,false)),0);
 assert.equal(progressCalls,1,'shipment cache stays fresh for a full minute');
 now++;
 const progressRefresh=heldWork(),progressForce=heldWork();progressGates.push(progressRefresh,progressForce);
 assert.equal(assembled(await progressService.getProgress(settings,version,false,{background:true})),0);
 await deadline(progressRefresh.entered,'shipment background refresh did not start');
 const cachedProgress=await deadline(Promise.all(Array.from({length:3},()=>progressService.getProgress(settings,version,false,{background:true}))),'shipment cached reads joined the held refresh');
 assert(cachedProgress.every(result=>assembled(result)===0));assert.equal(progressCalls,2);
 let progressForceResolved=false;
 const forcedProgress=progressService.getProgress(settings,version,true).then(result=>{progressForceResolved=true;return result;});
 await turn();assert.equal(progressForceResolved,false);assert.equal(progressCalls,2);
 ready=1;progressRefresh.release();await deadline(progressForce.entered,'forced shipment follow-up did not start');
 assert.equal(progressForceResolved,false);
 ready=2;progressForce.release();
 assert.equal(assembled(await deadline(forcedProgress,'forced shipment follow-up did not finish')),2);
 await progressService.drain();
 assert.equal(progressCalls,3);assert.equal(sourceCalls.at(-1).force,true);
 assert.equal(assembled(await progressService.getProgress(settings,version,false)),2);
 assert.equal(progressCalls,3);

 // Advance only the debounce timer. The database query remains explicitly held.
 await cacheAge();rebuildGate=heldWork();
 mock.timers.enable({apis:['setTimeout']});
 service.requestRebuild();mock.timers.tick(500);await rebuildGate.entered;
 const active=service.rebuildPromise;
 service.requestRebuild();mock.timers.tick(500);await Promise.resolve();
 assert.equal(service.rebuildPromise,active,'repeated settings updates keep the actual active rebuild tracked');
 service.requestRebuild();service.stop();mock.timers.reset();
 let drained=false;const drain=service.drain().then(()=>{drained=true;});
 await turn();assert.equal(drained,false,'shutdown waits for the active rebuild database query');
 rebuildGate.release();await deadline(drain,'shutdown failed to drain the active rebuild');
 assert.equal(service.rebuilding,false);assert.equal(rebuildQueries,1);

 const failedRebuild=new DashboardService({async query(){throw Error('temporary database failure');}},async()=>settings,reader);
 await assert.rejects(failedRebuild.rebuildArchives(),/temporary database failure/);
 failedRebuild.stop();await deadline(failedRebuild.drain(),'a previously failed rebuild must not abort shutdown');
}finally{
 mock.timers.reset();for(const gate of gates)gate.release();
 service.stop();progressService?.stop();await Promise.all([service.drain(),progressService?.drain()]);
 await pg.close();
}
console.log('PASS: immediate cached responses during refresh, one background job, safe failure fallback, 60-second shipments, forced follow-ups and rebuild shutdown');
