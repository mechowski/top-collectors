const availableDates={main:new Set(),waybill:new Set()};
let availabilitySource='';
function ensureAvailabilitySources(){const key=JSON.stringify([state.config.sheetUrl,state.config.wholesaleSheetUrl,state.config.wholesaleNameCol]);if(key!==availabilitySource){availableDates.main.clear();availableDates.waybill.clear();availabilitySource=key;}}
function noteMainDates(names){ensureAvailabilitySources();for(const name of names)availableDates.main.add(name);}
function noteWaybillDates(rows){ensureAvailabilitySources();for(const row of rows)availableDates.waybill.add(sheetName(row.date));}
function calendarRangeAvailable(anchor,type){
  const saved=selectedPeriod.anchor;selectedPeriod.anchor=anchor;
  const main=selectedRange(type),wholesale=wholesalePeriod(type);selectedPeriod.anchor=saved;
  const category=document.body.dataset.category;
  return (category!=='wholesale'&&category!=='fbs'&&dates(main.start,main.end).some(d=>availableDates.main.has(sheetName(d))))||
    (category!=='main'&&dates(wholesale.start,wholesale.end).some(d=>availableDates.waybill.has(sheetName(d))));
}
async function inspectCalendarMonth(year,month){
  ensureAvailabilitySources();
  const cacheKey=`smenaCalendarV5:${state.config.sheetUrl}:${state.config.wholesaleSheetUrl}:${state.config.wholesaleNameCol}:${year}:${month}:${activePeriodType()}`;
  try{const c=JSON.parse(localStorage.getItem(cacheKey)||'null');if(c&&Date.now()-c.time<(c.uncertain?60000:3600000)){noteMainDates(c.main);for(const name of c.waybill)availableDates.waybill.add(name);return c;}}catch{}
  if(typeof fetchCalendarMonth==='function')try{
    const result=await fetchCalendarMonth(year,month,activePeriodType());
    if(!Array.isArray(result.main)||!Array.isArray(result.waybill)||!Number.isFinite(result.time))throw new Error('Некорректный ответ календаря');
    noteMainDates(result.main);for(const name of result.waybill)availableDates.waybill.add(name);
    try{localStorage.setItem(cacheKey,JSON.stringify(result));}catch{}
    return result;
  }catch(error){
    if(error.status!==404){
      const start=new Date(year,month,1),end=new Date(year,month+1,0);
      if(activePeriodType()==='week'){start.setDate(start.getDate()-(start.getDay()+6)%7);end.setDate(end.getDate()+6-(end.getDay()+6)%7);}
      const known=(names,last)=>[...names].filter(name=>{const date=parseDateMarker(name);return date&&date>=start&&date<=last;});
      const today=moscowDate(),result={main:known(availableDates.main,end<today?end:today),waybill:known(availableDates.waybill,new Date(year,month+1,7)),time:Date.now(),uncertain:true};
      try{localStorage.setItem(cacheKey,JSON.stringify(result));}catch{}
      return result;
    }
  }
  const result={main:[],waybill:[],time:Date.now(),uncertain:false};
  const tasks=[];let blockedMain=false,blockedWaybill=false;
  const first=new Date(year,month,1),last=new Date(year,month+1,0),today=moscowDate();
  const scanStart=new Date(first),scanEnd=new Date(last);
  if(activePeriodType()==='week'){scanStart.setDate(first.getDate()-(first.getDay()+6)%7);scanEnd.setDate(last.getDate()+6-(last.getDay()+6)%7);}
  if(state.config.sheetUrl)for(const d of dates(scanStart,scanEnd)){if(d>today||!isWorkday(d))continue;const name=sheetName(d);tasks.push(async()=>{
    if(blockedMain)return;
    try{const rows=parseCsv(await fetchCsv(state.config.sheetUrl,name,'select A where A is not null limit 1',{year:d.getFullYear()}));if(rows.length>1)result.main.push(name);}catch(error){result.uncertain=true;if(![400,404].includes(error.status))blockedMain=true;}
  });}
  if(state.config.wholesaleSheetUrl){
    const months=[first,new Date(year,month+1,1),new Date(scanStart.getFullYear(),scanStart.getMonth(),1)],seen=new Set();
    const index=Number(state.config.wholesaleNameCol)||0;let col='';for(let n=index+1;n;n=Math.floor((n-1)/26))col=String.fromCharCode(65+(n-1)%26)+col;
    for(const date of months){const name=`Путевой лист ${MONTH_NAMES[date.getMonth()]}`,sourceYear=date.getFullYear(),key=sourceYear+':'+name;if(seen.has(key))continue;seen.add(key);tasks.push(async()=>{
      if(blockedWaybill)return;
      try{const csv=await fetchCsv(state.config.wholesaleSheetUrl,name,`select ${col} where ${col} matches '[0-9]{2}\\.[0-9]{2}\\.[0-9]{4}'`,{year:sourceYear});
        for(const row of parseCsv(csv)){const d=parseDateMarker(row[0]);if(d&&d>=scanStart&&d<=new Date(year,month+1,7))result.waybill.push(sheetName(d));}
      }catch(error){result.uncertain=true;if(![400,404].includes(error.status))blockedWaybill=true;}
    });}
  }
  let cursor=0;await Promise.all(Array.from({length:4},async()=>{while(cursor<tasks.length){const task=tasks[cursor++];await task();}}));
  noteMainDates(result.main);for(const name of result.waybill)availableDates.waybill.add(name);
  try{localStorage.setItem(cacheKey,JSON.stringify(result));}catch{}
  return result;
}
(() => {
  const pop=document.getElementById('calendarPopover'),open=document.getElementById('calendarOpen'),body=document.getElementById('calendarBody');let view=new Date(selectedPeriod.anchor),checking=false,sequence=0;
  function positionCalendar(){
    if(pop.hidden||typeof window==='undefined')return;
    if(!window.matchMedia?.('(max-width: 760px)').matches){
      for(const key of ['--calendar-top','--calendar-left','--calendar-max-height'])pop.style.removeProperty(key);
      return;
    }
    const viewport=window.visualViewport,margin=16,gap=8;
    const left=(viewport?.offsetLeft||0)+margin,top=(viewport?.offsetTop||0)+margin;
    const right=left+(viewport?.width||window.innerWidth)-margin*2;
    const bottom=top+(viewport?.height||window.innerHeight)-margin*2;
    const anchor=open.getBoundingClientRect(),height=bottom-top;
    const below=Math.max(0,Math.min(height,bottom-anchor.bottom-gap));
    const above=Math.max(0,Math.min(height,anchor.top-top-gap));
    const naturalHeight=pop.scrollHeight+pop.offsetHeight-pop.clientHeight;
    const placeBelow=naturalHeight<=below||below>=above;
    pop.style.setProperty('--calendar-max-height',`${placeBelow?below:above}px`);
    const rect=pop.getBoundingClientRect();
    const y=placeBelow?anchor.bottom+gap:anchor.top-gap-rect.height;
    pop.style.setProperty('--calendar-top',`${Math.max(top,Math.min(bottom-rect.height,y))}px`);
    pop.style.setProperty('--calendar-left',`${Math.max(left,Math.min(right-rect.width,anchor.left))}px`);
  }
  let placementFrame=0;
  function schedulePlacement(){
    if(pop.hidden||placementFrame)return;
    placementFrame=window.requestAnimationFrame(()=>{placementFrame=0;positionCalendar();});
  }
  window.addEventListener('resize',schedulePlacement);
  document.addEventListener('scroll',schedulePlacement,true);
  window.visualViewport?.addEventListener('resize',schedulePlacement);
  window.visualViewport?.addEventListener('scroll',schedulePlacement);
  function label(){
    const type=activePeriodType(),im=selectedRange(type),wh=wholesalePeriod(type);
    document.body.dataset.mode=selectedPeriod.live?'current':'archive';
    document.querySelectorAll('.board-title').forEach(title=>{const type=title.closest('[data-result-period]').dataset.resultPeriod;title.textContent=selectedPeriod.live?{today:'День',week:'Эта неделя',month:'Этот месяц'}[type]:{today:'Выбранный день',week:'Выбранная неделя',month:'Выбранный месяц'}[type];});
    const reset=document.getElementById('resetPeriod');reset.hidden=selectedPeriod.live;reset.disabled=state.busy;
    const updated=state.lastLoadedAt?new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date(state.lastLoadedAt)):null;
    document.querySelector('.period-context').hidden=selectedPeriod.live;
    document.getElementById('periodMode').textContent=selectedPeriod.live?`Текущие данные${state.busy?' · обновление…':state.lastError?' · ошибка обновления':updated?' · обновлено в '+updated:''}`:`Архив · ${sheetName(selectedPeriod.anchor)}`;
    document.getElementById('calendarSelection').textContent=type==='month'?`${MONTH_NAMES[selectedPeriod.anchor.getMonth()]} ${selectedPeriod.anchor.getFullYear()}`:type==='week'?`${sheetName(im.start)} — ${sheetName(im.end)}`:sheetName(im.start);
    document.getElementById('periodExplanation').textContent=`ИМ: ${sheetName(im.start)} — ${sheetName(im.end)} ${type==='week'&&im.end>moscowDate()?' (данные по '+sheetName(moscowDate())+')':''} · Опт и ФБС: ${sheetName(wh.start)} — ${sheetName(wh.end)} (рабочий период)`;
  }
  const report=document.getElementById('reportPanel'),toggle=document.getElementById('reportToggle');
  toggle.onclick=()=>{report.hidden=!report.hidden;toggle.setAttribute('aria-expanded',String(!report.hidden));if(report.hidden){pop.hidden=true;open.setAttribute('aria-expanded','false');}};
  function close(){pop.hidden=true;open.setAttribute('aria-expanded','false');open.focus();}
  function choose(date,live=false){if(state.busy)return;selectedPeriod.live=live;selectedPeriod.anchor=new Date(date);state.dashboard=null;state.loadedPeriod=null;state.lastLoadedAt=null;clearDashboardDataCache();label();pop.hidden=true;open.setAttribute('aria-expanded','false');report.hidden=true;toggle.setAttribute('aria-expanded','false');toggle.focus();loadAll();}
  function renderContents(){
    label();document.getElementById('calendarTitle').textContent=`${MONTH_NAMES[view.getMonth()]} ${view.getFullYear()}`;body.replaceChildren();
    const type=activePeriodType(),first=new Date(view.getFullYear(),view.getMonth(),1),last=new Date(view.getFullYear(),view.getMonth()+1,0);
    const add=(text,date,className='')=>{const b=document.createElement('button');b.type='button';b.className=`calendar-cell ${className}`;b.textContent=text;b.disabled=checking||state.busy||!calendarRangeAvailable(date,type);b.setAttribute('aria-label',type==='today'?sheetName(date):text);const chosen=type==='month'?date.getFullYear()===selectedPeriod.anchor.getFullYear()&&date.getMonth()===selectedPeriod.anchor.getMonth():type==='week'?date>=selectedRange('week').start&&date<=selectedRange('week').end:sheetName(date)===sheetName(selectedPeriod.anchor);if(chosen){b.classList.add('selected');b.setAttribute('aria-pressed','true');}b.onclick=()=>choose(date);body.append(b);};
    if(type==='month'){body.className='calendar-month-choice';if(calendarRangeAvailable(first,type))add(`Выбрать ${MONTH_NAMES[view.getMonth()]} ${view.getFullYear()}`,first);else body.textContent=checking?'Проверяем наличие данных…':'Нет подтверждённых данных за этот месяц.';return;}
    if(type==='week'){body.className='calendar-week-list';for(const d of dates(first,last)){if(d.getDate()!==1&&d.getDay()!==1)continue;const saved=selectedPeriod.anchor;selectedPeriod.anchor=d;const r=selectedRange('week');selectedPeriod.anchor=saved;if(calendarRangeAvailable(d,type))add(`${sheetName(r.start)} — ${sheetName(r.end)}`,d);}if(!body.children.length)body.textContent=checking?'Проверяем наличие данных…':'Нет подтверждённых недель с данными.';return;}
    body.className='calendar-days';for(const name of ['Пн','Вт','Ср','Чт','Пт','Сб','Вс']){const el=document.createElement('span');el.className='calendar-weekday';el.textContent=name;body.append(el);}for(let i=0;i<(first.getDay()+6)%7;i++)body.append(document.createElement('span'));
    for(const d of dates(first,last))add(String(d.getDate()),d,sheetName(d)===sheetName(moscowDate())?'is-today':'');
  }
  function render(){renderContents();positionCalendar();}
  async function inspect(){const id=++sequence;checking=true;document.getElementById('calendarPrev').disabled=true;document.getElementById('calendarNext').disabled=true;document.getElementById('calendarStatus').textContent='Проверка доступных дат без загрузки статистики…';render();const result=await inspectCalendarMonth(view.getFullYear(),view.getMonth());if(id!==sequence)return;checking=false;document.getElementById('calendarPrev').disabled=false;document.getElementById('calendarNext').disabled=false;document.getElementById('calendarStatus').textContent=result.uncertain?'Доступные даты отмечены. Часть листов отсутствует или недоступна.':'Доступны только периоды с данными.';render();}
  open.onclick=()=>{if(!pop.hidden){close();return;}pop.hidden=false;open.setAttribute('aria-expanded','true');view=new Date(selectedPeriod.anchor);inspect();};
  document.getElementById('calendarPrev').onclick=()=>{view=new Date(view.getFullYear(),view.getMonth()-1,1);inspect();};document.getElementById('calendarNext').onclick=()=>{view=new Date(view.getFullYear(),view.getMonth()+1,1);inspect();};
  document.getElementById('calendarToday').onclick=()=>choose(moscowDate(),true);
  document.getElementById('resetPeriod').onclick=()=>{view=moscowDate();choose(view,true);};
  document.addEventListener('click',e=>{if(!pop.hidden&&!e.target.closest('.calendar-picker'))close();});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!pop.hidden)close();});
  document.addEventListener('period-selected',()=>{label();if(!pop.hidden)inspect();if(selectedPeriod.live){document.dispatchEvent(new Event('dashboard-updated'));return;}state.dashboard=null;state.loadedPeriod=null;if(state.busy)state.reloadRequested=true;else loadAll();});
  document.addEventListener('dashboard-updated',()=>{open.disabled=state.busy;document.querySelectorAll('.period-control button').forEach(b=>b.disabled=state.busy&&!isPeriodLoaded(b.dataset.period));label();if(!pop.hidden)render();});
  label();
})();
