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

    periods.forEach(([suffix]) => {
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

  function getVisibilityConfig() {
    const config = typeof state !== 'undefined' ? state.config : {};
    return {
      showMain: config.showMain !== false,
      showWholesale: config.showWholesale !== false,
      showFbs: config.showFbs !== false
    };
  }

  function applyVisibility() {
    const titles = [...document.querySelectorAll('.section-title')];
    const boards = [...document.querySelectorAll('.boards')];
    const visibility = getVisibilityConfig();

    const setSection = (titleIndex, boardIndex, visible) => {
      if (titles[titleIndex]) titles[titleIndex].style.display = visible ? '' : 'none';
      if (boards[boardIndex]) boards[boardIndex].style.display = visible ? '' : 'none';
    };

    // Первые два .section-title — это общая статистика и общая статистика сборки.
    setSection(2, 0, visibility.showMain);
    setSection(3, 1, visibility.showWholesale);
    setSection(4, 2, visibility.showFbs);
  }

  function ensureVisibilityUi() {
    const settings = document.getElementById('settingsView');
    if (!settings || document.getElementById('visibilitySettings')) return;

    const section = document.createElement('div');
    section.className = 'admin-section';
    section.id = 'visibilitySettings';
    section.innerHTML = `
      <h3>Отображение блоков</h3>
      <p>Настройка влияет только на отображение. Подсчёты и общая статистика продолжают учитывать все данные.</p>
      <label class="visibility-option">
        <input type="checkbox" id="showMain">
        <span>Показывать «Сборка ИМ»</span>
      </label>
      <label class="visibility-option">
        <input type="checkbox" id="showWholesale">
        <span>Показывать «Сборка опта»</span>
      </label>
      <label class="visibility-option">
        <input type="checkbox" id="showFbs">
        <span>Показывать «Сборка ФБС»</span>
      </label>
    `;

    const sourceNote = document.getElementById('configInfo');
    settings.insertBefore(section, sourceNote || settings.lastElementChild);
    syncVisibilityUi();
  }

  function syncVisibilityUi() {
    const visibility = getVisibilityConfig();
    ['showMain', 'showWholesale', 'showFbs'].forEach(id => {
      const input = document.getElementById(id);
      if (input) input.checked = visibility[id];
    });
  }

  function saveVisibilityAfterMainSave() {
    const config = typeof state !== 'undefined' ? state.config : null;
    if (!config) return;

    config.showMain = document.getElementById('showMain')?.checked !== false;
    config.showWholesale = document.getElementById('showWholesale')?.checked !== false;
    config.showFbs = document.getElementById('showFbs')?.checked !== false;

    localStorage.setItem('topCollectorsConfigV2', JSON.stringify(config));
    applyVisibility();
  }

  function setupAdminIntegration() {
    ensureVisibilityUi();

    const saveButton = document.getElementById('saveBtn');
    if (saveButton && !saveButton.dataset.visibilityWrapped) {
      const originalSave = saveButton.onclick;
      saveButton.onclick = event => {
        if (typeof originalSave === 'function') originalSave(event);
        saveVisibilityAfterMainSave();
      };
      saveButton.dataset.visibilityWrapped = '1';
    }

    const adminButton = document.getElementById('adminOpen');
    if (adminButton && !adminButton.dataset.visibilityWrapped) {
      const originalOpen = adminButton.onclick;
      adminButton.onclick = event => {
        if (typeof originalOpen === 'function') originalOpen(event);
        ensureVisibilityUi();
        syncVisibilityUi();
      };
      adminButton.dataset.visibilityWrapped = '1';
    }
  }

  const observer = new MutationObserver(clean);
  groups.forEach(({ id }) => {
    const element = document.getElementById(id);
    if (element) observer.observe(element, { childList: true, subtree: true });
  });

  setupAdminIntegration();
  applyVisibility();
  clean();
})();
