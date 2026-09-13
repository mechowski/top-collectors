(() => {
  const periods = {
    today: { main: 'rowsToday', wholesale: 'wholesaleRowsToday', fbs: 'fbsRowsToday', target: 'peopleOverallToday' },
    week: { main: 'rowsWeek', wholesale: 'wholesaleRowsWeek', fbs: 'fbsRowsWeek', target: 'peopleOverallWeek' },
    month: { main: 'rowsMonth', wholesale: 'wholesaleRowsMonth', fbs: 'fbsRowsMonth', target: 'peopleOverallMonth' }
  };

  const text = value => String(value ?? '').trim();
  const number = value => Number(String(value ?? '').replace(/\s/g, '').replace(',', '.')) || 0;
  const esc = value => text(value).replace(/[&<>\"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '\"':'&quot;', "'":'&#039;' }[char]));

  function collect(period) {
    const people = new Map();
    const add = (name, assembled = 0, grinds = 0, qty = 0) => {
      name = text(name);
      if (!name || name === 'Нет данных') return;
      if (!people.has(name)) people.set(name, { name, assembled: 0, grinds: 0, qty: 0 });
      const person = people.get(name);
      person.assembled += number(assembled);
      person.grinds += number(grinds);
      person.qty += number(qty);
    };

    document.querySelectorAll(`#${period.main} .row`).forEach(row => {
      const cells = row.children;
      if (cells.length < 5) return;
      add(cells[1]?.textContent, cells[2]?.textContent, cells[3]?.textContent, 0);
    });
    document.querySelectorAll(`#${period.wholesale} .wholesale-row`).forEach(row => {
      const cells = row.children;
      if (cells.length < 3) return;
      add(cells[1]?.textContent, 0, 0, cells[2]?.textContent);
    });
    document.querySelectorAll(`#${period.fbs} .wholesale-row`).forEach(row => {
      const cells = row.children;
      if (cells.length < 3) return;
      add(cells[1]?.textContent, 0, 0, cells[2]?.textContent);
    });

    return [...people.values()]
      .map(person => ({ ...person, total: person.assembled + person.qty, score: person.assembled + person.qty + person.grinds * 2 }))
      .sort((a, b) => b.score - a.score || b.total - a.total || a.name.localeCompare(b.name, 'ru'));
  }

  function render() {
    Object.values(periods).forEach(period => {
      const target = document.getElementById(period.target);
      if (!target) return;
      const people = collect(period);
      target.innerHTML = people.length ? people.map((person, index) => `
        <div class="people-overall-row ${index === 0 ? 'top1' : ''}">
          <div class="rank">${index < 3 ? ['🥇','🥈','🥉'][index] + ' ' : ''}${index + 1}</div>
          <div class="name" title="${esc(person.name)}">${esc(person.name)}</div>
          <div class="people-overall-total">${person.total.toLocaleString('ru-RU')}</div>
          <div class="people-overall-grinds">Помол: ${person.grinds.toLocaleString('ru-RU')}</div>
          <div class="people-overall-score">${person.score.toLocaleString('ru-RU')}</div>
        </div>`).join('') : '<div class="empty">Нет данных</div>';
    });
  }

  const observer = new MutationObserver(render);
  ['rowsToday','rowsWeek','rowsMonth','wholesaleRowsToday','wholesaleRowsWeek','wholesaleRowsMonth','fbsRowsToday','fbsRowsWeek','fbsRowsMonth']
    .forEach(id => { const element = document.getElementById(id); if (element) observer.observe(element, { childList: true, subtree: true }); });

  render();
})();
