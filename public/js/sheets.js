const SHEET_CACHE_PREFIX = 'topCollectorsSheetCacheV2:';
const SHEET_CACHE_TTL = 6 * 60 * 60 * 1000;
const WHOLESALE_CACHE_TTL = 60 * 1000;

function sheetId(url) {
  const match = String(url || '').match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (!match) {
    throw new Error('Неверная ссылка Google Таблицы.');
  }
  return match[1];
}

function csvUrl(url, sheet) {
  return `https://docs.google.com/spreadsheets/d/${sheetId(url)}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheet)}`;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];

    if (char === '"' && quoted && next === '"') {
      cell += '"';
      i += 1;
      continue;
    }

    if (char === '"') {
      quoted = !quoted;
      continue;
    }

    if (char === ',' && !quoted) {
      row.push(cell);
      cell = '';
      continue;
    }

    if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && next === '\n') i += 1;

      row.push(cell);
      cell = '';

      if (row.some(value => value.trim())) rows.push(row);
      row = [];
      continue;
    }

    cell += char;
  }

  if (cell !== '' || row.length) {
    row.push(cell);
    if (row.some(value => value.trim())) rows.push(row);
  }

  return rows;
}

async function fetchCsv(url, sheet, query = '') {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(csvUrl(url, sheet) + (query ? '&tq=' + encodeURIComponent(query) : ''), {
      cache: 'no-store',
      signal: controller.signal
    });
    const text = await response.text();

    if (
      !response.ok ||
      /^\s*<(?:!doctype|html)/i.test(text) ||
      text.includes('Sign in')
    ) {
      const error=new Error('Не удалось прочитать Google Таблицу.');error.status=response.status;throw error;
    }

    return text;
  } finally {
    clearTimeout(timeout);
  }
}

function readStorageJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

function writeStorageJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function sheetCacheKey(url, sheet) {
  return `${SHEET_CACHE_PREFIX}${sheetId(url)}:${sheet}`;
}

function readSheetCache(url, sheet) {
  if (!url) return null;

  const cached = readStorageJson(sheetCacheKey(url, sheet));
  if (!cached || !cached.data || !Array.isArray(cached.data.rows)) return null;

  return {
    data: cached.data,
    savedAt: Number(cached.savedAt) || 0,
    fresh: Date.now() - Number(cached.savedAt) < SHEET_CACHE_TTL
  };
}

function writeSheetCache(url, sheet, data) {
  if (!url || !data) return;

  writeStorageJson(sheetCacheKey(url, sheet), {
    savedAt: Date.now(),
    data
  });
}

function clearSheetCache(url) {
  if (!url) return;

  let prefix;
  try {
    prefix = `${SHEET_CACHE_PREFIX}${sheetId(url)}:`;
  } catch {
    return;
  }

  try {
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix)) localStorage.removeItem(key);
    }
  } catch {
    // localStorage can be unavailable or restricted by the browser.
  }
}

async function fetchSheet(name, { force = false, allowEmpty = false } = {}) {
  const url = state.config.sheetUrl;
  if (!url) throw new Error('empty-url');

  const cached = readSheetCache(url, name);
  const isToday = name === sheetName(moscowDate());

  if (!force && !isToday && cached?.fresh) {
    return cached.data;
  }

  try {
    const text = await fetchCsv(url, name);
    const data = parseCsv(text);

    if (!data.length) {
      if (allowEmpty) return { headers: [], rows: [] };
      throw new Error('empty');
    }

    const result = {
      headers: data[0],
      rows: data.slice(1)
    };

    writeSheetCache(url, name, result);
    return result;
  } catch (error) {
    if (!force && cached?.data) return {...cached.data,stale:true,staleAt:cached.savedAt||null};
    throw error;
  }
}

function wholesaleCacheKey(url, name = selectedWholesaleName()) {
  return `${SHEET_CACHE_PREFIX}${sheetId(url)}:${name}`;
}

function readWholesaleCache(url, name = selectedWholesaleName()) {
  if (!url) return null;

  const cached = readStorageJson(wholesaleCacheKey(url, name));
  if (!cached || !cached.data || !Array.isArray(cached.data.rows)) return null;

  return {
    data: cached.data,
    savedAt:Number(cached.savedAt)||0,
    fresh: Date.now() - Number(cached.savedAt) < (name===`Путевой лист ${MONTH_NAMES[moscowDate().getMonth()]}`?WHOLESALE_CACHE_TTL:SHEET_CACHE_TTL)
  };
}

async function fetchWholesaleSheet({ force = false, name = selectedWholesaleName() } = {}) {
  const url = state.config.wholesaleSheetUrl;
  if (!url) throw new Error('empty-url');

  const cached = readWholesaleCache(url, name);

  if (!force && cached?.fresh) return cached.data;

  try {
    const rows = parseCsv(await fetchCsv(url, name));
    if (!rows.length) throw new Error('empty');

    const headerIndex = rows.findIndex(row => {
      const normalized = row.map(headerKey);
      return (
        normalized.some(value => value === 'фио' || /фио/.test(value)) &&
        normalized.some(value => /кол-?во\s*шт.*в\s*заказе|количество.*шт.*заказе/i.test(value))
      );
    });

    const headerRow = headerIndex >= 0 ? headerIndex : 0;
    const result = {
      headers: rows[headerRow],
      rows: rows.slice(headerRow + 1)
    };

    writeStorageJson(wholesaleCacheKey(url, name), {
      savedAt: Date.now(),
      data: result
    });

    return result;
  } catch (error) {
    if (!force && cached?.data) return {...cached.data,stale:true,staleAt:cached.savedAt||null};
    throw error;
  }
}

function clearDataCache() {
  clearSheetCache(state.config.sheetUrl);
  clearSheetCache(state.config.wholesaleSheetUrl);
}

