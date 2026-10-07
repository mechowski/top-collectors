import assert from 'node:assert/strict';
import vm from 'node:vm';
import {calculate,context,requestSelection,workbook} from '../../server/services/engine.mjs';
const config={sheetUrl:'im',wholesaleSheetUrl:'way',nameCol:'0',statusCol:'1',grindCol:'2',wholesaleNameCol:'0',wholesaleQtyCol:'1',fbsTypeCol:3};
const settings={config,weights:{columnIndex:3,columnHeader:'Раздел',multipliers:{кофе:2}}};
const selection=requestSelection({live:false,anchor:'05.10.2026',type:'today'});
const header='ФИО Сборщика,Статус,Помол,Раздел,Код\n';
const main=header+'Анна,Собран,,Кофе,A1\n АННА ,Собран,,Кофе,A1\nАнна,Собран,,Кофе,A2\nБорис,Собран,,Кофе,B1\nБорис,Собран,,Кофе,A2\nБорис,Ждем,,Кофе,PENDING';
const way='ФИО,Кол-во шт в заказе,Статус,Тип,Код\n06.10.2026,,,,\nАнна,10,Собран,Опт,O1\nАнна,10,Собран,Опт,O1\nАнна,5,Собран,Опт,A1\nАнна,3,Собран,ЯНДЕКС ФБС,F1\nАнна,3,Собран,ЯНДЕКС ФБС,F1\nБорис,7,Ждем,Опт,WIP';
const reader=async(url,name)=>({body:url==='way'?way:name==='05.10.2026'?main:header});
// Run the pre-existing score loaders independently from export metadata collection.
const baselineContext=context(settings,selection,reader);
const baseline=JSON.parse(JSON.stringify(await vm.runInContext('(async()=>{const main=await loadMainData();const {wholesale,fbs}=await loadWholesaleData();return {main,wholesale,fbs,overall:buildOverallStats(main,wholesale,fbs)};})()',baselineContext)));
const result=await calculate(settings,selection,reader);
for(const key of ['main','wholesale','fbs','overall'])assert.deepEqual(result.dashboard[key],baseline[key],key+' must retain all existing metrics');
assert.equal(result.dashboard.main.today.data.find(row=>row.name==='Анна').score,6);
assert.equal(result.dashboard.wholesale.today.data.find(row=>row.name==='Анна').qty,25);
const report=result.reportOrders.periods.today;
assert.deepEqual(report.main,{people:{анна:2,борис:2},total:3,warnings:[]});
assert.equal(report.wholesale.people.анна,2);assert.equal(report.fbs.people.анна,1);
assert.equal(report.summary.people.анна,4);assert.equal(report.summary.people.борис,2);assert.equal(report.summary.total,5);
assert(!JSON.stringify(result.dashboard).includes('reportOrders'));
function unzip(bytes){const buffer=Buffer.from(bytes),parts=new Map();let offset=0;while(buffer.readUInt32LE(offset)===0x04034b50){const size=buffer.readUInt32LE(offset+18),nameLength=buffer.readUInt16LE(offset+26),extra=buffer.readUInt16LE(offset+28),start=offset+30+nameLength+extra;parts.set(buffer.subarray(offset+30,offset+30+nameLength).toString(),buffer.subarray(start,start+size).toString());offset=start+size;}return parts;}
result.updatedAt=Date.now();
const sheets=unzip(workbook(result,selection,'all'));
const xml=sheets.get('xl/worksheets/sheet1.xml');
assert(xml.includes('Собрано уникальных заказов'));assert(xml.includes('Всего собрано уникальных заказов'));
assert(xml.includes('<c r="E8" s="4"><v>5</v></c>'));assert(xml.includes('autoFilter ref="A5:E7"'));
assert(sheets.get('xl/worksheets/sheet2.xml').includes('<c r="F8" s="4"><v>3</v></c>'));
const mainOnly={config:{...config,wholesaleSheetUrl:''},weights:settings.weights};
for(const [fixture,expected] of [['Анна,Собран,,Кофе,A1',1],['Анна,Собран,,Кофе,A1\nАнна,Собран,,Кофе,A1',1],['Анна,Собран,,Кофе,A1\nАнна,Собран,,Кофе,A2',2]]){
 const single=await calculate(mainOnly,selection,async(_,date)=>({body:header+(date==='05.10.2026'?fixture:'')}));assert.equal(single.reportOrders.periods.today.main.people.анна,expected);assert.equal(single.reportOrders.periods.today.summary.total,expected);
}
const weekly=await calculate(mainOnly,requestSelection({live:false,anchor:'05.10.2026',type:'week'}),async(_,date)=>({body:header+(['05.10.2026','06.10.2026'].includes(date)?'Анна,Собран,,Кофе,001':'')}));
assert.equal(weekly.reportOrders.periods.week.main.total,1);assert.equal(weekly.dashboard.main.week.data[0].assembled,2);
const reordered=await calculate({config:{...mainOnly.config,columnHeaders:header.trim().split(',')},weights:settings.weights},selection,async(_,date)=>({body:'Код,Раздел,Статус,ФИО Сборщика,Помол\n'+(date==='05.10.2026'?'001,Кофе,Собран,Анна,\n1,Кофе,Собран,Анна,':'')}));
assert.equal(reordered.reportOrders.periods.today.main.total,2,'leading zero IDs are distinct and columns follow headers');
const missing=await calculate(mainOnly,selection,async(_,date)=>({body:'ФИО Сборщика,Статус,Помол,Раздел\n'+(date==='05.10.2026'?'Анна,Собран,,Кофе':'')}));
assert(missing.reportOrders.periods.today.main.warnings.length);assert.equal(missing.errors.length,0,'order warnings must not change dashboard warnings');missing.updatedAt=Date.now();
const missingXml=unzip(workbook(missing,selection,'selected','main')).get('xl/worksheets/sheet1.xml');assert(missingXml.includes('Не найден однозначный столбец ID'));assert(missingXml.includes('—'));
const blank=await calculate(mainOnly,selection,async(_,date)=>({body:header+(date==='05.10.2026'?'Анна,Собран,,Кофе,':'')}));assert(blank.reportOrders.periods.today.main.warnings.some(text=>text.includes('без ID')));
const month=await calculate(mainOnly,requestSelection({live:false,anchor:'05.10.2026',type:'month'}),reader);month.updatedAt=Date.now();const monthXml=unzip(workbook(month,requestSelection({live:false,anchor:'05.10.2026',type:'month'}),'selected','main')).get('xl/worksheets/sheet1.xml');assert(monthXml.includes('IF(F6&gt;0,C6/F6,0)'));assert(monthXml.includes('Собрано уникальных заказов'));
console.log('PASS: unique orders per person, repeated rows/days/sections, shared IDs global union, pending orders excluded, column remapping, unchanged scores/quantities, monthly XLSX formulas, footer/filter and missing-ID warnings without UI changes.');
