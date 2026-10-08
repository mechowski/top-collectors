import assert from 'node:assert/strict';
import {once} from 'node:events';
import {writeFile} from 'node:fs/promises';
import {cpus,availableParallelism} from 'node:os';
import {monitorEventLoopDelay,performance} from 'node:perf_hooks';
import {PGlite} from '@electric-sql/pglite';
import {createApp} from '../server/app.mjs';
import {initializeDatabase} from '../server/database.mjs';
import {CalculationCache} from '../server/services/calculation-cache.mjs';
import {calculate,mainDates,requestSelection,workbook} from '../server/services/engine.mjs';
import {EnginePool} from '../server/services/engine-pool.mjs';
import {DashboardService} from '../server/services/service.mjs';
import {ExportCache} from '../server/services/export-cache.mjs';

// An isolated, offline workload. Never reads DATABASE_URL or the portal's sheets.
const monthNames=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
const moscowParts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit'}).formatToParts(new Date()).map(part=>[part.type,part.value]));
const previousMonth=new Date(Number(moscowParts.year),Number(moscowParts.month)-2,15);
const dateName=date=>`${String(date.getDate()).padStart(2,'0')}.${String(date.getMonth()+1).padStart(2,'0')}.${date.getFullYear()}`;
const options={rows:2000,'waybill-rows':100,employees:100,cycles:5,parallel:4,workers:2,anchor:dateName(previousMonth)};
const numeric=new Set(['rows','waybill-rows','employees','cycles','parallel','workers']);
if(process.argv.includes('--help')){
  process.stdout.write('Usage: node scripts/benchmark-server.mjs [--rows 2000] [--waybill-rows 100] [--employees 100] [--cycles 5] [--parallel 4] [--workers 2] [--anchor DD.MM.YYYY] [--output /tmp/report.json]\n');
  process.exit(0);
}
for(let i=2;i<process.argv.length;i++){
  const key=process.argv[i].replace(/^--/,'');
  if(!Object.hasOwn(options,key)&&key!=='output')throw Error(`Unknown option: ${process.argv[i]}`);
  const value=process.argv[++i];
  if(value===undefined)throw Error(`Missing value for --${key}`);
  options[key]=numeric.has(key)?Number(value):value;
  if(numeric.has(key)&&(!Number.isInteger(options[key])||options[key]<1))throw Error(`--${key} must be a positive integer`);
}
if(options.workers>8||options.parallel>32)throw Error('Use at most 8 workers and 32 simultaneous benchmark requests');
const input={live:false,anchor:options.anchor,type:'month'},selection=requestSelection(input);
const dates=Array.from(mainDates(selection));
if(!dates.length)throw Error('Choose a month with workdays before today');
const settings={
  config:{sheetUrl:'https://docs.google.com/spreadsheets/d/benchmark-im/edit',wholesaleSheetUrl:'https://docs.google.com/spreadsheets/d/benchmark-way/edit',nameCol:'0',statusCol:'1',grindCol:'2',wholesaleNameCol:'0',wholesaleQtyCol:'1',fbsTypeCol:3},
  weights:{columnIndex:3,columnHeader:'Раздел',multipliers:{кофе:2,чай:1}}
};
const fixtureBodies=new Map();
let readerCalls=0,generatedBytes=0;
const mainRow=(date,i)=>{
  const assembled=i%5!==4,grind=i%3===0;
  const id=i%17===0?'':i%31===0?`SHARED-${Math.floor(i/2)}`:`${date}-${Math.floor(i/2)}`;
  return {name:`Сотрудник ${i%options.employees}`,assembled,grind,id,weight:i%2?1:2};
};
function fixture(url,name,year){
  const key=JSON.stringify([url,name,year]);
  if(fixtureBodies.has(key))return fixtureBodies.get(key);
  let body;
  if(url===settings.config.sheetUrl){
    body='ФИО Сборщика,Статус,Помол,Раздел,Доставка,Код\n'+Array.from({length:options.rows},(_,i)=>{
      const row=mainRow(name,i);
      return `${row.name},${row.assembled?'Собран':'Ждем'},${row.grind?'Да':''},${i%2?'Чай':'Кофе'},${i%2?'Яндекс':'Integral'},${row.id}`;
    }).join('\n');
  }else{
    const month=monthNames.indexOf(name.replace('Путевой лист ',''));
    assert(month>=0,`Unknown synthetic waybill: ${name}`);
    const lines=['ФИО,Кол-во шт в заказе,Статус,Тип,Код'];
    for(let day=1;day<=new Date(year,month+1,0).getDate();day++){
      const date=dateName(new Date(year,month,day));lines.push(`${date},,,,`);
      for(let i=0;i<options['waybill-rows'];i++)lines.push(`Сотрудник ${i%options.employees},${i%20+1},${i%4===1?'Ждем':i%4===2?'':'Собран'},${i%7===0?'ЯНДЕКС ФБС':'Опт'},${date}-${i}`);
    }
    body=lines.join('\n');
  }
  generatedBytes+=Buffer.byteLength(body);fixtureBodies.set(key,body);return body;
}
const reader=async(url,name,query,year)=>{readerCalls++;return {body:fixture(url,name,year??selection.anchor.getFullYear())};};
// Generate required period fixtures outside timed phases, including the next
// month's waybill needed for the preceding month's final work shift.
for(const date of dates)fixture(settings.config.sheetUrl,date,selection.anchor.getFullYear());
for(let offset=0;offset<=1;offset++){
  const month=new Date(selection.anchor.getFullYear(),selection.anchor.getMonth()+offset,1);
  fixture(settings.config.wholesaleSheetUrl,'Путевой лист '+monthNames[month.getMonth()],month.getFullYear());
}

