const DEFAULT_CONFIG = {
  sheetUrl: '',
  nameCol: '',
  statusCol: '',
  grindCol: '',
  refreshSec: 60,
  wholesaleSheetUrl: '',
  wholesaleNameCol: '',
  wholesaleQtyCol: '',
  fbsTypeCol: 3
};

const CONFIG_KEY = 'topCollectorsConfigV2';
const SESSION_KEY = 'topCollectorsAdminSession';
const PASSWORD_KEY = 'topCollectorsAdminPasswordHashV1';

const state = {
  config: { ...DEFAULT_CONFIG },
  timer: null,
  busy: false,
  dataWarnings: [],
  headers: [],
  wholesaleHeaders: [],
  wholesaleSheetCache: null
};

const $ = id => document.getElementById(id);
const PERIOD_TYPES = ['today', 'week', 'month'];
const ratingMarkup = new WeakMap();
function setRatingMarkup(element,markup){if(ratingMarkup.get(element)!==markup){element.innerHTML=markup;ratingMarkup.set(element,markup);}}
function notifyDashboardUpdated(dataChanged){const event=new Event('dashboard-updated');event.dataChanged=dataChanged;document.dispatchEvent(event);}
function rankTableGapCells(items,index,metric){return rankGapCells(items,index,metric).replaceAll('<div class="rank-gap"','<div role="cell" class="rank-gap"').replace(/ aria-label="[^"]*"/g,'');}

const periods = {
  today: { rows: 'rowsToday', updated: 'updatedToday', total: 'totalToday', dot: 'dotToday', text: 'periodToday' },
  week: { rows: 'rowsWeek', updated: 'updatedWeek', total: 'totalWeek', dot: 'dotWeek', text: 'periodWeek' },
  month: { rows: 'rowsMonth', updated: 'updatedMonth', total: 'totalMonth', dot: 'dotMonth', text: 'periodMonth' }
};

const wholesalePeriods = {
  today: { rows: 'wholesaleRowsToday', updated: 'wholesaleUpdatedToday', total: 'wholesaleTotalToday', dot: 'wholesaleDotToday', text: 'wholesalePeriodToday' },
  week: { rows: 'wholesaleRowsWeek', updated: 'wholesaleUpdatedWeek', total: 'wholesaleTotalWeek', dot: 'wholesaleDotWeek', text: 'wholesalePeriodWeek' },
  month: { rows: 'wholesaleRowsMonth', updated: 'wholesaleUpdatedMonth', total: 'wholesaleTotalMonth', dot: 'wholesaleDotMonth', text: 'wholesalePeriodMonth' }
};

const fbsPeriods = {
  today: { rows: 'fbsRowsToday', updated: 'fbsUpdatedToday', total: 'fbsTotalToday', dot: 'fbsDotToday', text: 'fbsPeriodToday' },
  week: { rows: 'fbsRowsWeek', updated: 'fbsUpdatedWeek', total: 'fbsTotalWeek', dot: 'fbsDotWeek', text: 'fbsPeriodWeek' },
  month: { rows: 'fbsRowsMonth', updated: 'fbsUpdatedMonth', total: 'fbsTotalMonth', dot: 'fbsDotMonth', text: 'fbsPeriodMonth' }
};

function esc(value) {
  return String(value ?? '').replace(/[&<>\"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '\"': '&quot;',
    "'": '&#039;'
  }[char]));
}

function norm(value) {
  return String(value || '').trim().toLowerCase().replace(/ё/g, 'е');
}

function loadConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(CONFIG_KEY) || 'null');
    if (saved) state.config = { ...DEFAULT_CONFIG, ...saved };
  } catch {
    state.config = { ...DEFAULT_CONFIG };
  }

  if (!state.config.wholesaleSheetUrl && state.config.sheetUrl) {
    state.config.wholesaleSheetUrl = state.config.sheetUrl;
  }

  syncConfigInputs();
}

function syncConfigInputs() {
  $('sheetUrl').value = state.config.sheetUrl;
  $('refreshSec').value = String(state.config.refreshSec || 60);
  $('wholesaleSheetUrl').value = state.config.wholesaleSheetUrl || state.config.sheetUrl || '';

  ensureFbsConfigUi();

  if (state.wholesaleHeaders.length) {
    populateWholesaleColumns(state.wholesaleHeaders);
    populateFbsConfig(state.wholesaleHeaders);
  }
}

