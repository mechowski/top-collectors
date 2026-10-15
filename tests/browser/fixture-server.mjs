// Real HTTP router and calculations, isolated from Google and production databases.
import {createApp} from '../../server/app.mjs';
import {calculate,requestSelection,shipments} from '../../server/services/engine.mjs';
import {DashboardService} from '../../server/services/service.mjs';
import {loadBitrixConfig} from '../../server/bitrix/config.mjs';
import {BitrixService} from '../../server/bitrix/service.mjs';
import {initializeDatabase} from '../../server/database.mjs';
import {scryptSync} from 'node:crypto';

const NativeDate=Date,fixedNow=NativeDate.parse('2026-10-05T12:00:00Z');
globalThis.Date=class extends NativeDate {
 constructor(...args){super(...(args.length?args:[fixedNow]));}
 static now(){return fixedNow;}
};
const bitrixMode=process.argv.includes('--bitrix');
const port=Number(process.argv[2]||38117);
const settings={
 config:{sheetUrl:'fixture-im',wholesaleSheetUrl:'fixture-waybill',nameCol:'0',statusCol:'1',grindCol:'2',wholesaleNameCol:'0',wholesaleQtyCol:'1',fbsTypeCol:3,refreshSec:60},
 weights:{multipliers:{кофе:2},columnIndex:3,columnHeader:'Раздел'}
};
const names=['Анна Иванова','Борис Петров','Александр Александрович Константинопольский','Елена Смирнова','Дмитрий Соколов','Мария Кузнецова'];
// Extra synthetic cases are opt-in so existing ranking fixtures stay unchanged.
const pendingCases=process.argv.includes('--pending-cases');
const pendingRows=[
 [names[0],'','','Кофе','яндекс','BLOCKED-EMPTY'],
 ['','Ждем','','Кофе','яндекс','UNASSIGNED'],
 [names[0],'Собран','','Кофе','яндекс','PARTIAL'],
 [names[1],'Ждем','','Кофе','яндекс','PARTIAL'],
 [names[0],'Собран','','Кофе','яндекс','FULLY-READY'],
 [names[1],'Собран','','Кофе','яндекс','FULLY-READY'],
 [names[0],'Собран','','Кофе','самовывоз','PICKUP-READY'],
 [names[0],'','','Кофе','яндекс','<b>ESCAPE</b>'],
 ...Array.from({length:51},(_,index)=>[names[1],'Ждем','','Кофе','яндекс','PAGE-'+String(index+1).padStart(3,'0')])
].map(row=>row.join(',')).join('\n');
const main=date=>'ФИО Сборщика,Статус,Помол,Раздел,Доставка,Код\n'+names.flatMap((name,i)=>
 Array.from({length:8-i},(_,j)=>[
  i===0&&date!=='05.10.2026'?' АННА  ИВАНОВА ':name,j%3?'Собран':'Ждем',j%2?'Да':'','Кофе',
  ['яндекс','integral','сдэк'][i%3],date+'-'+i+'-'+Math.floor(j/2)
 ].join(','))
).join('\n')+(pendingCases&&date==='05.10.2026'?'\n'+pendingRows:'');
const way='ФИО,Кол-во шт в заказе,Статус,Тип,Код\n'+Array.from({length:31},(_,d)=>
 String(d+1).padStart(2,'0')+'.10.2026,,,,\n'+names.map((name,i)=>[
  name,50-i*5,i%2?'Ждем':'Собран',i===2?'ЯНДЕКС ФБС':'Опт','WAY-'+d+'-'+i
 ].join(',')).join('\n')+'\n,10,,Опт,UNASSIGNED-'+d
).join('\n');
if(bitrixMode){settings.config.sheetUrl='https://docs.google.com/spreadsheets/d/fixture-im/edit';settings.config.wholesaleSheetUrl='https://docs.google.com/spreadsheets/d/fixture-waybill/edit';}
const reader=async(url,date)=>{
 if(bitrixMode)url=/\/d\/([^/]+)/.exec(url)?.[1]||url;
 if(!['fixture-im','fixture-waybill'].includes(url))throw Error('Fixture blocks external source: '+url);
 return {body:url==='fixture-im'?main(date):way};
};
const results=new Map();
async function getResult(selection){
 const key=JSON.stringify(selection);
 if(!results.has(key)){
  const result=await calculate(settings,selection,reader);
  Object.assign(result,{settings,updatedAt:Date.now(),etag:'fixture-'+key});results.set(key,result);
 }
 return results.get(key);
}
const sessions=new Map();
const db={async query(sql,values=[]){
 if(sql==="INSERT INTO sessions VALUES($1,now()+interval '12 hours')"){
  sessions.set(values[0],Date.now()+12*60*60*1000);return {rows:[],rowCount:1};
 }
 if(sql==='SELECT 1 FROM sessions WHERE hash=$1 AND expires>now()'){
  const exists=(sessions.get(values[0])||0)>Date.now();return {rows:exists?[{'?column?':1}]:[],rowCount:Number(exists)};
 }
 if(sql==='DELETE FROM sessions WHERE hash=$1')return {rows:[],rowCount:Number(sessions.delete(values[0]))};
 if(sql==='DELETE FROM sessions WHERE expires<now()'){
  let deleted=0;for(const [hash,expiry] of sessions)if(expiry<Date.now()){sessions.delete(hash);deleted++;}
  return {rows:[],rowCount:deleted};
 }
 if(bitrixMode&&sql.startsWith('UPDATE settings')){Object.assign(settings,JSON.parse(values[0]));return {rows:[],rowCount:1};}
 if(!/^SELECT\b/i.test(sql))throw Error('Fixture DB blocks writes: '+sql);
 return {rows:[],rowCount:0};
}};
const calendar={async get(input){
 const year=Number(input.year),month=Number(input.month);
 const dates=Array.from({length:new Date(year,month+1,0).getDate()},(_,i)=>
  String(i+1).padStart(2,'0')+'.'+String(month+1).padStart(2,'0')+'.'+year
 );
 return {main:dates,waybill:dates,time:Date.now(),uncertain:false};
},async drain(){}};
let progress;
const pendingService={readSettings:async()=>settings,getProgress:()=>progress||(progress=shipments(settings,reader))};
const dashboards={requestRebuild(){results.clear();},get(input){return getResult(requestSelection(input));},
 getCarrierPending(input){return DashboardService.prototype.getCarrierPending.call(pendingService,input);},
 lastStatus:{finishedAt:Date.now()},rebuilding:false};
