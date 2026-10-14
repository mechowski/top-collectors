import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {DashboardService,revision} from '../../server/services/service.mjs';
import {calculate,requestSelection,workbook,REPORT_ORDERS_VERSION} from '../../server/services/engine.mjs';
import {sourceIdentity} from '../../server/repositories/month-archives.mjs';

const OriginalDate=globalThis.Date,fixed=OriginalDate.parse('2026-10-14T09:00:00Z');
const settings={config:{sheetUrl:'im',wholesaleSheetUrl:'way',nameCol:'0',statusCol:'1',grindCol:'2',
  wholesaleNameCol:'0',wholesaleQtyCol:'1',fbsTypeCol:3},
  weights:{columnIndex:3,columnHeader:'Раздел',multipliers:{кофе:2}}};
const mainHeader='ФИО Сборщика,Статус,Помол,Раздел,Код';
const main=mainHeader+'\nАнна,Собран,,Кофе,I1\nБорис,Собран,,Кофе,I2';
const wayHeader='ФИО,Кол-во шт в заказе,Статус,Тип,Код';
const october=wayHeader+'\n15.10.2026,,,,\nАнна,10,Собран,Опт,\nАнна,0,Собран,Опт,\nБорис,3,Собран,Опт,\nБорис,2,Ждем,Опт,P1\nАнна,4,Собран,ЯНДЕКС ФБС,F1';
const legacyVersion=createHash('sha256').update('server-snapshots-v6-verified-tabs').update(JSON.stringify(settings)).digest('hex');
const warning='Путевой лист Ноябрь: не удалось прочитать данные заказов.';

function worksheetXml(bytes){
  const data=Buffer.from(bytes);let offset=0;
  while(data.readUInt32LE(offset)===0x04034b50){
    const size=data.readUInt32LE(offset+18),nameLength=data.readUInt16LE(offset+26),extra=data.readUInt16LE(offset+28);
    const start=offset+30+nameLength+extra;
    if(data.subarray(offset+30,offset+30+nameLength).toString()==='xl/worksheets/sheet1.xml')return data.subarray(start,start+size).toString();
    offset=start+size;
  }
  throw Error('Workbook has no first worksheet');
}
function footerCount(xml,column){
  const cells=[...xml.matchAll(new RegExp(`<c r="${column}\\d+"[^>]*>([\\s\\S]*?)<\\/c>`,'g'))];
  assert(cells.length,'workbook contains '+column);
  return cells.at(-1)[1];
}