function saveConfig() {
  for (const field of ['sheetUrl', 'wholesaleSheetUrl']) {
    const value = $(field).value.trim();
    if (value) { try { sheetId(value); } catch { renderConfigInfo('Неверная ссылка Google Таблицы. Проверьте адрес.'); return false; } }
  }
  const previousConfig = { ...state.config };

  state.config = {
    sheetUrl: $('sheetUrl').value.trim(),
    nameCol: $('nameCol').value,
    statusCol: $('statusCol').value,
    grindCol: $('grindCol').value,
    refreshSec: Number($('refreshSec').value) || 60,
    columnHeaders:[...state.headers],
    wholesaleColumnHeaders:[...state.wholesaleHeaders],
    wholesaleSheetUrl: $('wholesaleSheetUrl').value.trim(),
    wholesaleNameCol: $('wholesaleNameCol').value,
    wholesaleQtyCol: $('wholesaleQtyCol').value,
    fbsTypeCol: Number($('fbsTypeCol')?.value ?? 3)
  };

  if (!state.config.wholesaleSheetUrl) {
    state.config.wholesaleSheetUrl = state.config.sheetUrl;
  }

  state.wholesaleSheetCache = null;
  if(!document.body?.hasAttribute?.('data-bitrix-frame'))localStorage.setItem(CONFIG_KEY, JSON.stringify(state.config));

  if (
    previousConfig.sheetUrl !== state.config.sheetUrl ||
    previousConfig.wholesaleSheetUrl !== state.config.wholesaleSheetUrl
  ) {
    clearDataCache();
  }

  clearDashboardDataCache();
  if (typeof populateWeightSource === 'function') populateWeightSource();
  if (typeof populateWeightColumn === 'function') populateWeightColumn();
  startTimer();
  renderConfigInfo('Настройки сохранены.');
  loadAll();
  return true;
}

function isAdmin() {
  return sessionStorage.getItem(SESSION_KEY) === '1';
}

function openAdmin() {
  $('adminModal').classList.add('open');
  if (isAdmin()) showSettings();
  else showLogin();
}

function closeAdmin() {
  $('adminModal').classList.remove('open');
}

function showLogin() {
  $('loginView').classList.add('active');
  $('settingsView').classList.remove('active');
  $('adminPassword').value = '';
  $('loginError').style.display = 'none';
}

function showSettings() {
  $('loginView').classList.remove('active');
  $('settingsView').classList.add('active');
  loadConfig();

  if (state.headers.length) populateColumns(state.headers);

  if (state.wholesaleHeaders.length) {
    populateWholesaleColumns(state.wholesaleHeaders);
    populateFbsConfig(state.wholesaleHeaders);
  }

  renderConfigInfo();
}

async function hash(text) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text)
  );

  return [...new Uint8Array(digest)]
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function login() {
  const password = $('adminPassword').value;
  if (!password) return;

  const currentHash = await hash(password);
  const savedHash = localStorage.getItem(PASSWORD_KEY);

  if (!savedHash) {
    localStorage.setItem(PASSWORD_KEY, currentHash);
    sessionStorage.setItem(SESSION_KEY, '1');
    showSettings();
    updateWeightButtonVisibility();
    renderCarriers();
    return;
  }

  if (currentHash === savedHash) {
    sessionStorage.setItem(SESSION_KEY, '1');
    showSettings();
    updateWeightButtonVisibility();
    renderCarriers();
  } else {
    $('loginError').style.display = 'block';
  }
}

function logout() {
  sessionStorage.removeItem(SESSION_KEY);
  closeWeight();
  updateWeightButtonVisibility();
  showLogin();
  renderCarriers();
}

function buildColumnOptions(headers, selected, patterns) {
  let index = selected !== ''
    ? Number(selected)
    : headers.findIndex(header => patterns.some(pattern => pattern.test(norm(header))));

  if (index < 0) index = 0;

  return headers.map((header, i) => `
    <option value="${i}" ${i === index ? 'selected' : ''}>
      ${esc(header || `Столбец ${i + 1}`)}
    </option>
  `).join('');
}

function populateColumns(headers) {
  if(!state.config.columnHeaders){for(const [key,patterns] of [['nameCol',[/фио.*сбор/,/сборщик/,/^фио$/]],['statusCol',[/^статус$/]],['grindCol',[/^помол$/]]]){try{state.config[key]=String(mappedColumn(headers,state.config[key],null,patterns));}catch{}}}
  if(state.config.columnHeaders){const mapped={};try{for(const [key,patterns] of [['nameCol',[/фио.*сбор/,/сборщик/]],['statusCol',[/^статус$/]],['grindCol',[/^помол$/]]])mapped[key]=String(mappedColumn(headers,state.config[key],state.config.columnHeaders,patterns));Object.assign(state.config,mapped,{columnHeaders:[...headers]});}catch{}}
  state.headers = headers;

  $('nameCol').innerHTML = buildColumnOptions(
    headers,
    state.config.nameCol,
    [/фио.*сбор/i, /сборщик/i, /фам/i]
  );

  $('statusCol').innerHTML = buildColumnOptions(
    headers,
    state.config.statusCol,
    [/статус/i]
  );

  $('grindCol').innerHTML = buildColumnOptions(
    headers,
    state.config.grindCol,
    [/помол/i]
  );
}