let bitrix,bitrixDatabase;
if(bitrixMode){
 const {PGlite}=await import('@electric-sql/pglite');bitrixDatabase=new PGlite();
 const bitrixDb={async query(sql,args){const result=!args&&sql.split(';').filter(s=>s.trim()).length>1?(await bitrixDatabase.exec(sql)).at(-1):await bitrixDatabase.query(sql,args);return {...result,rowCount:result.rows.length||result.affectedRows||0};},async connect(){return {...this,release(){}};}};
 await initializeDatabase(bitrixDb);
 const config=loadBitrixConfig({BITRIX_ENABLED:'true',BITRIX_PORTAL:'https://team.bitrix24.ru',BITRIX_CLIENT_ID:'local.browser',BITRIX_CLIENT_SECRET:'browser-fixture-secret',BITRIX_ADMIN_IDS:'7'});
 const fetcher=async(url,options)=>{
  const token=options.body.get('auth');if(!['fixture-browser-admin-access','fixture-browser-viewer-access','fixture-browser-installer-access'].includes(token))return new Response(JSON.stringify({error:'invalid_token'}),{status:401});
  const result=url.includes('app.info')?{CODE:config.clientId,STATUS:'L'}:url.includes('user.admin')?token.includes('installer'):{ID:token.includes('admin')?'7':'8',NAME:token.includes('admin')?'Администратор':'Сотрудник',LAST_NAME:'Тестовый',ACTIVE:true,USER_TYPE:'employee'};
  return new Response(JSON.stringify({result}));
 };
 bitrix=new BitrixService(bitrixDb,config,{fetcher,now:()=>NativeDate.now()});
 await bitrix.install({domain:config.domain,memberId:'browser-fixture-member',applicationToken:'browser-fixture-application-token',accessToken:'fixture-browser-installer-access'});
}
const server=createApp({db,bitrix,dashboards,csv:reader,settings:async()=>settings,origin:bitrixMode?'https://app.fixture.test':'http://127.0.0.1:'+port,
 adminHash:'browser-fixture:'+scryptSync('unused-browser-fixture','browser-fixture',64).toString('hex'),calendar});
await getResult(requestSelection({live:true}));
server.listen(port,'127.0.0.1',()=>console.log('Isolated browser fixture ready on '+port));
process.on('SIGTERM',()=>{server.stop();server.close(async()=>{await bitrixDatabase?.close();process.exit(0);});});
