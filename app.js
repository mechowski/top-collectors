const DEFAULT_CONFIG = {
  sheetUrl: '',
  nameCol: '',
  statusCol: '',
  grindCol: '',
  weightCol: '',
  refreshSec: 15,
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
  headers: [],
  wholesaleHeaders: [],
  wholesaleSheetCache: null
};

const $ = id => document.getElementById(id);
const PERIOD_TYPES = ['today', 'week', 'month'];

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
  $('refreshSec').value = String(state.config.refreshSec || 15);
  $('wholesaleSheetUrl').value = state.config.wholesaleSheetUrl || state.config.sheetUrl || '';

  ensureFbsConfigUi();

  if (state.wholesaleHeaders.length) {
    populateWholesaleColumns(state.wholesaleHeaders);
    populateFbsConfig(state.wholesaleHeaders);
  }
}

function saveConfig() {
  const previousConfig = { ...state.config };

  state.config = {
    sheetUrl: $('sheetUrl').value.trim(),
    nameCol: $('nameCol').value,
    statusCol: $('statusCol').value,
    grindCol: $('grindCol').value,
    weightCol: $('weightCol').value,
    refreshSec: Number($('refreshSec').value) || 15,
    wholesaleSheetUrl: $('wholesaleSheetUrl').value.trim(),
    wholesaleNameCol: $('wholesaleNameCol').value,
    wholesaleQtyCol: $('wholesaleQtyCol').value,
    fbsTypeCol: Number($('fbsTypeCol')?.value ?? 3)
  };

  if (!state.config.wholesaleSheetUrl) {
    state.config.wholesaleSheetUrl = state.config.sheetUrl;
  }

  state.wholesaleSheetCache = null;
  localStorage.setItem(CONFIG_KEY, JSON.stringify(state.config));

  if (
    previousConfig.sheetUrl !== state.config.sheetUrl ||
    previousConfig.wholesaleSheetUrl !== state.config.wholesaleSheetUrl
  ) {
    clearDataCache();
  }

  clearDashboardDataCache();
  startTimer();
  renderConfigInfo('Настройки сохранены.');
  loadAll();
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
    return;
  }

  if (currentHash === savedHash) {
    sessionStorage.setItem(SESSION_KEY, '1');
    showSettings();
    updateWeightButtonVisibility();
  } else {
    $('loginError').style.display = 'block';
  }
}

function logout() {
  sessionStorage.removeItem(SESSION_KEY);
  closeWeight();
  updateWeightButtonVisibility();
  showLogin();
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

  $('weightCol').innerHTML = buildColumnOptions(
    headers,
    state.config.weightCol,
    [/^\\*+раздел\\*+$/i, /^раздел$/i, /раздел/i]
  );
}

function populateWholesaleColumns(headers) {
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
  const first = datesForPeriod[0];
  const last = datesForPeriod[datesForPeriod.length - 1];

  $(section.text).textContent = type === 'today'
    ? `Лист: ${sheetName(first)}`
    : `${sheetName(first)} — ${sheetName(last)}`;
}

function renderQuantityPeriod(type, data, sectionMap, loadedText) {
  const section = sectionMap[type];
  const rows = $(section.rows);
  const items = Array.isArray(data) ? data : [];

  $(section.total).textContent = `${items.length} сборщ.`;

  rows.innerHTML = items.length
    ? items.map((item, index) => `
      <div class="wholesale-row ${index === 0 ? 'top1' : ''}">
        <div class="rank">${medal(index)}${index + 1}</div>
        <div class="name" title="${esc(item.name)}">${esc(item.name)}</div>
        <div class="qty">${formatQty(item.qty)}</div>
      </div>
    `).join('')
    : '<div class="empty">Нет данных</div>';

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

  rows.innerHTML = items.length
    ? items.map((item, index) => `
      <div class="row ${index === 0 ? 'top1' : ''}">
        <div class="rank">${medal(index)}${index + 1}</div>
        <div class="name" title="${esc(item.name)}">${esc(item.name)}</div>
        <div class="num">${item.assembled}</div>
        <div class="num">${item.grinds}</div>
        <div class="score">${item.score}</div>
      </div>
    `).join('')
    : '<div class="empty">Нет данных</div>';

  $(section.updated).textContent = `${loaded} лист. · ${new Date().toLocaleTimeString('ru-RU')}`;
}

