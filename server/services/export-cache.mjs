import {readFileSync} from 'node:fs';
import {migrate} from '../repositories/migrations.mjs';
import {fingerprint} from './calculation-cache.mjs';
import {Jobs} from './jobs.mjs';
import {REPORT_ORDERS_VERSION} from './engine.mjs';

// A deploy that changes workbook formatting cannot reuse an older file.
const formatVersion=fingerprint(['engine.mjs','../../public/js/export.js','../../public/js/date-utils.js','../../public/js/calculations.js'].map(path=>readFileSync(new URL(path,import.meta.url),'utf8')));
const categories=['summary','main','wholesale','fbs'];
const stable=value=>JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))):item);
const dateKey=date=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
function effectivePeriod(selection) {
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(part=>[part.type,part.value]));
  const today=new Date(Number(parts.year),Number(parts.month)-1,Number(parts.day));
  const anchor=new Date(selection.live||!selection.anchor?today:selection.anchor);
  const currentMonth=anchor.getFullYear()===today.getFullYear()&&anchor.getMonth()===today.getMonth();
  if(selection.type==='month')anchor.setDate(1);
  if(selection.type==='week')anchor.setDate(anchor.getDate()-(anchor.getDay()+6)%7);
  return {type:selection.type,anchor:dateKey(anchor),...(selection.type==='month'&&currentMonth?{end:dateKey(today)}:{})};
}
function workbookInputs(result,selection,scope,category) {
  if(!['all','selected'].includes(scope)||!categories.includes(category))throw Object.assign(Error('Неверный отчёт'),{status:400});
  const chosen=scope==='all'?categories:[category];
  const report=result.reportOrders?.version===REPORT_ORDERS_VERSION?result.reportOrders.periods?.[selection.type]:undefined;
  const reportKeys=[...new Set(chosen.flatMap(key=>key==='summary'?['main','wholesale','summary']:key==='fbs'?[]:[key]))];
  return {
    key:fingerprint(stable({formatVersion,period:effectivePeriod(selection),categories:chosen,
      dashboard:Object.fromEntries(chosen.map(key=>[key,key==='summary'?result.dashboard.summary?.[selection.type]||[]:result.dashboard[key]?.[selection.type]?.data||[]])),
      report:Object.fromEntries(reportKeys.map(key=>[key,report?.[key]??null])),
      ...(reportKeys.length?{reportNames:report?.names||{}}:{}),
      updated:new Date(result.updatedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}),errors:result.errors||[]})),
    cacheable:!result.stale&&!(result.errors||[]).some(Boolean)&&reportKeys.every(key=>report?.[key]&&!(report[key].warnings||[]).length)
  };
}

