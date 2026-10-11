import {concurrencyLimit} from '../services/limit.mjs';
import {Jobs} from '../services/jobs.mjs';
import {SheetCatalog} from './sheet-catalog.mjs';
const months = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
const fail = (message, status = 400) => Object.assign(Error(message), {status});
export function sheetId(url) {
  const match = String(url || '').match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)/);
  if (!match) throw fail('Неверная ссылка Google Таблицы');
  return match[1];
}
function moscowParts(now) {
  return Object.fromEntries(new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/Moscow', year:'numeric', month:'2-digit', day:'2-digit'}).formatToParts(now).map(p => [p.type, p.value]));
}
function activeWaybill(sheet, year, parts) {
  if (year === Number(parts.year) && sheet === `Путевой лист ${months[Number(parts.month)-1]}`) return true;
  // Shipments on the last workday can already belong to next month's sheet.
  const target = new Date(Date.UTC(Number(parts.year), Number(parts.month)-1, Number(parts.day)));
  do { target.setUTCDate(target.getUTCDate()+1); } while ([0,6].includes(target.getUTCDay()));
  return year === target.getUTCFullYear() && sheet === `Путевой лист ${months[target.getUTCMonth()]}`;
}
export class GoogleSheets {
  constructor(snapshots, {fetcher = fetch, clock = () => new Date(), limit = concurrencyLimit(), todayTtlMs = 60000, transientMaxEntries = 32, transientBytes = 8*1024*1024} = {}) {
    if(!Number.isSafeInteger(todayTtlMs)||todayTtlMs<1000)throw new RangeError('todayTtlMs must be at least 1000');
    for (const [name,value] of Object.entries({transientMaxEntries,transientBytes})) if (!Number.isSafeInteger(value)||value<0) throw new RangeError(`${name} must be a nonnegative safe integer`);
    this.snapshots = snapshots; this.fetcher = fetcher; this.clock = clock; this.limit = limit; this.todayTtlMs=todayTtlMs;this.jobs = new Jobs();
    this.transient = new Map(); this.transientSize = 0; this.transientMaxEntries = transientMaxEntries; this.transientBytes = transientBytes;
    this.catalog = new SheetCatalog(async id => {
      const {response, text} = await this.fetchText(new URL(`https://docs.google.com/spreadsheets/d/${id}/htmlview`));
      if (!response.ok) throw fail('Не удалось проверить список листов Google Таблицы', 502);
      return text;
    }, {clock: this.clock, ttlMs: this.todayTtlMs});
  }
  fetchText(url) {
    return this.limit(async () => {
      const response = await this.fetcher(url, {signal: AbortSignal.timeout(15000)});
      const chunks = []; let size = 0;
      for await (const chunk of response.body || []) {
        size += chunk.byteLength;
        if (size > 10000000) throw fail('Лист слишком большой', 413);
        chunks.push(Buffer.from(chunk));
      }
      return {response, text: Buffer.concat(chunks).toString('utf8')};
    });
  }
  forgetTransient(key) {
    const entry = this.transient.get(key);
    if (entry) { this.transientSize -= entry.bytes; this.transient.delete(key); }
  }
  cachedTransient(key) {
    const entry = this.transient.get(key);
    if (!entry) return;
    if (+this.clock() >= entry.expiresAt) { this.forgetTransient(key); return; }
    this.transient.delete(key); this.transient.set(key,entry);
    return entry.value;
  }
  rememberTransient(key, body, status = 200) {
    this.forgetTransient(key);
    const bytes = Buffer.byteLength(key) + Buffer.byteLength(body);
    if (!this.transientMaxEntries || bytes > this.transientBytes) return;
    while (this.transient.size && (this.transient.size >= this.transientMaxEntries || this.transientSize + bytes > this.transientBytes)) this.forgetTransient(this.transient.keys().next().value);
    const now = this.clock();
    this.transient.set(key,{bytes,expiresAt:+now+(status===200?6*3600000:60000),value:{body,status,fetched_at:new Date(now)}}); this.transientSize += bytes;
  }
  read(id, sheet, query = '', options = {}) {
    const year = options.year || Number(moscowParts(this.clock()).year);
    // Old responses could be the default template mislabeled with a date.
    // Only this namespace contains responses fetched from verified tab IDs.
    const key = JSON.stringify([id, sheet, query, year, 'verified-tab-v1']);
    const transient = Boolean(query || options.transient);
    return this.jobs.run((transient?'transient:':'')+key, Boolean(options.force), () => this.load(key, id, sheet, query, year, options.force, transient));
  }
  async load(key, id, sheet, query, year, force, transient = false) {
    const transientKey = (transient?'probe:':'negative:')+key;
    const cached = this.cachedTransient(transientKey) || (!transient && await this.snapshots.get(key)), now = this.clock(), parts = moscowParts(now);
    const today = `${parts.day}.${parts.month}.${parts.year}`;
    const ttl = query ? 6*3600000 : sheet === today || activeWaybill(sheet, year, parts) ? this.todayTtlMs : 24*3600000;
    const dated = /^\d{2}\.\d{2}\.\d{4}$/.test(sheet);
    const past = year < Number(parts.year) || (dated && new Date(sheet.split('.').reverse().join('-')).getTime() < now.getTime()-3*86400000);
    const age = cached ? now-new Date(cached.fetched_at) : Infinity;
    if (!force && cached?.status !== 200 && cached && age < 60000) throw fail(cached.body, cached.status);
    if (!force && cached?.status === 200 && (past || age < ttl)) return cached;
    try {
      const gid = await this.catalog.resolve(id, sheet, {force});
      // Unlike gviz's default-sheet fallback, export rejects a deleted tab ID.
      const url = new URL(`https://docs.google.com/spreadsheets/d/${id}/${query ? 'gviz/tq' : 'export'}`);
      url.searchParams.set('gid', gid);
      if (query) { url.searchParams.set('tqx', 'out:csv'); url.searchParams.set('sheet', sheet); url.searchParams.set('tq', query); }
      else url.searchParams.set('format', 'csv');
      const {response, text} = await this.fetchText(url);
      if (!response.ok || /^\s*</.test(text) || text.includes('Sign in')) throw fail('Не удалось прочитать Google Таблицу', [400,404].includes(response.status) ? response.status : 502);
      if (sheet.startsWith('Путевой лист') && !new RegExp('\\d{2}\\.\\d{2}\\.'+year).test(text)) throw fail('Лист не содержит дат выбранного года; проверьте источник архива', 404);
      if (transient) this.rememberTransient(transientKey,text);
      else { await this.snapshots.save(key, text); this.forgetTransient(transientKey); }
      return {body: text, status: 200};
    } catch (error) {
      // A disappearing previously imported sheet is not an empty day.
      if (!error.missingSheet && cached?.status === 200) return {...cached, stale: true};
      // Missing sheets and probes must not create permanent database rows.
      if ([400,404].includes(error.status)) this.rememberTransient(transientKey, error.message, error.status);
      throw error;
    }
  }
}
