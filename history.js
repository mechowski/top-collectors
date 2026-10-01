(() => {
  const month=document.getElementById('historyMonth'),year=document.getElementById('historyYear'),day=document.getElementById('historyDay'),week=document.getElementById('historyWeek');
  month.innerHTML=MONTH_NAMES.map((m,i)=>`<option value="${i}">${m}</option>`).join('');
  const now=moscowDate();year.innerHTML=Array.from({length:11},(_,i)=>now.getFullYear()-i).map(y=>`<option value="${y}">${y}</option>`).join('');
  month.value=String(selectedPeriod.anchor.getMonth());year.value=String(selectedPeriod.anchor.getFullYear());
  function sync(){
    const d=selectedPeriod.anchor,first=new Date(d.getFullYear(),d.getMonth(),1),last=selectedRange('month').end;
    day.innerHTML=dates(first,last).map(d=>`<option value="${d.getDate()}">${sheetName(d)}</option>`).join('');day.value=String(d.getDate());
    const weeks=[];for(const date of dates(first,last)){if(date.getDate()===1||date.getDay()===1){const end=new Date(date);end.setDate(date.getDate()+((7-date.getDay())%7));weeks.push({start:date,end:end>last?last:end});}}
    week.innerHTML=weeks.map(w=>`<option value="${w.start.getDate()}">${sheetName(w.start)} — ${sheetName(w.end)}</option>`).join('');
    const current=weeks.find(w=>d>=w.start&&d<=w.end);if(current)week.value=String(current.start.getDate());
    document.getElementById('selectedWholesaleName').textContent=selectedWholesaleName();showSelectors();
  }
  function showSelectors(){const type=document.body.dataset.period;document.getElementById('historyDayLabel').hidden=type!=='today';document.getElementById('historyWeekLabel').hidden=type!=='week';}
  function changed(){
    clearDashboardDataCache();state.wholesaleSheetCache=null;
    for(const map of [periods,wholesalePeriods,fbsPeriods])for(const p of PERIOD_TYPES){document.getElementById(map[p].rows).innerHTML='<div class="empty">Загрузка выбранного периода…</div>';}
    renderOverallStats(null);state.dashboard=null;state.lastLoadedAt=null;
    sync();loadAll();
  }
  function changeMonth(){
    const today=moscowDate(),y=Number(year.value),m=Number(month.value);
    selectedPeriod.anchor=new Date(y,m,y===today.getFullYear()&&m===today.getMonth()?today.getDate():1);changed();
  }
  month.onchange=changeMonth;year.onchange=changeMonth;
  day.onchange=()=>{selectedPeriod.anchor.setDate(Number(day.value));changed();};
  week.onchange=()=>{selectedPeriod.anchor.setDate(Number(week.value));changed();};
  document.addEventListener('period-selected',showSelectors);
  document.addEventListener('dashboard-updated',()=>{for(const el of [month,year,day,week])el.disabled=state.busy;});
  sync();
})();
