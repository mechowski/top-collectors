const WEIGHTS_KEY = 'topCollectorsWeightsV1';
const WEIGHT_COLUMN_KEY = 'topCollectorsWeightColumnV1';

const weightState = {
  multipliers: {},
  positions: [],
  columnHeader: '',
  columnIndex: -1
};

function weightNorm(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/^\uFEFF/, '')
    .replace(/^\*+\s*/, '')
    .replace(/\s*\*+$/, '')
    .replace(/\s+/g, ' ');
}

function parseWeight(value) {
  const number = Number(String(value ?? '').replace(',', '.'));
  return Number.isFinite(number) && number >= 0 ? number : 1;
}

function detectWeightColumn(headers) {
  const list = Array.isArray(headers) ? headers : [];
  return list.findIndex(header => weightNorm(header) === 'раздел');
}

function loadWeightSettings() {
  if(document.body?.hasAttribute?.('data-bitrix-frame'))return;
  try {
    const saved = JSON.parse(localStorage.getItem(WEIGHTS_KEY) || 'null');
    weightState.multipliers = saved && typeof saved === 'object' ? saved : {};
  } catch {
    weightState.multipliers = {};
  }

  weightState.columnHeader=localStorage.getItem(WEIGHT_COLUMN_KEY+':header')||'';
  const rawColumn = localStorage.getItem(WEIGHT_COLUMN_KEY);
  const savedColumn = rawColumn === null ? -1 : Number(rawColumn);
  weightState.columnIndex = Number.isInteger(savedColumn) && savedColumn >= 0 ? savedColumn : -1;
}

function saveWeightSettings() {
  if(document.body?.hasAttribute?.('data-bitrix-frame'))return;
  localStorage.setItem(WEIGHTS_KEY, JSON.stringify(weightState.multipliers));
}

function saveWeightColumn(index) {
  weightState.columnIndex = Number.isInteger(index) && index >= 0 ? index : -1;
  weightState.columnHeader=state.headers[weightState.columnIndex]||'';
  if(document.body?.hasAttribute?.('data-bitrix-frame'))return;
  localStorage.setItem(WEIGHT_COLUMN_KEY+':header',weightState.columnHeader);
  if (weightState.columnIndex >= 0) localStorage.setItem(WEIGHT_COLUMN_KEY, String(weightState.columnIndex));
  else localStorage.removeItem(WEIGHT_COLUMN_KEY);
}

function resolveWeightColumn(headers) {
  const list = Array.isArray(headers) ? headers : [];
  if(weightState.columnHeader)return list.findIndex(h=>weightNorm(h)===weightNorm(weightState.columnHeader));
  if (weightState.columnIndex >= 0 && weightState.columnIndex < list.length && String(list[weightState.columnIndex] ?? '').trim()) {
    return weightState.columnIndex;
  }
  return detectWeightColumn(list);
}

function getWeightMultiplier(position) {
  const key = weightNorm(position);
  if (!key) return 1;
  const saved = weightState.multipliers[key];
  return saved === undefined ? 1 : parseWeight(saved);
}

function setWeightMultiplier(position, value) {
  const key = weightNorm(position);
  if (!key) return;

  const multiplier = parseWeight(value);
  weightState.multipliers[key] = multiplier;
  saveWeightSettings();
  if (typeof clearDashboardDataCache === 'function') clearDashboardDataCache();
}

function collectWeightPositions(sheets) {
  const positions = new Map();

  for (const sheet of Array.isArray(sheets) ? sheets : []) {
    const headers = Array.isArray(sheet?.headers) ? sheet.headers : [];
    const sectionIndex = resolveWeightColumn(headers);
    if (sectionIndex < 0) continue;

    for (const row of sheet.rows || []) {
      const value = String(row[sectionIndex] ?? '').trim();
      const key = weightNorm(value);
      if (!key || key === 'раздел') continue;
      if (!positions.has(key)) positions.set(key, value);
    }
  }

  return [...positions.values()].sort((a, b) => a.localeCompare(b, 'ru'));
}

