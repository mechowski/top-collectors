import assert from 'node:assert/strict';
import vm from 'node:vm';
import {calculate,context,requestSelection} from '../../server/services/engine.mjs';

const settings={config:{wholesaleSheetUrl:'way',wholesaleNameCol:'0',wholesaleQtyCol:'1',fbsTypeCol:3},weights:{}};
const header='ФИО,Кол-во шт в заказе,Статус,Тип,Код';
const october=header+'\n13.10.2026,,,,\nАнна,7,Собран,Опт,O1\nБорис,4,Ждем,ЯНДЕКС ФБС,F1';
const november=header+'\n02.11.2026,,,,\nВиктор,11,Собран,Опт,N1';
const OriginalDate=globalThis.Date;
function setClock(instant){
  const fixed=OriginalDate.parse(instant);
  globalThis.Date=class extends OriginalDate {
    constructor(...args){super(...(args.length?args:[fixed]));}
    static now(){return fixed;}
  };
}
async function load({selection=requestSelection(),missing='Путевой лист Ноябрь',octoberBody=october,novemberBody=header}={}){
  const reads=[];
  const result=await calculate(settings,selection,async(_url,name,_query,year)=>{
    reads.push([name,year]);
    if(name===missing)throw Object.assign(Error('not created'),{status:404});
    return {body:name==='Путевой лист Октябрь'?octoberBody:novemberBody};
  },{includeShipments:false});
  return {result,reads};
}
const missingWarning=(result,name)=>result.errors.some(error=>error.includes('Недоступны листы:')&&error.includes(name));

try {
  setClock('2026-10-12T09:00:00Z');
  const early=await load();
  assert(!missingWarning(early.result,'Путевой лист Ноябрь'),'an uncreated future waybill is not a live source failure on October 12');
  assert.deepEqual(early.reads,[['Путевой лист Октябрь',2026],['Путевой лист Ноябрь',2026]],'source reads and month-boundary discovery are preserved');
  const ranges=vm.runInContext('({start:sheetName(wholesalePeriod("month").start),end:sheetName(wholesalePeriod("month").end)})',context(settings));
  assert.equal(ranges.start,'02.10.2026');
  assert.equal(ranges.end,'02.11.2026','the full monthly scoring range still reaches next month');
  const available=await load({missing:null});
  assert.deepEqual(early.result.dashboard,available.result.dashboard,'warning suppression does not change points, FBS, shifts or rankings');
  assert.equal(early.result.dashboard.wholesale.today.data[0].qty,7);
  assert.equal(early.result.dashboard.fbs.today.data[0].qty,4);
  assert.equal(early.result.dashboard.summary.today.find(row=>row.name==='Анна').total,7);
  assert.equal(early.result.dashboard.summary.today.find(row=>row.name==='Борис').total,4);

  const currentMissing=await load({missing:'Путевой лист Октябрь',novemberBody:november});
  assert(missingWarning(currentMissing.result,'Путевой лист Октябрь'),'a missing current/past required source remains visible');

  setClock('2026-10-30T09:00:00Z');
  const boundary=await load();
  assert(missingWarning(boundary.result,'Путевой лист Ноябрь'),'November becomes required on the last October workday');
  assert.deepEqual(boundary.reads,early.reads);
  const copied=await load({octoberBody:october+'\n'+november.split('\n').slice(1).join('\n')});
  assert(!missingWarning(copied.result,'Путевой лист Ноябрь'),'a copied November 2 block covers the required boundary; Sunday November 1 is not required');
  assert.equal(copied.result.dashboard.wholesale.today.data[0].name,'Виктор');
  assert.equal(copied.result.dashboard.wholesale.today.data[0].qty,11);
  assert.deepEqual(copied.result.dashboard.wholesale.today.data[0].shiftDates,['30.10.2026']);

  setClock('2026-11-09T09:00:00Z');
  const archive=await load({selection:requestSelection({live:false,anchor:'15.10.2026',type:'month'})});
  assert(missingWarning(archive.result,'Путевой лист Ноябрь'),'historical calculations still require the complete original month range');
  const copiedArchive=await load({selection:requestSelection({live:false,anchor:'15.10.2026',type:'month'}),octoberBody:october+'\n'+november.split('\n').slice(1).join('\n')});
  assert(missingWarning(copiedArchive.result,'Путевой лист Ноябрь'),'the live-only weekend filter does not change historical missing-date coverage');
} finally {globalThis.Date=OriginalDate;}

console.log('PASS: live future-waybill warnings, current and boundary failures, copied next-workday fallback, preserved reads/ranges/scores and unchanged historical coverage');
