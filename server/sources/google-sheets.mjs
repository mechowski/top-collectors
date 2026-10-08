import {concurrencyLimit} from '../services/limit.mjs';
import {Jobs} from '../services/jobs.mjs';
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
export class GoogleSheets {
  constructor(snapshots, {fetcher = fetch, clock = () => new Date(), limit = concurrencyLimit(), todayTtlMs = 60000} = {}) {
    if(!Number.isSafeInteger(todayTtlMs)||todayTtlMs<1000)throw new RangeError('todayTtlMs must be at least 1000');
    this.snapshots = snapshots; this.fetcher = fetcher; this.clock = clock; this.limit = limit; this.todayTtlMs=todayTtlMs;this.jobs = new Jobs();
  }
  read(id, sheet, query = '', options = {}) {
    const year = options.year || Number(moscowParts(this.clock()).year);
    const key = JSON.stringify([id, sheet, query, year]);
    return this.jobs.run(key, Boolean(options.force), () => this.load(key, id, sheet, query, year, options.force));
  }
  async load(key, id, sheet, query, year, force) {
    const cached = await this.snapshots.get(key), now = this.clock(), parts = moscowParts(now);
    const today = `${parts.day}.${parts.month}.${parts.year}`;
    const ttl = query ? 6*3600000 : sheet === today ? this.todayTtlMs : sheet === `Путевой лист ${months[Number(parts.month)-1]}` ? 60000 : 24*3600000;
    const dated = /^\d{2}\.\d{2}\.\d{4}$/.test(sheet);
    const past = year < Number(parts.year) || (dated && new Date(sheet.split('.').reverse().join('-')).getTime() < now.getTime()-3*86400000);
    const age = cached ? now-new Date(cached.fetched_at) : Infinity;
    if (!force && cached?.status !== 200 && cached && age < 60000) throw fail(cached.body, cached.status);
    if (!force && cached?.status === 200 && (past || age < ttl)) return cached;
    try {
      const url = new URL(`https://docs.google.com/spreadsheets/d/${id}/gviz/tq`);
      url.searchParams.set('tqx', 'out:csv'); url.searchParams.set('sheet', sheet);
      if (query) url.searchParams.set('tq', query);
      const {response, text} = await this.limit(async () => {
        const response = await this.fetcher(url, {signal: AbortSignal.timeout(15000)});
        const chunks = []; let size = 0;
        for await (const chunk of response.body || []) {
          size += chunk.byteLength;
          if (size > 10000000) throw fail('Лист слишком большой', 413);
          chunks.push(Buffer.from(chunk));
        }
        return {response, text: Buffer.concat(chunks).toString('utf8')};
      });
      if (!response.ok || /^\s*</.test(text) || text.includes('Sign in')) throw fail('Не удалось прочитать Google Таблицу', [400,404].includes(response.status) ? response.status : 502);
      if (sheet.startsWith('Путевой лист') && !new RegExp('\\d{2}\\.\\d{2}\\.'+year).test(text)) throw fail('Лист не содержит дат выбранного года; проверьте источник архива', 404);
      await this.snapshots.save(key, text);
      return {body: text, status: 200};
    } catch (error) {
      // A disappearing previously imported sheet is not an empty day.
      if (cached?.status === 200) return {...cached, stale: true};
      if ([400,404].includes(error.status)) await this.snapshots.save(key, error.message, error.status);
      throw error;
    }
  }
}
