const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{execFileSync}=require('node:child_process');
const memory=new Map();const c=vm.createContext({Date,Intl,AbortController,setTimeout,clearTimeout,localStorage:{getItem:k=>memory.get(k)||null,setItem:(k,v)=>memory.set(k,v)},console});
vm.runInContext("function norm(v){return String(v??'').trim().toLowerCase().replace(/ё/g,'е')} const state={headers:[],config:{sheetUrl:'https://docs.google.com/spreadsheets/d/fixture/edit'}};const weightState={columnIndex:-1};",c);
for(const file of ['date-utils.js','calculations.js','sheets.js'])vm.runInContext(fs.readFileSync('public/js/'+file,'utf8'),c);
const run=code=>vm.runInContext(code,c);
const config={nameCol:0,statusCol:1,grindCol:2,columnHeaders:['ФИО','Статус','Помол']};c.config=config;
assert.equal(run("calcMain([{headers:['ФИО','Статус','Помол'],rows:[['Иванов','Собран','нет'],['иванов','Собран','false'],['Иванов','Собран','0']]}],config)[0].score"),3);
assert.equal(run("calcMain([{headers:['Статус','Помол','ФИО'],rows:[['Собран','да','Иванов']]}],config)[0].score"),3);
assert.equal(run("calcMain([{headers:['Выходной'],rows:[]},{headers:['Не рабочий день'],rows:[['','']]}],config).length"),0);
assert.throws(()=>run("calcMain([{headers:['Статус','Помол','Другой столбец'],rows:[['Собран','да','Иванов']]}],config)"),/ФИО/);
assert(run("isFbsType(' ОЗОН  ФБС ')"));
for(const type of ['ОЗОН ФБС','ВБ ФБС','ЯНДЕКС ФБС'])assert(run('isFbsType('+JSON.stringify(type)+')'));
for(const type of ['ОЗОН','ФБС','СДЭК ФБС','Опт',''])assert.equal(run('isFbsType('+JSON.stringify(type)+')'),false);
assert.equal(run("rowsByDates([['01.10.2026'],['Иванов','5','02.10.2026','Опт'],['Петров','3','','Опт']],0,1,{typeIndex:3,fbs:false}).reduce((sum,r)=>sum+r.qty,0)"),8);
assert.equal(run("sheetName(rowsByDates([['01.10.2026'],['Иванов','5','02.10.2026','Опт'],['Петров','3','','Опт']],0,1,{typeIndex:3,fbs:false})[1].date)"),'01.10.2026');
assert.equal(run("rowsByDates([['01.10.2026'],['Иванов','5','','Непонятно']],0,1,{typeIndex:3,fbs:false}).length"),1);
assert.equal(run("rowsByDates([['01.10.2026'],['Иванов','5','','Непонятно']],0,1,{typeIndex:3,fbs:true}).length"),0);
assert.equal(run("calcQuantity([{date:new Date(2026,9,1),name:'Иванов',qty:0.12345},{date:new Date(2026,9,1),name:'иванов',qty:0.11111}],new Date(2026,9,1),new Date(2026,9,1))[0].qty"),0.23456);
execFileSync('python3',['-c',`from html.parser import HTMLParser
from pathlib import Path
class Validate(HTMLParser):
 def __init__(self):super().__init__();self.stack=[];self.ids={}
 def handle_starttag(self,tag,attrs):
  attrs=dict(attrs)
  if 'id' in attrs:
   assert attrs['id'] not in self.ids,'Duplicate ID';self.ids[attrs['id']]=self.stack[-1][1] if self.stack else None
  if tag not in ['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']:self.stack.append((tag,attrs.get('id')))
 def handle_endtag(self,tag):
  assert self.stack and self.stack[-1][0]==tag,('Invalid closing tag',tag,self.stack[-3:]);self.stack.pop()
v=Validate();v.feed(Path('public/index.html').read_text());assert not v.stack
assert v.ids['configInfo']=='settingsView'
assert v.ids['saveBtn'] is None
`]);
(async()=>{run("writeSheetCache(state.config.sheetUrl,'30.09.2026',{headers:['ФИО'],rows:[['Иванов']]});fetch=async()=>{throw Error('Offline')}");const stale=await run("fetchSheet('30.09.2026',{force:false})");assert(stale);run("const key=sheetCacheKey(state.config.sheetUrl,'30.09.2026');const saved=readStorageJson(key);saved.savedAt=0;localStorage.setItem(key,JSON.stringify(saved))");const fallback=await run("fetchSheet('30.09.2026')");assert.equal(fallback.stale,true);assert.equal(fallback.staleAt,null);console.log('PASS: admin HTML structure, negative grind markers, reordered/missing columns, normalized people/FBS, order dates, fractional precision and stale cache metadata.');})().catch(e=>{console.error(e);process.exitCode=1});
