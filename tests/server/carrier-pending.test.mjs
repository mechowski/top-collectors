import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {shipments,REPORT_ORDERS_VERSION} from '../../server/services/engine.mjs';
import {DashboardService} from '../../server/services/service.mjs';
import {createApp,sessionCookieName} from '../../server/app.mjs';

const OriginalDate=globalThis.Date;
let now=OriginalDate.parse('2026-10-08T09:00:00Z');
const headers=['Код','Доставка','Статус','ФИО Сборщика'];
const settings={config:{sheetUrl:'https://docs.google.com/spreadsheets/d/im/edit',wholesaleSheetUrl:'',nameCol:'3',statusCol:'2',columnHeaders:headers},weights:{}};
const csv=rows=>[headers,...rows].map(row=>row.map(value=>'"'+String(value??'').replaceAll('"','""')+'"').join(',')).join('\n');
const fixture=csv([
 ['A1','Яндекс','Собран','Анна'],
 ['A1','Яндекс','','Борис'],
 ['A1','Яндекс','В работе','<script>collector</script>'],
 ['A2','Яндекс','Собран','Анна'],
 ['A2','Яндекс','Собран','Борис'],
 ['','Яндекс','Ждем','Не учитывать без ID'],
 ['Код','Доставка','Статус','ФИО Сборщика'],
 ['I1','integral','Ждем','Иван'],
 ['C1','cdek','','Анна'],
 ['C1','СДЭК','Собран','Борис'],
 ['P1','Самовывозы','Собран','Анна'],
 ['P2','Самовывоз','',''],
 ['OTHER','Почта','','Анна']
]);