// Both the in-process LRU and PostgreSQL copy have independent size limits.
// Cache failures never prevent downloading a successfully generated workbook.
export class ExportCache {
  constructor(db,generate,{bytes=64*1024*1024,ttlMs=24*60*60*1000,maxEntries=64,clock=Date.now}={}) {
    for(const [name,value] of Object.entries({bytes,ttlMs,maxEntries}))if(!Number.isSafeInteger(value)||value<0)throw new RangeError(`ExportCache ${name} must be a nonnegative safe integer`);
    if(typeof generate!=='function')throw new TypeError('ExportCache requires a workbook generator');
    this.db=db;this.generate=generate;this.budget=bytes;this.ttlMs=ttlMs;this.maxEntries=maxEntries;this.clock=clock;
    this.memory=new Map();this.memoryBytes=0;this.jobs=new Jobs();this.storageTail=Promise.resolve();
    this.metrics={memoryHits:0,durableHits:0,builds:0,bypasses:0,oversized:0,cacheErrors:0};
  }
  async initialize({cleanup=true}={}) {
    await migrate(this.db,'export-cache-v1',`CREATE TABLE IF NOT EXISTS export_files(
      key text PRIMARY KEY,body bytea NOT NULL,size_bytes integer NOT NULL CHECK(size_bytes>=0),
      expires_at timestamptz NOT NULL,last_used_at timestamptz NOT NULL);
      CREATE INDEX IF NOT EXISTS export_files_expires ON export_files(expires_at);`);
    if(cleanup)await this.cleanup();
  }
  remember(key,body,expiresAt) {
    if(this.memory.has(key)){this.memoryBytes-=this.memory.get(key).body.length;this.memory.delete(key);}
    if(body.length>this.budget||!this.maxEntries||!this.budget||!this.ttlMs)return;
    while(this.memory.size&&(this.memoryBytes+body.length>this.budget||this.memory.size>=this.maxEntries)){
      const oldest=this.memory.keys().next().value;this.memoryBytes-=this.memory.get(oldest).body.length;this.memory.delete(oldest);
    }
    this.memory.set(key,{body,expiresAt});this.memoryBytes+=body.length;
  }
  serialized(work) {
    const next=this.storageTail.catch(()=>{}).then(work);this.storageTail=next;return next;
  }
  async trim() {
    const now=new Date(this.clock());
    await this.db.query('DELETE FROM export_files WHERE expires_at<=$1',[now]);
    await this.db.query(`WITH ordered AS (
      SELECT key,row_number() OVER(ORDER BY last_used_at DESC,key) AS position,
      sum(size_bytes) OVER(ORDER BY last_used_at DESC,key ROWS UNBOUNDED PRECEDING) AS running_bytes
      FROM export_files)
      DELETE FROM export_files USING ordered WHERE export_files.key=ordered.key
      AND (ordered.position>$1 OR ordered.running_bytes>$2)`,[this.maxEntries,this.budget]);
  }
  async get(result,selection,scope='selected',category='summary') {
    const {key,cacheable}=workbookInputs(result,selection,scope,category);
    if(!cacheable||!this.budget||!this.ttlMs||!this.maxEntries){this.metrics.bypasses++;this.metrics.builds++;return Buffer.from(await this.generate(result,selection,scope,category));}
    return this.jobs.run(key,false,async()=>{
      const now=this.clock(),cached=this.memory.get(key);
      if(cached&&cached.expiresAt>now){this.metrics.memoryHits++;this.memory.delete(key);this.memory.set(key,cached);return cached.body;}
      if(cached){this.memoryBytes-=cached.body.length;this.memory.delete(key);}
      try {
        const row=(await this.db.query('SELECT body,expires_at FROM export_files WHERE key=$1 AND expires_at>$2',[key,new Date(now)])).rows[0];
        if(row){
          const body=Buffer.from(row.body);this.metrics.durableHits++;this.remember(key,body,new Date(row.expires_at).getTime());
          try{await this.db.query('UPDATE export_files SET last_used_at=$2 WHERE key=$1',[key,new Date(now)]);}catch{this.metrics.cacheErrors++;}
          return body;
        }
      }catch{this.metrics.cacheErrors++;}
      this.metrics.builds++;const body=Buffer.from(await this.generate(result,selection,scope,category));
      if(body.length>this.budget){this.metrics.oversized++;return body;}
      const expiresAt=this.clock()+this.ttlMs;
      try {
        await this.serialized(async()=>{
          await this.db.query(`INSERT INTO export_files(key,body,size_bytes,expires_at,last_used_at) VALUES($1,$2,$3,$4,$5)
            ON CONFLICT(key) DO UPDATE SET body=excluded.body,size_bytes=excluded.size_bytes,
            expires_at=excluded.expires_at,last_used_at=excluded.last_used_at`,[key,body,body.length,new Date(expiresAt),new Date(this.clock())]);
          await this.trim();
        });
        this.remember(key,body,expiresAt);
      }catch{this.metrics.cacheErrors++;}
      return body;
    });
  }
  cleanup() {
    const now=this.clock();
    for(const [key,entry] of this.memory)if(entry.expiresAt<=now){this.memoryBytes-=entry.body.length;this.memory.delete(key);}
    return this.serialized(()=>this.trim());
  }
  async drain(){await this.jobs.drain();await this.storageTail.catch(()=>{});}
  stats(){return {...this.metrics,memoryBytes:this.memoryBytes,memoryEntries:this.memory.size,budgetBytes:this.budget,maxEntries:this.maxEntries,ttlMs:this.ttlMs,pending:this.jobs.pending.size};}
}
