import {createHash} from 'node:crypto';
import {calculate,requestSelection,REPORT_ORDERS_VERSION,mainDates,shipments} from './engine.mjs';
import {CalculationCache} from './calculation-cache.mjs';
import {Jobs} from './jobs.mjs';
import {migrate} from '../repositories/migrations.mjs';
const CALCULATION_VERSION='server-snapshots-v4';
export const revision=settings=>createHash('sha256').update(CALCULATION_VERSION).update(JSON.stringify(settings)).digest('hex');
export class DashboardService {
 constructor(db,readSettings,reader,{engine=calculate,progress=shipments,clock=Date.now}={}) {
  this.db=db;this.readSettings=readSettings;this.reader=reader;this.engine=engine;this.progress=progress;this.now=clock;
  this.jobs=new Jobs();this.progressJobs=new Jobs();this.cache=new CalculationCache();this.progressCache=new Map();this.running=false;this.lastStatus={};
 }
 async initialize() {
  await migrate(this.db,'daily-cache-v1',`CREATE TABLE IF NOT EXISTS calculation_versions(version text PRIMARY KEY,settings jsonb NOT NULL,created_at timestamptz DEFAULT now());
   CREATE TABLE IF NOT EXISTS daily_totals(source text NOT NULL,version text NOT NULL,section text NOT NULL,day text NOT NULL,data jsonb NOT NULL,updated_at timestamptz DEFAULT now(),PRIMARY KEY(source,version,section,day));
   ALTER TABLE daily_totals ADD COLUMN IF NOT EXISTS fingerprint text;
   CREATE TABLE IF NOT EXISTS period_results(key text PRIMARY KEY,version text NOT NULL,result jsonb NOT NULL,updated_at timestamptz DEFAULT now());
   CREATE TABLE IF NOT EXISTS sync_log(id bigserial PRIMARY KEY,started_at timestamptz DEFAULT now(),selection jsonb NOT NULL,errors jsonb NOT NULL);
   CREATE INDEX IF NOT EXISTS sync_log_started ON sync_log(started_at);`);
 }
 async get(input={},force=false) {
  const selection=requestSelection(input),settings=await this.readSettings(),version=revision(settings);
  const key=JSON.stringify([version,selection.live?'live:'+moscowDay():input.anchor,selection.live?'all':selection.type]);
  const [period,progress]=await Promise.all([
   this.jobs.run(key,force,()=>this.build(key,version,settings,selection,force)),
   this.getProgress(settings,version,force)
  ]);
  const errors=[...new Set([...period.errors,...progress.errors])];
  const result={...period,carriers:progress.carriers,wholesaleProgress:progress.wholesaleProgress,errors};
  result.etag=revision({period:period.etag,carriers:result.carriers,wholesaleProgress:result.wholesaleProgress,errors});
  return result;
 }
 getProgress(settings,version,force) {
  const key=version+':'+moscowDay();
  return this.progressJobs.run(key,force,async()=>{
   const cached=this.progressCache.get(key);
   if(!force&&cached&&this.now()-cached.at<15000)return cached.result;
   const result=await this.progress(settings,(...args)=>this.reader(...args,{force}),{cache:this.cache});
   this.progressCache.clear();this.progressCache.set(key,{at:this.now(),result});return result;
  });
 }
 async build(key,version,settings,selection,force) {
  const cached=(await this.db.query('SELECT result,updated_at FROM period_results WHERE key=$1',[key])).rows[0];
  const [,month,year]=moscowDay().split('.'),currentMonth=year+'-'+month;
  const historical=!selection.live&&selection.anchor.getFullYear()+'-'+String(selection.anchor.getMonth()+1).padStart(2,'0')<currentMonth;
  const age=cached?Date.now()-new Date(cached.updated_at):Infinity;
  if(!force&&cached&&cached.result.reportOrders?.version===REPORT_ORDERS_VERSION&&(historical||age<15000)&&!cached.result.errors.length)return {...cached.result,updatedAt:new Date(cached.updated_at).getTime()};
  const startedAt=Date.now();
  const preparedRows=settings.config.sheetUrl?(await this.db.query("SELECT day,data,fingerprint FROM daily_totals WHERE source=$1 AND version=$2 AND section='main' AND day=ANY($3::text[])",[settings.config.sheetUrl,version,mainDates(selection)])).rows:[];
  const result=await this.engine(settings,selection,(...args)=>this.reader(...args,{force}),{includeShipments:false,cache:this.cache,preparedDaily:new Map(preparedRows.map(row=>[row.day,row]))});
  result.settings=settings;result.updatedAt=Date.now();result.version=version;
  result.selection={live:selection.live,type:selection.type,anchor:inputDate(selection.anchor)};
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
  this.lastStatus={startedAt,finishedAt:Date.now(),durationMs:Date.now()-startedAt,errors:result.errors,version,cache:result.calculationMetrics?.cache||this.cache.stats(),calculation:result.calculationMetrics};
  if(result.errors.length){
   // A server-version upgrade must not hide the last successful archive.
   // Reuse only identical settings and selection; changed weights never mix.
   const fallback=cached||(await this.db.query(`SELECT result,updated_at FROM period_results
    WHERE result->'settings'=$1::jsonb AND result->'selection'=$2::jsonb ORDER BY updated_at DESC LIMIT 1`,[JSON.stringify(settings),JSON.stringify(result.selection)])).rows[0];
   if(fallback)return {...fallback.result,errors:result.errors,stale:true};
  }
  return result;
 }
 start() {
  const tick=async()=>{if(this.running)return;this.running=true;try{const settings=await this.readSettings();if(settings.config.sheetUrl||settings.config.wholesaleSheetUrl)await this.get({live:true});}catch(error){this.lastStatus={finishedAt:Date.now(),errors:[error.message]};console.error('Синхронизация:',error.message);}finally{this.running=false;}};
  const schedule=()=>{if(!this.running)this.tickPromise=tick();};
  this.timer=setInterval(schedule,15000).unref();schedule();
  this.cleanupTimer=setInterval(()=>this.db.query("DELETE FROM sync_log WHERE started_at<now()-interval '30 days'").catch(console.error),3600000).unref();
 }
 stop(){this.stopping=true;clearInterval(this.timer);clearInterval(this.cleanupTimer);clearTimeout(this.rebuildTimer);}
 async drain(){await Promise.all([this.tickPromise,this.rebuildPromise]);await Promise.all([this.jobs.drain(),this.progressJobs.drain()]);}
 requestRebuild(){if(this.stopping)return;clearTimeout(this.rebuildTimer);this.rebuildTimer=setTimeout(()=>{this.rebuildPromise=this.rebuildArchives().catch(error=>{this.lastStatus.errors=[error.message];});},500).unref();}
 async rebuildArchives(){if(this.rebuilding){this.rebuildAgain=true;return;}this.rebuilding=true;try{const rows=(await this.db.query("SELECT DISTINCT result->'selection' AS selection FROM period_results WHERE result->'selection'->>'live'='false'")).rows;for(const {selection} of rows)await this.get(selection);}finally{this.rebuilding=false;if(this.rebuildAgain){this.rebuildAgain=false;this.requestRebuild();}}}
}
function inputDate(date){const parts=moscowDay().split('.');if(!date)return parts.join('.');return `${String(date.getDate()).padStart(2,'0')}.${String(date.getMonth()+1).padStart(2,'0')}.${date.getFullYear()}`;}
function moscowDay(){const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));return p.day+'.'+p.month+'.'+p.year;}