function populateWholesaleColumns(headers) {
  if(!state.config.wholesaleColumnHeaders){for(const [key,patterns] of [['wholesaleNameCol',[/^фио$/]],['wholesaleQtyCol',[/кол-?во.*шт/]],['fbsTypeCol',[/^тип/]]]){try{state.config[key]=String(mappedColumn(headers,state.config[key],null,patterns));}catch{}}}
  if(state.config.wholesaleColumnHeaders){const mapped={};try{for(const [key,patterns] of [['wholesaleNameCol',[/фио/]],['wholesaleQtyCol',[/кол-?во.*шт/]],['fbsTypeCol',[/^тип/]]])mapped[key]=String(mappedColumn(headers,state.config[key],state.config.wholesaleColumnHeaders,patterns));Object.assign(state.config,mapped,{wholesaleColumnHeaders:[...headers]});}catch{}}
  state.wholesaleHeaders = headers;

  $('wholesaleNameCol').innerHTML = buildColumnOptions(
    headers,
    state.config.wholesaleNameCol,
    [/^фио$/i, /фио/i]
  );

  $('wholesaleQtyCol').innerHTML = buildColumnOptions(
    headers,
    state.config.wholesaleQtyCol,
    [/кол-?во\s*шт.*в\s*заказе/i, /количество.*шт.*заказе/i, /кол-?во/i]
  );
}

function ensureFbsConfigUi() {
  const qtyField = $('wholesaleQtyCol')?.closest('.field');
  if (!qtyField || $('fbsTypeCol')) return;

  const wrapper = document.createElement('div');
  wrapper.className = 'field';
  wrapper.innerHTML = `
    <label for="fbsTypeCol">Тип сборки ФБС</label>
    <select id="fbsTypeCol"></select>
    <div class="hint">Столбец, где указано «ОЗОН ФБС», «ВБ ФБС» или «ЯНДЕКС ФБС».</div>
  `;

  qtyField.parentElement.appendChild(wrapper);
}

function populateFbsConfig(headers) {
  ensureFbsConfigUi();
  const select = $('fbsTypeCol');
  if (!select) return;

  select.innerHTML = headers.map((header, i) => `
    <option value="${i}">
      ${esc(header || `Столбец ${i + 1}`)} (${String.fromCharCode(65 + i)})
    </option>
  `).join('');

  const saved = Number(state.config.fbsTypeCol ?? 3);
  select.value = Number.isInteger(saved) && saved >= 0 && saved < headers.length
    ? String(saved)
    : '3';
}

function setLoading(sectionMap) {
  for (const type of PERIOD_TYPES) {
    $(sectionMap[type].updated).innerHTML = '<span class="spinner"></span> Обновление';
  }
}

function renderPeriodLabel(type) {
  const datesForPeriod = periodDates(type);
  const section = periods[type];
  const range=selectedRange(type);
  const first = datesForPeriod[0]||range.start;
  const last = datesForPeriod[datesForPeriod.length - 1]||range.end;

  $(section.text).textContent = type === 'today'
    ? `Лист: ${sheetName(first)}`
    : `${sheetName(first)} — ${sheetName(last)}`;
}

function renderQuantityPeriod(type, data, sectionMap, loadedText) {
  const section = sectionMap[type];
  const rows = $(section.rows);
  const items = Array.isArray(data) ? data : [];

  $(section.total).textContent = `${items.length} сборщ.`;

  const markup = items.length
    ? items.map((item, index) => `
      <div class="wholesale-row ${index === 0 ? 'top1' : ''}" role="row">
        <div class="rank" role="cell">${medal(index)}${index + 1}</div>
        <div class="name" role="cell" title="${esc(item.name)}">${esc(item.name)}</div>
        <div class="qty" role="cell">${formatQty(item.qty)}</div>${type==='month'?`<div class="shift-count" role="cell">${item.shifts??'—'}</div><div class="shift-average" role="cell">${formatAverage(item.average)}</div>`:''}${rankTableGapCells(items,index,row=>type==='month'?row.average:row.qty)}
      </div>
    `).join('')
    : '<div class="empty">Нет данных</div>';
  setRatingMarkup(rows,markup);

  $(section.updated).textContent = `${loadedText} · ${new Date().toLocaleTimeString('ru-RU')}`;
}

function medal(index) {
  if (index === 0) return '🥇 ';
  if (index === 1) return '🥈 ';
  if (index === 2) return '🥉 ';
  return '';
}

function formatQty(value) {
  return Number.isInteger(value)
    ? value.toLocaleString('ru-RU')
    : Number(value).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
}

