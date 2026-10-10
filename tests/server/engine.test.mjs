import assert from 'node:assert/strict';
import vm from 'node:vm';
import {context} from '../../server/services/engine.mjs';
import {calculate,requestSelection,workbook,summary,shipments} from '../../server/services/engine.mjs';
const config={sheetUrl:'im',wholesaleSheetUrl:'way',nameCol:'0',statusCol:'1',grindCol:'2',wholesaleNameCol:'0',wholesaleQtyCol:'1',fbsTypeCol:3};
const settings={config,weights:{multipliers:{кофе:2},columnIndex:3,columnHeader:'Раздел'}};
const main='ФИО Сборщика,Статус,Помол,Раздел,Доставка,Код\nАнна,Собран,Да,Кофе,яндекс,1\nАнна,Ждем,Да,Кофе,яндекс,2\nБорис,Собран,,Кофе,integral,3';
const way='ФИО,Кол-во шт в заказе,Статус,Тип,Код\n06.10.2026,,,,\nАнна,10,Собран,Опт,11\nБорис,5,Ждем,ЯНДЕКС ФБС,12\nБорис,100,,НЕ ФБС,13';
const calls=[];const reader=async(url,name)=>{calls.push(name);return {body:url==='im'?main:way};};
const selection=requestSelection({live:false,anchor:'05.10.2026',type:'today'});
const result=await calculate(settings,selection,reader);assert.deepEqual(result.errors,[]);assert.equal(result.dashboard.main.today.data[0].score,6);assert.equal(result.dashboard.main.today.data[0].assembled,1);assert.equal(result.dashboard.wholesale.today.data.find(x=>x.name==='Анна').qty,10);assert.equal(result.dashboard.fbs.today.data[0].qty,5);assert.equal(result.dashboard.summary.today.find(x=>x.name==='Анна').shifts,1);assert.equal(result.dashboard.summary.today.find(x=>x.name==='Анна').total,16);const progressMatchesFixture=result.wholesaleProgress.stats.target==='06.10.2026';assert.equal(result.wholesaleProgress.stats.assembled,progressMatchesFixture?1:0);assert.equal(result.wholesaleProgress.stats.total,progressMatchesFixture?2:0);assert.deepEqual(result.dashboard.summary.today.find(x=>x.name==='Анна').shiftDates,['05.10.2026']);
result.updatedAt=Date.now();const bytes=workbook(result,selection,'all','summary');assert.equal(new DataView(bytes.buffer).getUint32(0,true),0x04034b50);assert(Buffer.from(bytes).includes(Buffer.from('formatCode="0"')));
assert.throws(()=>requestSelection({live:false,anchor:'31.02.2026'}));
const month=await calculate(settings,requestSelection({live:false,anchor:'15.09.2026',type:'month'}),async(url,name)=>{if(url==='im'){if(name!=='01.09.2026'&&name!=='02.09.2026')throw Object.assign(Error('missing'),{status:404});return {body:name==='01.09.2026'?main:'ФИО Сборщика,Статус,Помол,Раздел\nАнна,Собран,,Кофе'};}return {body:'ФИО,Кол-во шт в заказе,Статус,Тип\n01.10.2026,,,\nАнна,7,Собран,Опт'};});assert.equal(month.dashboard.wholesale.month.data[0].qty,7);assert.equal(month.dashboard.main.month.data.find(x=>x.name==='Анна').shifts,2);assert.equal(month.dashboard.main.month.data.find(x=>x.name==='Анна').average,1);
const ranked=summary({main:{month:{data:[{name:'А',score:100,shiftDates:['1','2']},{name:'Б',score:120,shiftDates:['1','2','3','4']}]}},wholesale:{},fbs:{}},'month');assert.equal(ranked[0].name,'А');
const progressTarget=vm.runInContext('sheetName(nextWorkday(moscowDate()))',context(settings,selection));
const withUnassigned=await calculate(settings,selection,async(url)=>({body:url==='im'?main:`ФИО,Кол-во шт в заказе,Статус,Тип,Код\n${progressTarget},,,,\nАнна,10,Собран,Опт,P1\nБорис,10,Ждем,Опт,P2\n,10,,Опт,P3\n,0,,Опт,P4\n,10,Собран,ЯНДЕКС ФБС,PF\n,,,,`}));
assert.equal(withUnassigned.wholesaleProgress.stats.total,4);assert.equal(withUnassigned.wholesaleProgress.stats.assembled,1);assert.equal(withUnassigned.wholesaleProgress.stats.percent,25);
const assignedOnly=await calculate(settings,selection,async(url)=>({body:url==='im'?main:`ФИО,Кол-во шт в заказе,Статус,Тип,Код\n${progressTarget},,,,\nАнна,10,Собран,Опт,P1\nБорис,10,Ждем,Опт,P2`}));
assert.deepEqual(withUnassigned.dashboard,assignedOnly.dashboard,'shipment counts must not change employee points or ranking');assert.deepEqual(withUnassigned.reportOrders,assignedOnly.reportOrders,'shipment counts must not change exported order counts');
const OriginalDate=globalThis.Date;
try{
 for(const [clockValue,currentName,targetName,targetYear,targetDate] of [
  ['2026-09-30T09:00:00Z','Путевой лист Сентябрь','Путевой лист Октябрь',2026,'01.10.2026'],
  ['2026-07-31T09:00:00Z','Путевой лист Июль','Путевой лист Август',2026,'03.08.2026'],
  ['2026-12-31T09:00:00Z','Путевой лист Декабрь','Путевой лист Январь',2027,'01.01.2027']
 ]){
  const fixed=OriginalDate.parse(clockValue);globalThis.Date=class extends OriginalDate{constructor(...args){super(...(args.length?args:[fixed]));}static now(){return fixed;}};
  const seen=[],head=`ФИО,Кол-во шт в заказе,Статус,Тип,Код\n${targetDate},,,,`,record='\nАнна,5,Собран,Опт,A1';
  const boundaryReader=async(_url,name,_query,year)=>{seen.push([name,year]);return {body:head+(name===currentName?record:'')}};
  const progress=await shipments({config:{...config,sheetUrl:''},weights:{}},boundaryReader);
  assert.equal(progress.wholesaleProgress.stats.total,1,currentName+' falls back when the owning target sheet is empty');assert.equal(progress.wholesaleProgress.stats.assembled,1);assert.deepEqual(progress.errors,[]);
  assert.deepEqual(seen,[[currentName,targetYear-(targetName==='Путевой лист Январь'?1:0)],[targetName,targetYear]],'adjacent sheet requests carry their physical years');
  const overlap=await shipments({config:{...config,sheetUrl:''},weights:{}},async(_url,name)=>({body:head+record+(name===currentName?'\nБорис,9,Ждем,Опт,OLD':'')}));assert.equal(overlap.wholesaleProgress.stats.total,1,'owning sheet wins instead of counting copied rows twice');
  const missingOwner=await shipments({config:{...config,sheetUrl:''},weights:{}},async(_url,name)=>{if(name===targetName)throw Object.assign(Error('not created'),{status:404});return {body:head+record}});assert.equal(missingOwner.wholesaleProgress.stats.total,1,'a missing target sheet still permits an existing adjacent block');assert.deepEqual(missingOwner.errors,[]);
  const unavailableOwner=await shipments({config:{...config,sheetUrl:''},weights:{}},async(_url,name)=>{if(name===targetName)throw Object.assign(Error('temporarily unavailable'),{status:502});return {body:head+record}});
  assert.equal(unavailableOwner.wholesaleProgress.stats.total,1,'an upstream failure must preserve the adjacent fallback');
  assert(unavailableOwner.errors.some(message=>message.includes(targetName)&&message.includes('temporarily unavailable')),'a partial-source failure must stay visible beside fallback shipment counts');
 }
 const fixed=OriginalDate.parse('2026-10-08T09:00:00Z');globalThis.Date=class extends OriginalDate{constructor(...args){super(...(args.length?args:[fixed]));}static now(){return fixed;}};
 const seen=[];await shipments({config:{...config,sheetUrl:''},weights:{}},async(_url,name,_query,year)=>{seen.push([name,year]);return {body:'ФИО,Кол-во шт в заказе,Статус,Тип,Код\n09.10.2026,,,,\nАнна,5,Собран,Опт,A1'}});assert.deepEqual(seen,[['Путевой лист Октябрь',2026]],'ordinary days do not add an unnecessary source request');
 const unavailable=await shipments({config:{...config,sheetUrl:''},weights:{}},async()=>{throw Object.assign(Error('upstream unavailable'),{status:502})});assert.equal(unavailable.wholesaleProgress.stats,null);assert(unavailable.errors.some(message=>message.includes('upstream unavailable')),'missing all sheets remains a visible failure');
}finally{globalThis.Date=OriginalDate;}
console.log('PASS: score parity, FBS/weights/shifts, XLSX, invalid dates and shipment month/year/weekend fallback without duplicate source reads or orders');
