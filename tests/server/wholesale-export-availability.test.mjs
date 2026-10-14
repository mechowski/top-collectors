import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {calculate,context,requestSelection,workbook} from '../../server/services/engine.mjs';

const settings={
  config:{sheetUrl:'im',wholesaleSheetUrl:'way',nameCol:'0',statusCol:'1',grindCol:'2',
    wholesaleNameCol:'0',wholesaleQtyCol:'1',fbsTypeCol:3},
  weights:{columnIndex:3,columnHeader:'Раздел',multipliers:{кофе:2}}
};
const mainHeader='ФИО Сборщика,Статус,Помол,Раздел,Код';
const main=mainHeader+'\nАнна,Собран,,Кофе,I1\nБорис,Собран,,Кофе,I2';
const wayHeader='ФИО,Кол-во шт в заказе,Статус,Тип,Код';
const october=wayHeader+'\n15.10.2026,,,,\nАнна,10,Собран,Опт,\nАнна,0,Собран,Опт,\nБорис,3,Собран,Опт,\nБорис,2,Ждем,Опт,P1\nАнна,4,Собран,ЯНДЕКС ФБС,F1';
const OriginalDate=globalThis.Date;
function setClock(instant){
  const fixed=OriginalDate.parse(instant);
  globalThis.Date=class extends OriginalDate {
    constructor(...args){super(...(args.length?args:[fixed]));}
    static now(){return fixed;}
  };
}
async function load({selection=requestSelection({type:'month'}),missing='Путевой лист Ноябрь',status=404,body=october}={}){
  const result=await calculate(settings,selection,async(url,name)=>{
    if(url==='im')return {body:name==='14.10.2026'?main:mainHeader};
    if(name===missing)throw Object.assign(Error(status===404?'not created':'upstream unavailable'),{status});
    return {body:name==='Путевой лист Октябрь'?body:wayHeader};
  },{includeShipments:false});
  result.updatedAt=Date.now();
  return {result,selection};
}
async function readStaticReport(selection,status=404){
  const config={...settings.config,
    sheetUrl:'https://docs.google.com/spreadsheets/d/im-fixture/edit',
    wholesaleSheetUrl:'https://docs.google.com/spreadsheets/d/way-fixture/edit'};
  const browser=context({...settings,config},selection,async(url,name)=>{
    if(url===config.sheetUrl)return name==='14.10.2026'?main:mainHeader;
    if(name==='Путевой лист Ноябрь')throw Object.assign(Error('fixture source failure'),{status});
    return october;
  });
  // Static hosting reads CSV itself rather than receiving server report metadata.
  // Execute its actual public readReportOrders function with isolated storage.
  const source=readFileSync(new URL('../../public/js/export.js',import.meta.url),'utf8').split('function exportWarnings')[0];
  vm.runInContext(source,browser);
  return JSON.parse(JSON.stringify(await vm.runInContext('readReportOrders("month",state.config,"selected","summary")',browser)));
}
function worksheetXml(bytes){
  const data=Buffer.from(bytes),parts=new Map();let offset=0;
  while(data.readUInt32LE(offset)===0x04034b50){
    const size=data.readUInt32LE(offset+18),nameLength=data.readUInt16LE(offset+26),extra=data.readUInt16LE(offset+28);
    const start=offset+30+nameLength+extra;
    parts.set(data.subarray(offset+30,offset+30+nameLength).toString(),data.subarray(start,start+size).toString());
    offset=start+size;
  }
  return parts.get('xl/worksheets/sheet1.xml');
}
function lastCell(xml,column){
  const cells=[...xml.matchAll(new RegExp(`<c r="${column}\\d+"[^>]*>([\\s\\S]*?)<\\/c>`,'g'))];
  assert(cells.length,'export contains column '+column);
  return cells.at(-1)[1];
}
function assertExportCount({result,selection},expected){
  const opt=worksheetXml(workbook(result,selection,'selected','wholesale'));
  const summary=worksheetXml(workbook(result,selection,'selected','summary'));
  assert(opt.includes('Собрано ОПТ (строк «Собран»)'));
  assert(summary.includes('Собрано ОПТ (строк «Собран»)'));
  if(expected===null){
    assert(lastCell(opt,'F').includes('—'),'unknown OPT total remains a dash');
    assert(lastCell(summary,'G').includes('—'),'summary OPT total remains a dash');
    assert(lastCell(summary,'H').includes('—'),'combined total must not appear complete when OPT is unknown');
  }else{
    assert.equal(lastCell(opt,'F'),`<v>${expected}</v>`,'OPT footer contains the actual assembled-row count');
    assert.equal(lastCell(summary,'G'),`<v>${expected}</v>`,'summary OPT footer contains the same actual count');
    assert.equal(lastCell(summary,'H'),`<v>${result.reportOrders.periods.month.main.total+expected}</v>`);
    const counts=[...opt.matchAll(/<c r="F(\d+)"[^>]*>([\s\S]*?)<\/c>/g)].filter(match=>Number(match[1])>=6);
    assert(counts.every(match=>/^<v>\d+<\/v>$/.test(match[2])),
      'known OPT counts, including zero, are numeric for every employee and the footer');
  }
}
function assertKnownRows(loaded){
  const {result}=loaded,report=result.reportOrders.periods.month;
  assert.deepEqual(report.wholesale,{people:{анна:2,борис:1},total:3,warnings:[]},
    'OPT counts assembled rows by collector even when quantity is zero and order IDs are absent');
  assert.equal(report.summary.people.анна,3);
  assert.equal(report.summary.people.борис,2);
  assert.equal(report.summary.total,5);
  assert.deepEqual(report.summary.warnings,[]);
  assertExportCount(loaded,3);
  const opt=worksheetXml(workbook(result,loaded.selection,'selected','wholesale'));
  const summary=worksheetXml(workbook(result,loaded.selection,'selected','summary'));
  assert(opt.includes('<c r="F6" s="4"><v>2</v></c>'),'Anna has two assembled OPT rows in the file');
  assert(opt.includes('<c r="F7" s="5"><v>1</v></c>'),'Boris has one assembled OPT row in the file');
  assert(summary.includes('<c r="G6" s="4"><v>2</v></c>'));
  assert(summary.includes('<c r="G7" s="5"><v>1</v></c>'));
}