function renderMain(type, data, loaded) {
  const section = periods[type];
  const rows = $(section.rows);
  const items = Array.isArray(data) ? data : [];

  $(section.total).textContent = `${items.length} сборщ.`;

  const markup = items.length
    ? items.map((item, index) => `
      <div class="row ${index === 0 ? 'top1' : ''}" role="row">
        <div class="rank" role="cell">${medal(index)}${index + 1}</div>
        <div class="name" role="cell" title="${esc(item.name)}">${esc(item.name)}</div>
        <div class="num" role="cell">${item.assembled}</div>
        <div class="num" role="cell">${item.grinds}</div>
        <div class="score" role="cell">${item.score}</div>${type==='month'?`<div class="shift-count" role="cell">${item.shifts??'—'}</div><div class="shift-average" role="cell">${formatAverage(item.average)}</div>`:''}${rankTableGapCells(items,index,row=>type==='month'?row.average:row.score)}
      </div>
    `).join('')
    : '<div class="empty">Нет данных</div>';
  setRatingMarkup(rows,markup);

  $(section.updated).textContent = `${loaded} лист. · ${new Date().toLocaleTimeString('ru-RU')}`;
}

function renderOverallStats(stats) {
  const sections = {
    today: 'overallToday',
    week: 'overallWeek',
    month: 'overallMonth'
  };

  for (const type of PERIOD_TYPES) {
    const data = stats?.[type];
    const element = $(sections[type]);
    if (!element) continue;

    const periodTitle = type === 'today'
      ? 'За день'
      : type === 'week'
        ? 'За неделю'
        : 'За месяц';

    element.innerHTML = `
      <div class="overall-period-title">${periodTitle}</div>
      <div class="overall-number" id="${sections[type]}Value">${data ? Number(data.score || 0).toLocaleString('ru-RU') : '—'}</div>
      <div class="overall-label" id="${sections[type]}Label">общие баллы</div>
    `;
  }
}

function setDot(sectionMap, type, error) {
  $(sectionMap[type].dot).classList.toggle('error', error);
}

function renderCachedDashboard(cached) {
  if (!cached?.data) return false;
  state.dashboard=cached.data;state.loadedPeriod=selectedPeriod.live?'all':activePeriodType();

  const data = cached.data;
  if (data.overall) renderOverallStats(data.overall);

  for (const type of PERIOD_TYPES) {
    if (data.main?.[type]) {
      renderMain(type, data.main[type].data, data.main[type].loaded);
    }

    if (data.wholesale?.[type]) {
      renderQuantityPeriod(
        type,
        data.wholesale[type].data,
        wholesalePeriods,
        data.wholesale[type].loaded ? 'Кэш' : 'Нет данных'
      );
    }

    if (data.fbs?.[type]) {
      renderQuantityPeriod(
        type,
        data.fbs[type].data,
        fbsPeriods,
        data.fbs[type].loaded ? 'Кэш' : 'Нет данных'
      );
    }
  }

  const label = cacheAgeLabel(cached.savedAt);

  for (const sectionMap of [periods, wholesalePeriods, fbsPeriods]) {
    for (const type of PERIOD_TYPES) {
      const element = $(sectionMap[type].updated);
      if (element) element.textContent = `Сохранённые данные · ${label}`;
    }
  }

  return true;
}

