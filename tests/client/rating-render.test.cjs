const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {parseHTML} = require('linkedom');
const {window} = parseHTML(fs.readFileSync('public/index.html', 'utf8'));
const document = window.document, el = id => document.getElementById(id);
const clone = value => JSON.parse(JSON.stringify(value));
const employee = {name: 'Анна', assembled: 2, grinds: 1, score: 4, shiftDates: ['05.10.2026']};
const dashboard = {
  main: Object.fromEntries(['today', 'week', 'month'].map(key => [key, {data: [{...employee}]}])),
  wholesale: Object.fromEntries(['today', 'week', 'month'].map(key => [key, {data: [{name: 'Анна', qty: 10, shiftDates: ['05.10.2026']}]}])),
  fbs: {}
};
const state = {dashboard, config: {sheetUrl: 'im'}, loadedPeriod: 'all', lastError: '', busy: false};
let signatures = 0, cleanQueries = 0, ratingEvents = 0;
const context = vm.createContext({
  window, document, state, Event: window.Event, Intl,
  JSON: {parse: JSON.parse, stringify(value) { signatures++; return JSON.stringify(value); }},
  norm: value => String(value ?? '').trim().toLowerCase().replace(/ё/g, 'е'),
  isPeriodLoaded: type => state.loadedPeriod === 'all' || state.loadedPeriod === type,
  localStorage: {setItem() {}, getItem() { return null; }},
});
for (const file of ['date-utils.js', 'calculations.js', 'people-overall.js', 'sanitize-stats.js']) {
  vm.runInContext(fs.readFileSync('public/js/' + file, 'utf8'), context);
}
vm.runInContext("selectedPeriod.live=false;selectedPeriod.anchor=new Date(2026,9,5)", context);
document.addEventListener('rating-updated', () => ratingEvents++);
for (const id of ['rowsToday', 'rowsWeek', 'rowsMonth', 'wholesaleRowsToday', 'wholesaleRowsWeek', 'wholesaleRowsMonth', 'fbsRowsToday', 'fbsRowsWeek', 'fbsRowsMonth']) {
  const container = el(id), query = container.querySelectorAll.bind(container);
  container.querySelectorAll = (...args) => { cleanQueries++; return query(...args); };
}
const notify = dataChanged => {
  const event = new window.Event('dashboard-updated');
  if (dataChanged !== undefined) event.dataChanged = dataChanged;
  document.dispatchEvent(event);
};
const todayRow = () => el('peopleOverallToday').querySelector('.people-overall-row');
assert.equal(todayRow().querySelector('.people-overall-score').textContent, '14');
const originalRows = ['Today', 'Week', 'Month'].map(suffix => el('peopleOverall' + suffix).firstElementChild);
const originalStats = window.getPeopleStats('today');
const before = signatures;
for (let i = 0; i < 20; i++) notify(false);
assert.equal(signatures, before, 'unchanged responses must not inspect or aggregate rating data');
assert.equal(cleanQueries, 0, 'unchanged responses must not scan existing employee tables');
assert.equal(ratingEvents, 0);
state.busy = true;
notify(true);
assert.equal(signatures, before, 'loading events must not build ratings');
state.busy = false;

// Fresh JSON with changed shipment metadata must reuse the same employee statistics and nodes.
state.dashboard = {...clone(dashboard), carriers: {assembled: 1}};
todayRow().hidden = true;
notify(true);
assert.equal(window.getPeopleStats('today'), originalStats);
assert.equal(todayRow().hidden, true, 'search attributes must survive unrelated shipment updates');
assert.deepEqual(['Today', 'Week', 'Month'].map(suffix => el('peopleOverall' + suffix).firstElementChild), originalRows);
assert.equal(ratingEvents, 0);

// Keyboard access and an open detail view remain functional after skipped updates.
const enter = new window.Event('keydown', {cancelable: true});
enter.key = 'Enter';
todayRow().dispatchEvent(enter);
assert(enter.defaultPrevented);
assert(el('peopleDetailModal').classList.contains('open'));
assert(el('peopleDetailPeriods').textContent.includes('Итого баллов14'));
const originalDetail = el('peopleDetailPeriods').firstElementChild;
notify(false);
assert.equal(el('peopleDetailPeriods').firstElementChild, originalDetail);
state.dashboard = clone(state.dashboard);
notify(true);
assert.equal(el('peopleDetailPeriods').firstElementChild, originalDetail);

state.dashboard.main.today.data[0].score = 7;
notify(true);
assert.equal(todayRow().querySelector('.people-overall-score').textContent, '17');
assert.notEqual(todayRow(), originalRows[0]);
assert.equal(el('peopleOverallWeek').firstElementChild, originalRows[1]);
assert.equal(el('peopleOverallMonth').firstElementChild, originalRows[2]);
assert(el('peopleDetailPeriods').firstElementChild.textContent.includes('Итого баллов17'));
assert.equal(ratingEvents, 1, 'one changed period must emit one rating update');

// Server-provided summaries are also reused when another dashboard section changes.
state.dashboard.summary = Object.fromEntries(['today', 'week', 'month'].map(key => [key, clone(window.getPeopleStats(key))]));
notify(true);
const serverStats = window.getPeopleStats('today'), serverRow = todayRow();
state.dashboard = clone(state.dashboard);
state.headers = ['Новые заголовки источника'];
state.dashboard.wholesaleProgress = {assembled: 2};
notify(true);
assert.equal(window.getPeopleStats('today'), serverStats);
assert.equal(todayRow(), serverRow);
assert.equal(ratingEvents, 1);

state.dashboard.summary.today[0].name = 'Алексей';
notify(true);
assert.equal(todayRow().querySelector('.name').textContent, 'Алексей');
el('peopleDetailClose').click();
const space = new window.Event('keydown', {cancelable: true});
space.key = ' ';
todayRow().dispatchEvent(space);
assert(space.defaultPrevented);
assert.equal(el('peopleDetailName').textContent, 'Алексей');
assert(el('peopleDetailPeriods').firstElementChild.textContent.includes('Итого баллов17'));

// Legacy notifications and changed error/loaded states still refresh empty placeholders.
state.dashboard = null;
state.lastError = 'Источник недоступен';
notify();
assert(el('peopleOverallToday').textContent.includes('Данные недоступны или неполны'));
assert.equal(el('overallToday').querySelector('.overall-number').textContent, '—');
state.loadedPeriod = 'today';
notify(true);
assert(el('peopleOverallWeek').textContent.includes('Период не загружен'));
assert(el('peopleDetailPeriods').textContent.includes('Выберите этот период'));
assert(cleanQueries > 0, 'real updates must retain employee-table validation');
console.log('PASS: unchanged rating renders skipped, per-period statistics reused, shipment/search nodes retained, changed values and errors refreshed, keyboard detail access preserved.');