function renderOverallStats(stats) {
  const sections = {
    today: 'overallToday',
    week: 'overallWeek',
    month: 'overallMonth'
  };

  for (const type of PERIOD_TYPES) {
    const data = stats?.[type] || { score: 0 };
    const element = $(sections[type]);
    if (!element) continue;

    const periodTitle = type === 'today'
      ? 'За день'
      : type === 'week'
        ? 'За неделю'
        : 'За месяц';

    element.innerHTML = `
      <div class="overall-period-title">${periodTitle}</div>
      <div class="overall-number">${Number(data.score || 0).toLocaleString('ru-RU')}</div>
      <div class="overall-label">общие баллы</div>
    `;
  }
}

function setDot(sectionMap, type, error) {
  $(sectionMap[type].dot).classList.toggle('error', error);
}

function renderCachedDashboard(cached) {
  if (!cached?.data) return false;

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

async function loadMainData() {
  if (!state.config.sheetUrl) return null;

  const dateSets = {};
  const uniqueDates = new Map();

  for (const type of PERIOD_TYPES) {
    dateSets[type] = periodDates(type);
    for (const date of dateSets[type]) {
      uniqueDates.set(sheetName(date), date);
    }
  }

  const entries = [...uniqueDates.keys()];
  const sheets = await Promise.all(
    entries.map(async name => {
      try {
        return [name, await fetchSheet(name)];
      } catch {
        return [name, null];
      }
    })
  );

  const byName = new Map(sheets);

  if (typeof rememberWeightPositions === 'function' && typeof collectWeightPositions === 'function') {
    rememberWeightPositions(collectWeightPositions(Object.values(byName).filter(Boolean)));
    if (document.getElementById('weightModal')?.classList.contains('open') && typeof renderWeightPositions === 'function') {
      renderWeightPositions();
    }
  }

  return Object.fromEntries(
    PERIOD_TYPES.map(type => {
      const available = dateSets[type]
        .map(date => byName.get(sheetName(date)))
        .filter(Boolean);

      return [type, {
        data: calcMain(
          available,
          state.config,
          typeof weightState !== 'undefined' ? weightState.multipliers : {}
        ),
        loaded: available.length
      }];
    })
  );
}

function resolveWholesaleColumns(headers) {
  const nameIndex = validColumn(state.config.wholesaleNameCol, headers) >= 0
    ? Number(state.config.wholesaleNameCol)
    : Number($('wholesaleNameCol').value);
  const qtyIndex = validColumn(state.config.wholesaleQtyCol, headers) >= 0
    ? Number(state.config.wholesaleQtyCol)
    : Number($('wholesaleQtyCol').value);
  const typeIndex = validColumn(state.config.fbsTypeCol, headers) >= 0
    ? Number(state.config.fbsTypeCol)
    : 3;

  if (![nameIndex, qtyIndex, typeIndex].every(Number.isInteger)) {
    throw new Error('Не удалось определить столбцы.');
  }

  return { nameIndex, qtyIndex, typeIndex };
}

async function loadWholesaleData() {
  if (!state.config.wholesaleSheetUrl) return null;

  const sheet = await fetchWholesaleSheet();
  state.wholesaleSheetCache = sheet;
  populateWholesaleColumns(sheet.headers);
  populateFbsConfig(sheet.headers);

  const { nameIndex, qtyIndex, typeIndex } = resolveWholesaleColumns(sheet.headers);
  const rows = rowsByDates(sheet.rows, nameIndex, qtyIndex, { typeIndex, fbs: false });
  const fbsRows = rowsByDates(sheet.rows, nameIndex, qtyIndex, { typeIndex, fbs: true });
  const wholesale = {};
  const fbs = {};

  for (const type of PERIOD_TYPES) {
    const period = wholesalePeriod(type);
    wholesale[type] = {
      data: calcQuantity(rows, period.start, period.end),
      loaded: rows.length > 0
    };
    fbs[type] = {
      data: calcQuantity(fbsRows, period.start, period.end),
      loaded: fbsRows.length > 0
    };
  }

  return { wholesale, fbs };
}

function renderPeriodsLabels() {
  for (const type of PERIOD_TYPES) {
    renderPeriodLabel(type);

    const period = wholesalePeriod(type);
    $(wholesalePeriods[type].text).textContent =
      `Путевой лист · ${sheetName(period.start)} — ${sheetName(period.end)}`;
    $(fbsPeriods[type].text).textContent =
      `Путевой лист · ${sheetName(period.start)} — ${sheetName(period.end)}`;
  }
}

function sumQuantity(data) {
  return (Array.isArray(data) ? data : [])
    .reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
}

function buildOverallStats(main, wholesale, fbs) {
  const result = {};

  for (const type of PERIOD_TYPES) {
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
    $(sectionMap[type].updated).textContent = 'Ошибка чтения';
    setDot(sectionMap, type, true);
  }
}

function renderMainData(data) {
  for (const type of PERIOD_TYPES) {
    const result = data[type];
    renderMain(type, result.data, result.loaded);
    setDot(periods, type, result.loaded === 0);
  }
}

function renderQuantityData(result) {
  for (const type of PERIOD_TYPES) {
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

  const todaySheet = await fetchSheet(sheetName(new Date()), { allowEmpty: true });

  if (todaySheet.headers.length) {
    const columnsAreInvalid = [
      state.config.nameCol,
      state.config.statusCol,
      state.config.grindCol
    ].some(column => validColumn(column, todaySheet.headers) < 0);

    if (columnsAreInvalid) {
      populateColumns(todaySheet.headers);
      state.config.nameCol = $('nameCol').value;
      state.config.statusCol = $('statusCol').value;
      state.config.grindCol = $('grindCol').value;
    }
  }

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

async function loadAll() {
  if (state.busy) return;
  state.busy = true;

  setLoading(periods);
  setLoading(wholesalePeriods);
  setLoading(fbsPeriods);
  renderPeriodsLabels();

  const dashboard = {
    overall: null,
    main: {},
    wholesale: {},
    fbs: {}
  };

  try {
    dashboard.main = await loadMainSection();
  } catch {
    renderSectionError(periods);
  }

  try {
    const wholesaleResult = await loadWholesaleSection();
    if (wholesaleResult) {
      dashboard.wholesale = wholesaleResult.wholesale;
      dashboard.fbs = wholesaleResult.fbs;
    }
  } catch {
    renderSectionError(wholesalePeriods);
    renderSectionError(fbsPeriods);
  }

  dashboard.overall = buildOverallStats(
    dashboard.main,
    dashboard.wholesale,
    dashboard.fbs
  );
  renderOverallStats(dashboard.overall);

  const hasConfig = Boolean(
    state.config.sheetUrl || state.config.wholesaleSheetUrl
  );

  $('error').style.display = hasConfig ? 'none' : 'block';
  $('error').textContent = hasConfig
    ? ''
    : 'Подключите Google Таблицу в админ-панели.';

  if (
    hasConfig &&
    (Object.keys(dashboard.main).length || dashboard.wholesale || dashboard.fbs)
  ) {
    saveDashboardData(dashboard);
  }

  state.busy = false;
}

function startTimer() {
  if (state.timer) clearInterval(state.timer);
  state.timer = setInterval(
    loadAll,
    (Number(state.config.refreshSec) || 15) * 1000
  );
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
    const data = await fetchSheet(sheetName(new Date()), { force: true, allowEmpty: true });
    if (data.headers.length) {
      populateColumns(data.headers);
    }
    renderConfigInfo(
      data.headers.length
        ? 'Основная таблица: соединение успешно. Столбцы найдены.'
        : 'Основная таблица: соединение успешно. Сегодняшний лист пока пуст.'
    );
  } catch {
    state.config.sheetUrl = previous;
    renderConfigInfo('Не удалось прочитать текущий лист основной таблицы.');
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

  $('configInfo').innerHTML = extra || `
    Основная таблица: <b>${esc(getId(state.config.sheetUrl))}</b><br>
    Путевой лист: <b>${esc(getId(state.config.wholesaleSheetUrl))}</b><br>
    Настройки сохраняются в этом браузере.
  `;
}

$('adminOpen').onclick = openAdmin;
$('weightOpen').onclick = typeof openWeight === 'function' ? openWeight : null;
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
if (typeof loadWeightSettings === 'function') loadWeightSettings();
if (typeof updateWeightButtonVisibility === 'function') updateWeightButtonVisibility();
renderCachedDashboard(loadDashboardData());
startTimer();
loadAll();
