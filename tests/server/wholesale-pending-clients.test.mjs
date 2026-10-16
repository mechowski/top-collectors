import assert from 'node:assert/strict';
import {once} from 'node:events';
import {Worker} from 'node:worker_threads';
import {createApp} from '../../server/app.mjs';
import {calculate,requestSelection,shipments,workbook} from '../../server/services/engine.mjs';
import {DashboardService} from '../../server/services/service.mjs';

// The production waybill has deliveries in B, pickup clients in E and FBS in D.
// Until collection starts, F/G/H and the order ID may all be empty.
const headers=['Маршрут','Клиент','Адрес','Тип','Наименование','Статус','ФИО','Кол-во шт в заказе','Кол-во мест','Код'];
const settings={config:{sheetUrl:'',wholesaleSheetUrl:'way',wholesaleNameCol:'6',wholesaleQtyCol:'7',fbsTypeCol:'3'},weights:{}};
const OriginalDate=globalThis.Date;
const fixed=OriginalDate.parse('2026-10-16T09:00:00Z');
const empty=()=>Array(headers.length).fill('');
const row=values=>Object.assign(empty(),values);
const marker=date=>row({1:date});
const csv=(rows,columns=headers)=>[columns,...rows].map(cells=>cells.map(value=>'"'+String(value??'').replaceAll('"','""')+'"').join(',')).join('\n');
const readerFor=(rows,columns=headers)=>async(_url,name)=>({body:csv(name==='Путевой лист Октябрь'?rows:[],columns)});
const target='19.10.2026';
const pending=[
 marker('16.10.2026'),row({4:'ИП Прошлый день',5:'Собран',6:'Анна',7:99}),
 marker(target),
 row({4:'ИП Первый'}),
 row({1:'ИП Второй',2:'Москва, улица Примерная, 1'}),
 row({4:'ИП Первый'}),
 row({3:'ОЗОН ФБС'}),row({3:'ВБ ФБС',5:'Собран',6:'Анна',7:6}),row({3:'ЯНДЕКС ФБС'}),
];
function setCompleted(rows,count){
 const result=structuredClone(rows);
 for(const [index,quantity,name] of [[3,10,'Анна'],[4,4,'Борис'],[5,2,'Анна']].slice(0,count)){
  result[index][5]='Собран';result[index][6]=name;result[index][7]=quantity;
 }
 return result;
}
function expectProgress(result,total,assembled,message){
 assert.equal(result.wholesaleProgress.error,'',message);
 assert.deepEqual(result.wholesaleProgress.stats,{total,assembled,percent:total?Math.round(100*assembled/total):0,target},message);
}
function xml(bytes){
 const data=Buffer.from(bytes);let offset=0;
 while(data.readUInt32LE(offset)===0x04034b50){
  const size=data.readUInt32LE(offset+18),length=data.readUInt16LE(offset+26),extra=data.readUInt16LE(offset+28),start=offset+30+length+extra;
  if(data.subarray(offset+30,offset+30+length).toString()==='xl/worksheets/sheet1.xml')return data.subarray(start,start+size).toString();
  offset=start+size;
 }
 throw Error('Workbook worksheet missing');
}
async function workerShipments(rows){
 // Use the real production worker with its own frozen clock, not the parent's VM.
 const bootstrap=`const NativeDate=Date;const fixed=${fixed};globalThis.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[fixed]));}static now(){return fixed;}};`;
 const worker=new Worker(new URL('../../server/services/engine-worker.mjs',import.meta.url),{
  workerData:{cacheBytes:1024*1024},execArgv:['--import','data:text/javascript,'+encodeURIComponent(bootstrap)]
 });
 try{
  return await new Promise((resolve,reject)=>{
   worker.on('error',reject);
   worker.on('message',message=>{
    if(message.type==='read'){
     const name=message.args[1];worker.postMessage({type:'read-result',readId:message.readId,value:{body:csv(name==='Путевой лист Октябрь'?rows:[])}});
    }else if(message.type==='result'){
     if(message.error)reject(Error(message.error.message));else resolve(message.value);
    }
   });
   worker.postMessage({type:'job',id:1,operation:'shipments',args:[settings]});
  });
 }finally{await worker.terminate();}
}