async function loadMainData({includeShipments=true}={}) {
  if (!state.config.sheetUrl) return null;

  const dateSets = {};
  const uniqueDates = new Map();

  for (const type of activePeriodTypes()) {
    dateSets[type] = mainPeriodDates(type);
    for (const date of dateSets[type]) {
      uniqueDates.set(sheetName(date), date);
    }
  }

  if(includeShipments&&isWorkday(moscowDate()))uniqueDates.set(carrierToday(), null);
  const entries = [...uniqueDates.keys()];
  const sheets = await Promise.all(
    entries.map(async name => {
      try {
        return [name, await fetchSheet(name,{allowEmpty:true})];
      } catch (error) {
        if(![400,404].includes(error.status))state.dataWarnings.push(`ИМ: лист ${name} недоступен`);
        return [name, null];
      }
    })
  );

  const byName = new Map(sheets);
  if(includeShipments)updateCarrierData(byName.get(carrierToday()), state.config);
  if (entries.length&&!sheets.some(([, sheet]) => sheet)) {
    throw new Error('Не найдены листы с датами за текущий период. Проверьте доступ и названия листов дд.мм.гггг.');
  }
  const firstAvailableSheet = [...byName.values()].filter(sheet=>sheet?.headers?.length).find(sheet=>sheet.headers.some(header=>/фио|сборщик/.test(headerKey(header)))&&sheet.headers.some(header=>headerKey(header)==='статус'));
  if (firstAvailableSheet) {
    populateColumns(firstAvailableSheet.headers);
    for (const key of ['nameCol', 'statusCol', 'grindCol']) {
      if (validColumn(state.config[key], firstAvailableSheet.headers) < 0) state.config[key] = $(key).value;
    }
    if (typeof populateWeightColumn === 'function') populateWeightColumn();
  }

  const dailyStats=new Map();
  for(const [name,sheet] of byName){if(!sheet)continue;try{dailyStats.set(name,calcMain([sheet],state.config,weightState.multipliers));if(sheet.stale)state.dataWarnings.push(`ИМ: ${name} — устаревшие данные из кэша`);}catch(error){byName.set(name,null);state.dataWarnings.push(`ИМ: ${name} — ${error.message}`);}}
  if(typeof noteMainDates==='function')noteMainDates(sheets.filter(([,sheet])=>sheet?.rows?.length).map(([name])=>name));
  rememberWeightPositions(collectWeightPositions([...byName.values()].filter(Boolean)));
  if (document.getElementById('weightModal')?.classList.contains('open')) renderWeightPositions();

  return Object.fromEntries(
    activePeriodTypes().map(type => {
      const available = dateSets[type]
        .map(date => byName.get(sheetName(date)))
        .filter(Boolean);

      return [type, {
        data: (()=>{
          const records=[],totals=new Map();
          for(const date of dateSets[type]){
            for(const row of dailyStats.get(sheetName(date))||[]){
              records.push({name:row.name,date:sheetName(date)});
              const key=personKey(row.name),total=totals.get(key)||{name:row.name,assembled:0,grinds:0,score:0};
              total.assembled+=row.assembled;total.grinds+=row.grinds;total.score+=row.score;totals.set(key,total);
            }
          }
          const ranked=[...totals.values()].sort((a,b)=>b.score-a.score||b.assembled-a.assembled||b.grinds-a.grinds||a.name.localeCompare(b.name,'ru'));
          const data=withShiftMetrics(ranked,shiftDatesByPerson(records),'assembled');
          return type==='month'?monthlyRanking(data,'assembled'):data;
        })(),
        loaded: available.length
      }];
    })
  );
}

function resolveWholesaleColumns(headers) {
  const reference=state.config.wholesaleColumnHeaders||state.wholesaleHeaders;
  const nameIndex=mappedColumn(headers,state.config.wholesaleNameCol,reference,[/^фио$/,/фио/]);
  const qtyIndex=mappedColumn(headers,state.config.wholesaleQtyCol,reference,[/кол-?во.*шт/,/количество.*шт/]);
  const typeIndex=mappedColumn(headers,state.config.fbsTypeCol,reference,[/^тип/,/тип.*сбор/]);

  return { nameIndex, qtyIndex, typeIndex };
}

async function loadWholesaleData({includeShipments=true}={}) {
  if (!state.config.wholesaleSheetUrl) return null;

  const types=activePeriodTypes(),ranges=types.map(wholesalePeriod),progressTarget=nextWorkday(moscowDate()),names=[...new Set([...ranges.flatMap(wholesaleSheetNames),...(includeShipments?[`Путевой лист ${MONTH_NAMES[progressTarget.getMonth()]}`]:[])])];
  const sheets=await Promise.all(names.map(async name=>{try{return {name,sheet:await fetchWholesaleSheet({name})};}catch(error){return {name,error};}}));
  const available=sheets.filter(item=>item.sheet);
  if(!available.length)throw new Error('Нет доступных месячных путевых листов.');
  const sheet=available[0].sheet;
  state.wholesaleSheetCache=sheet;
  populateWholesaleColumns(sheet.headers);populateFbsConfig(sheet.headers);
  const parsed=[];
  for(const {sheet:part} of available){
    let columns;try{columns=resolveWholesaleColumns(part.headers);}catch(error){state.dataWarnings.push('Путевой лист: '+error.message);continue;}
    const {nameIndex,qtyIndex,typeIndex}=columns;
    if(part.stale)state.dataWarnings.push('Путевой лист: устаревшие данные из кэша');
    parsed.push({name:available.find(item=>item.sheet===part).name,wholesale:rowsByDates(part.rows,nameIndex,qtyIndex,{typeIndex,fbs:false}),fbs:rowsByDates(part.rows,nameIndex,qtyIndex,{typeIndex,fbs:true})});
  }
  const rows=mergeWaybillRows(parsed,'wholesale'),fbsRows=mergeWaybillRows(parsed,'fbs');
  const allRows=[...rows,...fbsRows];
  state.wholesaleMissing=sheets.filter(item=>!item.sheet).filter(item=>{
    // Current-month warnings concern required shipment dates, not an uncreated future month.
    // Keep complete historical ranges and all score calculations unchanged.
    const relevant=types.flatMap(requiredWaybillDates).filter(d=>`Путевой лист ${MONTH_NAMES[d.getMonth()]}`===item.name);
    if(!relevant.length)return false;
    return !relevant.every(d=>allRows.some(row=>sheetName(row.date)===sheetName(d)));
  }).map(item=>item.name);
  if(typeof noteWaybillDates==='function')noteWaybillDates([...rows,...fbsRows]);
  if(includeShipments&&typeof updateWholesaleProgress==='function')updateWholesaleProgress(available,progressTarget);
  const wholesale = {};
  const fbs = {};

  for (const type of activePeriodTypes()) {
    const period = wholesalePeriod(type);
    wholesale[type] = {
      data: (()=>{const data=withShiftMetrics(calcQuantity(rows,period.start,period.end),shiftDatesByPerson(rows.filter(row=>row.date>=period.start&&row.date<=period.end).map(row=>({name:row.name,date:waybillShiftDate(row.date)}))),'qty');return type==='month'?monthlyRanking(data,'qty'):data;})(),
      loaded: rows.some(row=>row.date>=period.start&&row.date<=period.end)
    };
    fbs[type] = {
      data: (()=>{const data=withShiftMetrics(calcQuantity(fbsRows,period.start,period.end),shiftDatesByPerson(fbsRows.filter(row=>row.date>=period.start&&row.date<=period.end).map(row=>({name:row.name,date:waybillShiftDate(row.date)}))),'qty');return type==='month'?monthlyRanking(data,'qty'):data;})(),
      loaded: fbsRows.some(row=>row.date>=period.start&&row.date<=period.end)
    };
  }

  return { wholesale, fbs };
}

