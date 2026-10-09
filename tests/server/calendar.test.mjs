import assert from 'node:assert/strict';
import {once} from 'node:events';
import {get as request} from 'node:http';
import {CalendarService} from '../../server/services/calendar.mjs';
import {createApp} from '../../server/app.mjs';

let now=Date.parse('2026-10-09T09:00:00Z');
let config={sheetUrl:'im',wholesaleSheetUrl:'way',wholesaleNameCol:'27'};
const requests=[];
const source=async(url,sheet,query,year)=>{
  requests.push({url,sheet,query,year});
  if(url==='im')return {body:sheet.startsWith('02.')?'"ФИО"\n"Анна, Иванова"':'"ФИО"'};
  return {body:'"Дата"\n"01.02.2024"\n"02.02.2024"\n"29.02.2024"\n"07.03.2024"\n"08.03.2024"\n"31.02.2024"'};
};
const service=new CalendarService(async()=>({config}),source,{clock:()=>now});
const february=await service.get({year:'2024',month:'1',type:'month'});
assert.deepEqual(february.main,['02.02.2024']);assert.equal(february.uncertain,false);
assert(february.waybill.includes('29.02.2024'));assert(february.waybill.includes('07.03.2024'));assert(!february.waybill.includes('08.03.2024'));assert(!february.waybill.includes('31.02.2024'));
assert(requests.filter(request=>request.url==='im').every(request=>request.year===2024&&request.query==='select A where A is not null limit 1'));
assert(requests.filter(request=>request.url==='way').every(request=>request.query==="select AB where AB matches '[0-9]{2}\\.[0-9]{2}\\.[0-9]{4}'"));
const firstReads=requests.length;await service.get({year:2024,month:1,type:'month'});assert.equal(requests.length,firstReads,'different users share completed month probes');
now+=3600001;await service.get({year:2024,month:1,type:'month'});assert(requests.length>firstReads,'normal cache TTL expires');
const beforeConfig=requests.length;config={...config,wholesaleNameCol:'0'};await service.get({year:2024,month:1,type:'month'});assert(requests.length>beforeConfig,'column changes invalidate availability');
const beforeSource=requests.length;config={...config,sheetUrl:'another'};await service.get({year:2024,month:1,type:'month'});assert(requests.length>beforeSource,'source changes invalidate availability');

const cross=[];
const boundary=new CalendarService(async()=>({config:{sheetUrl:'im',wholesaleSheetUrl:'way'}}),async(url,sheet,query,year)=>{cross.push({url,sheet,query,year});return {body:url==='im'?'ФИО\nАнна':'Дата\n25.11.2024\n31.12.2024\n01.01.2025\n07.01.2025\n08.01.2025'};},{clock:()=>now});
const december=await boundary.get({year:2024,month:11,type:'week'});
assert(cross.some(request=>request.sheet==='25.11.2024'&&request.year===2024));assert(cross.some(request=>request.sheet==='03.01.2025'&&request.year===2025));
assert.deepEqual(cross.filter(request=>request.url==='way').map(({sheet,year})=>[sheet,year]),[['Путевой лист Декабрь',2024],['Путевой лист Январь',2025],['Путевой лист Ноябрь',2024]]);
assert(december.waybill.includes('25.11.2024'));assert(december.waybill.includes('07.01.2025'));assert(!december.waybill.includes('08.01.2025'));
const januaryCalls=cross.length;await boundary.get({year:2025,month:0,type:'week'});assert(cross.slice(januaryCalls).some(request=>request.sheet==='Путевой лист Декабрь'&&request.year===2024));
const currentCalls=cross.length;await boundary.get({year:2026,month:9,type:'today'});
assert(cross.slice(currentCalls).filter(request=>request.url==='im').every(request=>Number(request.sheet.slice(0,2))<=9),'future main dates are never probed');
assert(cross.slice(currentCalls).every(request=>request.url!=='im'||![3,4].includes(Number(request.sheet.slice(0,2)))),'weekend main dates are never probed');