globalThis.Date=class extends OriginalDate{
 constructor(...args){super(...(args.length?args:[fixed]));}
 static now(){return fixed;}
};
try{
 const reads=[];
 const initial=await shipments(settings,async(...args)=>{reads.push([args[1],args[3]]);return readerFor(pending)(...args);});
 expectProgress(initial,3,0,'client-only orders exist before any collector, quantity, status or ID is assigned');
 assert.deepEqual(reads,[['Путевой лист Октябрь',2026]],'Friday progress reads the existing month and targets Monday');
 assert.equal(initial.wholesaleProgress.date,'16.10.2026');
 expectProgress(await shipments(settings,readerFor(setCompleted(pending,2))),3,2,'filling collection fields changes readiness, not the number of orders');
 expectProgress(await shipments(settings,readerFor(setCompleted(pending,3))),3,3,'a completely collected waybill reaches 100 percent');

 const legacyHeaders=[...headers];legacyHeaders[1]='';legacyHeaders[4]='';
 expectProgress(await shipments(settings,readerFor(pending,legacyHeaders)),3,0,'the established B/E legacy layout supports unnamed customer columns');
 const legacyPartial=await shipments(settings,readerFor(setCompleted(pending,2),legacyHeaders));
 expectProgress(legacyPartial,3,2,'legacy client recognition remains stable while the sheet is filled');
 const columnOrder=[4,6,1,7,5,3,0,2,8,9];
 const movedHeaders=columnOrder.map(index=>index===4?'Самовывоз':index===1?'Получатель':headers[index]);
 const movedRows=pending.map(cells=>columnOrder.map(index=>cells[index]));
 const mappedSettings={...settings,config:{...settings.config,wholesaleColumnHeaders:headers}};
 expectProgress(await shipments(mappedSettings,readerFor(movedRows,movedHeaders)),3,0,
  'named pickup/delivery aliases work after columns move, independently of B/E legacy positions');

 const errorIds=[marker(target),row({4:'ИП Альфа',9:'#REF!'}),row({1:'ИП Бета',9:'#REF!'}),row({9:'#REF!'})];
 expectProgress(await shipments(settings,readerFor(errorIds)),2,0,'formula errors are not shared IDs or standalone orders; their client rows are still separate orders');
 const sameClient=[marker(target),row({4:'ИП Один клиент'}),row({4:'ИП Один клиент'})];
 expectProgress(await shipments(settings,readerFor(sameClient)),2,0,'identical clients without an ID remain two physical orders');

 const serviceRows=[marker(target),empty(),row({1:'#REF!'}),row({4:'Заявка на поставку № 2000001 — ВАЖНО ДЛЯ ВОДИТЕЛЯ\nСклад: Москва\nВремя отгрузки, план: 19.10.2026, 13:00'}),
  row({1:'Время отгрузки, план: 19.10.2026, 13:00'}),row({1:'Склад: Москва, улица Примерная, 1'}),row({4:'Итого'}),
  row({4:'Наименование',5:'Статус',6:'ФИО',7:'Кол-во шт в заказе'}),row({1:'ИП Настоящий клиент'}),
  marker('20.10.2026'),row({4:'ИП Следующий день',5:'Собран',6:'Анна',7:5})];
 expectProgress(await shipments(settings,readerFor(serviceRows)),1,0,'blank rows, formula errors, repeated headers, notes and other dates do not become pending orders');
 const embeddedDate=[marker(target),row({1:'ИП С датой',4:'20.10.2026'}),row({4:'ИП После даты'})];
 expectProgress(await shipments(settings,readerFor(embeddedDate)),2,0,'a date in a populated client row cannot switch the current date block');

 const ids=[marker(target),row({9:'ORDER-1',5:'Собран'}),row({9:'ORDER-1',5:''}),row({9:'ORDER-2',5:'Собран'})];
 expectProgress(await shipments(settings,readerFor(ids)),2,1,'valid order IDs retain deduplication and all-rows-assembled readiness');
 ids[2][5]='Собран';expectProgress(await shipments(settings,readerFor(ids)),2,2,'finishing a duplicate ID does not create another order');
 const quantityOnly=[marker(target),row({7:3,5:'Ждем'}),row({7:4,5:'Собран'})];
 expectProgress(await shipments(settings,readerFor(quantityOnly)),2,1,'existing quantity-only rows retain their progress behavior');

 const partial=setCompleted(pending,2),selection=requestSelection();
 const calculated=await calculate(settings,selection,readerFor(partial));
 expectProgress(calculated,3,2,'calculate uses the same browser logic as the isolated shipments path');
 const scoreOnly=await calculate(settings,selection,readerFor(partial),{includeShipments:false});
 assert.deepEqual(calculated.dashboard,scoreOnly.dashboard,'shipment recognition does not change rankings, scores, shifts or FBS calculations');
 assert.deepEqual(calculated.reportOrders,scoreOnly.reportOrders,'pending customer rows do not change exported assembled-row counts');
 assert.equal(calculated.dashboard.wholesale.today.data.find(person=>person.name==='Анна').qty,10);
 assert.equal(calculated.dashboard.wholesale.today.data.find(person=>person.name==='Борис').qty,4);
 assert.equal(calculated.dashboard.fbs.today.data.find(person=>person.name==='Анна').qty,6,'assembled FBS quantity remains separate');
 assert.equal(calculated.dashboard.summary.today.find(person=>person.name==='Анна').total,16,'FBS still contributes to the existing overall score');
 assert.deepEqual(calculated.reportOrders.periods.today.wholesale,{people:{анна:1,борис:1},total:2,warnings:[]},'only assembled OPT rows with collectors enter export counts');
 assert.equal(calculated.reportOrders.periods.today.fbs,undefined,'no new FBS report counter is introduced');
 calculated.updatedAt=Date.now();const exported=xml(workbook(calculated,selection,'selected','summary'));
 assert(exported.includes('Собрано ОПТ (строк «Собран»)'));
 assert(!exported.includes('Собрано ФБС'));
 assert(exported.includes('<c r="F8" s="4"><v>2</v></c>'),'the Excel footer still counts two assembled OPT rows, not three pending shipment orders');

 // Exercise the public HTTP route and real service, including its separate
 // shipment refresh. The isolated DB only supplies an already calculated period.
 const savedPeriod={...scoreOnly,updatedAt:fixed,etag:'pending-client-period'};
 let periodReads=0;
 const db={async query(sql){
  if(sql.startsWith('SELECT result,updated_at FROM period_results')){
   periodReads++;return {rows:[{result:savedPeriod,updated_at:new OriginalDate(fixed)}]};
  }
  throw Error('Unexpected database query in public client-only order test: '+sql);
 }};
 const service=new DashboardService(db,async()=>settings,readerFor(partial),{clock:()=>fixed});
 const server=createApp({db,dashboards:service,settings:async()=>settings,adminHash:'unused',
  csv:async()=>{throw Error('Unexpected direct CSV HTTP request');},
  calendar:{get:async()=>({main:[],waybill:[]}),drain:async()=>{}}});
 try{
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  const response=await fetch(base+'/api/dashboard');
  assert.equal(response.status,200,'dashboard remains available without login');
  assert.equal(response.headers.get('cache-control'),'no-store');
  const body=await response.json();expectProgress(body,3,2,'HTTP dashboard includes the real refreshed OPT readiness');
  assert.deepEqual(body.dashboard,calculated.dashboard,'public HTTP preserves all scores and separate FBS metrics');
  assert(!Object.hasOwn(body,'pendingCarriers'),'private carrier detail rows remain excluded from public HTTP');
  const download=await fetch(base+'/api/export?category=summary');
  assert.equal(download.status,200,'Excel download remains available without login');
  assert(download.headers.get('content-type').includes('spreadsheetml.sheet'));
  assert(xml(new Uint8Array(await download.arrayBuffer())).includes('<c r="F8" s="4"><v>2</v></c>'),
   'the public download still reports assembled OPT rows independently of shipment readiness');
  assert.equal(periodReads,2,'HTTP requests reuse the existing calculated period without writes');
 }finally{
  server.stop();await new Promise(resolve=>server.close(resolve));await server.drain();
  service.stop();await service.drain();
 }

 const worker=await workerShipments(pending);
 expectProgress(worker,3,0,'the production worker handles client-only pending rows too');
 assert.deepEqual(worker.wholesaleProgress,initial.wholesaleProgress,'worker and in-process shipment responses agree exactly');
}finally{globalThis.Date=OriginalDate;}

console.log('PASS: client-only OPT before/after assembly, legacy B/E layout, FBS isolation, formula errors, notes/date blocks, ID deduplication, unchanged scores/Excel, public HTTP and real worker parity');
