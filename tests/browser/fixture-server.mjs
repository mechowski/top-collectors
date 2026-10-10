// Real HTTP router and calculations, isolated from Google and production databases.
import {createApp} from '../../server/app.mjs';
import {calculate,requestSelection} from '../../server/services/engine.mjs';
import {scryptSync} from 'node:crypto';

const NativeDate=Date,fixedNow=NativeDate.parse('2026-10-05T12:00:00Z');
globalThis.Date=class extends NativeDate {
 constructor(...args){super(...(args.length?args:[fixedNow]));}
 static now(){return fixedNow;}
};
const port=Number(process.argv[2]||38117);
const settings={
 config:{sheetUrl:'fixture-im',wholesaleSheetUrl:'fixture-waybill',nameCol:'0',statusCol:'1',grindCol:'2',wholesaleNameCol:'0',wholesaleQtyCol:'1',fbsTypeCol:3,refreshSec:60},
 weights:{multipliers:{кофе:2},columnIndex:3,columnHeader:'Раздел'}
};
const names=['Анна Иванова','Борис Петров','Александр Александрович Константинопольский','Елена Смирнова','Дмитрий Соколов','Мария Кузнецова'];
const main=date=>'ФИО Сборщика,Статус,Помол,Раздел,Доставка,Код\n'+names.flatMap((name,i)=>
 Array.from({length:8-i},(_,j)=>[
  i===0&&date!=='05.10.2026'?' АННА  ИВАНОВА ':name,j%3?'Собран':'Ждем',j%2?'Да':'','Кофе',
  ['яндекс','integral','сдэк'][i%3],date+'-'+i+'-'+Math.floor(j/2)
 ].join(','))
).join('\n');
const way='ФИО,Кол-во шт в заказе,Статус,Тип,Код\n'+Array.from({length:31},(_,d)=>
 String(d+1).padStart(2,'0')+'.10.2026,,,,\n'+names.map((name,i)=>[
  name,50-i*5,i%2?'Ждем':'Собран',i===2?'ЯНДЕКС ФБС':'Опт','WAY-'+d+'-'+i
 ].join(',')).join('\n')+'\n,10,,Опт,UNASSIGNED-'+d
).join('\n');
const reader=async(url,date)=>{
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
const db={async query(sql){
 if(!/^SELECT|^DELETE FROM sessions/i.test(sql))throw Error('Fixture DB blocks writes: '+sql);
 return {rows:[],rowCount:0};
}};
const calendar={async get(input){
 const year=Number(input.year),month=Number(input.month);
 const dates=Array.from({length:new Date(year,month+1,0).getDate()},(_,i)=>
  String(i+1).padStart(2,'0')+'.'+String(month+1).padStart(2,'0')+'.'+year
 );
 return {main:dates,waybill:dates,time:Date.now(),uncertain:false};
},async drain(){}};
const dashboards={get(input){return getResult(requestSelection(input));},lastStatus:{finishedAt:Date.now()},rebuilding:false};
const server=createApp({db,dashboards,csv:reader,settings:async()=>settings,origin:'http://127.0.0.1:'+port,
 adminHash:'browser-fixture:'+scryptSync('unused-browser-fixture','browser-fixture',64).toString('hex'),calendar});
await getResult(requestSelection({live:true}));
server.listen(port,'127.0.0.1',()=>console.log('Isolated browser fixture ready on '+port));
process.on('SIGTERM',()=>{server.stop();server.close(()=>process.exit(0));});
