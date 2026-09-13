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
    const add = (name, im = 0, wholesale = 0, fbs = 0) => {
      name = text(name);
      if (!name || name === 'Нет данных') return;
      if (!people.has(name)) people.set(name, { name, im: 0, wholesale: 0, fbs: 0 });
      const person = people.get(name);
      person.im += number(im);
      person.wholesale += number(wholesale);
      person.fbs += number(fbs);
    };

    // ИМ: собранный заказ = 1 балл, каждый помол = 2 балла.
    document.querySelectorAll(`#${period.main} .row`).forEach(row => {
      const cells = row.children;
      if (cells.length < 5) return;
      const assembled = number(cells[2]?.textContent);
      const grinds = number(cells[3]?.textContent);
      add(cells[1]?.textContent, assembled + grinds * 2, 0, 0);
    });

    // ОПТ: 1 штука = 1 балл. Периоды и сами данные берутся из существующего блока ОПТ.
    document.querySelectorAll(`#${period.wholesale} .wholesale-row`).forEach(row => {
      const cells = row.children;
      if (cells.length < 3) return;
      add(cells[1]?.textContent, 0, cells[2]?.textContent, 0);
    });

    // ФБС: 1 штука = 1 балл. Периоды и сами данные берутся из существующего блока ФБС.
    document.querySelectorAll(`#${period.fbs} .wholesale-row`).forEach(row => {
      const cells = row.children;
      if (cells.length < 3) return;
      add(cells[1]?.textContent, 0, 0, cells[2]?.textContent);
    });

    return [...people.values()]
      .map(person => ({
        ...person,
        total: person.im + person.wholesale + person.fbs
      }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'ru'));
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
          <div class="people-overall-points">${person.im.toLocaleString('ru-RU')}</div>
          <div class="people-overall-points">${person.wholesale.toLocaleString('ru-RU')}</div>
          <div class="people-overall-points">${person.fbs.toLocaleString('ru-RU')}</div>
          <div class="people-overall-score">${person.total.toLocaleString('ru-RU')}</div>
        </div>`).join('') : '<div class="empty">Нет данных</div>';
    });
  }

  const observer = new MutationObserver(render);
  ['rowsToday','rowsWeek','rowsMonth','wholesaleRowsToday','wholesaleRowsWeek','wholesaleRowsMonth','fbsRowsToday','fbsRowsWeek','fbsRowsMonth']
    .forEach(id => {
      const element = document.getElementById(id);
      if (element) observer.observe(element, { childList: true, subtree: true });
    });

  render();
})();