// One source generation drives both readiness and its administrator details.
globalThis.Date=class extends OriginalDate {
 constructor(...args){super(...(args.length?args:[now]));}
 static now(){return now;}
};
let progress,service,progressCalls=0;
try {
 const reads=[];
 progress=await shipments(settings,async(_url,sheet,_query,year)=>{reads.push([sheet,year]);return {body:fixture};});
 assert.deepEqual(reads,[['08.10.2026',2026]],'details reuse the same current-day source read');
 const stat=id=>progress.carriers.stats.find(carrier=>carrier.id===id);
 assert.deepEqual([stat('yandex').total,stat('yandex').assembled,stat('yandex').percent],[2,1,50]);
 assert.deepEqual(progress.pendingCarriers.orders.yandex,[{code:'A1',rows:[{status:'',collector:'Борис'},{status:'В работе',collector:'<script>collector</script>'}]}],
  'one partially assembled ID stays one order, with only its unfinished rows');
 assert.equal(progress.pendingCarriers.orders.integral[0].code,'I1');
 assert.equal(progress.pendingCarriers.orders.cdek[0].code,'C1','carrier aliases follow existing readiness rules');
 assert.equal(progress.pendingCarriers.orders.cdek[0].rows.length,1);
 assert.equal(progress.pendingCarriers.orders.pickup[0].code,'P2');
 for(const carrier of progress.carriers.stats){
  assert.equal(progress.pendingCarriers.orders[carrier.id].length,carrier.total-carrier.assembled,
   'the unfinished list exactly explains the readiness deficit');
  assert(!Object.hasOwn(carrier,'orders')&&!Object.hasOwn(carrier,'rows'),'public statistics contain no private rows');
 }
 assert.equal(progress.pendingCarriers.date,'08.10.2026');
 assert.equal(progress.pendingCarriers.stale,false);
 assert.equal(typeof progress.pendingCarriers.updatedAt,'number');

 const legacy=await shipments(settings,async()=>({body:fixture.replace('"Код"','"]"')}));
 assert.deepEqual(legacy.carriers.stats,progress.carriers.stats,'legacy order headers preserve per-carrier readiness');
 assert.deepEqual(legacy.pendingCarriers.orders,progress.pendingCarriers.orders,'legacy order IDs also identify pending orders and repeated rows');

 const reordered='ФИО Сборщика,Статус,Код,Доставка\nАнна,Ждем,R1,Яндекс';
 const remapped=await shipments(settings,async()=>({body:reordered}));
 assert.equal(remapped.pendingCarriers.orders.yandex[0].rows[0].collector,'Анна',
  'saved collector headers are resolved after columns move');
 const withoutNames=await shipments(settings,async()=>({body:'Код,Доставка,Статус\nN1,Яндекс,'}));
 assert.equal(withoutNames.carriers.stats[0].total,1);
 assert.equal(withoutNames.pendingCarriers.orders.yandex[0].rows[0].collector,'',
  'a missing collector column does not substitute an unrelated cell or break readiness');
 const ambiguous=await shipments(settings,async()=>({body:'Код,Доставка,Статус,ФИО Сборщика,ФИО Сборщика\nN2,Яндекс,,Анна,Борис'}));
 assert.equal(ambiguous.carriers.stats[0].total,1);
 assert.equal(ambiguous.pendingCarriers.orders.yandex[0].rows[0].collector,'','ambiguous names are safely left empty');
 const stale=await shipments(settings,async()=>({body:fixture,stale:true}));
 assert.equal(stale.pendingCarriers.stale,true);
 assert(stale.errors.some(error=>error.includes('устаревшие')),'stale source data remains visibly marked');
 const offline=await shipments(settings,async()=>{throw Object.assign(Error('upstream offline'),{status:502});});
 assert.equal(offline.carriers.stats,null);
 assert(offline.carriers.error,'an unavailable source is a failure, not a successful empty list');

 const period={dashboard:{summary:{today:[{name:'Анна',total:1250}]}},reportOrders:{version:REPORT_ORDERS_VERSION},errors:[],settings,
  selection:{live:false,type:'today',anchor:'08.10.2026'},etag:'existing-period',headers,wholesaleHeaders:[],positions:[]};
 const db={async query(sql){
  if(sql.startsWith('SELECT result,updated_at FROM period_results'))return {rows:[{result:period,updated_at:new OriginalDate(now)}]};
  throw Error('Unexpected period write or calculation: '+sql);
 }};
 service=new DashboardService(db,async()=>settings,async()=>{throw Error('The details endpoint must reuse shipment progress');},
  {clock:()=>now,progress:async()=>{progressCalls++;return {...progress,pendingCarriers:{...progress.pendingCarriers,updatedAt:now}};}});
 const dashboard=await service.get({live:false,type:'today',anchor:'08.10.2026'});
 assert.deepEqual(dashboard.dashboard,period.dashboard,'opening shipment details must not alter scores');
 assert(!Object.hasOwn(dashboard,'pendingCarriers'),'public dashboard never includes the private top-level field');
 assert(!JSON.stringify(dashboard).includes('<script>collector</script>'),'private source cells do not leak through nested public data');
 const [first,repeated]=await Promise.all([service.getCarrierPending({carrier:'yandex',offset:0}),service.getCarrierPending({carrier:'yandex',offset:0})]);
 assert.equal(progressCalls,1,'dashboard and parallel detail reads share one cached shipment generation');
 assert.deepEqual(first,repeated);
 assert.equal(first.total,1);
 assert.equal(first.offset,0);
 assert.equal(first.limit,50);
 assert.equal(first.carrier.id,'yandex');
 assert.equal(first.date,'08.10.2026');
 assert.equal(first.orders[0].code,'A1');
 assert.equal(first.orders[0].rowCount,2);
 assert.equal(first.orders[0].rows.length,2);
 now+=59999;await service.getCarrierPending({carrier:'cdek',offset:0});assert.equal(progressCalls,1,'details respect the existing sixty-second cache');
 now+=2;await service.getCarrierPending({carrier:'yandex',offset:0});assert.equal(progressCalls,2,'the expired cache refreshes once');
 for(const input of [{carrier:'unknown',offset:0},{carrier:'yandex',offset:-1},{carrier:'yandex',offset:1.5},{carrier:'yandex',offset:Infinity},{carrier:'yandex',offset:Number.MAX_SAFE_INTEGER+1}]){
  await assert.rejects(()=>service.getCarrierPending(input),error=>error.status===400,'invalid selectors fail before source work');
 }
 assert.equal(progressCalls,2);

 const orders=Array.from({length:57},(_,index)=>({code:'PAGE-'+index,rows:Array.from({length:index===0?130:1},()=>({status:'',collector:'Анна'}))}));
 const paged=new DashboardService(db,async()=>settings,async()=>{throw Error('Unexpected source read');},{clock:()=>now,progress:async()=>({
  ...progress,pendingCarriers:{...progress.pendingCarriers,orders:{...progress.pendingCarriers.orders,yandex:orders},updatedAt:now}
 })});
 try {
  const page1=await paged.getCarrierPending({carrier:'yandex',offset:0}),page2=await paged.getCarrierPending({carrier:'yandex',offset:50});
  assert.equal(page1.total,57);assert.equal(page1.orders.length,50);assert.equal(page2.orders.length,7);
  assert.equal(page1.orders[0].rowCount,130);assert.equal(page1.orders[0].rows.length,100,'a large order cannot create an unbounded response');
  assert.equal(page2.orders[0].code,'PAGE-50');
  assert.equal((await paged.getCarrierPending({carrier:'yandex',offset:57})).orders.length,0,'past the final order returns an empty page');
 } finally {paged.stop();await paged.drain();}
} finally {
 globalThis.Date=OriginalDate;
 service?.stop();await service?.drain();
}

