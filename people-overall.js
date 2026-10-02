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
  const DEFAULT_BONUS_CONFIG = { sheetUrl: '', sheetName: 'Штрафы и поощрения' };
  const text = value => String(value ?? '').trim();
  const number = value => Number(String(value ?? '').replace(/\s/g, '').replace(',', '.')) || 0;
  const esc = value => text(value).replace(/[&<>\"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#039;' }[char]));
  const isValidName = name => { const normalized = text(name).toLowerCase(); return normalized && normalized !== '-' && normalized !== '—' && normalized !== 'нет данных' && !normalized.includes('фио сборщика'); };
  const surnameKey = value => text(value).toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z\s-]/gi, ' ').replace(/\s+/g, ' ').trim().split(' ')[0] || '';

  function parseBonusNumber(value) {
    let raw = text(value).replace(/\u00a0/g, ' ').replace(/\s+/g, '').replace(/[^0-9,.-]/g, '');
    if (!raw) return 0;
    const comma = raw.lastIndexOf(','), dot = raw.lastIndexOf('.');
    if (comma >= 0 && dot >= 0) {
      const decimal = comma > dot ? ',' : '.';
      const thousands = decimal === ',' ? /\./g : /,/g;
      raw = raw.replace(thousands, '').replace(decimal, '.');
    } else if (comma >= 0) raw = raw.replace(',', '.');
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
    try { return { ...DEFAULT_BONUS_CONFIG, ...(JSON.parse(localStorage.getItem(BONUS_CONFIG_KEY) || 'null') || {}) }; }
    catch { return { ...DEFAULT_BONUS_CONFIG }; }
  }

  let bonusConfig = loadBonusConfig();
  let bonusRows = [];
  let bonusLoaded = false;
  let bonusRequest = null;
  let bonusLastFetch = 0;

  function appConfig() { return typeof state !== 'undefined' ? state.config : null; }
  function effectiveBonusUrl() { return bonusConfig.sheetUrl || appConfig()?.sheetUrl || ''; }
  function csvUrl(url, sheet) {
    const match = String(url || '').match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    if (!match) throw new Error('Неверная ссылка таблицы.');
    return `https://docs.google.com/spreadsheets/d/${match[1]}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheet)}`;
  }

  function parseCsv(csv) {
    const rows = []; let row = [], cell = '', quoted = false;
    for (let i = 0; i < csv.length; i += 1) {
      const char = csv[i], next = csv[i + 1];
      if (char === '"' && quoted && next === '"') { cell += '"'; i += 1; continue; }
      if (char === '"') { quoted = !quoted; continue; }
      if (char === ',' && !quoted) { row.push(cell); cell = ''; continue; }
      if ((char === '\n' || char === '\r') && !quoted) {
        if (char === '\r' && next === '\n') i += 1;
        row.push(cell); cell = '';
        if (row.some(value => text(value))) rows.push(row);
        row = []; continue;
      }
      cell += char;
    }
    if (cell !== '' || row.length) { row.push(cell); if (row.some(value => text(value))) rows.push(row); }
    return rows;
  }

  function detectBonusColumns(headers) {
    const normalized = headers.map(value => text(value).toLowerCase().replace(/ё/g, 'е'));
    const find = patterns => normalized.findIndex(value => patterns.some(pattern => pattern.test(value)));
    return { date: find([/^дата$/, /дата/]), status: find([/^статус$/, /статус/]), surname: find([/^фио$/, /фио/, /^фамилия$/, /фамили/]), bonus: find([/бонус/, /ошибка/]) };
  }

  async function fetchBonusRows(force = false) {
    const now = Date.now();
    if (!force && bonusLoaded && now - bonusLastFetch < 30000) return bonusRows;
    if (bonusRequest) return bonusRequest;
    const url = effectiveBonusUrl();
    if (!url) { bonusRows = []; bonusLoaded = true; return bonusRows; }

    bonusRequest = (async () => {
      try {
        const rows = parseCsv(await fetchCsv(url,bonusConfig.sheetName));
        if (!rows.length) throw new Error('bonus-empty');
        const columns = detectBonusColumns(rows[0]);
        if (Object.values(columns).some(index => index < 0)) throw new Error('bonus-columns');
        bonusRows = rows.slice(1).map(row => ({
          date: parseDate(row[columns.date]),
          status: text(row[columns.status]).toLowerCase().replace(/ё/g, 'е'),
          surname: surnameKey(row[columns.surname]),person:personKey(row[columns.surname]),
          bonus: parseBonusNumber(row[columns.bonus])
        })).filter(item => item.date && item.surname && item.status === 'собран' && item.bonus !== 0);
        bonusLoaded = true; bonusLastFetch = Date.now();window.bonusUnavailable=false;
      } catch {
        window.bonusUnavailable=true;bonusRows = []; bonusLoaded = true; bonusLastFetch = Date.now();
      } finally { bonusRequest = null; }
      return bonusRows;
    })();
    return bonusRequest;
  }

  function periodRange(type) { const range=selectedRange(type),today=moscowDate();return {...range,end:range.end>today?today:range.end}; }

  function bonusTotals(names,type) {
    const range=periodRange(type),fullNames=new Set(names.map(personKey)),surnames=new Map(),totals=new Map();let ambiguous=false;
    for(const name of fullNames){const key=surnameKey(name);if(!surnames.has(key))surnames.set(key,new Set());surnames.get(key).add(name);}
    for(const item of bonusRows){
      if(item.date<range.start||item.date>range.end)continue;
      let key=fullNames.has(item.person)?item.person:null;
      if(!key&&!item.person.includes(' ')){
        const candidates=surnames.get(item.surname);
        if(candidates?.size===1)key=candidates.values().next().value;
        else if(candidates?.size>1)ambiguous=true;
      }
      if(key)totals.set(key,(totals.get(key)||0)+item.bonus);
    }
    return {totals,ambiguous};
  }

  function collect(periodKey) {
    const period = periods[periodKey], people = new Map();
    const add = (name, points = 0) => {
      name = text(name); if (!isValidName(name)) return;
      const key=personKey(name);if (!people.has(key)) people.set(key, { name, totalBase: 0, shiftDates: new Set(), main: { assembled: 0, grinds: 0, points: 0 }, wholesale: 0, fbs: 0 });
      people.get(key).totalBase += number(points);
    };

    const dashboard=state.dashboard;
    for(const row of dashboard?.main?.[periodKey]?.data||[]){add(row.name,row.score);const item=people.get(personKey(row.name));item.main={assembled:row.assembled,grinds:row.grinds,points:row.score};for(const date of row.shiftDates||[])item.shiftDates.add(date);}
    for(const row of dashboard?.wholesale?.[periodKey]?.data||[]){add(row.name,row.qty);const person=people.get(personKey(row.name));person.wholesale+=row.qty;for(const date of row.shiftDates||[])person.shiftDates.add(date);}
    for(const row of dashboard?.fbs?.[periodKey]?.data||[]){add(row.name,row.qty);const person=people.get(personKey(row.name));person.fbs+=row.qty;for(const date of row.shiftDates||[])person.shiftDates.add(date);}
    const names=[...people.values()].map(p=>p.name),bonuses=bonusTotals(names,periodKey).totals;
    const result=[...people.values()].map(person=>{const bonus=bonuses.get(personKey(person.name))||0,total=person.totalBase+bonus,shifts=person.shiftDates.size;return {...person,shiftDates:[...person.shiftDates].sort(),bonus,total,shifts,average:shifts?total/shifts:null};});
    return periodKey==='month'?monthlyRanking(result,'total'):result.sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name,'ru'));
  }
  window.getPeopleStats=collect;

  function ensureModal() {
    if (document.getElementById('peopleDetailModal')) return;
    const modal = document.createElement('div'); modal.id = 'peopleDetailModal'; modal.className = 'people-detail-modal';
    modal.innerHTML = `<div class="people-detail-card"><div class="people-detail-header"><div><div class="people-detail-kicker">Расширенная статистика</div><h2 id="peopleDetailName"></h2></div><button type="button" class="people-detail-close" id="peopleDetailClose">×</button></div><div class="people-detail-periods" id="peopleDetailPeriods"></div></div>`;
    document.body.appendChild(modal);
    modal.addEventListener('click', event => { if (event.target === modal) modal.classList.remove('open'); });
    document.getElementById('peopleDetailClose').onclick = () => modal.classList.remove('open');
  }

  function renderDetail(name) {
    ensureModal(); document.getElementById('peopleDetailName').textContent = name;
    document.getElementById('peopleDetailPeriods').innerHTML = Object.entries(periods).map(([key, period]) => {
      if(!isPeriodLoaded(key))return `<div class="people-detail-period"><div class="people-detail-period-title">${period.label}</div><p class="hint">Выберите этот период для загрузки статистики.</p></div>`;
      const person = collect(key).find(item => item.name === name) || { main: { assembled: 0, grinds: 0, points: 0 }, wholesale: 0, fbs: 0, bonus: 0, total: 0 };
      return `<div class="people-detail-period"><div class="people-detail-period-title">${period.label} · ${sheetName(selectedRange(key).start)} — ${sheetName(selectedRange(key).end)}</div><div class="people-detail-grid"><div><span>Сборка ИМ</span><b>${person.main.points.toLocaleString('ru-RU')}</b></div><div><span>Собрано</span><b>${person.main.assembled.toLocaleString('ru-RU')}</b></div><div><span>Помол</span><b>${person.main.grinds.toLocaleString('ru-RU')}</b></div><div><span>Опт</span><b>${person.wholesale.toLocaleString('ru-RU')}</b></div><div><span>ФБС</span><b>${person.fbs.toLocaleString('ru-RU')}</b></div>${key==='month'?`<div><span>Смены по данным сборки</span><b>${person.shifts??0}</b></div><div><span>Баллов за смену</span><b>${formatAverage(person.average)}</b></div>`:''}<div class="people-detail-total"><span>Итого баллов</span><b>${person.total.toLocaleString('ru-RU')}</b></div></div></div>`;
    }).join('');
    document.getElementById('peopleDetailModal').classList.add('open');
  }

  function render() {
    const type=activePeriodType(),range=periodRange(type);const allNames=[...new Set([...(state.dashboard?.main?.[type]?.data||[]),...(state.dashboard?.wholesale?.[type]?.data||[]),...(state.dashboard?.fbs?.[type]?.data||[])].map(p=>displayName(p.name)))];
    const ambiguous=bonusTotals(allNames,type).ambiguous;
    window.bonusAmbiguous=ambiguous;
    const notice=document.getElementById('ratingNotice');if(notice){const quality=document.getElementById('dataQuality');if(quality){quality.hidden=!ambiguous&&!window.bonusUnavailable;if(quality.hidden)quality.open=false;}notice.hidden=false;notice.textContent=ambiguous?'Есть корректировки с неоднозначной фамилией. Укажите полное ФИО: эти записи не включены в баллы.':window.bonusUnavailable?'Не удалось загрузить штрафы и поощрения. Итоговые баллы могут быть неполными.':'';}

    Object.entries(periods).forEach(([key, period]) => {
      const target = document.getElementById(period.target); if (!target) return;
      const people = collect(key), totalPoints = people.reduce((sum, person) => sum + person.total, 0);
      const number=document.getElementById('overall'+key[0].toUpperCase()+key.slice(1))?.querySelector('.overall-number');
      if(number)number.textContent=(state.config.sheetUrl||state.config.wholesaleSheetUrl)&&isPeriodLoaded(key)?((state.lastError||window.bonusUnavailable)&&!people.length?'—':totalPoints.toLocaleString('ru-RU')):'—';
      const markup = people.length ? people.map((person, index) => {
        const share = totalPoints !== 0 ? person.total / totalPoints * 100 : 0;
        return `<div class="people-overall-row ${index === 0 ? 'top1' : ''}" data-person-name="${esc(person.name)}" role="button" tabindex="0" title="Открыть расширенную статистику"><div class="rank">${index < 3 ? ['🥇', '🥈', '🥉'][index] + ' ' : ''}${index + 1}</div><div class="name" title="${esc(person.name)}">${esc(person.name)}</div><div class="people-overall-score">${person.total.toLocaleString('ru-RU')}</div>${key==='month'?`<div class="shift-count">${person.shifts}</div><div class="shift-average">${formatAverage(person.average)}</div>`:`<div class="people-overall-points">${share.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%</div>`}${rankGapCells(people,index,row=>key==='month'?row.average:row.total)}</div>`;
      }).join('') : '<div class="empty">'+(!isPeriodLoaded(key)?'Период не загружен':state.lastError?'Данные недоступны или неполны':'Нет данных')+'</div>';
      if(target.innerHTML===markup)return;target.innerHTML=markup;
      target.querySelectorAll('.people-overall-row').forEach(row => {
        const open = () => renderDetail(row.dataset.personName);
        row.addEventListener('click', open);
        row.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
      });
    });
    document.dispatchEvent(new Event('rating-updated'));
  }

  function ensureBonusAdmin() {
    const settings = document.getElementById('settingsView');
    if (!settings || document.getElementById('bonusSettings')) return;
    const section = document.createElement('div'); section.className = 'admin-section'; section.id = 'bonusSettings';
    section.innerHTML = `<div class="admin-section-heading"><span class="admin-section-number" aria-hidden="true">03</span><div><h3>Штрафы и поощрения</h3><p>Баллы сотрудников за выбранный период</p></div></div><p>Учитываются только записи со статусом «Собран». Дата и фамилия определяют, кому и за какой день добавить или вычесть баллы. Остальные рейтинги не изменяются.</p><div class="field"><label for="bonusSheetUrl">Google Таблица</label><input id="bonusSheetUrl" type="url" placeholder="https://docs.google.com/spreadsheets/d/..."></div><div class="field"><label for="bonusSheetName">Лист</label><input id="bonusSheetName" type="text" placeholder="Штрафы и поощрения"></div><div class="hint">Колонки определяются автоматически: Дата, Статус, Фамилия, Бонус/ошибка.</div>`;
    const note = document.getElementById('configInfo'); settings.insertBefore(section, note?.parentNode===settings?note:settings.lastElementChild);
    document.getElementById('bonusSheetUrl').value = bonusConfig.sheetUrl || appConfig()?.sheetUrl || '';
    document.getElementById('bonusSheetName').value = bonusConfig.sheetName;
    document.getElementById('bonusSheetUrl').addEventListener('change', saveBonusConfig);
    document.getElementById('bonusSheetName').addEventListener('change', saveBonusConfig);
  }

  function saveBonusConfig() {
    bonusConfig = { sheetUrl: document.getElementById('bonusSheetUrl')?.value.trim() || '', sheetName: document.getElementById('bonusSheetName')?.value.trim() || 'Штрафы и поощрения' };
    localStorage.setItem(BONUS_CONFIG_KEY, JSON.stringify(bonusConfig));
    bonusLoaded = false; bonusLastFetch = 0; fetchBonusRows(true).then(render);
  }

  ensureModal();try{ensureBonusAdmin();}catch(error){console.error('Настройки корректировок:',error);}fetchBonusRows(true).then(render);
  document.addEventListener('dashboard-updated',()=>{if(state.busy)return;render();const modal=document.getElementById('peopleDetailModal');if(modal?.classList.contains('open'))renderDetail(document.getElementById('peopleDetailName').textContent);});
  window.refreshBonuses=(force=false)=>fetchBonusRows(force);
  render();
})();

