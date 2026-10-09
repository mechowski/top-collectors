const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {parseHTML} = require('linkedom');
const source = fs.readFileSync('public/js/theme.js', 'utf8');
const key = 'smenaThemeV1';

function fixture({saved, storageFails = false, button = true} = {}) {
  const {document, window: domWindow} = parseHTML(`<html><body>${button ? '<button id="themeToggle"></button>' : ''}</body></html>`);
  const events = new Map();
  const frames = new Map();
  const writes = [];
  let frameId = 0;
  const window = {
    addEventListener(type, listener) { events.set(type, listener); },
    requestAnimationFrame(callback) { const id = ++frameId; frames.set(id, callback); return id; }
  };
  const localStorage = {
    getItem(name) { if (storageFails) throw new Error('Storage unavailable'); assert.equal(name, key); return saved ?? null; },
    setItem(name, value) { if (storageFails) throw new Error('Storage unavailable'); writes.push([name, value]); }
  };
  vm.runInContext(source, vm.createContext({document, window, localStorage}));
  const root = document.documentElement;
  const toggle = document.getElementById('themeToggle');
  return {
    root, toggle, writes, frames,
    ready() { document.dispatchEvent(new domWindow.Event('DOMContentLoaded')); },
    click() { toggle.dispatchEvent(new domWindow.Event('click')); },
    storage(newValue, storageKey = key) { events.get('storage')({key: storageKey, newValue}); },
    paint() {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach(callback => callback());
    }
  };
}

function expectTheme(view, theme) {
  assert.equal(view.root.dataset.theme, theme);
  assert.equal(view.toggle.textContent, theme === 'dark' ? 'Светлая тема' : 'Тёмная тема');
  assert.equal(view.toggle.getAttribute('aria-label'), theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему');
}

const view = fixture();
expectTheme(view, 'dark');
assert.equal(view.frames.size, 0, 'initial theme is applied before rendering without scheduling a transition pause');
view.ready();
view.click();
expectTheme(view, 'light');
assert.deepEqual(view.writes, [[key, 'light']]);
assert(view.root.classList.contains('theme-changing'), 'transitions are paused synchronously with a theme change');
view.paint();
assert(view.root.classList.contains('theme-changing'), 'the first new-theme paint keeps transitions paused');
view.paint();
assert(!view.root.classList.contains('theme-changing'), 'normal hover transitions resume after the new theme is painted');
assert.equal(view.frames.size, 0);

view.click();
view.click();
view.click();
expectTheme(view, 'dark');
view.paint();
assert(view.root.classList.contains('theme-changing'), 'rapid changes stay paused through their first paint');
view.paint();
assert(!view.root.classList.contains('theme-changing'));
assert.equal(view.frames.size, 0, 'stale callbacks stop without scheduling extra cleanup');

view.click();
view.paint();
view.click();
expectTheme(view, 'dark');
view.paint();
assert(view.root.classList.contains('theme-changing'), 'an older second-frame cleanup cannot end a newer pause');
view.paint();
assert(!view.root.classList.contains('theme-changing'));

const writesBeforeStorage = view.writes.length;
view.storage('light');
expectTheme(view, 'light');
assert(view.root.classList.contains('theme-changing'), 'cross-tab changes use the same transition pause');
view.storage('light');
assert.equal(view.frames.size, 1, 'a repeated storage value does not restart a theme change');
view.storage('dark', 'unrelated');
expectTheme(view, 'light');
view.storage(null);
expectTheme(view, 'dark');
view.paint();
assert(view.root.classList.contains('theme-changing'));
view.paint();
assert(!view.root.classList.contains('theme-changing'));
assert.equal(view.writes.length, writesBeforeStorage, 'storage events do not echo writes to other tabs');

for (const saved of ['light', 'dark', 'invalid']) {
  const stored = fixture({saved});
  expectTheme(stored, saved === 'light' ? 'light' : 'dark');
  stored.ready();
  assert.equal(stored.frames.size, 0);
}
const unavailable = fixture({storageFails: true});
unavailable.ready();
assert.doesNotThrow(() => unavailable.click());
expectTheme(unavailable, 'light');
unavailable.paint();
unavailable.paint();
assert(!unavailable.root.classList.contains('theme-changing'), 'storage access errors do not leave transitions paused');
const missingButton = fixture({button: false});
assert.doesNotThrow(() => missingButton.ready());

console.log('PASS: theme defaults, labels, synchronous pause, paint cleanup, rapid switches, storage events and storage failures');
