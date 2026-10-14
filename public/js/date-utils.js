function dates(start, end) {
  const result = [];
  for (let date = new Date(start); date <= end; date.setDate(date.getDate() + 1)) {
    result.push(new Date(date));
  }
  return result;
}

function sheetName(date) {
  return `${String(date.getDate()).padStart(2, '0')}.${String(date.getMonth() + 1).padStart(2, '0')}.${date.getFullYear()}`;
}

const MONTH_NAMES = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
function moscowDate(now = new Date()) {
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(p=>[p.type,p.value]));
  return new Date(Number(parts.year),Number(parts.month)-1,Number(parts.day));
}
const selectedPeriod = {anchor:moscowDate(),live:true};
function syncLivePeriod(){if(selectedPeriod.live)selectedPeriod.anchor=moscowDate();}
function selectedRange(type) {
  const d=selectedPeriod.anchor, startMonth=new Date(d.getFullYear(),d.getMonth(),1), endMonth=new Date(d.getFullYear(),d.getMonth()+1,0);
  const today=moscowDate();
  const end=d.getFullYear()===today.getFullYear()&&d.getMonth()===today.getMonth()?today:endMonth;
  if(type==='today')return {start:new Date(d),end:new Date(d)};
  if(type==='month')return {start:startMonth,end};
  const monday=new Date(d);monday.setDate(d.getDate()-(d.getDay()+6)%7);
  const sunday=new Date(monday);sunday.setDate(monday.getDate()+6);
  return {start:monday,end:sunday};
}
function periodDates(type) { const range=selectedRange(type),today=moscowDate();return dates(range.start,range.end>today?today:range.end); }
function mainPeriodDates(type){return periodDates(type).filter(isWorkday);}
function selectedWholesaleName() {return `Путевой лист ${MONTH_NAMES[selectedPeriod.anchor.getMonth()]}`;}

function isWorkday(date) {
  const day = date.getDay();
  return day !== 0 && day !== 6;
}

function nextWorkday(date) {
  const result = new Date(date);
  do {
    result.setDate(result.getDate() + 1);
  } while (!isWorkday(result));
  return result;
}

// A waybill dated on the next workday belongs to the preceding work shift.
function waybillShiftDate(date) {
  const result = new Date(date);
  do {
    result.setDate(result.getDate() - 1);
  } while (!isWorkday(result));
  return result;
}

function firstWorkdayOfMonth(year, month) {
  const date = new Date(year, month, 1);
  while (!isWorkday(date)) date.setDate(date.getDate() + 1);
  return date;
}

function secondWorkdayOfMonth(year, month) {
  const date = new Date(year, month, 1);
  let count = 0;

  while (true) {
    if (isWorkday(date)) {
      count += 1;
      if (count === 2) return new Date(date);
    }
    date.setDate(date.getDate() + 1);
  }
}

function wholesalePeriod(type) {
  const d=selectedPeriod.anchor;
  if(type==='today'){const next=nextWorkday(d);return {start:next,end:next};}
  if(type==='week'){
    const monday=new Date(d);monday.setDate(d.getDate()-(d.getDay()+6)%7);
    const end=new Date(monday);end.setDate(monday.getDate()+7);
    return {start:nextWorkday(monday),end};
  }
  return {start:secondWorkdayOfMonth(d.getFullYear(),d.getMonth()),end:firstWorkdayOfMonth(d.getFullYear(),d.getMonth()+1)};
}
// Availability checks may stop at the next shipment day. Scoring keeps its
// original full range, including the boundary in the following month.
function requiredWaybillDates(type) {
  const range=wholesalePeriod(type),today=moscowDate(),anchor=selectedPeriod.anchor;
  const currentMonth=type==='month'&&anchor.getFullYear()===today.getFullYear()&&anchor.getMonth()===today.getMonth();
  const current=selectedPeriod.live||currentMonth,target=nextWorkday(today);
  return dates(range.start,range.end).filter(date=>!current||(date<=target&&isWorkday(date)));
}
function activePeriodType(){ return typeof document!=='undefined'&&document.body?.dataset?.period||'today'; }
function activePeriodTypes(){ return selectedPeriod.live?['today','week','month']:[typeof state!=='undefined'&&state.requestType||activePeriodType()]; }
function isPeriodLoaded(type){return state.loadedPeriod==='all'||state.loadedPeriod===type;}
function wholesaleSheetNames(range){
  const names=[];
  for(let d=new Date(range.start.getFullYear(),range.start.getMonth(),1);d<=range.end;d.setMonth(d.getMonth()+1))names.push(`Путевой лист ${MONTH_NAMES[d.getMonth()]}`);
  return [...new Set([selectedWholesaleName(),...names])];
}

function parseDateMarker(value) {
  const text = String(value ?? '').trim();
  const match = text.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!match) return null;

  const date = new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
  const valid =
    date.getFullYear() === Number(match[3]) &&
    date.getMonth() === Number(match[2]) - 1 &&
    date.getDate() === Number(match[1]);

  return valid ? date : null;
}

