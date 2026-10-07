// One calculation implementation for the browser and the Node server.
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory;
  else Object.assign(root,factory({
    norm:value=>norm(value),sheetName:value=>sheetName(value),parseDateMarker:value=>parseDateMarker(value),
    weightNorm:value=>typeof weightNorm==='function'?weightNorm(value):norm(value).replace(/\s+/g,' '),
    getState:()=>typeof state==='undefined'?null:state,
    getWeights:()=>typeof weightState==='undefined'?null:weightState
  }));
})(globalThis,function createCalculations({norm,sheetName,parseDateMarker,weightNorm,getState=()=>null,getWeights=()=>null}) {
const GARBAGE_COLLECTOR_NAMES = new Set([
  '-',
  '**фиосборщика',
  'фиосборщика',
  'фио',
  '**фиосборщик'
]);

function personKey(value){return norm(value).replace(/\s+/g,' ');}
function displayName(value){return String(value??'').trim().replace(/\s+/g,' ');}
function headerKey(value){return norm(value).replace(/^\*+|\*+$/g,'').replace(/\s+/g,' ');}
function mappedColumn(headers,value,reference,patterns){
  const wanted=reference&&reference[Number(value)];
  if(wanted){const matches=headers.map(headerKey).map((h,i)=>h===headerKey(wanted)?i:-1).filter(i=>i>=0);if(matches.length!==1)throw new Error('Не найден однозначный столбец «'+wanted+'»');return matches[0];}
  const matches=headers.map(headerKey).map((h,i)=>patterns.some(p=>p.test(h))?i:-1).filter(i=>i>=0);
  if(matches.length===1)return matches[0];
  const index=validColumn(value,headers);if(index>=0)return index;
  throw new Error('Не удалось определить столбцы расчёта');
}
function hasGrindValue(value){return !['','нет','0','0.0','0,0','false','ложь','no','-','—'].includes(norm(value));}
const FBS_TYPES = new Set(['озон фбс', 'вб фбс', 'яндекс фбс']);

function validColumn(value, headers) {
  if (value === '' || value === null || value === undefined) return -1;
  const index = Number(value);
  return Number.isInteger(index) && index >= 0 && index < headers.length && headers[index] !== undefined && headers[index] !== ''
    ? index
    : -1;
}

function parseQty(value) {
  let text = String(value ?? '')
    .trim()
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, '');

  if (!text) return 0;

  text = text.replace(/[^0-9,.-]/g, '');
  if (!text) return 0;

  const comma = text.lastIndexOf(',');
  const dot = text.lastIndexOf('.');

  if (comma >= 0 && dot >= 0) {
    const decimal = comma > dot ? ',' : '.';
    const thousands = decimal === ',' ? /\./g : /,/g;
    text = text.replace(thousands, '').replace(decimal, '.');
  } else if (comma >= 0) {
    text = text.replace(',', '.');
  } else if ((text.match(/\./g) || []).length > 1) {
    text = text.replace(/\./g, '');
  }

  const number = Number(text);
  return Number.isFinite(number) ? number : 0;
}

function collectMainStats(sheets, config, weights = {}) {

  const collectors = new Map();
  let assembled = 0;
  let grinds = 0;
  let totalScore = 0;

  const getMultiplier = value => {
    const key = typeof weightNorm === 'function' ? weightNorm(value) : norm(value).replace(/\s+/g, ' ');
    const raw = weights && Object.prototype.hasOwnProperty.call(weights, key)
      ? Number(weights[key])
      : 1;
    return Number.isFinite(raw) && raw >= 0 ? raw : 1;
  };

  for (const sheet of sheets) {
    if(!sheet.rows?.some(row=>row.some(cell=>String(cell??'').trim())))continue;
    const reference=config.columnHeaders||getState()?.headers;
    const nameIndex=mappedColumn(sheet.headers,config.nameCol,reference,[/фио.*сбор/,/сборщик/,/^фио$/,/^фамилия$/]);
    const statusIndex=mappedColumn(sheet.headers,config.statusCol,reference,[/^статус$/]);
    const grindIndex=mappedColumn(sheet.headers,config.grindCol,reference,[/^помол$/]);
    const weightState=getWeights();
    const configuredWeightColumn = weightState ? Number(weightState.columnIndex) : -1;
    const weightReference=weightState&&weightState.columnHeader?[weightState.columnHeader]:reference;
    const sectionIndex = configuredWeightColumn >= 0 && configuredWeightColumn < sheet.headers.length
      ? mappedColumn(sheet.headers,weightReference===reference?configuredWeightColumn:0,weightReference,[])
      : sheet.headers.findIndex(header => norm(header).replace(/^\*+|\*+$/g, '') === 'раздел');

    for (const row of sheet.rows) {
      const name = displayName(row[nameIndex]),key=personKey(name);
      if (!name || isGarbageCollectorName(name) || name === '—') continue;

      const isAssembled = norm(row[statusIndex]) === 'собран';
      // Помол является частью собранного заказа и считается только вместе со статусом "собран".
      const hasGrind = isAssembled && hasGrindValue(row[grindIndex]);
      const multiplier = getMultiplier(sectionIndex >= 0 ? row[sectionIndex] : '');

      if (isAssembled) assembled += 1;
      if (hasGrind) grinds += 1;

      if (!collectors.has(key)) {
        collectors.set(key, { name, assembled: 0, grinds: 0, score: 0 });
      }

      const collector = collectors.get(key);
      if (isAssembled) {
        collector.assembled += 1;
        collector.score += multiplier;
        totalScore += multiplier;
      }

      if (hasGrind) {
        collector.grinds += 1;
        collector.score += multiplier * 2;
        totalScore += multiplier * 2;
      }
    }
  }

  const data = [...collectors.entries()]
    .map(([, stats]) => ({...stats}))
    .sort((a, b) =>
      b.score - a.score ||
      b.assembled - a.assembled ||
      b.grinds - a.grinds ||
      a.name.localeCompare(b.name, 'ru')
    );

  return {
    data,
    totals: {
      assembled,
      grinds,
      score: totalScore
    }
  };
}

function calcMain(sheets, config, weights = {}) {
  return collectMainStats(sheets, config, weights).data;
}

function calcMainTotals(sheets, config, weights = {}) {
  return collectMainStats(sheets, config, weights).totals;
}

function isGarbageCollectorName(value) {
  const normalized = norm(value).replace(/\s+/g, '');
  return GARBAGE_COLLECTOR_NAMES.has(normalized);
}

function isFbsType(value) {
  return FBS_TYPES.has(personKey(value));
}

function rowsByDates(sheetRows, nameIndex, qtyIndex, { typeIndex = -1, fbs = null } = {}) {
  const result = [];
  let currentDate = null;

  for (const row of sheetRows) {
    const marker = parseDateMarker(row[nameIndex]) || (parseQty(row[qtyIndex])<=0 ? row.map(parseDateMarker).find(Boolean) : null);
    if (marker) {
      currentDate = marker;
      continue;
    }

    if (!currentDate) continue;

    const type=typeIndex>=0?personKey(row[typeIndex]):'';
    const isFbs = typeIndex >= 0 && isFbsType(type);
    if (fbs === true && !isFbs) continue;
    if (fbs === false && isFbs) continue;

    const name = displayName(row[nameIndex]);
    const qty = parseQty(row[qtyIndex]);

    if (!name || norm(name) === 'фио' || isGarbageCollectorName(name) || qty <= 0) continue;

    result.push({ date: new Date(currentDate), name, qty });
  }

  return result;
}

function calcQuantity(rows, start, end) {
  const totals = new Map();

  for (const row of rows) {
    if (row.date < start || row.date > end) continue;
    const key=personKey(row.name),item=totals.get(key)||{name:displayName(row.name),qty:0};item.qty+=row.qty;totals.set(key,item);
  }

  return [...totals.entries()]
    .map(([,item]) => item)
    .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'ru'));
}