try{
  setClock('2026-10-14T09:00:00Z');
  for(const selection of [requestSelection({type:'month'}),requestSelection({live:false,anchor:'14.10.2026',type:'month'})]){
    const missing=await load({selection}),available=await load({selection,missing:null});
    assertKnownRows(missing);
    assert.deepEqual(missing.result.dashboard,available.result.dashboard,
      'ignoring an absent optional future sheet preserves every existing score, quantity, shift and ranking');
    assert.equal(missing.result.dashboard.wholesale.month.data.find(row=>row.name==='Анна').qty,10);
    assert.equal(missing.result.dashboard.wholesale.month.data.find(row=>row.name==='Борис').qty,5,
      'pending OPT quantities retain their existing contribution to points');
    assert.equal(missing.result.dashboard.fbs.month.data.find(row=>row.name==='Анна').qty,4,
      'FBS remains in old points but contributes no assembled OPT row');
    assert.equal(missing.result.dashboard.summary.month.find(row=>row.name==='Анна').total,16);
    assert.equal(missing.result.dashboard.summary.month.find(row=>row.name==='Борис').total,7);
    const staticReport=await readStaticReport(selection);
    assert.deepEqual(staticReport.wholesale,missing.result.reportOrders.periods.month.wholesale,
      'static CSV export and server export use the same optional-source availability policy');
    assertKnownRows({selection,result:{...available.result,
      reportOrders:{...available.result.reportOrders,periods:{month:staticReport}}}});
  }

  const repeatedIds=october.replace('Анна,10,Собран,Опт,','Анна,10,Собран,Опт,SAME')
    .replace('Анна,0,Собран,Опт,','Анна,0,Собран,Опт,SAME')
    .replace('Борис,3,Собран,Опт,','Борис,3,Собран,Опт,SAME');
  assertKnownRows(await load({body:repeatedIds}));

  const emptyCount=await load({body:october.replaceAll(',Собран,Опт,',',Ждем,Опт,')});
  assert.deepEqual(emptyCount.result.reportOrders.periods.month.wholesale,{people:{},total:0,warnings:[]});
  assertExportCount(emptyCount,0);

  for(const options of [
    {missing:'Путевой лист Октябрь'},
    {body:october.replace(',Статус,',',Примечание,')},
    {status:502}
  ]){
    const unavailable=await load(options);
    assert(unavailable.result.reportOrders.periods.month.wholesale.warnings.length,
      'required-source, malformed-header and non-absence upstream failures remain visible');
    assertExportCount(unavailable,null);
    if(options.status===502){
      const staticReport=await readStaticReport(unavailable.selection,502);
      assert(staticReport.wholesale.warnings.length,'static export preserves upstream failures other than absence');
      assertExportCount({selection:unavailable.selection,result:{...unavailable.result,
        reportOrders:{...unavailable.result.reportOrders,periods:{month:staticReport}}}},null);
    }
  }

  setClock('2026-10-30T09:00:00Z');
  const boundary=await load();
  assert(boundary.result.reportOrders.periods.month.wholesale.warnings.some(message=>message.includes('Ноябрь')),
    'November 2 is required on the last October workday');
  assertExportCount(boundary,null);

  setClock('2026-11-09T09:00:00Z');
  const archive=await load({selection:requestSelection({live:false,anchor:'14.10.2026',type:'month'})});
  assert(archive.result.reportOrders.periods.month.wholesale.warnings.some(message=>message.includes('Ноябрь')),
    'a closed historical month still requires its complete original waybill range');
  assertExportCount(archive,null);
}finally{globalThis.Date=OriginalDate;}

console.log('PASS: current-month OPT Excel counts, optional future sheet availability, unchanged scores/FBS/shifts, row counts without IDs, numeric zero and required-source/header/upstream warnings');
