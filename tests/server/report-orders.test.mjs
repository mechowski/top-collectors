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
assert.deepEqual(report.wholesale,{people:{анна:3},total:3,warnings:[]},'OPT counts each assembled row, including repeated IDs');
assert.equal(report.fbs,undefined,'FBS has no new order statistics');
assert.equal(report.summary.people.анна,5);assert.equal(report.summary.people.борис,2);assert.equal(report.summary.total,6);
assert(!JSON.stringify(result.dashboard).includes('reportOrders'));
function unzip(bytes){const buffer=Buffer.from(bytes),parts=new Map();let offset=0;while(buffer.readUInt32LE(offset)===0x04034b50){const size=buffer.readUInt32LE(offset+18),nameLength=buffer.readUInt16LE(offset+26),extra=buffer.readUInt16LE(offset+28),start=offset+30+nameLength+extra;parts.set(buffer.subarray(offset+30,offset+30+nameLength).toString(),buffer.subarray(start,start+size).toString());offset=start+size;}return parts;}
result.updatedAt=Date.now();
const sheets=unzip(workbook(result,selection,'all'));
const xml=sheets.get('xl/worksheets/sheet1.xml');
assert(xml.includes('Всего собрано заказов'));
assert(xml.includes('Собрано ИМ (уникальных заказов)'));assert(xml.includes('Собрано ОПТ (строк «Собран»)'));assert(!xml.includes('Собрано ФБС'));
for(const [cell,value] of [['E6',2],['F6',3],['G6',5],['E7',2],['F7',0],['G7',2],['E8',3],['F8',3],['G8',6]])assert(xml.includes(`<c r="${cell}" s="${Number(cell.slice(1))%2===0?4:5}"><v>${value}</v></c>`),cell+' breakdown value');
assert(xml.includes('autoFilter ref="A5:G7"'));
assert(sheets.get('xl/worksheets/sheet2.xml').includes('<c r="F8" s="4"><v>3</v></c>'));
assert(sheets.get('xl/worksheets/sheet3.xml').includes('<c r="D6" s="4"><v>3</v></c>'));
const fbsXml=sheets.get('xl/worksheets/sheet4.xml');assert(!fbsXml.includes('Всего собрано'));assert(!fbsXml.includes('уникальных'));assert(fbsXml.includes('autoFilter ref="A5:C6"'));assert.equal(result.dashboard.summary.today.find(row=>row.name==='Анна').total,37,'FBS still contributes six points');
const mainOnly={config:{...config,wholesaleSheetUrl:''},weights:settings.weights};
for(const [fixture,expected] of [['Анна,Собран,,Кофе,A1',1],['Анна,Собран,,Кофе,A1\nАнна,Собран,,Кофе,A1',1],['Анна,Собран,,Кофе,A1\nАнна,Собран,,Кофе,A2',2]]){
 const single=await calculate(mainOnly,selection,async(_,date)=>({body:header+(date==='05.10.2026'?fixture:'')}));assert.equal(single.reportOrders.periods.today.main.people.анна,expected);assert.equal(single.reportOrders.periods.today.summary.total,expected);
}
const weekly=await calculate(mainOnly,requestSelection({live:false,anchor:'05.10.2026',type:'week'}),async(_,date)=>({body:header+(['05.10.2026','06.10.2026'].includes(date)?'Анна,Собран,,Кофе,001':'')}));
assert.equal(weekly.reportOrders.periods.week.main.total,1);assert.equal(weekly.dashboard.main.week.data[0].assembled,2);
const reordered=await calculate({config:{...mainOnly.config,columnHeaders:header.trim().split(',')},weights:settings.weights},selection,async(_,date)=>({body:'Код,Раздел,Статус,ФИО Сборщика,Помол\n'+(date==='05.10.2026'?'001,Кофе,Собран,Анна,\n1,Кофе,Собран,Анна,':'')}));
assert.equal(reordered.reportOrders.periods.today.main.total,2,'leading zero IDs are distinct and columns follow headers');
const missing=await calculate(mainOnly,selection,async(_,date)=>({body:'ФИО Сборщика,Статус,Помол,Раздел\n'+(date==='05.10.2026'?'Анна,Собран,,Кофе':'')}));
assert.deepEqual(missing.reportOrders.periods.today.main,{people:{},total:0,warnings:[]});assert.equal(missing.errors.length,0);assert.equal(missing.dashboard.main.today.data[0].score,2);missing.updatedAt=Date.now();
const missingXml=unzip(workbook(missing,selection,'selected','main')).get('xl/worksheets/sheet1.xml');assert(missingXml.includes('<c r="F6" s="4"><v>0</v></c>'));assert(missingXml.includes('<c r="F7" s="5"><v>0</v></c>'));assert(!missingXml.includes('<t xml:space="preserve">—</t>'));
const blank=await calculate(mainOnly,selection,async(_,date)=>({body:header+(date==='05.10.2026'?'Анна,Собран,,Кофе,':'')}));assert.deepEqual(blank.reportOrders.periods.today.main,{people:{},total:0,warnings:[]});assert.equal(blank.dashboard.main.today.data[0].assembled,1);
const mixedIds=await calculate(settings,selection,async(url,date)=>({body:url==='way'?way:header+(date==='05.10.2026'?'Анна,Собран,,Кофе,A1\nАнна,Собран,,Кофе,\nАнна,Собран,,Кофе,A1\nБорис,Собран,,Кофе,   ':'')}));
assert.deepEqual(mixedIds.reportOrders.periods.today.main,{people:{анна:1},total:1,warnings:[]});assert.equal(mixedIds.reportOrders.periods.today.summary.total,4);assert.equal(mixedIds.dashboard.main.today.data.find(row=>row.name==='Анна').assembled,3);
mixedIds.updatedAt=Date.now();const mixedIdsXml=unzip(workbook(mixedIds,selection,'selected','summary')).get('xl/worksheets/sheet1.xml');assert(mixedIdsXml.includes('<c r="E6" s="4"><v>1</v></c>'));assert(mixedIdsXml.includes('<c r="E7" s="5"><v>0</v></c>'));assert(!mixedIdsXml.includes('<t xml:space="preserve">—</t>'));
const mixedMonthSelection=requestSelection({live:false,anchor:'05.10.2026',type:'month'});
const mixedSchema=await calculate(mainOnly,mixedMonthSelection,async(_,date)=>({body:date==='05.10.2026'?header+'Анна,Собран,,Кофе,A1':'ФИО Сборщика,Статус,Помол,Раздел\nБорис,Собран,,Кофе'}));assert.deepEqual(mixedSchema.reportOrders.periods.month.main,{people:{анна:1},total:1,warnings:[]},'days without ID columns contribute zero and do not erase valid orders');
const mixedMonth=await calculate(mainOnly,mixedMonthSelection,async(_,date)=>({body:date==='05.10.2026'?header+'Анна,Собран,,Кофе,A1\nАнна,Собран,,Кофе,A1':date==='02.10.2026'?'\n,,,\n,,,':'ФИО Сборщика,Статус,Помол,Раздел\nБорис,Ждем,,Кофе'}));
assert.deepEqual(mixedMonth.reportOrders.periods.month.main,{people:{анна:1},total:1,warnings:[]},'empty and pending-only days cannot invalidate IDs from assembled orders');
mixedMonth.updatedAt=Date.now();const mixedMonthXml=unzip(workbook(mixedMonth,mixedMonthSelection,'selected','main')).get('xl/worksheets/sheet1.xml');assert(!mixedMonthXml.includes('<t xml:space="preserve">—</t>'));assert(mixedMonthXml.includes('<c r="H8" s="4"><v>1</v></c>'));
const month=await calculate(mainOnly,requestSelection({live:false,anchor:'05.10.2026',type:'month'}),reader);month.updatedAt=Date.now();const monthXml=unzip(workbook(month,requestSelection({live:false,anchor:'05.10.2026',type:'month'}),'selected','main')).get('xl/worksheets/sheet1.xml');assert(monthXml.includes('IF(F6&gt;0,C6/F6,0)'));assert(monthXml.includes('Собрано уникальных заказов'));
const summaryMonth=unzip(workbook(month,requestSelection({live:false,anchor:'05.10.2026',type:'month'}),'selected','summary')).get('xl/worksheets/sheet1.xml');assert(summaryMonth.includes('IF(D6&gt;0,C6/D6,0)'));assert(summaryMonth.includes('Собрано ОПТ (строк «Собран»)'));assert(summaryMonth.includes('autoFilter ref="A5:H7"'));
const partial=structuredClone(result);partial.reportOrders.periods.today.wholesale.warnings=['Нет статуса в путевом'];partial.reportOrders.periods.today.summary.warnings=['Нет статуса в путевом'];
const partialXml=unzip(workbook(partial,selection,'selected','summary')).get('xl/worksheets/sheet1.xml');assert(partialXml.includes('<c r="E6" s="4"><v>2</v></c>'));assert(partialXml.includes('<c r="F6" s="4" t="inlineStr"><is><t xml:space="preserve">—</t>'));assert(partialXml.includes('<c r="G6" s="4" t="inlineStr"><is><t xml:space="preserve">—</t>'));
const legacy=structuredClone(result);legacy.reportOrders.version=1;
const legacyXml=unzip(workbook(legacy,selection,'selected','summary')).get('xl/worksheets/sheet1.xml');assert(legacyXml.includes('<c r="F6" s="4" t="inlineStr"><is><t xml:space="preserve">—</t>'));assert(legacyXml.includes('недоступно для этого сохранённого отчёта'),'old unique OPT counts must not be labelled as row counts on stale fallback');
// A waybill needs no order ID and quantities do not determine the assembled-row count.
const noIdWay='ФИО,Кол-во шт в заказе,Статус,Тип\n06.10.2026,,,\nАнна,10,Собран,Опт\n АННА ,0, собран ,Опт\nАнна,,Собран,Опт\nБорис,2,Собран,Опт\nБорис,3,Ждем,Опт\nАнна,100,Собран,ОЗОН ФБС\nАнна,100,Собран,ВБ ФБС\nАнна,100,Собран,ЯНДЕКС ФБС\n,9,Собран,Опт\n07.10.2026,,,\nАнна,50,Собран,Опт';
const withoutId=await calculate(settings,selection,async(url,name)=>({body:url==='way'?noIdWay:name==='05.10.2026'?main:header}));
assert.deepEqual(withoutId.reportOrders.periods.today.wholesale,{people:{анна:3,борис:1},total:4,warnings:[]});
assert.equal(withoutId.reportOrders.periods.today.summary.total,7);assert.equal(withoutId.dashboard.fbs.today.data[0].qty,300);
const noIdBaselineContext=context(settings,selection,async(url,name)=>({body:url==='way'?noIdWay:name==='05.10.2026'?main:header}));
const noIdBaseline=JSON.parse(JSON.stringify(await vm.runInContext('(async()=>{const main=await loadMainData();const {wholesale,fbs}=await loadWholesaleData();return {main,wholesale,fbs,overall:buildOverallStats(main,wholesale,fbs)};})()',noIdBaselineContext)));
for(const key of ['main','wholesale','fbs','overall'])assert.deepEqual(withoutId.dashboard[key],noIdBaseline[key]);
withoutId.updatedAt=Date.now();const noIdXml=unzip(workbook(withoutId,selection,'selected','summary')).get('xl/worksheets/sheet1.xml');assert(noIdXml.includes('<c r="F8" s="4"><v>4</v></c>'));assert(!noIdXml.includes('<t xml:space="preserve">—</t>'));
const boundary=await calculate(settings,requestSelection({live:false,anchor:'28.09.2026',type:'week'}),async(url,name)=>({body:url==='im'?header:'ФИО,Кол-во шт в заказе,Статус,Тип\n01.10.2026,,,\nАнна,5,Собран,Опт'+(name==='Путевой лист Сентябрь'?'\nАнна,5,Собран,Опт':'')}));
assert.deepEqual(boundary.reportOrders.periods.week.wholesale,{people:{анна:1},total:1,warnings:[]},'the physical October sheet owns overlapping dates');
// A count-only collector must appear in the file even when the score loader
// correctly omits their zero/empty/negative quantities from the on-site ranking.
const countOnlyWay='ФИО,Кол-во шт в заказе,Статус,Тип\n06.10.2026,,,\n Ёлкин  Пётр ,0,Собран,Опт\nЕЛКИН ПЕТР,,Собран,Опт\nЁлкин Пётр,-1,Собран,Опт\nБорис,5,Собран,Опт\nФёдор,0,Собран,ОЗОН ФБС';
const countOnlySettings={config:{...config,sheetUrl:''},weights:{}};
const countOnly=await calculate(countOnlySettings,selection,async()=>({body:countOnlyWay}),{includeShipments:false});countOnly.updatedAt=Date.now();
assert.deepEqual(countOnly.reportOrders.periods.today.wholesale,{people:{'елкин петр':3,борис:1},total:4,warnings:[]});assert.equal(countOnly.reportOrders.periods.today.names['елкин петр'],'Ёлкин Пётр');
assert.equal(countOnly.dashboard.wholesale.today.data.length,1);assert.equal(countOnly.dashboard.wholesale.today.data[0].name,'Борис');assert.equal(countOnly.dashboard.summary.today[0].total,5);
const dashboardBefore=structuredClone(countOnly.dashboard),countOnlySheets=unzip(workbook(countOnly,selection,'all'));
for(const number of [1,3]){
 const xml=countOnlySheets.get(`xl/worksheets/sheet${number}.xml`);assert(xml.includes('Ёлкин Пётр'),'missing score-ranking collector appears in exported summary/OPT');assert(xml.includes('<c r="C7" s="5"><v>0</v></c>'),'count-only score remains zero');assert(xml.includes(`<c r="${number===1?'F':'D'}7" s="5"><v>3</v></c>`));assert(xml.includes(`<c r="${number===1?'F':'D'}8" s="4"><v>4</v></c>`),'footer matches all collectors');assert(xml.includes(`autoFilter ref="A5:${number===1?'G':'D'}7"`));assert(!xml.includes('Фёдор'),'FBS has no new count-only employee');
}
assert(!countOnlySheets.get('xl/worksheets/sheet2.xml').includes('Ёлкин Пётр'),'OPT-only employees are not inserted into the IM file');assert.deepEqual(countOnly.dashboard,dashboardBefore,'export-only rows do not mutate any on-site ranking');
const countOnlyMonth=await calculate(countOnlySettings,mixedMonthSelection,async()=>({body:countOnlyWay}),{includeShipments:false});countOnlyMonth.updatedAt=Date.now();
const countOnlyMonthlyXml=unzip(workbook(countOnlyMonth,mixedMonthSelection,'selected','wholesale')).get('xl/worksheets/sheet1.xml');assert(countOnlyMonthlyXml.includes('IF(D7&gt;0,C7/D7,0)'),'new monthly row retains the existing average formula');assert(countOnlyMonthlyXml.includes('<c r="D7" s="5"><v>0</v></c>'),'count-only collector gains no old shift metric');assert(countOnlyMonthlyXml.includes('<c r="F7" s="5"><v>3</v></c>'));
const onlyZero=await calculate(countOnlySettings,selection,async()=>({body:'ФИО,Кол-во шт в заказе,Статус,Тип\n06.10.2026,,,\nАнна,,Собран,Опт'}),{includeShipments:false});onlyZero.updatedAt=Date.now();assert.deepEqual(onlyZero.dashboard.summary.today,[]);
const onlyZeroXml=unzip(workbook(onlyZero,selection,'selected','wholesale')).get('xl/worksheets/sheet1.xml');assert(onlyZeroXml.includes('Анна'));assert(onlyZeroXml.includes('<c r="D6" s="4"><v>1</v></c>'));assert(onlyZeroXml.includes('autoFilter ref="A5:D6"'));
const oldNames=structuredClone(countOnly);delete oldNames.reportOrders.periods.today.names;const oldNamesXml=unzip(workbook(oldNames,selection,'selected','wholesale')).get('xl/worksheets/sheet1.xml');assert(oldNamesXml.includes('елкин петр'),'saved archives without additive display-name metadata still expose every counted collector');
const partialCountOnly=structuredClone(countOnly);partialCountOnly.reportOrders.periods.today.main.warnings=['ИМ временно недоступен'];partialCountOnly.reportOrders.periods.today.summary.warnings=['ИМ временно недоступен'];const partialCountOnlyXml=unzip(workbook(partialCountOnly,selection,'selected','summary')).get('xl/worksheets/sheet1.xml');assert(partialCountOnlyXml.includes('Ёлкин Пётр'),'a warning in IM cannot hide a known OPT collector');assert(partialCountOnlyXml.includes('<c r="F7" s="5"><v>3</v></c>'));assert(partialCountOnlyXml.includes('ИМ временно недоступен'));
const reservedNames=await calculate(countOnlySettings,selection,async()=>({body:'ФИО,Кол-во шт в заказе,Статус,Тип\n06.10.2026,,,\nconstructor,0,Собран,Опт\n__proto__,0,Собран,Опт'}),{includeShipments:false});reservedNames.updatedAt=Date.now();assert.equal(reservedNames.reportOrders.periods.today.summary.people.constructor,1);assert.equal(reservedNames.reportOrders.periods.today.summary.people.__proto__,1,'person keys are data rather than inherited object properties');assert.equal(reservedNames.reportOrders.periods.today.summary.total,2);assert.equal(Object.getPrototypeOf(reservedNames.reportOrders.periods.today.summary.people),Object.prototype);assert.doesNotThrow(()=>workbook(reservedNames,selection,'selected','summary'));
console.log('PASS: IM dedup/missing IDs, OPT assembled rows including export-only collectors, FBS points, unchanged UI/score metrics, monthly formulas, totals and filters');
