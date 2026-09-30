(() => {
  const periodConfig = [
    ['today', 'rowsToday', 'Сегодня'],
    ['week', 'rowsWeek', 'Эта неделя'],
    ['month', 'rowsMonth', 'Этот месяц']
  ];

  const esc = value => String(value ?? '').replace(/[&<>\"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#039;'
  }[char]));

  function readPeriodRows(id) {
    const root = document.getElementById(id);
    if (!root) return new Map();
    const result = new Map();

    root.querySelectorAll('.row').forEach(row => {
      const cells = row.children;
      if (cells.length < 5) return;
      const name = cells[1]?.textContent.trim();
      if (!name) return;
      const assembled = Number((cells[2]?.textContent || '').replace(/[^0-9-]/g, '')) || 0;
      const grinds = Number((cells[3]?.textContent || '').replace(/[^0-9-]/g, '')) || 0;
      const score = Number((cells[4]?.textContent || '').replace(/[^0-9-]/g, '')) || 0;
      result.set(name, { assembled, grinds, score });
    });

    return result;
  }

  function render() {
    const host = document.getElementById('peopleStats');
    if (!host) return;

    const periods = periodConfig.map(([key, id, label]) => ({
      key,
      label,
      data: readPeriodRows(id)
    }));

    const names = new Set();
    periods.forEach(period => period.data.forEach((_, name) => names.add(name)));
    const sortedNames = [...names].sort((a, b) => a.localeCompare(b, 'ru'));

    if (!sortedNames.length) {
      host.innerHTML = '<div class="people-empty">Подключите таблицу в админ-панели.</div>';
      return;
    }

    host.innerHTML = sortedNames.map(name => {
      const cells = periods.map(period => {
        const data = period.data.get(name) || { assembled: 0, grinds: 0, score: 0 };
        return `<div class="person-period"><div class="person-period-title">${period.label}</div><div class="person-number">${data.assembled.toLocaleString('ru-RU')}</div><div class="person-label">собрано</div><div class="person-details">Помол: ${data.grinds.toLocaleString('ru-RU')} · Баллы: ${data.score.toLocaleString('ru-RU')}</div></div>`;
      }).join('');

      return `<article class="person-card"><h3>${esc(name)}</h3><div class="person-periods">${cells}</div></article>`;
    }).join('');
  }

  const observer = new MutationObserver(render);
  const start = () => {
    const targets = periodConfig.map(([, id]) => document.getElementById(id)).filter(Boolean);
    targets.forEach(target => observer.observe(target, { childList: true, subtree: true }));
    render();
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();

