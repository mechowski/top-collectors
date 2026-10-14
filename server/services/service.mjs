import {createHash} from 'node:crypto';
import {calculate,requestSelection,REPORT_ORDERS_VERSION,mainDates,shipments} from './engine.mjs';
import {CalculationCache} from './calculation-cache.mjs';
import {Jobs} from './jobs.mjs';
import {migrate} from '../repositories/migrations.mjs';
import {MonthArchives,sourceIdentity} from '../repositories/month-archives.mjs';

const CALCULATION_VERSION='server-snapshots-v7-export-waybill-warnings';
export const revision=settings=>createHash('sha256').update(CALCULATION_VERSION).update(JSON.stringify(settings)).digest('hex');
const snapshotKey=(url,sheet,query='',year)=>JSON.stringify([url,sheet,query,year]);

export class DashboardService {
 constructor(db,readSettings,reader,{engine=calculate,progress=shipments,clock=Date.now,cacheBytes=64*1024*1024,refreshMs=60000,archives=new MonthArchives(db)}={}) {
  this.db=db;this.readSettings=readSettings;this.reader=reader;this.engine=engine;this.progress=progress;this.now=clock;this.refreshMs=refreshMs;this.archives=archives;
  if(!Number.isSafeInteger(refreshMs)||refreshMs<1000)throw new RangeError('refreshMs must be at least 1000');
  this.jobs=new Jobs();this.progressJobs=new Jobs();this.archiveJobs=new Jobs();this.background=new Map();
  this.cache=new CalculationCache(cacheBytes);this.progressCache=new Map();this.periodFailures=new Map();this.running=false;this.lastStatus={};
 }
 async initialize() {
  await migrate(this.db,'daily-cache-v1',`CREATE TABLE IF NOT EXISTS calculation_versions(version text PRIMARY KEY,settings jsonb NOT NULL,created_at timestamptz DEFAULT now());
   CREATE TABLE IF NOT EXISTS daily_totals(source text NOT NULL,version text NOT NULL,section text NOT NULL,day text NOT NULL,data jsonb NOT NULL,updated_at timestamptz DEFAULT now(),PRIMARY KEY(source,version,section,day));
   ALTER TABLE daily_totals ADD COLUMN IF NOT EXISTS fingerprint text;
   CREATE TABLE IF NOT EXISTS period_results(key text PRIMARY KEY,version text NOT NULL,result jsonb NOT NULL,updated_at timestamptz DEFAULT now());
   CREATE TABLE IF NOT EXISTS sync_log(id bigserial PRIMARY KEY,started_at timestamptz DEFAULT now(),selection jsonb NOT NULL,errors jsonb NOT NULL);
   CREATE INDEX IF NOT EXISTS sync_log_started ON sync_log(started_at);`);
  await this.archives.initialize();
  await migrate(this.db,'month-seed-index-v1',`CREATE INDEX IF NOT EXISTS period_results_closed_month
   ON period_results ((right(result->'selection'->>'anchor',7)),updated_at DESC)
   WHERE (result->'selection'->>'live'='false' AND result->'selection'->>'type'='month') OR result->'selection'->>'live'='true';`);
 }
 async get(input={},force=false,{background=false,includeProgress=true}={}) {
  const selection=requestSelection(input),settings=await this.readSettings();
  const progressTask=includeProgress?this.getProgress(settings,revision(settings),force,{background}).then(value=>({value}),error=>({error})):null;
  let period;const version=revision(settings);
  if(this.closedMonth(selection)&&(settings.config.sheetUrl||settings.config.wholesaleSheetUrl)) {
   const source=sourceIdentity(settings.config),month=monthKey(selection.anchor),key=source+':'+month;
   const saved=background&&!force?await this.archives.get(source,month,{includeSnapshots:false}):undefined;
   const archive=saved||await this.archiveJobs.run(key,force,()=>this.prepareArchive(source,month,settings,force));
   if(archive)period={...archive.result,settings,archived:{month,frozen:true,version:archive.version},selection:{live:false,type:'month',anchor:inputDate(selection.anchor)}};
  }
  if(!period) {
   const key=JSON.stringify([version,selection.live?'live:'+moscowDay(this.now()):input.anchor,selection.live?'all':selection.type]);
   if(background&&!force) {
    const cached=(await this.db.query('SELECT result,updated_at FROM period_results WHERE key=$1',[key])).rows[0];
    if(this.usable(cached)) {
     period={...cached.result,updatedAt:new Date(cached.updated_at).getTime()};
     const historical=!selection.live&&monthKey(selection.anchor)<moscowMonth(this.now());
     if(!historical&&this.now()-new Date(cached.updated_at)>=this.refreshMs)this.schedule('period:'+key,()=>this.jobs.run(key,false,()=>this.build(key,version,settings,selection,false)).catch(error=>{this.rememberPeriodFailure(key,[error.message]);throw error;}));
    }
   }
   if(!period)period=await this.jobs.run(key,force,()=>this.build(key,version,settings,selection,force));
   const failure=this.periodFailures.get(key);
   if(failure)period={...period,errors:[...new Set([...period.errors,...failure])],stale:true};
  }
  if(!includeProgress)return period;
  let progress;
  if(period.archived&&background&&!force&&!this.progressCache.has(version+':'+moscowDay(this.now()))) {
   // A ready month must not wait for the first live Google read after restart.
   progress={carriers:{date:moscowDay(this.now()),stats:null,error:'Обновление отгрузок…',source:settings.config.sheetUrl||''},wholesaleProgress:{date:moscowDay(this.now()),stats:null,error:'Обновление отгрузок…'},errors:[]};
  }else{const completed=await progressTask;if(completed.error)throw completed.error;progress=completed.value;}
  const errors=[...new Set([...period.errors,...progress.errors])];
  const result={...period,carriers:progress.carriers,wholesaleProgress:progress.wholesaleProgress,shipmentErrors:progress.errors,errors};
  result.etag=revision({period:period.etag,settingsVersion:version,carriers:result.carriers,wholesaleProgress:result.wholesaleProgress,shipmentErrors:result.shipmentErrors,errors});
  return result;
 }
 closedMonth(selection) {return !selection.live&&selection.type==='month'&&monthKey(selection.anchor)<moscowMonth(this.now());}
 async prepareArchive(source,month,settings,force=false) {
  const existing=await this.archives.get(source,month,{includeSnapshots:force});
  if(existing&&!force)return existing;
  // Prefer the settings attached to a previously successful monthly result.
  let seed;
  if(!existing) {
   const candidates=(await this.db.query(`SELECT result FROM period_results
    WHERE right(result->'selection'->>'anchor',7)=$1
      AND ((result->'selection'->>'live'='false' AND result->'selection'->>'type'='month') OR result->'selection'->>'live'='true')
      ORDER BY updated_at DESC`,[month.slice(5)+'.'+month.slice(0,4)])).rows;
   seed=candidates.find(({result})=>!result.errors?.length&&result.settings&&sourceIdentity(result.settings.config)===source)?.result;
  }
  const frozenSettings=existing?.settings||seed?.settings||settings;
  const fallback=existing||(seed?{settings:frozenSettings,version:seed.version||revision(frozenSettings),result:seed}:undefined);
  const [year,number]=month.split('-').map(Number),anchor=new Date(year,number-1,1),selection={live:false,type:'month',anchor};
  const captures=new Map(),pending=new Map();
  const reader=(url,sheet,query='',requestedYear)=>{
   const key=snapshotKey(url,sheet,query,requestedYear);
   if(pending.has(key))return pending.get(key);
   const promise=Promise.resolve().then(()=>this.reader(url,sheet,query,requestedYear,{force})).then(value=>{
    captures.set(key,{key,value:{body:value.body,status:value.status||200,...(value.stale?{stale:true}:{})}});return value;
   },error=>{captures.set(key,{key,error:{message:error.message,status:error.status||502}});throw error;});
   pending.set(key,promise);return promise;
  };
  const result=await this.engine(frozenSettings,selection,reader,{includeShipments:false,cache:this.cache});
  const orderWarnings=[...new Set(Object.values(result.reportOrders?.periods?.month||{}).flatMap(section=>section.warnings||[]))];
  const errors=[...new Set([...result.errors,...orderWarnings])];
  if(errors.length) {
   this.lastStatus={...this.lastStatus,archiveErrors:errors};
   if(fallback)return {...fallback,result:{...fallback.result,errors,stale:true}};
   return null;
  }
  const incomplete=[...captures.values()].some(entry=>entry.value?.stale||(entry.error&&![400,404].includes(entry.error.status)));
  if(incomplete) {
   this.lastStatus={...this.lastStatus,archiveErrors:['Не удалось сохранить все исходные листы архива; повторим позже']};
   if(fallback)return {...fallback,result:{...fallback.result,errors:this.lastStatus.archiveErrors,stale:true}};
   return null;
  }
  // The published report and retained sources must describe one generation.
  const period={...result};
  delete period.daily;
  period.settings=frozenSettings;period.version=existing?.version||seed?.version||revision(frozenSettings);
  period.updatedAt=this.now();
  period.selection={live:false,type:'month',anchor:inputDate(anchor)};
  period.etag=revision({dashboard:period.dashboard,reportOrders:period.reportOrders,headers:period.headers,wholesaleHeaders:period.wholesaleHeaders,positions:period.positions,errors:period.errors,version:period.version});
  const archive=await this.archives.save(source,month,{settings:frozenSettings,version:period.version,result:period,snapshots:[...captures.values()]},{replace:force});
  this.lastStatus={...this.lastStatus,archiveErrors:[],archive:{month,...archive.stats}};
  return archive;
 }
 schedule(key,work) {
  if(this.stopping||this.background.has(key))return;
  const promise=new Promise(resolve=>setImmediate(resolve)).then(()=>this.stopping?undefined:work()).catch(error=>{
   this.lastStatus={...this.lastStatus,finishedAt:this.now(),errors:[error.message]};
  }).finally(()=>this.background.delete(key));
  this.background.set(key,promise);
 }
 getProgress(settings,version,force,{background=false}={}) {
  const key=version+':'+moscowDay(this.now());
  const saved=this.progressCache.get(key);
  if(!force&&saved&&(this.now()-saved.at<this.refreshMs||background)) {
   if(this.now()-saved.at>=this.refreshMs)this.schedule('progress:'+key,()=>this.getProgress(settings,version,false));
   return Promise.resolve(saved.result);
  }
  return this.progressJobs.run(key,force,async()=>{
   const cached=this.progressCache.get(key);
   if(!force&&cached&&(this.now()-cached.at<this.refreshMs||background)) {
    if(this.now()-cached.at>=this.refreshMs)this.schedule('progress:'+key,()=>this.getProgress(settings,version,false));
    return cached.result;
   }
   const result=await this.progress(settings,(...args)=>this.reader(...args,{force}),{cache:this.cache});
   this.progressCache.clear();this.progressCache.set(key,{at:this.now(),result});return result;
  });
 }
 usable(cached){return cached&&cached.result.reportOrders?.version===REPORT_ORDERS_VERSION&&!cached.result.errors.length;}
 async getCarrierPending({carrier,offset='0'}={}) {
  const names={yandex:'Яндекс',integral:'integral',cdek:'СДЭК',pickup:'Самовывоз'};
  if(!Object.hasOwn(names,carrier))throw Object.assign(Error('Неизвестный перевозчик'),{status:400});
  if(!/^\d+$/.test(String(offset))||!Number.isSafeInteger(Number(offset)))throw Object.assign(Error('Неверная страница заказов'),{status:400});
  const settings=await this.readSettings(),progress=await this.getProgress(settings,revision(settings),false);
  const pending=progress.pendingCarriers,orders=pending?.orders?.[carrier]||[],start=Number(offset);
  const warnings=pending?.stale?['Показана последняя сохранённая копия: Google Таблица временно недоступна.']:[];
  return {date:progress.carriers.date,updatedAt:pending?.updatedAt??null,carrier:{id:carrier,name:names[carrier]},total:orders.length,offset:start,limit:50,
   orders:orders.slice(start,start+50).map(order=>({code:order.code,rowCount:order.rows.length,rows:order.rows.slice(0,100)})),
   error:progress.carriers.error||(!pending?'Список заказов временно недоступен.':''),warnings};
 }
 rememberPeriodFailure(key,errors){this.periodFailures.delete(key);if(errors.length)this.periodFailures.set(key,[...new Set(errors)]);while(this.periodFailures.size>64)this.periodFailures.delete(this.periodFailures.keys().next().value);}
 async build(key,version,settings,selection,force) {
  const cached=(await this.db.query('SELECT result,updated_at FROM period_results WHERE key=$1',[key])).rows[0];
  const age=cached?this.now()-new Date(cached.updated_at):Infinity;
  const usable=this.usable(cached);
  const historical=!selection.live&&monthKey(selection.anchor)<moscowMonth(this.now());
  if(!force&&usable&&(historical||age<this.refreshMs)) {
   return {...cached.result,updatedAt:new Date(cached.updated_at).getTime()};
  }
  const startedAt=this.now();
  const preparedRows=settings.config.sheetUrl?(await this.db.query("SELECT day,data,fingerprint FROM daily_totals WHERE source=$1 AND version=$2 AND section='main' AND day=ANY($3::text[])",[settings.config.sheetUrl,version,mainDates(selection)])).rows:[];
  const result=await this.engine(settings,selection,(...args)=>this.reader(...args,{force}),{includeShipments:false,cache:this.cache,preparedDaily:new Map(preparedRows.map(row=>[row.day,row]))});
  result.settings=settings;result.updatedAt=this.now();result.version=version;
  result.selection={live:selection.live,type:selection.type,anchor:inputDate(selection.anchor,this.now())};
  result.etag=revision({dashboard:result.dashboard,reportOrders:result.reportOrders,headers:result.headers,wholesaleHeaders:result.wholesaleHeaders,positions:result.positions,errors:result.errors,version});
  const client=await this.db.connect();
  try {
   await client.query('BEGIN');
   await client.query('INSERT INTO calculation_versions(version,settings) VALUES($1,$2) ON CONFLICT DO NOTHING',[version,settings]);
   if(!result.errors.length) {
    const rows=result.daily.map(row=>({source:row.section==='main'?settings.config.sheetUrl:settings.config.wholesaleSheetUrl,version,section:row.section,day:row.date,data:row.data,fingerprint:row.fingerprint||null}));
    if(rows.length)await client.query(`INSERT INTO daily_totals(source,version,section,day,data,fingerprint)
     SELECT source,version,section,day,data,fingerprint FROM jsonb_to_recordset($1::jsonb) AS x(source text,version text,section text,day text,data jsonb,fingerprint text)
     ON CONFLICT(source,version,section,day) DO UPDATE SET data=EXCLUDED.data,fingerprint=EXCLUDED.fingerprint,updated_at=now()
     WHERE daily_totals.data IS DISTINCT FROM EXCLUDED.data OR daily_totals.fingerprint IS DISTINCT FROM EXCLUDED.fingerprint`,[JSON.stringify(rows)]);
    delete result.daily;
    await client.query(`INSERT INTO period_results(key,version,result) VALUES($1,$2,$3)
     ON CONFLICT(key) DO UPDATE SET version=$2,result=CASE WHEN period_results.result->>'etag'=$4 THEN period_results.result ELSE $3::jsonb END,updated_at=now()`,[key,version,JSON.stringify(result),result.etag]);
   }
   await client.query('INSERT INTO sync_log(selection,errors) VALUES($1,$2)',[JSON.stringify(result.selection),JSON.stringify(result.errors)]);
   await client.query('COMMIT');
  } catch(error) {await client.query('ROLLBACK');throw error;} finally {client.release();}
  delete result.daily;
  this.rememberPeriodFailure(key,result.errors);
  this.lastStatus={...this.lastStatus,startedAt,finishedAt:this.now(),durationMs:this.now()-startedAt,errors:result.errors,version,cache:result.calculationMetrics?.cache||this.cache.stats(),calculation:result.calculationMetrics};
  if(result.errors.length){
   const fallback=cached||(await this.db.query(`SELECT result,updated_at FROM period_results
    WHERE result->'settings'=$1::jsonb AND result->'selection'=$2::jsonb ORDER BY updated_at DESC LIMIT 1`,[JSON.stringify(settings),JSON.stringify(result.selection)])).rows[0];
   if(fallback)return {...fallback.result,errors:result.errors,stale:true};
  }
  return result;
 }
 start() {
  const tick=async()=>{if(this.running)return;this.running=true;try{
   const settings=await this.readSettings();
   if(settings.config.sheetUrl||settings.config.wholesaleSheetUrl) {
    await this.get({live:true});
    const today=moscowDay(this.now()).split('.').map(Number),previous=new Date(today[2],today[1]-2,1),source=sourceIdentity(settings.config),month=monthKey(previous);
    const key=source+':'+month;
    if(this.archiveAttempt?.key!==key||this.now()>=this.archiveAttempt.nextAt) {
     // Missing old sheets must not turn the minute tick into a full-month retry.
     this.archiveAttempt={key,nextAt:this.now()+15*60000};
     this.schedule('close:'+key,()=>this.archiveJobs.run(key,false,()=>this.prepareArchive(source,month,settings)));
    }
   }
  }catch(error){this.lastStatus={...this.lastStatus,finishedAt:this.now(),errors:[error.message]};console.error('Синхронизация:',error.message);}finally{this.running=false;}};
  const schedule=()=>{if(!this.running)this.tickPromise=tick();};
  this.timer=setInterval(schedule,this.refreshMs).unref();schedule();
  this.cleanupTimer=setInterval(()=>this.db.query("DELETE FROM sync_log WHERE started_at<now()-interval '30 days'").catch(console.error),3600000).unref();
 }
 stop(){this.stopping=true;clearInterval(this.timer);clearInterval(this.cleanupTimer);clearTimeout(this.rebuildTimer);}
 async drain(){await Promise.allSettled([this.tickPromise,this.rebuildPromise]);while(this.background.size)await Promise.allSettled([...this.background.values()]);await Promise.all([this.jobs.drain(),this.progressJobs.drain(),this.archiveJobs.drain()]);}
 requestRebuild(){if(this.stopping)return;clearTimeout(this.rebuildTimer);this.rebuildTimer=setTimeout(()=>{this.rebuildArchives().catch(error=>{this.lastStatus.errors=[error.message];});},500).unref();}
 rebuildArchives(){
  if(this.rebuilding){this.rebuildAgain=true;return this.rebuildPromise;}this.rebuilding=true;
  this.rebuildPromise=(async()=>{try {
   const rows=(await this.db.query("SELECT DISTINCT result->'selection' AS selection FROM period_results WHERE result->'selection'->>'live'='false'")).rows;
   for(const {selection} of rows)if(!this.closedMonth(requestSelection(selection)))await this.get(selection);
  }finally{this.rebuilding=false;if(this.rebuildAgain){this.rebuildAgain=false;this.requestRebuild();}}})();
  return this.rebuildPromise;
 }
}

function monthKey(date){return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}`;}
function inputDate(date,now=Date.now()){if(!date)return moscowDay(now);return `${String(date.getDate()).padStart(2,'0')}.${String(date.getMonth()+1).padStart(2,'0')}.${date.getFullYear()}`;}
function moscowDay(now=Date.now()){const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now)).map(p=>[p.type,p.value]));return p.day+'.'+p.month+'.'+p.year;}
function moscowMonth(now){const [,month,year]=moscowDay(now).split('.');return year+'-'+month;}
