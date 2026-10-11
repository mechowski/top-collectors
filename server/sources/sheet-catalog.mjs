import {Jobs} from '../services/jobs.mjs';

const failure = message => Object.assign(Error(message), {status: 502});

// Read Google's HTML-view tab inventory as data, without executing its scripts.
export function parseSheetCatalog(html) {
  const sheets = new Map();
  const item = /items\.push\(\s*\{\s*name:\s*"((?:\\.|[^"\\])*)"\s*,\s*pageUrl:\s*"(?:\\.|[^"\\])*"\s*,\s*gid:\s*"(-?\d+)"/g;
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(match => match[1]);
  const inventory = scripts.find(script => /var items\s*=\s*\[\s*\]\s*;/.test(script));
  if (!inventory) throw failure('Не удалось проверить список листов Google Таблицы.');
  for (const match of inventory.matchAll(item)) {
    let name;
    try { name = JSON.parse('"' + match[1].replace(/\\x([\da-f]{2})/gi, '\\u00$1') + '"'); }
    catch { throw failure('Не удалось прочитать названия листов Google Таблицы.'); }
    if (!name || sheets.has(name)) throw failure('Не удалось проверить список листов Google Таблицы.');
    sheets.set(name, match[2]);
  }
  if (!sheets.size) throw failure('Не удалось проверить список листов Google Таблицы.');
  return sheets;
}

export class SheetCatalog {
  constructor(load, {clock = Date.now, ttlMs = 60000, maxEntries = 32} = {}) {
    this.load = load; this.clock = clock; this.ttlMs = ttlMs; this.maxEntries = maxEntries;
    this.cache = new Map(); this.jobs = new Jobs();
  }
  cached(id) {
    const entry = this.cache.get(id);
    if (!entry) return;
    this.cache.delete(id);
    if (entry.expires <= +this.clock()) return;
    this.cache.set(id, entry);
    return entry.sheets;
  }
  async resolve(id, name, {force = false} = {}) {
    const sheets = (!force && this.cached(id)) || await this.jobs.run(id, force, async () => {
      const cached = !force && this.cached(id);
      if (cached) return cached;
      const sheets = parseSheetCatalog(await this.load(id));
      while (this.cache.size >= this.maxEntries) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(id, {sheets, expires: +this.clock() + this.ttlMs});
      return sheets;
    });
    if (!sheets.has(name)) {
      throw Object.assign(Error(`Лист «${name}» отсутствует в Google Таблице.`), {status: 404, missingSheet: true});
    }
    return sheets.get(name);
  }
}
