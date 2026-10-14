// Shared calculation rules run natively. The legacy period orchestration is
// isolated behind this adapter, with compiled scripts reused across requests.
import vm from 'node:vm';
import {createRequire} from 'node:module';
const createCalculations=createRequire(import.meta.url)('../../public/js/calculations.js');
import {readFileSync} from 'node:fs';
import {fingerprint} from './calculation-cache.mjs';
const read=name=>readFileSync(new URL('../../public/js/'+name,import.meta.url),'utf8');
const sources={dates:read('date-utils.js'),calculations:read('calculations.js'),sheets:read('sheets.js'),weights:read('weight.js').split('\nloadWeightSettings();')[0],app:read('app.js').split("$('adminOpen').onclick")[0],carriers:read('carriers.js'),xlsx:read('export.js').split('function exportWarnings')[0]};
const compiled=Object.fromEntries(Object.entries(sources).map(([key,code])=>[key,new vm.Script(code,{filename:key})]));
export const REPORT_ORDERS_VERSION=4;
export function requestSelection(input={}){const live=input.live!==false&&input.live!=='false';const type=input.type||'today';if(!['today','week','month'].includes(type))throw Object.assign(Error('Неверный период'),{status:400});let anchor;if(!live){if(!/^\d{2}\.\d{2}\.\d{4}$/.test(input.anchor||''))throw Object.assign(Error('Неверная дата'),{status:400});const [d,m,y]=input.anchor.split('.').map(Number);anchor=new Date(y,m-1,d);if(y<2000||y>2100||anchor.getDate()!==d||anchor.getMonth()!==m-1)throw Object.assign(Error('Неверная дата'),{status:400});}return {live,type,anchor};}
export function context(settings,selection={live:true,type:'today'},reader,options={}){const elements=new Map();const document={body:{dataset:{period:selection.type}},getElementById(id){if(id==='weightModal')return null;if(!elements.has(id))elements.set(id,{value:'',classList:{contains:()=>false}});return elements.get(id);},addEventListener(){}};
 const ctx=vm.createContext({document,Intl,Date,Map,Set,TextEncoder,Uint8Array,Uint32Array,DataView,localStorage:{getItem:()=>null,setItem(){},removeItem(){}},fetchCsv:reader});
 compiled.dates.runInContext(ctx);
 Object.assign(ctx,createCalculations({norm:value=>String(value||'').trim().toLowerCase().replace(/ё/g,'е'),sheetName:vm.runInContext('sheetName',ctx),parseDateMarker:vm.runInContext('parseDateMarker',ctx),weightNorm:value=>ctx.weightNormalizer(value),getState:()=>ctx.engineState,getWeights:()=>ctx.engineWeights}));
 for(const code of ['sheets','weights','app','carriers'])compiled[code].runInContext(ctx);
 ctx.engineState=vm.runInContext('state',ctx);ctx.engineWeights=vm.runInContext('weightState',ctx);ctx.weightNormalizer=vm.runInContext('weightNorm',ctx);
 ctx.input=settings;ctx.selection=selection;ctx.reader=reader;ctx.options=options;ctx.fingerprint=fingerprint;ctx.memo=(key,bytes,compute)=>options.cache?options.cache.memo(key,bytes,compute):compute();ctx.preparedDaily=options.preparedDaily||new Map();
 vm.runInContext(`state.config={...DEFAULT_CONFIG,...input.config};Object.assign(weightState,input.weights||{});selectedPeriod.live=selection.live;selectedPeriod.anchor=selection.anchor||moscowDate();state.requestType=selection.type;
 const reportMain=[],reportWaybill=[],reportReadWarnings=[];
 const originalParseCsv=parseCsv;parseCsv=(text,hash=fingerprint(text))=>memo('csv:'+hash,text.length*6,()=>originalParseCsv(text));
 function waybillYear(name){for(const type of activePeriodTypes()){const range=wholesalePeriod(type);for(let date=new Date(range.start.getFullYear(),range.start.getMonth(),1);date<=range.end;date.setMonth(date.getMonth()+1))if(name==='Путевой лист '+MONTH_NAMES[date.getMonth()])return date.getFullYear();}return moscowDate().getFullYear();}
 populateFbsConfig=()=>{};populateWeightColumn=()=>{};renderWeightPositions=()=>{};renderCarriers=()=>{};renderWholesaleProgress=()=>{};
 fetchCsv=reader;fetchSheet=async name=>{let result;try{result=await reader(state.config.sheetUrl,name,'',Number(name.slice(-4)));}catch(error){if(![400,404].includes(error.status))reportReadWarnings.push({sections:['main'],date:name,message:name+': не удалось прочитать ID заказов.'});throw error;}const hash=fingerprint(result.body),rows=parseCsv(result.body,hash),sheet={headers:rows[0]||[],rows:rows.slice(1),stale:result.stale,date:name,fingerprint:hash};reportMain.push(sheet);return sheet;};
 fetchWholesaleSheet=async({name,year})=>{let result;try{result=await reader(state.config.wholesaleSheetUrl,name,'',year??waybillYear(name));}catch(error){reportReadWarnings.push({sections:['wholesale'],sheet:name,status:error.status,message:name+': не удалось прочитать данные заказов.'});throw error;}const hash=fingerprint(result.body),rows=parseCsv(result.body,hash);let index=rows.findIndex(row=>row.map(headerKey).some(h=>/фио/.test(h))&&row.map(headerKey).some(h=>/кол-?во.*шт|количество.*шт/.test(h)));if(index<0)index=0;const sheet={headers:rows[index]||[],rows:rows.slice(index+1),stale:result.stale,fingerprint:hash};reportWaybill.push({name,sheet});return sheet;};
 const dailyMain=[];const originalCalcMain=calcMain;calcMain=(sheets,config,weights)=>{
  const key=fingerprint([sheets.map(sheet=>sheet.fingerprint),config,state.headers,weightState.columnIndex,weightState.columnHeader,weights]);
  const prepared=sheets.length===1?preparedDaily.get(sheets[0].date):null;
  const result=prepared?.fingerprint===key?prepared.data:memo('daily:'+key,Math.max(1024,sheets.reduce((sum,sheet)=>sum+sheet.rows.length*10,0)),()=>originalCalcMain(sheets,config,weights));
  for(const sheet of sheets)dailyMain.push({date:sheet.date,data:result,fingerprint:key});return result;
 };
 const quantityParts=[];const originalMerge=mergeWaybillRows;mergeWaybillRows=(parts,key)=>{const result=originalMerge(parts,key);if(key==='wholesale'||key==='fbs')quantityParts.push({section:key,rows:result});return result;};`,ctx);
 return ctx;
}
export function summary(dashboard,type){const people=new Map();for(const section of ['main','wholesale','fbs'])for(const row of dashboard[section]?.[type]?.data||[]){const key=row.name.trim().toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ');const item=people.get(key)||{name:row.name,total:0,totalBase:0,main:{assembled:0,grinds:0,points:0},wholesale:0,fbs:0,shiftDates:new Set()};const points=section==='main'?row.score:row.qty;item.total+=points;item.totalBase+=points;if(section==='main'){item.main.assembled+=row.assembled;item.main.grinds+=row.grinds;item.main.points+=row.score;}else item[section]+=row.qty;for(const date of row.shiftDates||[])item.shiftDates.add(date);people.set(key,item);}return [...people.values()].map(row=>({...row,shiftDates:[...row.shiftDates],shifts:row.shiftDates.size,average:row.shiftDates.size?row.total/row.shiftDates.size:null})).sort((a,b)=>(type==='month'?(b.average??-Infinity)-(a.average??-Infinity):b.total-a.total)||b.total-a.total||a.name.localeCompare(b.name,'ru'));}
export async function calculate(settings,selection,reader,options={}){const ctx=context(settings,selection,reader,options);const output=await vm.runInContext(`(async()=>{const errors=[];let main={},wholesale={},fbs={};await Promise.all([ (async()=>{if(state.config.sheetUrl)try{main=await loadMainData({includeShipments:options.includeShipments!==false});}catch(e){errors.push('ИМ: '+e.message);}})(),(async()=>{if(state.config.wholesaleSheetUrl)try{({wholesale,fbs}=await loadWholesaleData({includeShipments:options.includeShipments!==false}));}catch(e){errors.push('Путевые: '+e.message);}})()]);errors.push(...state.dataWarnings);if(state.wholesaleMissing?.length)errors.push('Недоступны листы: '+state.wholesaleMissing.join(', '));return {dashboard:{main,wholesale,fbs,overall:buildOverallStats(main,wholesale,fbs)},errors,available:{main:dailyMain.map(row=>row.date)},headers:state.headers,wholesaleHeaders:state.wholesaleHeaders,positions:weightState.positions,carriers:carrierState,wholesaleProgress:wholesaleProgressState,dailyMain,quantityParts};})()`,ctx);
 compiled.xlsx.runInContext(ctx);
 const orderTypes=selection.live?['today','week','month']:[selection.type];
 const orderPeriods={};
 for(const type of orderTypes){ctx.orderType=type;orderPeriods[type]=JSON.parse(JSON.stringify(vm.runInContext("memo('orders:'+fingerprint([state.config,reportOrderRanges(orderType),reportMain.map(sheet=>[sheet.date,sheet.fingerprint]),reportWaybill.map(part=>[part.name,part.sheet.fingerprint]),reportReadWarnings]),Math.max(2048,reportMain.reduce((sum,sheet)=>sum+sheet.rows.length*16,0)),()=>collectReportOrders(state.config,reportOrderRanges(orderType),reportMain,reportWaybill.filter(part=>wholesaleSheetNames(wholesalePeriod(orderType)).includes(part.name)),reportReadWarnings.filter(warning=>(!warning.date||reportOrderRanges(orderType).main.includes(warning.date))&&(!warning.sheet||wholesaleSheetNames(wholesalePeriod(orderType)).includes(warning.sheet)))))",ctx)));}
 const result=JSON.parse(JSON.stringify(output));result.reportOrders={version:REPORT_ORDERS_VERSION,periods:orderPeriods};result.dashboard.summary={};for(const type of [...new Set([...Object.keys(result.dashboard.main),...Object.keys(result.dashboard.wholesale)])])result.dashboard.summary[type]=summary(result.dashboard,type);
 // Aggregate by physical date; never average averages or sum shift counts.
 result.daily=[...result.dailyMain.map(row=>({section:'main',date:row.date,data:row.data,fingerprint:row.fingerprint}))];const quantity=new Map();for(const part of result.quantityParts)for(const row of part.rows){const date=new Date(row.date),name=vm.runInContext('sheetName',ctx)(date);const key=part.section+':'+name;if(!quantity.has(key))quantity.set(key,{section:part.section,date:name,rows:[]});quantity.get(key).rows.push({...row,date});}for(const entry of quantity.values())result.daily.push({section:entry.section,date:entry.date,data:vm.runInContext('calcQuantity',ctx)(entry.rows,new Date(0),new Date(4102444800000))});delete result.dailyMain;delete result.quantityParts;return result;}
export function workbook(result,selection,scope='selected',category='summary'){if(!['all','selected'].includes(scope)||!['summary','main','wholesale','fbs'].includes(category))throw Object.assign(Error('Неверный отчёт'),{status:400});const ctx=context({config:{}},selection);ctx.result=result;ctx.exportReport=result.reportOrders?.version===REPORT_ORDERS_VERSION?result.reportOrders.periods?.[selection.type]:undefined;ctx.scope=scope;ctx.category=category;compiled.xlsx.runInContext(ctx);
 return vm.runInContext(`(()=>{const names={summary:'Общий рейтинг',main:'ИМ',wholesale:'Опт',fbs:'ФБС'},type=selection.type,monthly=type==='month';const sheets=(scope==='all'?Object.keys(names):[category]).map(key=>{const range=key==='wholesale'||key==='fbs'?wholesalePeriod(type):selectedRange(type);const data=key==='summary'?result.dashboard.summary[type]||[]:result.dashboard[key]?.[type]?.data||[];const total=data.reduce((sum,row)=>sum+row.total,0);const headers=['Место','Сотрудник',key==='summary'?'Общие баллы':key==='main'?'Собрано':'Количество, шт.',...(key==='main'?['Помол','Баллы с весами']:[]),...(!monthly&&key==='summary'?['Доля, %']:[]),...(monthly?['Смены',key==='summary'?'Баллов за смену':key==='main'?'Заказов за смену':'Шт. за смену']:[])];return {name:names[key],averageColumn:monthly?headers.length-1:null,rows:[[names[key]],['Период',sheetName(range.start)+' — '+sheetName(range.end)],['Обновлено (МСК)',new Date(result.updatedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})],[['Смена — уникальная дата с записями сотрудника. '+result.errors.join(' ')]],headers,...data.map((row,i)=>{const values=[i+1,row.name,key==='summary'?row.total:key==='main'?row.assembled:row.qty,...(key==='main'?[row.grinds,row.score]:[]),...(!monthly&&key==='summary'?[total?row.total/total*100:0]:[])];if(monthly){values.push(row.shifts||0);const numerator='C',denominator=key==='main'?'F':'D',r=i+6;values.push({formula:'IF('+denominator+r+'>0,'+numerator+r+'/'+denominator+r+',0)',value:row.average??0});}return values;})]};});return xlsxWorkbook(appendReportOrders(sheets,exportReport));})()`,ctx);}

export function mainDates(selection) {
 const ctx=context({config:{}},selection);
 return vm.runInContext('[...new Set(activePeriodTypes().flatMap(type=>mainPeriodDates(type).map(sheetName)))]',ctx);
}

// Today's shipments have their own lifecycle, independent of the selected archive.
export async function shipments(settings,reader,options={}) {
 const ctx=context(settings,{live:true,type:'today'},reader,options);
 return JSON.parse(JSON.stringify(await vm.runInContext(`(async()=>{
  const errors=[];
  await Promise.all([
   (async()=>{if(!state.config.sheetUrl)return;try{const sheet=await fetchSheet(carrierToday());updateCarrierData(sheet,state.config);if(sheet.stale)errors.push('Отгрузки ИМ: устаревшие данные из кэша');}catch(error){updateCarrierData(null,state.config,error);errors.push('Отгрузки ИМ: '+error.message);}})(),
   (async()=>{
    if(!state.config.wholesaleSheetUrl)return;
    const today=moscowDate(),target=nextWorkday(today),sources=[today,target].map(date=>({name:'Путевой лист '+MONTH_NAMES[date.getMonth()],year:date.getFullYear()}));
    const unique=sources.filter((source,index)=>sources.findIndex(item=>item.name===source.name&&item.year===source.year)===index);
    const parts=await Promise.all(unique.map(async source=>{try{return {...source,sheet:await fetchWholesaleSheet(source)};}catch(error){return {...source,error};}}));
    const available=parts.filter(part=>part.sheet);
    if(available.length){
     updateWholesaleProgress(available,target);
     for(const part of parts)if(part.error&&![400,404].includes(part.error.status))errors.push('Отгрузки ОПТ: '+part.name+': '+part.error.message);
     if(wholesaleProgressState.error)errors.push('Отгрузки ОПТ: '+wholesaleProgressState.error);
     if(available.some(part=>part.sheet.stale))errors.push('Отгрузки ОПТ: устаревшие данные из кэша');
    }else{
     wholesaleProgressState.date=carrierToday();wholesaleProgressState.stats=null;
     wholesaleProgressState.error=parts.find(part=>part.year===target.getFullYear()&&part.name==='Путевой лист '+MONTH_NAMES[target.getMonth()])?.error?.message||'Нет доступных месячных путевых листов.';
     errors.push('Отгрузки ОПТ: '+wholesaleProgressState.error);
    }
   })()
  ]);
  return {carriers:carrierState,wholesaleProgress:wholesaleProgressState,pendingCarriers:carrierPendingState,errors};
 })()`,ctx)));
}