function rememberWeightPositions(positions) {
  const unique = [];
  const seen = new Set();

  for (const value of positions || []) {
    const key = weightNorm(value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(String(value).trim());
  }

  weightState.positions = unique;
}

function renderWeightPositions(positions = weightState.positions) {
  const container = document.getElementById('weightRows');
  if (!container) return;

  rememberWeightPositions(positions);

  if (!weightState.positions.length) {
    container.innerHTML = '<div class="empty">Позиции не найдены. Подключите таблицу сборки ИМ и выберите столбец с позициями.</div>';
    return;
  }

  container.innerHTML = weightState.positions.map(position => {
    const multiplier = getWeightMultiplier(position);
    return `
      <div class="weight-row">
        <div class="weight-position" title="${esc(position)}">${esc(position)}</div>
        <div class="weight-input-wrap">
          <input class="weight-input" type="number" min="0" step="0.01"
            value="${multiplier}"
            data-weight-position="${esc(position)}"
            aria-label="Множитель для ${esc(position)}">
          <span>×</span>
        </div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('.weight-input').forEach(input => {
    input.addEventListener('change', () => {
      const position = input.dataset.weightPosition || '';
      const multiplier = parseWeight(input.value);
      input.value = multiplier;
      setWeightMultiplier(position, multiplier);
      if (typeof loadAll === 'function') loadAll();
    });
  });
}

function ensureWeightModal() {
  if (document.getElementById('weightModal')) return;

  const modal = document.createElement('div');
  modal.id = 'weightModal';
  modal.className = 'modal';
  modal.innerHTML = `
    <div class="modal-card weight-modal-card">
      <div class="modal-header">
        <div>
          <h2>Вес</h2>
          <div class="hint">Множитель применяется к баллам «Сборки ИМ». Количество собранных заказов и помолов остаётся без изменений.</div>
        </div>
        <button class="close" id="weightClose" type="button">×</button>
      </div>
      <div class="field weight-source-field">
        <label for="weightSourceUrl">Google Таблица для «Сборки ИМ»</label>
        <input id="weightSourceUrl" type="url" readonly>
        <div class="hint">Используется та же таблица, которая указана в разделе «Сборка заказов». Отдельная ссылка для «Вес» не задаётся.</div>
      </div>
      <div class="weight-note">Выберите столбец, значения которого будут использоваться как позиции. Настройки сохраняются в этом браузере.</div>
      <div class="field weight-column-field">
        <label for="weightColumn">Столбец с позицией</label>
        <select id="weightColumn"></select>
        <div class="hint">По умолчанию выбирается «Раздел», если такой столбец найден.</div>
      </div>
      <div class="weight-head"><span>Позиция</span><span>Множитель</span></div>
      <div id="weightRows"><div class="empty">Ожидание данных</div></div>
    </div>
  `;

  document.body.appendChild(modal);
  document.getElementById('weightClose').onclick = closeWeight;
  populateWeightColumn();
  modal.addEventListener('click', event => {
    if (event.target === modal) closeWeight();
  });
}

function updateWeightButtonVisibility() {
  const button = document.getElementById('weightOpen');
  if (!button) return;
  button.style.display = typeof isAdmin === 'function' && isAdmin() ? '' : 'none';
}

function populateWeightSource() {
  const input = document.getElementById('weightSourceUrl');
  if (!input || typeof state === 'undefined') return;
  input.value = state.config?.sheetUrl || '';
}

function populateWeightColumn() {
  populateWeightSource();
  const select = document.getElementById('weightColumn');
  if (!select || typeof state === 'undefined') return;
  const headers = Array.isArray(state.headers) ? state.headers : [];
  if (!headers.length) {
    select.innerHTML = '<option value="">Нет загруженных столбцов</option>';
    return;
  }
  const detected = detectWeightColumn(headers);
  const selected = weightState.columnHeader?headers.findIndex(h=>weightNorm(h)===weightNorm(weightState.columnHeader)):(weightState.columnIndex >= 0 && weightState.columnIndex < headers.length)?weightState.columnIndex:detected;
  select.innerHTML = headers.map((header, index) => `
    <option value="${index}" ${index === selected ? 'selected' : ''}>${esc(header || `Столбец ${index + 1}`)}</option>
  `).join('');
  if (selected >= 0) weightState.columnIndex = selected;
  else { select.insertAdjacentHTML('afterbegin', '<option value="">Выберите столбец</option>'); select.value = ''; }
  select.onchange = () => {
    saveWeightColumn(select.value === '' ? -1 : Number(select.value));
    clearDashboardDataCache();
    weightState.positions = [];
    renderWeightPositions([]);
    if (typeof loadAll === 'function') loadAll();
  };
}

function openWeight() {
  if (typeof isAdmin !== 'function' || !isAdmin()) return;
  ensureWeightModal();
  populateWeightSource();
  populateWeightColumn();
  renderWeightPositions();
  document.getElementById('weightModal').classList.add('open');
}

function closeWeight() {
  document.getElementById('weightModal')?.classList.remove('open');
}

loadWeightSettings();
ensureWeightModal();