const phases=[],loop=monitorEventLoopDelay({resolution:10});loop.enable();
const mib=bytes=>Math.round(bytes/1024/1024*100)/100;
const rounded=value=>Math.round(value*100)/100;
async function measure(name,operation){
  const before=process.memoryUsage(),cpu=process.cpuUsage(),calls=readerCalls,start=performance.now();
  let peak=before.rss;const sampler=setInterval(()=>{peak=Math.max(peak,process.memoryUsage().rss);},10).unref();
  try{
    const result=await operation();
    const usage=process.cpuUsage(cpu),after=process.memoryUsage();peak=Math.max(peak,after.rss);
    phases.push({name,wallMs:rounded(performance.now()-start),cpuMs:rounded((usage.user+usage.system)/1000),rssBeforeMiB:mib(before.rss),rssAfterMiB:mib(after.rss),sampledPeakRssMiB:mib(peak),heapAfterMiB:mib(after.heapUsed),readerCalls:readerCalls-calls});
    return result;
  }finally{clearInterval(sampler);}
}
function timings(samples){
  const ordered=[...samples].sort((a,b)=>a-b);
  return {count:ordered.length,minMs:rounded(ordered[0]),medianMs:rounded(ordered[Math.floor((ordered.length-1)/2)]),p95Ms:rounded(ordered[Math.ceil(ordered.length*.95)-1]),maxMs:rounded(ordered.at(-1)),meanMs:rounded(ordered.reduce((sum,value)=>sum+value,0)/ordered.length)};
}
const comparable=result=>({dashboard:result.dashboard,reportOrders:result.reportOrders,headers:result.headers,wholesaleHeaders:result.wholesaleHeaders,positions:result.positions});
function parity(result,reference,label){assert.deepEqual(comparable(result),comparable(reference),label);assert.deepEqual(result.errors,[],`${label}: source errors`);}
const reference=await measure('engine.uncached',()=>calculate(settings,selection,reader,{includeShipments:false}));
assert.deepEqual(reference.errors,[]);
const expected={assembled:0,grinds:0,score:0,unique:new Set()};
for(const date of dates)for(let i=0;i<options.rows;i++){
  const row=mainRow(date,i);if(!row.assembled)continue;
  expected.assembled++;expected.grinds+=Number(row.grind);expected.score+=row.weight*(row.grind?3:1);
  if(row.id)expected.unique.add(row.id);
}
const totals=reference.dashboard.main.month.data.reduce((sum,row)=>({assembled:sum.assembled+row.assembled,grinds:sum.grinds+row.grinds,score:sum.score+row.score}),{assembled:0,grinds:0,score:0});
assert.deepEqual(totals,{assembled:expected.assembled,grinds:expected.grinds,score:expected.score},'Independent fixture score expectations');
assert.equal(reference.reportOrders.periods.month.main.total,expected.unique.size,'Global IM IDs are deduplicated across the month');
const cache=new CalculationCache();
parity(await measure('engine.cold_cache',()=>calculate(settings,selection,reader,{includeShipments:false,cache})),reference,'Cold calculation');
const warm=[];
for(let i=0;i<options.cycles;i++){
  parity(await measure(`engine.warm.${i+1}`,()=>calculate(settings,selection,reader,{includeShipments:false,cache})),reference,'Warm calculation');warm.push(phases.at(-1).wallMs);
}
reference.updatedAt=Date.UTC(2026,0,1,12);
const expectedWorkbook=Buffer.from(await measure('xlsx.direct',()=>workbook(reference,selection,'all','summary')));
assert.equal(expectedWorkbook.readUInt32LE(0),0x04034b50);