// A shift is a distinct date with a valid employee record, not a payroll attendance entry.
function shiftDatesByPerson(records) {
  const dates = new Map();
  for (const {name, date} of records) {
    const key=personKey(name);
    if(!key||isGarbageCollectorName(name)||name==='—'||!date)continue;
    if(!dates.has(key))dates.set(key,new Set());
    dates.get(key).add(typeof date==='string'?date:sheetName(date));
  }
  return dates;
}
function withShiftMetrics(rows, dates, metric) {
  return rows.map(row=>{
    const shiftDates=[...(dates.get(personKey(row.name))||[])].sort(),shifts=shiftDates.length;
    return {...row,shiftDates,shifts,average:shifts?row[metric]/shifts:null};
  });
}
function monthlyRanking(rows,metric) {
  return [...rows].sort((a,b)=>{
    const av=a.shifts?a[metric]/a.shifts:null,bv=b.shifts?b[metric]/b.shifts:null;
    if(av===null||bv===null)return av===bv?a.name.localeCompare(b.name,'ru'):av===null?1:-1;
    return bv-av||b[metric]-a[metric]||a.name.localeCompare(b.name,'ru');
  });
}
function formatAverage(value) {
  return value===null||value===undefined?'—':value.toLocaleString('ru-RU',{maximumFractionDigits:0});
}

function rankGapCells(items,index,metric) {
  const current=metric(items[index]);
  const gap=reference=>{
    const target=metric(reference);
    if(index===0||current===null||current===undefined||target===null||target===undefined||!Number.isFinite(current)||!Number.isFinite(target))return '—';
    return '+'+Math.max(0,target-current).toLocaleString('ru-RU',{maximumFractionDigits:0});
  };
  return `<div class="rank-gap" aria-label="Отставание от лидера">${gap(items[0])}</div><div class="rank-gap" aria-label="Отставание от предыдущего места">${gap(items[Math.max(0,index-1)])}</div>`;
}

return {personKey,displayName,headerKey,mappedColumn,hasGrindValue,validColumn,parseQty,collectMainStats,calcMain,calcMainTotals,isGarbageCollectorName,isFbsType,rowsByDates,calcQuantity,shiftDatesByPerson,withShiftMetrics,monthlyRanking,formatAverage,rankGapCells};
});
