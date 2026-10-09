const {parseHTML}=require('linkedom');
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {window}=parseHTML(fs.readFileSync('public/index.html','utf8'));
const document=window.document,el=id=>document.getElementById(id);
const prefixes={summary:'peopleOverall',main:'rows',wholesale:'wholesaleRows',fbs:'fbsRows'};
const rowClass={summary:'people-overall-row',main:'row',wholesale:'wholesale-row',fbs:'wholesale-row'};
const periods=['Today','Week','Month'],scheduled=[];
const state={config:{sheetUrl:'im'},busy:false,lastError:'',lastLoadedAt:0};
const counts={scans:0,nameReads:0},scannedRoots=[];
function fill(category,period,names){
  const root=el(prefixes[category]+period);
  root.innerHTML=names.map(name=>`<div class="${rowClass[category]}"><div class="name">${name}</div></div>`).join('');
  root.querySelectorAll('.'+rowClass[category]).forEach(row=>{
    const query=row.querySelector.bind(row);
    row.querySelector=selector=>{if(selector==='.name')counts.nameReads++;return query(selector);};
  });
}
for(const category of Object.keys(prefixes))for(const period of periods){
  fill(category,period,['Фёдор Иванов','Анна','Борис']);
  const root=el(prefixes[category]+period),query=root.querySelectorAll.bind(root);
  root.querySelectorAll=selector=>{
    if(selector==='.people-overall-row,.row,.wholesale-row'){counts.scans++;scannedRoots.push(root.id);}
    return query(selector);
  };
}
const ctx=vm.createContext({document,window,location:{hash:'#collectors'},state,console,Event:window.Event,MutationObserver:window.MutationObserver,queueMicrotask:fn=>scheduled.push(fn),setTimeout:()=>1,clearTimeout(){},loadAll:async()=>{}});
vm.runInContext(fs.readFileSync('public/js/portal.js','utf8'),ctx);
function flush(){while(scheduled.length)scheduled.shift()();}
function reset(){counts.scans=0;counts.nameReads=0;scannedRoots.length=0;}
function update(name,dataChanged){const event=new window.Event(name);if(dataChanged!==undefined)event.dataChanged=dataChanged;document.dispatchEvent(event);}
function search(query){el('employeeSearch').value=query;el('employeeSearch').dispatchEvent(new window.Event('input'));}
function rows(category,period){return [...el(prefixes[category]+period).children];}
function expectVisible(category,period,names){assert.deepEqual(rows(category,period).filter(row=>!row.hidden).map(row=>row.textContent),names);}
flush();

reset();search('  ФЕДОР ');
expectVisible('summary','Today',['Фёдор Иванов']);
assert.deepEqual(scannedRoots,['peopleOverallToday']);
assert.equal(counts.nameReads,0,'names prepared on the initial render are reused while typing');
expectVisible('main','Today',['Фёдор Иванов','Анна','Борис']);
expectVisible('summary','Week',['Фёдор Иванов','Анна','Борис']);
assert(el('searchNotice').textContent.startsWith('Найдено: 1.'));

reset();document.querySelector('.category-tabs [data-category="main"]').click();
expectVisible('main','Today',['Фёдор Иванов']);
assert.deepEqual(scannedRoots,['rowsToday']);
assert.equal(counts.nameReads,3);
reset();search('фёдор');assert.equal(counts.nameReads,0);

reset();el('overallWeek').click();
expectVisible('main','Week',['Фёдор Иванов']);
assert.deepEqual(scannedRoots,['rowsWeek']);
assert.equal(counts.nameReads,3);

fill('main','Week',['Фёдор Петров','Анна']);
reset();update('dashboard-updated',true);update('rating-updated');update('dashboard-updated',true);
assert.equal(counts.scans,0,'data events schedule work instead of rendering repeatedly');
flush();
assert.equal(counts.scans,1,'nested data and rating events share one pass');
assert.equal(counts.nameReads,2);
expectVisible('main','Week',['Фёдор Петров']);

reset();for(let i=0;i<100;i++)update('dashboard-updated',false);flush();
assert.equal(counts.scans,0,'unchanged and status-only notifications do not scan rows');
state.busy=true;update('dashboard-updated',true);update('rating-updated');flush();
assert.equal(counts.scans,0,'loading notifications do not scan rows');state.busy=false;

// A legacy event must refresh even an existing row whose name changed in place.
rows('main','Week')[1].querySelector('.name').textContent='Фёдор Сидоров';
reset();update('dashboard-updated');flush();
expectVisible('main','Week',['Фёдор Петров','Фёдор Сидоров']);
assert.equal(counts.scans,1);

reset();search('нет такого');
expectVisible('main','Week',[]);
assert(el('searchNotice').textContent.startsWith('Сотрудники не найдены.'));
search('');expectVisible('main','Week',['Фёдор Петров','Фёдор Сидоров']);
assert.equal(el('searchNotice').hidden,true);

el('searchToggle').click();search('петров');expectVisible('main','Week',['Фёдор Петров']);
el('searchToggle').click();
assert.equal(el('employeeSearch').value,'');expectVisible('main','Week',['Фёдор Петров','Фёдор Сидоров']);
assert.equal(el('searchNotice').hidden,true);
document.querySelector('.category-tabs [data-category="summary"]').click();
expectVisible('summary','Week',['Фёдор Иванов','Анна','Борис']);

// An immediate user action consumes any queued update without a second pass.
reset();update('dashboard-updated',true);search('анна');flush();
assert.equal(counts.scans,1);expectVisible('summary','Week',['Анна']);
fill('summary','Week',[]);reset();update('rating-updated');flush();
assert.equal(counts.scans,1);assert.equal(el('searchNotice').textContent,'В выбранном периоде пока нет сотрудников.');
console.log('PASS: active-view employee search, cached names, ё/е, category and period switches, replaced and renamed rows, clearing, coalesced updates and zero unchanged scans');