function renderPeriodsLabels() {
  for (const type of PERIOD_TYPES) {
    renderPeriodLabel(type);

    const period = wholesalePeriod(type);
    $(wholesalePeriods[type].text).textContent =
      `${selectedWholesaleName()} · ${sheetName(period.start)} — ${sheetName(period.end)}`;
    $(fbsPeriods[type].text).textContent =
      `${selectedWholesaleName()} · ${sheetName(period.start)} — ${sheetName(period.end)}`;
  }
}

function sumQuantity(data) {
  return (Array.isArray(data) ? data : [])
    .reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
}

function buildOverallStats(main, wholesale, fbs) {
  const result = {};

  for (const type of PERIOD_TYPES) {
    if(!main?.[type]&&!wholesale?.[type]&&!fbs?.[type])continue;
    const mainData = main?.[type]?.data || [];
    const mainScore = mainData.reduce(
      (sum, item) => sum + (Number(item.score) || 0),
      0
    );
    const wholesaleTotal = sumQuantity(wholesale?.[type]?.data);
    const fbsTotal = sumQuantity(fbs?.[type]?.data);

    result[type] = {
      score: mainScore + wholesaleTotal + fbsTotal
    };
  }

  return result;
}

function renderSectionError(sectionMap) {
  for (const type of PERIOD_TYPES) {
    $(sectionMap[type].updated).textContent = 'Нет данных за выбранный период';
    setRatingMarkup($(sectionMap[type].rows),'<div class="empty">Нет данных за выбранный период. Проверьте наличие листа и подключение.</div>');
    setDot(sectionMap, type, true);
  }
}

function renderMainData(data) {
  for (const type of PERIOD_TYPES) {
    const result = data[type];
    if(!result){clearUnloadedPeriod(periods,type);continue;}
    renderMain(type, result.data, result.loaded);
    setDot(periods, type, result.loaded === 0);
  }
}

function renderQuantityData(result) {
  for (const type of PERIOD_TYPES) {
    if(!result.wholesale[type]){clearUnloadedPeriod(wholesalePeriods,type);clearUnloadedPeriod(fbsPeriods,type);continue;}
    renderQuantityPeriod(
      type,
      result.wholesale[type].data,
      wholesalePeriods,
      result.wholesale[type].loaded ? '1 лист' : 'Нет данных'
    );
    setDot(wholesalePeriods, type, !result.wholesale[type].loaded);

    renderQuantityPeriod(
      type,
      result.fbs[type].data,
      fbsPeriods,
      result.fbs[type].loaded ? '1 лист' : 'Нет данных'
    );
    setDot(fbsPeriods, type, !result.fbs[type].loaded);
  }
}

async function loadMainSection() {
  if (!state.config.sheetUrl) return {};

  const data = await loadMainData();
  renderMainData(data);
  return data;
}

async function loadWholesaleSection() {
  if (!state.config.wholesaleSheetUrl) return null;

  const result = await loadWholesaleData();
  renderQuantityData(result);
  return result;
}