let pg,readerCalls=0,engineCalls=0;
globalThis.Date=class extends OriginalDate {
  constructor(...args){super(...(args.length?args:[fixed]));}
  static now(){return fixed;}
};
try{
  pg=new PGlite();
  const db={async query(sql,args){return !args&&sql.split(';').filter(part=>part.trim()).length>1?(await pg.exec(sql)).at(-1):pg.query(sql,args);},
    async connect(){return {...this,release(){}};}};
  const reader=async(url,name)=>{
    readerCalls++;
    if(url==='im')return {body:name==='14.10.2026'?main:mainHeader};
    if(name==='Путевой лист Ноябрь')throw Object.assign(Error('not created'),{status:404});
    return {body:name==='Путевой лист Октябрь'?october:wayHeader};
  };
  const service=new DashboardService(db,async()=>settings,reader,{clock:()=>fixed,
    engine:async(...args)=>{engineCalls++;return calculate(...args);}});
  await service.initialize();
  assert.equal(REPORT_ORDERS_VERSION,4,'this availability fix must keep saved report payloads compatible');
  assert.notEqual(revision(settings),legacyVersion,'live calculation keys must invalidate the previous warning policy');

  // The old server stored this result as successful despite export-only warnings.
  const input={live:true,type:'month'},selection=requestSelection(input);
  const legacy=await calculate(settings,selection,reader,{includeShipments:false});
  delete legacy.daily;
  legacy.settings=settings;legacy.version=legacyVersion;legacy.updatedAt=fixed;
  legacy.selection={live:true,type:'month',anchor:'14.10.2026'};legacy.etag='legacy-optional-waybill-warning';
  legacy.reportOrders.periods.month.wholesale.warnings=[warning];
  legacy.reportOrders.periods.month.summary.warnings=[warning];
  assert.deepEqual(legacy.errors,[]);
  assert(service.usable({result:legacy}),'report-only warnings formerly passed the normal fresh-cache check');
  const legacyKey=JSON.stringify([legacyVersion,'live:14.10.2026','all']);
  await db.query('INSERT INTO period_results(key,version,result,updated_at) VALUES($1,$2,$3,$4)',
    [legacyKey,legacyVersion,JSON.stringify(legacy),new Date(fixed)]);
  const oldXml=worksheetXml(workbook(legacy,selection,'selected','wholesale'));
  assert(footerCount(oldXml,'F').includes('—'),'seeded old metadata reproduces the OPT dash');

  readerCalls=0;
  const upgraded=await service.get(input,false,{includeProgress:false});
  assert.equal(engineCalls,1,'fresh old-version metadata must still trigger the real calculation engine');
  assert(readerCalls>0,'upgrade rereads the configured fixtures instead of returning the old result');
  assert.equal(upgraded.version,revision(settings));
  assert.equal(upgraded.reportOrders.version,4);
  assert.deepEqual(upgraded.errors,[]);
  assert.deepEqual(upgraded.dashboard,legacy.dashboard,'upgrading availability metadata must preserve every old score and metric');
  assert.deepEqual(upgraded.reportOrders.periods.month.wholesale,{people:{анна:2,борис:1},total:3,warnings:[]});
  assert.deepEqual(upgraded.reportOrders.periods.month.summary.warnings,[]);
  assert.equal(footerCount(worksheetXml(workbook(upgraded,selection,'selected','wholesale')),'F'),'<v>3</v>');
  const newKey=JSON.stringify([revision(settings),'live:14.10.2026','all']);
  const stored=(await db.query('SELECT result FROM period_results WHERE key=$1',[newKey])).rows[0].result;
  assert.deepEqual(stored.reportOrders.periods.month.wholesale,upgraded.reportOrders.periods.month.wholesale);
  assert.deepEqual((await db.query('SELECT result FROM period_results WHERE key=$1',[legacyKey])).rows[0].result.reportOrders.periods.month.wholesale.warnings,[warning]);
  const readsAfterUpgrade=readerCalls;
  await service.get(input,false,{includeProgress:false});
  assert.equal(engineCalls,1);assert.equal(readerCalls,readsAfterUpgrade,'the corrected fresh result can be reused normally');

  // Closed-month archives use source+month identity, independently of live keys.
  const captures=new Map(),closedInput={live:false,type:'month',anchor:'15.09.2026'},closedSelection=requestSelection(closedInput);
  const frozen=await calculate(settings,closedSelection,async(url,name,query='',year)=>{
    const body=url==='im'?(name==='15.09.2026'?mainHeader+'\nАнна,Собран,,Кофе,S1':mainHeader):
      name==='Путевой лист Сентябрь'?wayHeader+'\n16.09.2026,,,,\nАнна,10,Собран,Опт,':
      wayHeader+'\n01.10.2026,,,,\nАнна,4,Собран,Опт,';
    const value={body,status:200},key=JSON.stringify([url,name,query,year]);captures.set(key,{key,value});return value;
  },{includeShipments:false});
  delete frozen.daily;
  assert.deepEqual(frozen.errors,[]);
  assert.deepEqual(frozen.reportOrders.periods.month.wholesale,{people:{анна:2},total:2,warnings:[]});
  frozen.settings=settings;frozen.version=legacyVersion;frozen.updatedAt=OriginalDate.parse('2026-09-30T09:00:00Z');
  frozen.selection=closedInput;frozen.etag='legacy-frozen-september';
  const source=sourceIdentity(settings.config);
  const saved=await service.archives.save(source,'2026-09',{settings,version:legacyVersion,result:frozen,snapshots:[...captures.values()]});
  const callsBeforeArchive={reader:readerCalls,engine:engineCalls};
  const closed=await service.get(closedInput,false,{includeProgress:false});
  assert.equal(readerCalls,callsBeforeArchive.reader,'opening a ready frozen archive must not reread Google');
  assert.equal(engineCalls,callsBeforeArchive.engine,'the live version upgrade must not recalculate a ready closed month');
  assert.deepEqual(closed.dashboard,saved.result.dashboard);
  assert.deepEqual(closed.reportOrders,saved.result.reportOrders);
  assert.deepEqual(closed.archived,{month:'2026-09',frozen:true,version:legacyVersion});
  const preserved=await service.archives.get(source,'2026-09');
  assert.equal(preserved.generation,saved.generation);assert.deepEqual(preserved.result,saved.result);
  const closedOpt=worksheetXml(workbook(closed,closedSelection,'selected','wholesale'));
  const closedSummary=worksheetXml(workbook(closed,closedSelection,'selected','summary'));
  assert.equal(footerCount(closedOpt,'F'),'<v>2</v>','saved report-version-4 OPT counts remain usable in Excel');
  assert.equal(footerCount(closedSummary,'F'),'<v>1</v>');
  assert.equal(footerCount(closedSummary,'G'),'<v>2</v>');
  assert.equal(footerCount(closedSummary,'H'),'<v>3</v>');
}finally{
  if(pg)await pg.close();
  globalThis.Date=OriginalDate;
}
console.log('PASS: fresh legacy live export-warning metadata is recalculated under the new revision, corrected OPT counts are cached, and report-version-4 frozen archives retain their generations, scores and Excel counts');
