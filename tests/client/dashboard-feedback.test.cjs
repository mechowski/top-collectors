const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {parseHTML} = require('linkedom');
const {window} = parseHTML(fs.readFileSync('public/index.html', 'utf8'));
const {document} = window;
const target = document.getElementById('peopleOverallToday');
const row = (name, value) => `<div class="people-overall-row" data-person-name="${name}"><div class="name">${name}</div><div class="people-overall-score">${value}</div></div>`;
target.innerHTML = row('Анна', 10) + row('Борис', 20);
const state = {busy: false, config: {sheetUrl: 'fixture'}};
const selected = {day: '05.10.2026'};
const pending = [], timers = new Map(); let nextTimer = 0;
let now = 0;
vm.runInNewContext(fs.readFileSync('public/js/dashboard-feedback.js', 'utf8'), {
  window, document, state, isPeriodLoaded: () => true,
  Date: {now: () => now},
  selectedRange: () => ({start: selected.day, end: selected.day}), sheetName: value => value,
  queueMicrotask: fn => pending.push(fn), MutationObserver: window.MutationObserver,
  setTimeout(fn) { const id = ++nextTimer; timers.set(id, fn); return id; }, clearTimeout(id) { timers.delete(id); }
});
const flush = () => pending.splice(0).forEach(fn => fn());
const notify = changed => { const event = new window.Event('dashboard-updated'); event.dataChanged = changed; document.dispatchEvent(event); flush(); };
const highlights = () => [...document.querySelectorAll('.metric-updated')];
const score = name => target.querySelector(`[data-person-name="${name}"] .people-overall-score`);
flush();
assert.equal(highlights().length, 0, 'first load establishes a baseline');
assert.equal(target.closest('.overall-card').getAttribute('tabindex'), '0', 'table scrolling is keyboard accessible');
let scans = 0;
const original = target.querySelectorAll.bind(target);
target.querySelectorAll = (...args) => { scans++; return original(...args); };
for (let i = 0; i < 100; i++) notify(false);
assert.equal(scans, 0, '100 unchanged updates never scan employee rows');
assert.equal(highlights().length, 0);
score('Анна').textContent = '12'; notify(true);
assert.deepEqual(highlights(), [score('Анна')], 'only the changed employee metric is highlighted');
const timerCount = timers.size; notify(true); assert.equal(timers.size, timerCount, 'unchanged values never restart highlights');
now = 400;
target.innerHTML = row('Борис', 20) + row('Анна', 12); notify(true);
assert.equal(highlights().length, 1, 'a render with the same values carries the active cue');
assert(highlights()[0] === score('Анна'));
assert.equal(score('Анна').style.getPropertyValue('--metric-feedback-elapsed'), '-400ms', 'replacement cells resume the pulse without starting from zero');
assert.equal(timers.size, timerCount, 'a replacement preserves the original expiry');
for (const fn of [...timers.values()]) fn(); timers.clear();
assert.equal(highlights().length, 0, 'the cue expires');
// Reordering by rank keeps identity tied to the employee, not row position.
target.innerHTML = row('Борис', 20) + row('Анна', 13); notify(true);
assert.deepEqual(highlights(), [score('Анна')]);
assert.equal(timers.size, 1, 'detached cells release their timers');
state.config.sheetUrl = 'other-fixture'; score('Анна').textContent = '900'; notify(true);
assert.equal(highlights().length, 0, 'changing sources resets the baseline');
selected.day = '06.10.2026'; score('Анна').textContent = '1'; notify(true);
assert.equal(highlights().length, 0, 'changing day resets the baseline');
state.busy = true; score('Анна').textContent = '2'; notify(true); assert.equal(highlights().length, 0);
state.busy = false; notify(true); assert.deepEqual(highlights(), [score('Анна')]);
document.dispatchEvent(new window.Event('category-selected')); flush(); assert.equal(highlights().length, 0);
target.innerHTML += row('Новый сотрудник', 50); notify(true); assert.equal(highlights().length, 0, 'new rows do not flash on first appearance');
score('Анна').getBoundingClientRect = () => ({top: -30, bottom: -10, left: 0, right: 50});
window.innerWidth = 1440; window.innerHeight = 900;
const scroller = target.closest('.overall-card'); scroller.getBoundingClientRect = () => ({top: 0, bottom: 600, left: 0, right: 1000});
score('Анна').textContent = '3'; notify(true); assert.equal(highlights().length, 0, 'offscreen cells update their baseline quietly');
const gap = document.createElement('div');
gap.className = 'rank-gap'; gap.textContent = '+10';
gap.getBoundingClientRect = () => ({top: 10, bottom: 30, left: 10, right: 60});
score('Анна').parentNode.append(gap);
notify(true);
gap.textContent = '+9'; notify(true);
assert.equal(highlights().length, 1, 'signed ranking gaps are numeric metrics too');
assert(highlights()[0] === gap);
window.dispatchEvent(new window.Event('pagehide')); assert.equal(timers.size, 0);
console.log('PASS: quiet loads, real changes, continuous pulse across rerenders/reorder, source/day/view resets, offscreen suppression and timer cleanup');
