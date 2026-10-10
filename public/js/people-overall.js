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

  const text = value => String(value ?? '').trim();
  const number = value => Number(String(value ?? '').replace(/\s/g, '').replace(',', '.')) || 0;
  const esc = value => text(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char]));
  const isValidName = name => { const normalized = text(name).toLowerCase(); return normalized && normalized !== '-' && normalized !== '—' && normalized !== 'нет данных' && !normalized.includes('фио сборщика'); };
  const numbers = new Intl.NumberFormat('ru-RU');
  const shares = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
  const averages = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
  const average = value => value == null ? '—' : averages.format(value);
  const statsCache = new Map(), renderedPeriods = new Map();
  let detailSignature = '', detailTarget = null;

  function buildStats(periodKey) {
    const people = new Map();
    const add = (name, points = 0) => {
      name = text(name); if (!isValidName(name)) return;
      const key=personKey(name);if (!people.has(key)) people.set(key, { name, totalBase: 0, shiftDates: new Set(), main: { assembled: 0, grinds: 0, points: 0 }, wholesale: 0, fbs: 0 });
      people.get(key).totalBase += number(points);
    };

    const dashboard=state.dashboard;
    for(const row of dashboard?.main?.[periodKey]?.data||[]){add(row.name,row.score);const item=people.get(personKey(row.name));item.main={assembled:row.assembled,grinds:row.grinds,points:row.score};for(const date of row.shiftDates||[])item.shiftDates.add(date);}
    for(const row of dashboard?.wholesale?.[periodKey]?.data||[]){add(row.name,row.qty);const person=people.get(personKey(row.name));person.wholesale+=row.qty;for(const date of row.shiftDates||[])person.shiftDates.add(date);}
    for(const row of dashboard?.fbs?.[periodKey]?.data||[]){add(row.name,row.qty);const person=people.get(personKey(row.name));person.fbs+=row.qty;for(const date of row.shiftDates||[])person.shiftDates.add(date);}
    const result=[...people.values()].map(person=>{const total=person.totalBase,shifts=person.shiftDates.size;return {...person,shiftDates:[...person.shiftDates].sort(),total,shifts,average:shifts?total/shifts:null};});
    return periodKey==='month'?monthlyRanking(result,'total'):result.sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name,'ru'));
  }
  function periodStats(periodKey) {
    const summary = state.dashboard?.summary?.[periodKey];
    const source = summary ? ['summary', summary] : ['sections', ...['main', 'wholesale', 'fbs'].map(section => state.dashboard?.[section]?.[periodKey]?.data || [])];
    const signature = JSON.stringify(source), cached = statsCache.get(periodKey);
    if (cached?.signature === signature) return cached;
    const people = summary || buildStats(periodKey);
    const stats = {signature, people, total: people.reduce((sum, person) => sum + person.total, 0)};
    statsCache.set(periodKey, stats);
    return stats;
  }
  function collect(periodKey) { return periodStats(periodKey).people; }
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
    const entries = Object.entries(periods).map(([key, period]) => ({key, period, loaded: isPeriodLoaded(key), range: selectedRange(key), stats: isPeriodLoaded(key) ? periodStats(key) : null}));
    const signature = JSON.stringify([name, ...entries.map(({key, loaded, range, stats}) => [key, loaded, sheetName(range.start), sheetName(range.end), stats?.signature])]);
    const target = document.getElementById('peopleDetailPeriods');
    if (target !== detailTarget || signature !== detailSignature) {
      target.innerHTML = entries.map(({key, period, loaded, range, stats}) => {
        if(!loaded)return `<div class="people-detail-period"><div class="people-detail-period-title">${period.label}</div><p class="hint">Выберите этот период для загрузки статистики.</p></div>`;
        const person = stats.people.find(item => personKey(item.name) === personKey(name)) || { main: { assembled: 0, grinds: 0, points: 0 }, wholesale: 0, fbs: 0, total: 0 };
        return `<div class="people-detail-period"><div class="people-detail-period-title">${period.label} · ${sheetName(range.start)} — ${sheetName(range.end)}</div><div class="people-detail-grid"><div><span>Сборка ИМ</span><b>${numbers.format(person.main.points)}</b></div><div><span>Собрано</span><b>${numbers.format(person.main.assembled)}</b></div><div><span>Помол</span><b>${numbers.format(person.main.grinds)}</b></div><div><span>Опт</span><b>${numbers.format(person.wholesale)}</b></div><div><span>ФБС</span><b>${numbers.format(person.fbs)}</b></div>${key==='month'?`<div><span>Смены по данным сборки</span><b>${person.shifts??0}</b></div><div><span>Баллов за смену</span><b>${average(person.average)}</b></div>`:''}<div class="people-detail-total"><span>Итого баллов</span><b>${numbers.format(person.total)}</b></div></div></div>`;
      }).join('');
      detailTarget = target; detailSignature = signature;
    }
    document.getElementById('peopleDetailModal').classList.add('open');
  }

  function render() {
    let changed = false;
    Object.entries(periods).forEach(([key, period]) => {
      const target = document.getElementById(period.target); if (!target) return;
      const stats = periodStats(key), people = stats.people, totalPoints = stats.total;
      const totalElement=document.getElementById('overall'+key[0].toUpperCase()+key.slice(1))?.querySelector('.overall-number');
      if(totalElement)totalElement.textContent=(state.config.sheetUrl||state.config.wholesaleSheetUrl)&&isPeriodLoaded(key)?(state.lastError&&!people.length?'—':numbers.format(totalPoints)):'—';
      const signature = JSON.stringify([stats.signature, isPeriodLoaded(key), Boolean(state.lastError)]), previous = renderedPeriods.get(key);
      if (previous?.target === target && previous.signature === signature) return;
      const markup = people.length ? people.map((person, index) => {
        const share = totalPoints !== 0 ? person.total / totalPoints * 100 : 0;
        const gaps = rankGapCells(people,index,row=>key==='month'?row.average:row.total);
        const gapValues = [...gaps.matchAll(/>([^<]*)<\/div>/g)].map(match => match[1]);
        const metrics = key==='month'?`Смены: ${person.shifts}. Баллов за смену: ${average(person.average)}.`:`Доля: ${shares.format(share)}%.`;
        const label = `Открыть статистику: ${person.name}. Место: ${index+1}. Общие баллы: ${numbers.format(person.total)}. ${metrics} Отставание от лидера: ${gapValues[0]}. Отставание от предыдущего места: ${gapValues[1]}.`;
        return `<div class="people-overall-row ${index === 0 ? 'top1' : ''}" data-person-name="${esc(person.name)}" role="button" tabindex="0" aria-label="${esc(label)}" title="Открыть расширенную статистику"><div class="rank">${index < 3 ? ['🥇', '🥈', '🥉'][index] + ' ' : ''}${index + 1}</div><div class="name" title="${esc(person.name)}">${esc(person.name)}</div><div class="people-overall-score">${numbers.format(person.total)}</div>${key==='month'?`<div class="shift-count">${person.shifts}</div><div class="shift-average">${average(person.average)}</div>`:`<div class="people-overall-points">${shares.format(share)}%</div>`}${gaps}</div>`;
      }).join('') : '<div class="empty">'+(!isPeriodLoaded(key)?'Период не загружен':state.lastError?'Данные недоступны или неполны':'Нет данных')+'</div>';
      renderedPeriods.set(key, {target, signature, markup});
      if (previous?.target === target && previous.markup === markup) return;
      target.innerHTML=markup; changed = true;
      target.querySelectorAll('.people-overall-row').forEach(row => {
        const open = () => renderDetail(row.dataset.personName);
        row.addEventListener('click', open);
        row.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
      });
    });
    if (changed) document.dispatchEvent(new Event('rating-updated'));
  }

  ensureModal();
  document.addEventListener('dashboard-updated',event=>{if(state.busy||event?.dataChanged===false)return;render();const modal=document.getElementById('peopleDetailModal');if(modal?.classList.contains('open'))renderDetail(document.getElementById('peopleDetailName').textContent);});
  render();
})();