for(const status of [400,404,502]) {
  const calls=[];
  const missing=new CalendarService(async()=>({config:{sheetUrl:'im',wholesaleSheetUrl:'way'}}),async(url,sheet)=>{calls.push({url,sheet});if(url==='im')throw Object.assign(Error('unavailable'),{status});return {body:'Дата\n02.02.2024'};},{clock:()=>now});
  const absent=await missing.get({year:2024,month:1,type:'month'});assert.equal(absent.uncertain,true);assert(absent.waybill.length,'a main-source error does not block waybills');
  const mainCalls=calls.filter(request=>request.url==='im').length;assert(status===502?mainCalls<=4:mainCalls>4,'only transient/source-wide errors block further probes');
  const readCount=calls.length;await missing.get({year:2024,month:1,type:'month'});assert.equal(calls.length,readCount);now+=60001;await missing.get({year:2024,month:1,type:'month'});assert(calls.length>readCount,'uncertain results have a short TTL');
}
const stale=new CalendarService(async()=>({config:{sheetUrl:'im'}}),async()=>({body:'ФИО\nАнна',stale:true}),{clock:()=>now});
const staleResult=await stale.get({year:2024,month:1});assert.equal(staleResult.uncertain,true);assert(staleResult.main.length,'previously confirmed data remains available when stale');

let active=0,maximum=0,reads=0;
const shared=new CalendarService(async()=>({config:{sheetUrl:'im'}}),async()=>{reads++;active++;maximum=Math.max(maximum,active);await new Promise(resolve=>setImmediate(resolve));active--;return {body:'ФИО\nАнна'};},{clock:()=>now,maxEntries:2});
const [one,two]=await Promise.all([shared.get({year:2024,month:1}),shared.get({year:2024,month:1})]);assert.deepEqual(one,two);assert.equal(reads,21,'identical calendar requests coalesce');
await Promise.all([shared.get({year:2024,month:2}),shared.get({year:2024,month:3})]);assert(maximum<=4,'different calendar months share the reader concurrency limit');assert.equal(shared.cache.size,2,'month result cache is bounded');await shared.drain();
const empty=new CalendarService(async()=>({config:{}}),()=>{throw Error('must not read');},{clock:()=>now});assert.deepEqual(await empty.get({year:2024,month:1}),{main:[],waybill:[],time:now,uncertain:false});
for(const input of [{year:1999,month:0},{year:2101,month:0},{year:2024,month:-1},{year:2024,month:12},{year:2024,month:''},{year:'2024.5',month:1},{year:2024,month:1,type:'bad'},{}])await assert.rejects(empty.get(input),{status:400});

const httpCalls=[];
const app=createApp({db:{query:async()=>({rows:[]})},dashboards:{},settings:async()=>({config:{sheetUrl:'https://docs.google.com/spreadsheets/d/configured-main/edit'}}),csv:async(id,sheet,query,options)=>{httpCalls.push({id,sheet,query,options});return {body:'ФИО\nАнна'};},adminHash:'unused'});
app.listen(0,'127.0.0.1');await once(app,'listening');const base='http://127.0.0.1:'+app.address().port;
try {
  const response=await fetch(base+'/api/calendar?year=2024&month=1&type=month&url=https://docs.google.com/spreadsheets/d/foreign/edit');assert.equal(response.status,200);const payload=await response.json();assert(payload.main.includes('02.02.2024'));assert(httpCalls.every(request=>request.id==='configured-main'&&request.options.year===2024),'public requests cannot select arbitrary source URLs');
  const before=httpCalls.length;await fetch(base+'/api/calendar?year=2024&month=1&type=month');assert.equal(httpCalls.length,before);
  assert.equal((await fetch(base+'/api/calendar?year=2024&month=12')).status,400);
}finally{app.stop();await new Promise(resolve=>app.close(resolve));}

let release,started;
const waiting=new Promise(resolve=>{release=resolve;}),firstRead=new Promise(resolve=>{started=resolve;});
const drainingCalendar=new CalendarService(async()=>({config:{sheetUrl:'im'}}),async()=>{started();await waiting;return {body:'ФИО\nАнна'};});
const aborted=createApp({db:{query:async()=>({rows:[]})},dashboards:{},calendar:drainingCalendar,adminHash:'unused'});aborted.listen(0,'127.0.0.1');await once(aborted,'listening');
try {
  const client=request('http://127.0.0.1:'+aborted.address().port+'/api/calendar?year=2024&month=1');client.on('error',()=>{});
  await firstRead;const disconnected=new Promise(resolve=>client.once('close',resolve));client.destroy();await disconnected;
  aborted.stop();await new Promise(resolve=>aborted.close(resolve));
  let finished=false;const drain=aborted.drain().then(()=>{finished=true;});await new Promise(resolve=>setImmediate(resolve));assert.equal(finished,false,'shutdown waits for calendar work even after its HTTP client disconnects');
  release();await drain;assert.equal(finished,true);assert.equal(drainingCalendar.jobs.pending.size,0);
}finally{release();aborted.stop();await aborted.drain();}
console.log('PASS: calendar API parity, quoted/empty CSV, leap/week/year boundaries, source restrictions, uncertainty, bounded cache and shared probes');
