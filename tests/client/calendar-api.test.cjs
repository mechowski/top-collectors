const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const dates=fs.readFileSync('public/js/date-utils.js','utf8'),sheets=fs.readFileSync('public/js/sheets.js','utf8'),history=fs.readFileSync('public/js/history.js','utf8').split('(() => {')[0];
let now=Date.parse('2026-10-09T09:00:00Z');
class ClockDate extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
function setup(hook) {
  const storage=new Map(),csvCalls=[],apiCalls=[];
  const ctx=vm.createContext({Date:ClockDate,Intl,Set,Map,document:{body:{dataset:{category:'main',period:'month'}}},state:{config:{sheetUrl:'im',wholesaleSheetUrl:'way',wholesaleNameCol:'0'}},localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)}});
  for(const source of [dates,sheets,history])vm.runInContext(source,ctx);
  ctx.fetchCsv=async(url,sheet,query,options)=>{csvCalls.push({url,sheet,query,options});return url==='im'?'ФИО\nАнна':'Дата\n25.11.2024\n31.12.2024\n01.01.2025\n07.01.2025\n08.01.2025';};
  if(hook)ctx.fetchCalendarMonth=async(...args)=>{apiCalls.push(args);return hook(...args);};
  return {ctx,storage,csvCalls,apiCalls,run:source=>vm.runInContext(source,ctx)};
}
(async()=>{
  const local=setup(()=>({main:['02.02.2024'],waybill:['05.02.2024'],time:now,uncertain:false}));
  const result=await local.run('inspectCalendarMonth(2024,1)');assert.equal(result.uncertain,false);assert.deepEqual(local.apiCalls,[[2024,1,'month']]);assert.equal(local.csvCalls.length,0,'local calendar uses one batch request');
  await local.run('inspectCalendarMonth(2024,1)');assert.equal(local.apiCalls.length,1,'existing localStorage reuse avoids even the batch request');
  assert(local.run("calendarRangeAvailable(new Date(2024,1,2),'today')"));assert(!local.run("calendarRangeAvailable(new Date(2024,1,3),'today')"));
  local.run("document.body.dataset.category='wholesale'");assert(local.run("calendarRangeAvailable(new Date(2024,1,2),'today')"),'Friday waybill availability follows the next working day');
  local.run("document.body.dataset.category='fbs'");assert(local.run("calendarRangeAvailable(new Date(2024,1,2),'today')"));
  local.run("document.body.dataset.category='summary'");assert(local.run("calendarRangeAvailable(new Date(2024,1,1),'month')"));
  assert([...local.storage.keys()].every(key=>key.startsWith('smenaCalendarV5:')));
  now+=3600001;await local.run('inspectCalendarMonth(2024,1)');assert.equal(local.apiCalls.length,2);
  local.ctx.fetchCalendarMonth=async()=>({main:['02.02.2024'],waybill:[],time:now,uncertain:false});local.run("state.config.wholesaleNameCol='1'");await local.run('inspectCalendarMonth(2024,1)');assert(!local.run("availableDates.waybill.has('05.02.2024')"),'changing the date column discards previously confirmed markers');
  const uncertain=setup(()=>({main:[],waybill:[],time:now,uncertain:true}));await uncertain.run('inspectCalendarMonth(2024,1)');now+=60001;await uncertain.run('inspectCalendarMonth(2024,1)');assert.equal(uncertain.apiCalls.length,2,'uncertainty retains the short browser TTL');

  const fallback=setup();fallback.run("document.body.dataset.period='week';selectedPeriod.anchor=new Date(2026,9,1)");const december=await fallback.run('inspectCalendarMonth(2024,11)');
  assert(fallback.csvCalls.some(request=>request.sheet==='03.01.2025'&&request.options.year===2025),'fallback main probes use viewed years rather than selected anchor');
  assert.deepEqual(fallback.csvCalls.filter(request=>request.url==='way').map(({sheet,options})=>[sheet,options.year]),[['Путевой лист Декабрь',2024],['Путевой лист Январь',2025],['Путевой лист Ноябрь',2024]]);
  assert(december.waybill.includes('25.11.2024'));assert(december.waybill.includes('07.01.2025'));assert(!december.waybill.includes('08.01.2025'));
  const failed=setup(()=>{throw Object.assign(Error('old server'),{status:404});});const recovered=await failed.run('inspectCalendarMonth(2024,1)');assert.equal(failed.apiCalls.length,1);assert(failed.csvCalls.length>1);assert.equal(recovered.uncertain,false,'an old server preserves standalone source checks');
  for(const status of [500,undefined]){
    const unavailable=setup(()=>{throw Object.assign(Error('batch unavailable'),{status});});unavailable.run("noteMainDates(['02.02.2024','31.01.2024']);availableDates.waybill.add('05.02.2024')");
    const known=await unavailable.run('inspectCalendarMonth(2024,1)');assert.equal(unavailable.apiCalls.length,1);assert.equal(unavailable.csvCalls.length,0,'server/network failures do not multiply source requests');assert.equal(known.uncertain,true);assert.deepEqual([...known.main],['02.02.2024']);assert.deepEqual([...known.waybill],['05.02.2024']);
    await unavailable.run('inspectCalendarMonth(2024,1)');assert.equal(unavailable.apiCalls.length,1,'failed batch checks retry after the existing uncertainty TTL');
  }
  console.log('PASS: one-request local calendar, unchanged availability rules, browser TTL, static fallback and explicit cross-year probes');
})().catch(error=>{console.error(error);process.exitCode=1;});
