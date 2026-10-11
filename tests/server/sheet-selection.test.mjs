import assert from 'node:assert/strict';
import {GoogleSheets} from '../../server/sources/google-sheets.mjs';
import {parseSheetCatalog} from '../../server/sources/sheet-catalog.mjs';
import {shipments} from '../../server/services/engine.mjs';
import {catalogHtml} from './sheet-fixture.mjs';

const day='11.10.2026',id='test',template='ФИО Сборщика,Статус,Доставка,Код\nШаблон,Собран,Яндекс,TEMPLATE';
const actual='ФИО Сборщика,Статус,Доставка,Код\nАнна,Ждем,Яндекс,REAL';
let now=new Date('2026-10-11T10:00:00Z'),names=['Шаблон сборки ','09.10.2026'],broken=false;
const raw=new Map([[JSON.stringify([id,day,'',2026]),{body:template,status:200,fetched_at:now}]]);
const store={async get(key){return raw.get(key)},async save(key,body,status=200){raw.set(key,{body,status,fetched_at:new Date(now)})}};
const reads=[];
const source=new GoogleSheets(store,{clock:()=>now,fetcher:async url=>{
  reads.push(new URL(url));
  if(url.pathname.endsWith('/htmlview'))return new Response(broken?'<html>Unavailable</html>':catalogHtml(names));
  // Reproduce gviz's successful default-template response for an invalid tab.
  if(url.pathname.endsWith('/gviz/tq'))return new Response(names[Number(url.searchParams.get('gid'))]===day?actual:template);
  assert(url.pathname.endsWith('/export'));
  assert.equal(url.searchParams.get('format'),'csv');
  return new Response(names[Number(url.searchParams.get('gid'))]===day?actual:'missing',{status:names[Number(url.searchParams.get('gid'))]===day?200:400});
}});

await assert.rejects(source.read(id,day),error=>error.status===404&&error.message.includes(day));
assert.equal(reads.length,1,'a missing date must not issue a default-sheet CSV request');
assert.equal(raw.size,1,'the old template snapshot is retained but never reused or copied');
await assert.rejects(source.read(id,day,'select A limit 1'),{status:404});
assert.equal(reads.length,1,'calendar queries must also reject absent tabs');

const OriginalDate=globalThis.Date;
try {
  const fixed=+now;
  globalThis.Date=class extends OriginalDate {constructor(...args){super(...(args.length?args:[fixed]));}static now(){return fixed;}};
  const progress=await shipments({config:{sheetUrl:'https://docs.google.com/spreadsheets/d/test/edit'},weights:{}},
    (_url,name,query,year)=>source.read(id,name,query,{year}));
  assert.equal(progress.carriers.date,day);
  assert.equal(progress.carriers.stats,null,'a Sunday with no dated sheet must not show template orders');
  assert(progress.carriers.error.includes(day)&&progress.carriers.error.includes('отсутствует'));
  assert(progress.errors.some(error=>error.includes(day)));
} finally {globalThis.Date=OriginalDate;}

names.push(day);
const fresh=await source.read(id,day,'',{force:true});
assert.equal(fresh.body,actual,'a newly created dated sheet is found on forced refresh');
assert.equal(reads.at(-1).searchParams.get('gid'),'2','use the ID matched to the exact date, not the template ID');
assert.equal(reads.at(-1).searchParams.has('sheet'),false,'ordinary CSV uses strict export by ID');
assert.equal(raw.size,2);
assert([...raw.keys()].some(key=>JSON.parse(key).at(-1)==='verified-tab-v1'));
await source.read(id,day,'select A limit 1',{force:true});
assert.equal(reads.at(-1).pathname.split('/').at(-1),'tq');
assert.equal(reads.at(-1).searchParams.get('gid'),'2');
assert.equal(reads.at(-1).searchParams.get('sheet'),day);

names=names.filter(name=>name!==day);now=new Date(+now+60001);
await assert.rejects(source.read(id,day),{status:404});
assert.equal(reads.at(-1).pathname.split('/').at(-1),'htmlview','a confirmed missing tab cannot fall back to a cached success');
names.push(day+' ');
await assert.rejects(source.read(id,day,'',{force:true}),{status:404});
names.push(day);
await source.read(id,day,'',{force:true});
broken=true;now=new Date(+now+60001);
const recovery=await source.read(id,day);
assert.equal(recovery.body,actual);assert.equal(recovery.stale,true,'temporary catalog failure can preserve a verified snapshot');
assert.equal(raw.get(JSON.stringify([id,day,'',2026])).body,template,'no destructive cleanup of retained originals');
const unverified=new GoogleSheets({async get(){return undefined},async save(){assert.fail('unverified CSV must never be saved')}},
  {fetcher:async url=>new Response(url.pathname.endsWith('/htmlview')?'<html>Sign in</html>':template)});
await assert.rejects(unverified.read(id,day),{status:502});

// Google's script literals can escape Cyrillic, quotes, slashes and punctuation.
const escaped='<script>var items=[];items.push({name: "\\u041b\\u0438\\u0441\\u0442 \\x26 \\"A\\" \\/ ", pageUrl: "https:\\/\\/example.invalid\\/sheet", gid: "123"});</script>';
assert.deepEqual([...parseSheetCatalog(escaped)],[['Лист & "A" / ','123']]);
assert.throws(()=>parseSheetCatalog('<html>No inventory</html>'),{status:502});
assert.throws(()=>parseSheetCatalog('<td>var items=[];items.push({name: "11.10.2026", pageUrl: "x", gid: "0"});</td>'),{status:502});
assert.throws(()=>parseSheetCatalog(catalogHtml(['same','same'])),{status:502});

// One inventory read serves concurrent requests; each CSV uses its own tab ID.
let inventories=0;
const concurrentNames=['Шаблон сборки ','05.10.2026','06.10.2026','07.10.2026'];
const concurrent=new GoogleSheets({async get(){},async save(){}},{fetcher:async url=>{
  if(url.pathname.endsWith('/htmlview')){inventories++;await new Promise(resolve=>setTimeout(resolve,5));return new Response(catalogHtml(concurrentNames));}
  return new Response(concurrentNames[Number(url.searchParams.get('gid'))]);
}});
const values=await Promise.all(concurrentNames.slice(1).map(name=>concurrent.read(id,name)));
assert.deepEqual(values.map(value=>value.body),concurrentNames.slice(1));
assert.equal(inventories,1);
console.log('PASS: absent Sunday sheet, exact names/IDs, no template fallback, unverified-cache bypass, forced discovery, verified recovery and shared tab inventory');