async function serve(security={}) {
 const token='carrier-pending-admin',hash=createHash('sha256').update(token).digest('hex');
 let active=true,calls=0;
 const db={async query(sql,args=[]){return {rows:[],rowCount:sql.startsWith('SELECT 1 FROM sessions')&&active&&args[0]===hash?1:0};}};
 const dashboards={async get(){return {dashboard:{summary:{today:[{name:'Анна',total:1250}]}},carriers:progress.carriers,errors:[],etag:'public'};},
  async getCarrierPending(input){calls++;return service.getCarrierPending(input);},lastStatus:{},requestRebuild(){}};
 const server=createApp({db,dashboards,settings:async()=>settings,csv:async()=>{throw Error('Unexpected HTTP CSV read');},
  adminHash:'unused',calendar:{get:async()=>({main:[],waybill:[]}),drain:async()=>{}},exportWorkbook:async()=>Buffer.from('PK-report'),security});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port,cookie=sessionCookieName('http://localhost:3000')+'='+token;
 return {get:(path,authenticated=false)=>fetch(base+path,{headers:authenticated?{Cookie:cookie}:{}}),calls:()=>calls,revoke:()=>{active=false;},
  async close(){server.stop();await new Promise(resolve=>server.close(resolve));await server.drain();}};
}

const http=await serve();
try {
 const endpoint='/api/shipments/pending?carrier=yandex&offset=0';
 const denied=await http.get(endpoint);assert.equal(denied.status,401);assert.equal(denied.headers.get('cache-control'),'no-store');
 assert.equal((await http.get('/api/shipments/pending?carrier=invalid&offset=-1')).status,401,'authentication precedes data selector handling');
 assert.equal(http.calls(),0,'unauthenticated requests never reach the data service');
 const response=await http.get(endpoint,true);assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
 const data=await response.json();assert.equal(data.orders[0].code,'A1');assert.equal(data.total,1);
 for(const query of ['carrier=invalid&offset=0','carrier=yandex&offset=-1','carrier=yandex&offset=1.5','carrier=yandex&offset=abc','carrier=yandex&offset=9007199254740992']){
  assert.equal((await http.get('/api/shipments/pending?'+query,true)).status,400,'HTTP must reject invalid carrier/pagination selectors: '+query);
 }
 const publicResponse=await http.get('/api/dashboard');assert.equal(publicResponse.status,200);
 const publicBody=await publicResponse.text();assert(!publicBody.includes('pendingCarriers')&&!publicBody.includes('<script>collector</script>'));
 assert.equal((await http.get('/api/export')).status,200,'anonymous report access is unchanged');
 http.revoke();assert.equal((await http.get(endpoint,true)).status,401,'revoked sessions cannot read cached details');
} finally {await http.close();}

const limited=await serve({readRequestsPerMinute:1,readGlobalRequestsPerMinute:10});
try {
 assert.equal((await limited.get('/api/shipments/pending?carrier=yandex&offset=0',true)).status,200);
 const blocked=await limited.get('/api/shipments/pending?carrier=yandex&offset=0',true);
 assert.equal(blocked.status,429,'administrator detail reads use the existing data request budget');
 assert(Number(blocked.headers.get('retry-after'))>0);assert.equal(blocked.headers.get('cache-control'),'no-store');
} finally {await limited.close();}

console.log('PASS: carrier blockers/readiness parity, duplicate and blank statuses, safe collector mapping, stale data, shared cache, bounded pagination, protected HTTP and public-report preservation');
