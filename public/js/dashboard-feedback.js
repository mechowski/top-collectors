(() => {
  const tables = {summary: 'peopleOverall', main: 'rows', wholesale: 'wholesaleRows', fbs: 'fbsRows'};
  const periods = ['today', 'week', 'month'];
  const cells = '.num,.score,.qty,.people-overall-score,.people-overall-points,.shift-count,.shift-average,.rank-gap';
  const active = new Map();
  let previous = new Map(), context = '', queued = false;
  const suffix = period => period[0].toUpperCase() + period.slice(1);
  const normalize = text => String(text || '').trim().toLocaleLowerCase('ru-RU').replace(/ё/g, 'е').replace(/\s+/g, ' ');
  const value = element => {
    const text = element.textContent.replace(/\s/g, '').replace('−', '-');
    return /^[+-]?\d+(?:[.,]\d+)?%?$/.test(text) ? text : null;
  };
  function clearHighlights() {
    for (const [element, timer] of active) {
      clearTimeout(timer);
      element.classList.remove('metric-updated');
    }
    active.clear();
  }
  function reset() { clearHighlights(); previous = new Map(); context = ''; }
  function mark(element) {
    clearTimeout(active.get(element));
    element.classList.add('metric-updated');
    active.set(element, setTimeout(() => {
      element.classList.remove('metric-updated');
      active.delete(element);
    }, 1200));
  }
  function collect(period, category) {
    const result = [];
    for (const key of periods) {
      const element = document.querySelector('#overall' + suffix(key) + ' .overall-number');
      if (element) result.push({key: 'total:' + key, element});
    }
    const target = document.getElementById(tables[category] + suffix(period));
    if (!target || target.closest('[hidden]')) return result;
    for (const row of target.querySelectorAll('.people-overall-row,.row,.wholesale-row')) {
      const name = normalize(row.dataset.personName || row.querySelector('.name')?.textContent);
      if (!name) continue;
      row.querySelectorAll(cells).forEach((element, index) => result.push({key: name + ':' + index, element, hidden: row.hidden}));
    }
    return result;
  }
  function update() {
    if (state.busy || document.hidden) return;
    const period = document.body.dataset.period, category = document.body.dataset.category;
    if (!periods.includes(period) || !tables[category] || !isPeriodLoaded(period)) { reset(); return; }
    const range = selectedRange(period);
    const key = JSON.stringify([period, category, sheetName(range.start), sheetName(range.end), state.config]);
    const comparable = context === key;
    if (!comparable) clearHighlights();
    const next = new Map(), clips = new Map();
    let marked = 0;
    for (const item of collect(period, category)) {
      const current = value(item.element);
      if (current === null) continue;
      next.set(item.key, current);
      item.element.classList.add('metric-feedback-target');
      if (!comparable || !previous.has(item.key) || previous.get(item.key) === current || item.hidden || marked >= 64) continue;
      // Only visible cells get the brief cue; offscreen values still set the baseline.
      if (typeof item.element.getBoundingClientRect === 'function') {
        const rect = item.element.getBoundingClientRect();
        const scroller = item.element.closest('.leaderboard,.people-overall-stats .overall-card');
        if (scroller && !clips.has(scroller)) clips.set(scroller, scroller.getBoundingClientRect());
        const clip = clips.get(scroller) || {top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight};
        if (Math.min(rect.right, clip.right, window.innerWidth) <= Math.max(rect.left, clip.left, 0) || Math.min(rect.bottom, clip.bottom, window.innerHeight) <= Math.max(rect.top, clip.top, 0)) continue;
      }
      mark(item.element); marked++;
    }
    for (const [element, timer] of active) if (!element.isConnected) { clearTimeout(timer); active.delete(element); }
    previous = next; context = key;
  }
  function schedule(event) {
    if (event?.dataChanged === false || state.busy || queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; update(); });
  }
  document.querySelectorAll('.people-overall-stats .overall-card,.boards .leaderboard').forEach(table => {
    table.tabIndex = 0;
    if (!table.hasAttribute('role')) {
      table.setAttribute('role', 'region');
      table.setAttribute('aria-label', 'Общий рейтинг. ' + table.querySelector('.overall-period-title').textContent);
    }
  });
  document.addEventListener('dashboard-updated', schedule);
  document.addEventListener('rating-updated', schedule);
  for (const name of ['period-selected', 'category-selected']) document.addEventListener(name, () => { reset(); schedule(); });
  new MutationObserver(clearHighlights).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']});
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearHighlights(); });
  window.addEventListener('pagehide', clearHighlights);
  schedule();
})();
