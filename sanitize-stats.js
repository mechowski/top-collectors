(() => {
  const groups = [
    { id: 'rowsToday', type: 'main' }, { id: 'rowsWeek', type: 'main' }, { id: 'rowsMonth', type: 'main' },
    { id: 'wholesaleRowsToday', type: 'quantity' }, { id: 'wholesaleRowsWeek', type: 'quantity' }, { id: 'wholesaleRowsMonth', type: 'quantity' },
    { id: 'fbsRowsToday', type: 'quantity' }, { id: 'fbsRowsWeek', type: 'quantity' }, { id: 'fbsRowsMonth', type: 'quantity' }
  ];

  const invalidName = value => {
    const name = String(value ?? '').trim().toLowerCase();
    return !name || name === '-' || name === '—' || name === 'нет данных' || name.includes('фио сборщика');
  };

  function clean() {
    groups.forEach(({ id, type }) => {
      const container = document.getElementById(id);
      if (!container) return;

      container.querySelectorAll(type === 'main' ? '.row' : '.wholesale-row').forEach(row => {
        const nameCell = row.children[1];
        if (invalidName(nameCell?.textContent)) row.remove();
      });

      const rows = container.querySelectorAll(type === 'main' ? '.row' : '.wholesale-row');
      const totalId = type === 'main'
        ? id.replace('rows', 'total')
        : id.replace('Rows', 'Total');
      const total = document.getElementById(totalId);
      if (total) total.textContent = `${rows.length} сборщ.`;
    });

    updateOverallTotals();
  }

  function sumVisible(selector, valueIndex) {
    let total = 0;
    document.querySelectorAll(selector).forEach(row => {
      const value = Number(String(row.children[valueIndex]?.textContent || '').replace(/\s/g, '').replace(',', '.')) || 0;
      total += value;
    });
    return total;
  }

  function updateOverallTotals() {
    const periods = [
      ['Today', 'today'],
      ['Week', 'week'],
      ['Month', 'month']
    ];

    periods.forEach(([suffix, key]) => {
      const mainScore = sumVisible(`#rows${suffix} .row`, 4);
      const wholesale = sumVisible(`#wholesaleRows${suffix} .wholesale-row`, 2);
      const fbs = sumVisible(`#fbsRows${suffix} .wholesale-row`, 2);
      const element = document.getElementById(`overall${suffix}`);
      if (!element) return;
      const number = element.querySelector('.overall-number');
      if (number && (mainScore || wholesale || fbs || !element.textContent.includes('Ожидание'))) {
        number.textContent = (mainScore + wholesale + fbs).toLocaleString('ru-RU');
      }
    });
  }

  const observer = new MutationObserver(clean);
  groups.forEach(({ id }) => {
    const element = document.getElementById(id);
    if (element) observer.observe(element, { childList: true, subtree: true });
  });

  clean();
})();
