const WEIGHTS_KEY = 'topCollectorsWeightsV1';

const weightState = {
  multipliers: {},
  positions: []
};

function weightNorm(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/^\*+|\*+$/g, '')
    .replace(/\s+/g, ' ');
}

function parseWeight(value) {
  const number = Number(String(value ?? '').replace(',', '.'));
  return Number.isFinite(number) && number >= 0 ? number : 1;
}

function loadWeightSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(WEIGHTS_KEY) || 'null');
    weightState.multipliers = saved && typeof saved === 'object' ? saved : {};
  } catch {
    weightState.multipliers = {};
  }
}

function saveWeightSettings() {
  localStorage.setItem(WEIGHTS_KEY, JSON.stringify(weightState.multipliers));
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
}

function collectWeightPositions(sheets, selectedIndex = '') {
  const positions = new Map();

  for (const sheet of Array.isArray(sheets) ? sheets : []) {
    const headers = Array.isArray(sheet?.headers) ? sheet.headers : [];
    const sectionIndex = selectedIndex !== '' && Number.isInteger(Number(selectedIndex)) && Number(selectedIndex) >= 0 && Number(selectedIndex) < headers.length
      ? Number(selectedIndex)
      : headers.findIndex(header => weightNorm(header) === 'раздел');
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
    container.innerHTML = '<div class="empty">Позиции не найдены. Проверьте столбец «Раздел» в листах сборки ИМ.</div>';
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
      <div class="weight-note">По умолчанию каждая позиция имеет множитель <b>1×</b>. Настройки сохраняются в этом браузере.</div>
      <div class="weight-head"><span>Позиция из «Раздел»</span><span>Множитель</span></div>
      <div id="weightRows"><div class="empty">Ожидание данных</div></div>
    </div>
  `;

  document.body.appendChild(modal);
  document.getElementById('weightClose').onclick = closeWeight;
  modal.addEventListener('click', event => {
    if (event.target === modal) closeWeight();
  });
}

function updateWeightButtonVisibility() {
  const button = document.getElementById('weightOpen');
  if (!button) return;
  button.style.display = typeof isAdmin === 'function' && isAdmin() ? '' : 'none';
}

function openWeight() {
  if (typeof isAdmin !== 'function' || !isAdmin()) return;
  ensureWeightModal();
  renderWeightPositions();
  document.getElementById('weightModal').classList.add('open');
}

function closeWeight() {
  document.getElementById('weightModal')?.classList.remove('open');
}

loadWeightSettings();
ensureWeightModal();