function collectorsVisible(){return !document.hidden;}
function refreshIntervalMs(){return (Number(state.config.refreshSec)||60)*1000;}
let refreshStarted=false,refreshWasVisible=collectorsVisible();
function scheduleRefresh(){
  if(state.timer)clearTimeout(state.timer);
  state.timer=null;
  if(!collectorsVisible())return;
  state.timer=setTimeout(()=>{state.timer=null;if(collectorsVisible())loadAll();},refreshIntervalMs());
  state.timer?.unref?.();
}
function startTimer(){refreshStarted=true;refreshWasVisible=collectorsVisible();scheduleRefresh();}
function updateCollectorVisibility(){
 const visible=collectorsVisible(),resumed=visible&&!refreshWasVisible;refreshWasVisible=visible;
 if(!visible){if(state.timer)clearTimeout(state.timer);state.timer=null;}
 else if(refreshStarted&&resumed)loadAll();
}
document.addEventListener?.('visibilitychange',updateCollectorVisibility);
if(typeof window!=='undefined'){window.addEventListener?.('hashchange',updateCollectorVisibility);window.addEventListener?.('pageshow',updateCollectorVisibility);window.addEventListener?.('pagehide',()=>{refreshWasVisible=false;if(state.timer)clearTimeout(state.timer);state.timer=null;});}
async function loadAll() {
  if(!collectorsVisible()){scheduleRefresh();return;}
  if(state.busy){state.reloadRequested=true;return;}
  if(state.timer){clearTimeout(state.timer);state.timer=null;}
  syncLivePeriod();state.busy=true;state.requestType=activePeriodType();state.dataWarnings=[];state.wholesaleMissing=[];
  const requestKey=sheetName(selectedPeriod.anchor)+':'+(selectedPeriod.live?'all':state.requestType);
  const same=state.displaySelectionKey===requestKey;
  const previous=same?state.dashboard:null;
  const dashboard={overall:null,main:{},wholesale:{},fbs:{}};const errors=[];
  if(!same){state.loadedPeriod=null;for(const map of [periods,wholesalePeriods,fbsPeriods])for(const type of PERIOD_TYPES)clearUnloadedPeriod(map,type);renderOverallStats(null);}
  notifyDashboardUpdated(false);
  try{
    renderPeriodsLabels();
    const outcomes=await Promise.allSettled([
      (async()=>{
        if(!state.config.sheetUrl){updateCarrierData(null,state.config);for(const type of PERIOD_TYPES){setRatingMarkup($(periods[type].rows),'<div class="empty">Подключите таблицу сборки в админ-панели.</div>');$(periods[type].updated).textContent='Источник не подключён';}return;}
        try{dashboard.main=await loadMainData();renderMainData(dashboard.main);}catch(error){errors.push('Сборка ИМ: '+error.message);if(previous?.main){dashboard.main=previous.main;renderMainData(dashboard.main);for(const type of activePeriodTypes())$(periods[type].updated).textContent='Последние успешные данные · обновить не удалось';}else renderSectionError(periods);}
      })(),
      (async()=>{
        if(!state.config.wholesaleSheetUrl){for(const map of [wholesalePeriods,fbsPeriods])for(const type of PERIOD_TYPES){setRatingMarkup($(map[type].rows),'<div class="empty">Подключите «Путевой лист» в админ-панели.</div>');$(map[type].updated).textContent='Источник не подключён';}return;}
        try{const result=await loadWholesaleData();dashboard.wholesale=result.wholesale;dashboard.fbs=result.fbs;renderQuantityData(result);}catch(error){errors.push('Путевые листы: '+error.message);if(previous?.wholesale){dashboard.wholesale=previous.wholesale;dashboard.fbs=previous.fbs;renderQuantityData(dashboard);for(const map of [wholesalePeriods,fbsPeriods])for(const type of activePeriodTypes())$(map[type].updated).textContent='Последние успешные данные · обновить не удалось';}else{renderSectionError(wholesalePeriods);renderSectionError(fbsPeriods);}}
      })(),
    ]);
    for(const outcome of outcomes)if(outcome.status==='rejected')errors.push('Ошибка обновления: '+outcome.reason.message);
    errors.push(...new Set(state.dataWarnings));if(state.wholesaleMissing.length)errors.push('Недоступна часть диапазона: '+state.wholesaleMissing.join(', '));
    state.dashboard=dashboard;state.loadedPeriod=selectedPeriod.live?'all':state.requestType;state.displaySelectionKey=requestKey;
    dashboard.overall=buildOverallStats(dashboard.main,dashboard.wholesale,dashboard.fbs);renderOverallStats(dashboard.overall);
    state.lastError=errors.join(' ');
    if(!errors.length&&(Object.keys(dashboard.main).length||Object.keys(dashboard.wholesale).length)){state.lastLoadedAt=Date.now();saveDashboardData(dashboard);}
    $('error').style.display=errors.length?'block':'none';$('error').innerHTML=errors.length?'<details><summary>Есть проблемы с данными</summary><p>'+esc(state.lastError)+'</p></details>':'';
  }catch(error){state.lastError='Обновить не удалось: '+error.message;$('error').style.display='block';$('error').innerHTML='<details><summary>Обновить не удалось</summary><p>'+esc(state.lastError)+'</p></details>';}
  finally{state.busy=false;state.requestType=null;notifyDashboardUpdated(true);if(state.reloadRequested){state.reloadRequested=false;queueMicrotask(loadAll);}else scheduleRefresh();}
}

