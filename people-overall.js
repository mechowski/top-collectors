(() => {
  const periods = {
    today: {
      main: 'rowsToday',
      wholesale: 'wholesaleRowsToday',
      fbs: 'fbsRowsToday',
      target: 'peopleOverallToday'
    },
    week: {
      main: 'rowsWeek',
      wholesale: 'wholesaleRowsWeek',
      fbs: 'fbsRowsWeek',
      target: 'peopleOverallWeek'
    },
    month: {
      main: 'rowsMonth',
      wholesale: 'wholesaleRowsMonth',
      fbs: 'fbsRowsMonth',
      target: 'peopleOverallMonth'
    }
  };

  const text = value => String(value ?? '').trim();
  const number = value => Number(String(value ?? '').replace(/\s/g, '').replace(',', '.')) || 0;
  const esc = value => text(value).replace(/[&<>\"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '\"': '&quot;',
    "'": '&#039;'
  }[char]));

  const isValidName = name => {
    const normalized = text(name).toLowerCase();
    return normalized &&
      normalized !== '-' &&
      normalized !== '—' &&
      normalized !== 'нет данных' &&
      !normalized.includes('фио сборщика');
  };

  function collect(period) {
    const people = new Map();

    const add = (name, points = 0) => {
      name = text(name);
      if (!isValidName(name)) return;

      if (!people.has(name)) {
        people.set(name, { name, total: 0 });
      }

      people.get(name).total += number(points);
    };

    document.querySelectorAll(`#${period.main} .row`).forEach(row => {
      const cells = row.children;
      if (cells.length < 5) return;

      const assembled = number(cells[2]?.textContent);
      const grinds = number(cells[3]?.textContent);
      add(cells[1]?.textContent, assembled + grinds * 2);
    });

    document.querySelectorAll(`#${period.wholesale} .wholesale-row`).forEach(row => {
      const cells = row.children;
      if (cells.length < 3) return;
      add(cells[1]?.textContent, cells[2]?.textContent);
    });

    document.querySelectorAll(`#${period.fbs} .wholesale-row`).forEach(row => {
      const cells = row.children;
      if (cells.length < 3) return;
      add(cells[1]?.textContent, cells[2]?.textContent);
    });

    return [...people.values()].sort(
      (a, b) => b.total - a.total || a.name.localeCompare(b.name, 'ru')
    );
  }

  function render() {
    Object.values(periods).forEach(period => {
      const target = document.getElementById(period.target);
      if (!target) return;

      const people = collect(period);
      const totalPoints = people.reduce((sum, person) => sum + person.total, 0);

      target.innerHTML = people.length
        ? people.map((person, index) => {
            const share = totalPoints > 0
              ? (person.total / totalPoints) * 100
              : 0;

            return `
              <div class="people-overall-row ${index === 0 ? 'top1' : ''}">
                <div class="rank">${index < 3 ? ['🥇', '🥈', '🥉'][index] + ' ' : ''}${index + 1}</div>
                <div class="name" title="${esc(person.name)}">${esc(person.name)}</div>
                <div class="people-overall-score">${person.total.toLocaleString('ru-RU')}</div>
                <div class="people-overall-points">${share.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%</div>
              </div>
            `;
          }).join('')
        : '<div class="empty">Нет данных</div>';
    });
  }

  const observer = new MutationObserver(render);
  [
    'rowsToday',
    'rowsWeek',
    'rowsMonth',
    'wholesaleRowsToday',
    'wholesaleRowsWeek',
    'wholesaleRowsMonth',
    'fbsRowsToday',
    'fbsRowsWeek',
    'fbsRowsMonth'
  ].forEach(id => {
    const element = document.getElementById(id);
    if (element) observer.observe(element, { childList: true, subtree: true });
  });

  render();
})();
