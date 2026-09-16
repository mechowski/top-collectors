(() => {
  const periods = {
    today: {
      main: 'rowsToday', wholesale: 'wholesaleRowsToday', fbs: 'fbsRowsToday', target: 'peopleOverallToday', label: 'За день'
    },
    week: {
      main: 'rowsWeek', wholesale: 'wholesaleRowsWeek', fbs: 'fbsRowsWeek', target: 'peopleOverallWeek', label: 'За неделю'
    },
    month: {
      main: 'rowsMonth', wholesale: 'wholesaleRowsMonth', fbs: 'fbsRowsMonth', target: 'peopleOverallMonth', label: 'За месяц'
    }
  };

  const BONUS_CONFIG_KEY = 'topCollectorsBonusConfigV1';
  const DEFAULT_BONUS_CONFIG = {
    sheetUrl: '',
    sheetName: 'Штрафы и поощрения'
  };

  const text = value => String(value ?? '').trim();
  const number = value => Number(String(value ?? '').replace(/\s/g, '').replace(',', '.')) || 0;
  const esc = value => text(value).replace(/[&<>\"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#039;'
  }[char]));

  const isValidName = name => {
    const normalized = text(name).toLowerCase();
    return normalized && normalized !== '-' && normalized !== '—' && normalized !== 'нет данных' && !normalized.includes('фио сборщика');
  };

  const surnameKey = value => {
    const normalized = text(value).toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z\s-]/gi, ' ').replace(/\s+/g, ' ').trim();
    return normalized.split(' ')[0] || '';
  };

  function parseBonusNumber(value) {
    let raw = text(value).replace(/\u00a0/g, ' ').replace(/\s+/g, '');
    if (!raw) return 0;
    raw = raw.replace(/[^0-9,.-]/g, '');
    if (!raw) return 0;
    const comma = raw.lastIndexOf(',');
    const dot = raw.lastIndexOf('.');
    if (comma >= 0 && dot >= 0) {
      const decimal = comma > dot ? ',' : '.';
      const thousands = decimal === ',' ? /\./g : /,/g;
      raw = raw.replace(thousands, '').replace(decimal, '.');
    } else if (comma >= 0) {
      raw = raw.replace(',', '.');
    }
    const result = Number(raw);
    return Number.isFinite(result) ? result : 0;
  }

  function parseDate(value) {
    const match = text(value).match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?$/);
    if (!match) return null;
    const now = new Date();
    const year = match[3] ? Number(match[3].length === 2 ? `20${match[3]}` : match[3]) : now.getFullYear();
    const date = new Date(year, Number(match[2]) - 1, Number(match[1]));
    return date.getFullYear() === year && date.getMonth() === Number(match[2]) - 1 && date.getDate() === Number(match[1]) ? date : null;
  }

  function loadBonusConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(BONUS_CONFIG_KEY) || 'null');
      return { ...DEFAULT_BONUS_CONFIG, ...(saved || {}) };
    } catch {
      return { ...DEFAULT_BONUS_CONFIG };
    }
  }

  let bonusConfig = loadBonusConfig();
  let bonusRows = [];
  let bonusLoaded = false;
  let bonusRequest = null;
  let bonusLastFetch = 0;

  function effectiveBonusUrl() {
    return bonusConfig.sheetUrl || window.state?.config?.sheetUrl || '';
  }

  function csvUrl(url, sheet) {
    const match = String(url || '').match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    if (!match) throw new Error('Неверная ссылка таблицы.');
    return `https://docs.google.com/spreadsheets/d/${match[1]}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheet)}`;
  }

  function parseCsv(csv) {
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < csv.length; i += 1) {
      const char = csv[i], next = csv[i + 1];
      if (char === '"' && quoted && next === '"') { cell += '"'; i += 1; continue; }
      if (char === '"') { quoted = !quoted; continue; }
      if (char === ',' && !quoted) { row.push(cell); cell = ''; continue; }
      if ((char === '\n' || char === '\r') && !quoted) {
        if (char === '\r' && next === '\n') i += 1;
        row.push(cell); cell = '';
        if (row.some(value => text(value))) rows.push(row);
        row = [];
        continue;
      }
      cell += char;
    }
    if (cell !== '' || row.length) { row.push(cell); if (row.some(value => text(value))) rows.push(row); }
    return rows;
  }

  function detectBonusColumns(headers) {
    const normalized = headers.map(value => text(value).toLowerCase().replace(/ё/g, 'е'));
    const find = patterns => normalized.findIndex(value => patterns.some(pattern => pattern.test(value)));
    return {
      date: find([/^дата$/, /дата/]),
      status: find([/^статус$/, /статус/]),
      surname: find([/^фамилия$/, /фамили/]),
      bonus: find([/бонус/, /ошибка/])
    };
  }

  async function fetchBonusRows(force = false) {
    const now = Date.now();
    if (!force && bonusLoaded && now - bonusLastFetch < 30000) return bonusRows;
    if (bonusRequest) return bonusRequest;

    const url = effectiveBonusUrl();
    if (!url) {
      bonusRows = [];
      bonusLoaded = true;
      return bonusRows;
    }

    bonusRequest = (async () => {
      try {
        const response = await fetch(csvUrl(url, bonusConfig.sheetName), { cache: 'no-store' });
        if (!response.ok) throw new Error('bonus-fetch');
        const rows = parseCsv(await response.text());
        if (!rows.length) throw new Error('bonus-empty');

        const columns = detectBonusColumns(rows[0]);
        if (Object.values(columns).some(index => index < 0)) throw new Error('bonus-columns');

        bonusRows = rows.slice(1).map(row => ({
          date: parseDate(row[columns.date]),
          status: text(row[columns.status]).toLowerCase().replace(/ё/g, 'е'),
          surname: surnameKey(row[columns.surname]),
          bonus: parseBonusNumber(row[columns.bonus])
        })).filter(item => item.date && item.surname && item.status === 'собран' && item.bonus !== 0);

        bonusLoaded = true;
        bonusLastFetch = Date.now();
      } catch {
        bonusRows = [];
        bonusLoaded = true;
        bonusLastFetch = Date.now();
      } finally {
        bonusRequest = null;
      }
      return bonusRows;
    })();

    return bonusRequest;
  }

  function periodRange(type) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (type === 'today') return { start: today, end: today };
    if (type === 'month') return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: today };
    const day = (today.getDay() + 6) % 7;
    const monday = new Date(today);
    monday.setDate(today.getDate() - day);
    return { start: monday, end: today };
  }

  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function bonusForPerson(name, type) {
    const key = surnameKey(name);
    const range = periodRange(type);
    return bonusRows.reduce((sum, item) => {
      if (item.surname !== key) return sum;
      if (item.date < range.start || item.date > range.end) return sum;
      return sum + item.bonus;
    }, 0);
  }

  function collect(periodKey) {
    const period = periods[periodKey];
    const people = new Map();

    const add = (name, points = 0) => {
      name = text(name);
      if (!isValidName(name)) return;
      if (!people.has(name)) people.set(name, { name, main: { assembled: 0, grinds: 0, points: 0 }, wholesale: 0, fbs: 0 });
      people.get(name).totalBase = (people.get(name).totalBase || 0) + number(points);
    };

    document.querySelectorAll(`#${period.main} .row`).forEach(row => {
      const cells = row.children;
      if (cells.length < 5) return;
      const person = text(cells[1]?.textContent);
      if (!isValidName(person)) return;
      add(person, number(cells[4]?.textContent));
      const item = people.get(person);
      item.main.assembled += number(cells[2]?.textContent);
      item.main.grinds += number(cells[3]?.textContent);
      item.main.points += number(cells[4]?.textContent);
    });

    document.querySelectorAll(`#${period.wholesale} .wholesale-row`).forEach(row => {
      const cells = row.children;
      if (cells.length < 3) return;
      add(cells[1]?.textContent, cells[2]?.textContent);
      const item = people.get(text(cells[1]?.textContent));
      if (item) item.wholesale += number(cells[2]?.textContent);
    });

    document.querySelectorAll(`#${period.fbs} .wholesale-row`).forEach(row => {
      const cells = row.children;
      if (cells.length < 3) return;
      add(cells[1]?.textContent, cells[2]?.textContent);
      const item = people.get(text(cells[1]?.textContent));
      if (item) item.fbs += number(cells[2]?.textContent);
    });

    return [...people.values()].map(person => {
      const bonus = bonusForPerson(person.name, periodKey);
      return { ...person, bonus, total: (person.totalBase || 0) + bonus };
    }).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'ru'));
  }

  function ensureModal() {
    if (document.getElementById('peopleDetailModal')) return;
    const modal = document.createElement('div');
    modal.id = 'peopleDetailModal';
    modal.className = 'people-detail-modal';
    modal.innerHTML = `
      <div class="people-detail-card">
        <div class="people-detail-header"><div><div class="people-detail-kicker">Расширенная статистика</div><h2 id="peopleDetailName"></h2></div><button type="button" class="people-detail-close" id="peopleDetailClose">×</button></div>
        <div class="people-detail-periods" id="peopleDetailPeriods"></div>
      </div>`;
    document.body.appendChild(modal);
    modal.addEventListener('click', event => { if (event.target === modal) modal.classList.remove('open'); });
    document.getElementById('peopleDetailClose').onclick = () => modal.classList.remove('open');
  }

  function renderDetail(name) {
    ensureModal();
    const modal = document.getElementById('peopleDetailModal');
    document.getElementById('peopleDetailName').textContent = name;
    document.getElementById('peopleDetailPeriods').innerHTML = Object.entries(periods).map(([key, period]) => {
      const person = collect(key).find(item => item.name === name) || {
        main: { assembled: 0, grinds: 0, points: 0 }, wholesale: 0, fbs: 0, bonus: 0, total: 0
      };
      return `<div class="people-detail-period"><div class="people-detail-period-title">${period.label}</div><div class="people-detail-grid">
        <div><span>Сборка ИМ</span><b>${person.main.points.toLocaleString('ru-RU')}</b></div>
        <div><span>Собрано</span><b>${person.main.assembled.toLocaleString('ru-RU')}</b></div>
        <div><span>Помол</span><b>${person.main.grinds.toLocaleString('ru-RU')}</b></div>
        <div><span>Опт</span><b>${person.wholesale.toLocaleString('ru-RU')}</b></div>
        <div><span>ФБС</span><b>${person.fbs.toLocaleString('ru-RU')}</b></div>
        <div class="people-detail-total"><span>Итого баллов</span><b>${person.total.toLocaleString('ru-RU')}</b></div>
      </div></div>`;
    }).join('');
    modal.classList.add('open');
  }

  function render() {
    Object.entries(periods).forEach(([key, period]) => {
      const target = document.getElementById(period.target);
      if (!target) return;
      const people = collect(key);
      const totalPoints = people.reduce((sum, person) => sum + person.total, 0);
      target.innerHTML = people.length ? people.map((person, index) => {
        const share = totalPoints !== 0 ? (person.total / totalPoints) * 100 : 0;
        return `<div class="people-overall-row ${index === 0 ? 'top1' : ''}" data-person-name="${esc(person.name)}" role="button" tabindex="0" title="Открыть расширенную статистику">
          <div class="rank">${index < 3 ? ['🥇', '🥈', '🥉'][index] + ' ' : ''}${index + 1}</div>
          <div class="name" title="${esc(person.name)}">${esc(person.name)}</div>
          <div class="people-overall-score">${person.total.toLocaleString('ru-RU')}</div>
          <div class="people-overall-points">${share.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%</div>
        </div>`;
      }).join('') : '<div class="empty">Нет данных</div>';

      target.querySelectorAll('.people-overall-row').forEach(row => {
        const open = () => renderDetail(row.dataset.personName);
        row.addEventListener('click', open);
        row.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
      });
    });
  }

  function ensureBonusAdmin() {
    const settings = document.getElementById('settingsView');
    if (!settings || document.getElementById('bonusSettings')) return;
    const section = document.createElement('div');
    section.className = 'admin-section';
    section.id = 'bonusSettings';
    section.innerHTML = `<h3>Штрафы и поощрения</h3><p>Учитываются только записи со статусом «Собран». Дата и фамилия определяют, кому и за какой день добавить или вычесть баллы. Листы «Сборка ИМ», «Опт» и «ФБС» не изменяются.</p>
      <div class="field"><label for="bonusSheetUrl">Google Таблица</label><input id="bonusSheetUrl" type="url" placeholder="https://docs.google.com/spreadsheets/d/..."></div>
      <div class="field"><label for="bonusSheetName">Лист</label><input id="bonusSheetName" type="text" placeholder="Штрафы и поощрения"></div>
      <div class="hint">Колонки определяются автоматически: Дата, Статус, Фамилия, Бонус/ошибка.</div>`;
    const note = document.getElementById('configInfo');
    settings.insertBefore(section, note || settings.lastElementChild);
    document.getElementById('bonusSheetUrl').value = bonusConfig.sheetUrl || window.state?.config?.sheetUrl || '';
    document.getElementById('bonusSheetName').value = bonusConfig.sheetName;
    document.getElementById('bonusSheetUrl').addEventListener('change', saveBonusConfig);
    document.getElementById('bonusSheetName').addEventListener('change', saveBonusConfig);
  }

  function saveBonusConfig() {
    const url = document.getElementById('bonusSheetUrl')?.value.trim() || '';
    const sheetName = document.getElementById('bonusSheetName')?.value.trim() || 'Штрафы и поощрения';
    bonusConfig = { sheetUrl: url, sheetName };
    localStorage.setItem(BONUS_CONFIG_KEY, JSON.stringify(bonusConfig));
    bonusLoaded = false;
    bonusLastFetch = 0;
    fetchBonusRows(true).then(render);
  }

  ensureModal();
  ensureBonusAdmin();
  fetchBonusRows(true).then(render);

  const observer = new MutationObserver(render);
  ['rowsToday','rowsWeek','rowsMonth','wholesaleRowsToday','wholesaleRowsWeek','wholesaleRowsMonth','fbsRowsToday','fbsRowsWeek','fbsRowsMonth'].forEach(id => {
    const element = document.getElementById(id);
    if (element) observer.observe(element, { childList: true, subtree: true });
  });

  const refreshBonus = () => fetchBonusRows(true).then(render);
  setInterval(refreshBonus, Math.max(10000, (Number(window.state?.config?.refreshSec) || 15) * 1000));
  render();
})();