async function testSheet() {
  const previous = state.config.sheetUrl;
  const url = $('sheetUrl').value.trim();

  if (!url) {
    renderConfigInfo('Введите ссылку на Google Таблицу.');
    return;
  }

  state.config.sheetUrl = url;
  $('testBtn').disabled = true;
  $('testBtn').textContent = 'Проверка…';

  try {
    let data = null;
    const candidates = periodDates('month').reverse();
    for (const date of candidates) {
      try { const candidate = await fetchSheet(sheetName(date), { force: true, allowEmpty: true });
        if (candidate.headers.length) { data = candidate; break; }
      } catch { /* An individual date tab may be absent. */ }
    }
    if (!data) throw new Error('Нет доступных листов с датами за текущий месяц.');
    if (data.headers.length) {
      populateColumns(data.headers);
      populateWeightColumn();
    }
    renderConfigInfo(
      data.headers.length
        ? 'Основная таблица: соединение успешно. Столбцы найдены.'
        : 'Основная таблица: соединение успешно. Сегодняшний лист пока пуст.'
    );
  } catch {
    state.config.sheetUrl = previous;
    renderConfigInfo('Не удалось прочитать листы за текущий месяц. Проверьте ссылку, доступ по ссылке и названия дд.мм.гггг.');
  } finally {
    $('testBtn').disabled = false;
    $('testBtn').textContent = 'Проверить таблицу';
  }
}

async function testWholesaleSheet() {
  const previous = state.config.wholesaleSheetUrl;
  const url = $('wholesaleSheetUrl').value.trim();

  if (!url) {
    renderConfigInfo('Введите ссылку на Google Таблицу для «Путевого листа».');
    return;
  }

  state.config.wholesaleSheetUrl = url;
  $('wholesaleTestBtn').disabled = true;
  $('wholesaleTestBtn').textContent = 'Проверка…';

  try {
    const data = await fetchWholesaleSheet({ force: true });
    populateWholesaleColumns(data.headers);
    populateFbsConfig(data.headers);
    renderConfigInfo('«Путевой лист»: соединение успешно. Столбцы найдены.');
  } catch {
    state.config.wholesaleSheetUrl = previous;
    renderConfigInfo(
      'Не удалось прочитать лист «Путевой лист». Проверьте ссылку, доступ и название листа.'
    );
  } finally {
    $('wholesaleTestBtn').disabled = false;
    $('wholesaleTestBtn').textContent = 'Проверить «Путевой лист»';
  }
}

function renderConfigInfo(extra = '') {
  const getId = url => {
    if (!url) return 'не подключена';

    try {
      return `${sheetId(url).slice(0, 8)}…`;
    } catch {
      return 'неверная ссылка';
    }
  };

  if (extra) { $('configInfo').textContent = extra; return; }
  $('configInfo').innerHTML = `
    Основная таблица: <b>${esc(getId(state.config.sheetUrl))}</b><br>
    Путевой лист: <b>${esc(getId(state.config.wholesaleSheetUrl))}</b><br>
    Настройки сохраняются в этом браузере.
  `;
}

function clearUnloadedPeriod(map,type){
  setRatingMarkup($(map[type].rows),'<div class="empty">Выберите этот период для загрузки.</div>');
  $(map[type].updated).textContent='Не загружено';$(map[type].total).textContent='';
}

function mergeWaybillRows(parts,key){
  const byDate=new Map();
  for(const part of parts)for(const row of part[key]){
    const date=sheetName(row.date);if(!byDate.has(date))byDate.set(date,new Map());
    const sources=byDate.get(date);if(!sources.has(part.name))sources.set(part.name,[]);sources.get(part.name).push(row);
  }
  return [...byDate.entries()].flatMap(([date,sources])=>sources.get(`Путевой лист ${MONTH_NAMES[parseDateMarker(date).getMonth()]}`)||[...sources.values()][0]);
}

$('adminOpen').onclick = openAdmin;
$('weightOpen').onclick = openWeight;
$('adminClose').onclick = closeAdmin;
$('loginBtn').onclick = login;
$('adminPassword').onkeydown = event => {
  if (event.key === 'Enter') login();
};
$('logoutBtn').onclick = logout;
$('testBtn').onclick = testSheet;
$('wholesaleTestBtn').onclick = testWholesaleSheet;
$('saveBtn').onclick = saveConfig;

loadConfig();
loadWeightSettings();
updateWeightButtonVisibility();
renderCachedDashboard(loadDashboardData());
startTimer();
loadAll();
