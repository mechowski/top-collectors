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

  function collect(periodKey) {
    if(state.dashboard?.summary?.[periodKey])return state.dashboard.summary[periodKey];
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
    const result=[...people.values()].map(person=>{const total=person.totalBase,shifts=person.shiftDates.size;return {...person,shiftDates:[...person.shiftDates].sort(),total,shifts,average:shifts?total/shifts:null};});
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
      const person = collect(key).find(item => item.name === name) || { main: { assembled: 0, grinds: 0, points: 0 }, wholesale: 0, fbs: 0, total: 0 };
      return `<div class="people-detail-period"><div class="people-detail-period-title">${period.label} · ${sheetName(selectedRange(key).start)} — ${sheetName(selectedRange(key).end)}</div><div class="people-detail-grid"><div><span>Сборка ИМ</span><b>${person.main.points.toLocaleString('ru-RU')}</b></div><div><span>Собрано</span><b>${person.main.assembled.toLocaleString('ru-RU')}</b></div><div><span>Помол</span><b>${person.main.grinds.toLocaleString('ru-RU')}</b></div><div><span>Опт</span><b>${person.wholesale.toLocaleString('ru-RU')}</b></div><div><span>ФБС</span><b>${person.fbs.toLocaleString('ru-RU')}</b></div>${key==='month'?`<div><span>Смены по данным сборки</span><b>${person.shifts??0}</b></div><div><span>Баллов за смену</span><b>${formatAverage(person.average)}</b></div>`:''}<div class="people-detail-total"><span>Итого баллов</span><b>${person.total.toLocaleString('ru-RU')}</b></div></div></div>`;
    }).join('');
    document.getElementById('peopleDetailModal').classList.add('open');
  }

  function render() {
    Object.entries(periods).forEach(([key, period]) => {
      const target = document.getElementById(period.target); if (!target) return;
      const people = collect(key), totalPoints = people.reduce((sum, person) => sum + person.total, 0);
      const number=document.getElementById('overall'+key[0].toUpperCase()+key.slice(1))?.querySelector('.overall-number');
      if(number)number.textContent=(state.config.sheetUrl||state.config.wholesaleSheetUrl)&&isPeriodLoaded(key)?(state.lastError&&!people.length?'—':totalPoints.toLocaleString('ru-RU')):'—';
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

  ensureModal();
  document.addEventListener('dashboard-updated',()=>{if(state.busy)return;render();const modal=document.getElementById('peopleDetailModal');if(modal?.classList.contains('open'))renderDetail(document.getElementById('peopleDetailName').textContent);});
  render();
})();