const pool=new EnginePool({size:options.workers});
let pg,service,server,exports;
const summary={engineWarm:timings(warm)};
try{
  parity(await measure('worker.first_calculation',()=>pool.calculate(settings,selection,reader,{includeShipments:false})),reference,'Worker calculation');
  const workerWarm=[];
  for(let i=0;i<options.cycles;i++){
    parity(await measure(`worker.warm.${i+1}`,()=>pool.calculate(settings,selection,reader,{includeShipments:false})),reference,'Warm worker calculation');workerWarm.push(phases.at(-1).wallMs);
  }
  summary.workerWarm=timings(workerWarm);
  await measure('worker.parallel_calculations',async()=>{
    const results=await Promise.all(Array.from({length:options.parallel},()=>pool.calculate(settings,selection,reader,{includeShipments:false})));
    for(const result of results)parity(result,reference,'Parallel worker calculation');
  });
  await measure('xlsx.parallel_workers',async()=>{
    const results=await Promise.all(Array.from({length:options.parallel},()=>pool.workbook(reference,selection,'all','summary')));
    for(const bytes of results)assert.deepEqual(Buffer.from(bytes),expectedWorkbook,'Parallel XLSX bytes');
  });

  // In-memory PGlite is deliberately separate from any configured PostgreSQL.
  pg=new PGlite();
  const db={
    async query(sql,args){
      const result=!args&&sql.split(';').filter(value=>value.trim()).length>1?(await pg.exec(sql)).at(-1):await pg.query(sql,args);
      return {...result,rowCount:result.rows?.length||0};
    },
    async connect(){return {...this,release(){}};}
  };
  await initializeDatabase(db);
  await db.query('UPDATE settings SET value=$1 WHERE id=1',[JSON.stringify(settings)]);
  const readSettings=async()=>(await db.query('SELECT value FROM settings WHERE id=1')).rows[0].value;
  service=new DashboardService(db,readSettings,reader,{engine:pool.calculate,progress:pool.shipments});await service.initialize();
  exports=new ExportCache(db,pool.workbook);await exports.initialize();
  server=createApp({db,settings:readSettings,dashboards:service,csv:reader,origin:'http://localhost:3000',adminHash:'benchmark-unused',exportWorkbook:(...args)=>exports.get(...args)});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base=`http://127.0.0.1:${server.address().port}`,query=new URLSearchParams({...input,live:'false'});
  const json=async path=>{const response=await fetch(base+path);assert.equal(response.status,200);return response.json();};
  const first=await measure('http.dashboard_empty_result_cache',()=>json('/api/dashboard?'+query));parity(first,reference,'Initial HTTP dashboard');
  const httpWarm=[];
  for(let i=0;i<options.cycles;i++){
    parity(await measure(`http.dashboard_warm.${i+1}`,()=>json('/api/dashboard?'+query)),reference,'Warm HTTP dashboard');httpWarm.push(phases.at(-1).wallMs);
  }
  summary.httpWarm=timings(httpWarm);
  parity(await measure('service.archive_warm_without_shipments',()=>service.get(input,false,{includeProgress:false})),reference,'Warm archive without shipments');
  assert.equal(phases.at(-1).readerCalls,0,'Opening the saved archive without shipments must not read sources');
  await measure('http.dashboard_parallel',async()=>{
    const results=await Promise.all(Array.from({length:options.parallel},()=>json('/api/dashboard?'+query)));
    for(const result of results)parity(result,reference,'Parallel HTTP dashboard');
  });
  await measure('http.dashboard_unchanged',async()=>assert.equal((await json('/api/dashboard?'+query+'&etag='+encodeURIComponent(first.etag))).unchanged,true));
  const exported=await measure('http.export_first',async()=>{
    const response=await fetch(base+'/api/export?'+query+'&scope=all&category=summary');assert.equal(response.status,200);
    const bytes=Buffer.from(await response.arrayBuffer());assert.equal(bytes.readUInt32LE(0),0x04034b50);return bytes;
  });
  const buildsAfterFirst=exports.stats().builds;
  assert.equal(buildsAfterFirst,1,'First HTTP export must create one cached workbook');
  const exportWarm=[];
  for(let i=0;i<options.cycles;i++){
    await measure(`http.export_warm.${i+1}`,async()=>{
      const response=await fetch(base+'/api/export?'+query+'&scope=all&category=summary');assert.equal(response.status,200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()),exported,'Warm HTTP report bytes');
    });
    exportWarm.push(phases.at(-1).wallMs);
  }
  summary.httpExportWarm=timings(exportWarm);
  await measure('http.export_parallel',async()=>{
    const results=await Promise.all(Array.from({length:options.parallel},async()=>{
      const response=await fetch(base+'/api/export?'+query+'&scope=all&category=summary');assert.equal(response.status,200);
      return Buffer.from(await response.arrayBuffer());
    }));
    for(const bytes of results)assert.deepEqual(bytes,exported,'Parallel cached HTTP report bytes');
  });
  assert.equal(exports.stats().builds,buildsAfterFirst,'Repeated and parallel HTTP downloads must reuse the generated workbook');
  assert.equal(exports.stats().cacheErrors,0,'Export cache must remain healthy');
  summary.exportBytes=exported.length;summary.exportCache=exports.stats();
}finally{
  if(server){server.stop();await new Promise(resolve=>server.close(resolve));}
  service?.stop();await service?.drain();await exports?.drain();await pool.close();await pg?.close();loop.disable();
}
const report={
  measuredAt:new Date().toISOString(),environment:{node:process.version,platform:process.platform,architecture:process.arch,cpuModel:cpus()[0]?.model,availableParallelism:availableParallelism()},
  workload:{...options,workdays:dates.length,mainRows:dates.length*options.rows,generatedSheetCount:fixtureBodies.size,generatedCsvBytes:generatedBytes},
  validation:{scoreParity:true,reportOrdersParity:true,independentMainScore:true,globalUniqueImIds:true,parallelWorkbookBytes:true,savedArchiveNoSourceReads:true,httpExportBytesParity:true,httpExportReusesWorkbook:true},
  phases,summary,cache:cache.stats(),processPeakRssMiB:mib(process.resourceUsage().maxRSS*1024),
  eventLoopDelay:{meanMs:rounded(loop.mean/1e6),p95Ms:rounded(loop.percentile(95)/1e6),maxMs:rounded(loop.max/1e6)},
  limitations:['Synthetic CSV data with an in-memory reader; no Google, Bitrix or network latency.','HTTP phases use an isolated in-memory PGlite database, not production PostgreSQL.','RSS includes the fixture generator, reference results, worker threads and, in HTTP phases, PGlite.','Sampled RSS can miss short peaks; processPeakRssMiB is the process-wide peak.','CPU time includes worker threads; event-loop delay covers the whole benchmark, including direct synchronous reference work.','Timings are observations on this machine, not a production user-capacity estimate.']
};
const output=JSON.stringify(report,null,2)+'\n';
if(options.output)await writeFile(options.output,output,{mode:0o600});
process.stdout.write(output);
