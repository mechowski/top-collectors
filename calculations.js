function dates(start, end) {
  const result = [];
  for (let date = new Date(start); date <= end; date.setDate(date.getDate() + 1)) {
    result.push(new Date(date));
  }
  return result;
}

function sheetName(date) {
  return `${String(date.getDate()).padStart(2, '0')}.${String(date.getMonth() + 1).padStart(2, '0')}.${date.getFullYear()}`;
}

function periodDates(type) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  if (type === 'today') return [today];

  if (type === 'month') {
    return dates(new Date(now.getFullYear(), now.getMonth(), 1), today);
  }

  const day = (today.getDay() + 6) % 7;
  const monday = new Date(today);
  monday.setDate(today.getDate() - day);
  return dates(monday, today);
}

function isWorkday(date) {
  const day = date.getDay();
  return day !== 0 && day !== 6;
}

function nextWorkday(date) {
  const result = new Date(date);
  do {
    result.setDate(result.getDate() + 1);
  } while (!isWorkday(result));
  return result;
}

function firstWorkdayOfMonth(year, month) {
  const date = new Date(year, month, 1);
  while (!isWorkday(date)) date.setDate(date.getDate() + 1);
  return date;
}

function secondWorkdayOfMonth(year, month) {
  const date = new Date(year, month, 1);
  let count = 0;

  while (true) {
    if (isWorkday(date)) {
      count += 1;
      if (count === 2) return new Date(date);
    }
    date.setDate(date.getDate() + 1);
  }
}

function wholesalePeriod(type) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  if (type === 'today') {
    const next = nextWorkday(today);
    return { start: next, end: next };
  }

  if (type === 'week') {
    const day = (today.getDay() + 6) % 7;
    const monday = new Date(today);
    monday.setDate(today.getDate() - day);

    const start = nextWorkday(monday);
    const nextMonday = new Date(monday);
    nextMonday.setDate(monday.getDate() + 7);

    return { start, end: nextMonday };
  }

  return {
    start: secondWorkdayOfMonth(today.getFullYear(), today.getMonth()),
    end: firstWorkdayOfMonth(today.getFullYear(), today.getMonth() + 1)
  };
}

function parseDateMarker(value) {
  const text = String(value ?? '').trim();
  const match = text.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!match) return null;

  const date = new Date(
    Number(match[3]),
    Number(match[2]) - 1,
    Number(match[1])
  );

  const valid =
    date.getFullYear() === Number(match[3]) &&
    date.getMonth() === Number(match[2]) - 1 &&
    date.getDate() === Number(match[1]);

  return valid ? date : null;
}

function validColumn(value, headers) {
  const index = Number(value);
  return (
    Number.isInteger(index) &&
    index >= 0 &&
    index < headers.length &&
    headers[index] !== undefined &&
    headers[index] !== ''
  )
    ? index
    : -1;
}

function parseQty(value) {
  let text = String(value ?? '')
    .trim()
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, '');

  if (!text) return 0;

  text = text.replace(/[^0-9,.-]/g, '');
  if (!text) return 0;

  const comma = text.lastIndexOf(',');
  const dot = text.lastIndexOf('.');

  if (comma >= 0 && dot >= 0) {
    const decimal = comma > dot ? ',' : '.';
    const thousands = decimal === ',' ? /\./g : /,/g;
    text = text.replace(thousands, '').replace(decimal, '.');
  } else if (comma >= 0) {
    text = text.replace(',', '.');
  } else if ((text.match(/\./g) || []).length > 1) {
    text = text.replace(/\./g, '');
  }

  const number = Number(text);
  return Number.isFinite(number) ? number : 0;
}

function calcMain(sheets, config) {
  const nameIndex = Number(config.nameCol);
  const statusIndex = Number(config.statusCol);
  const grindIndex = Number(config.grindCol);
  const collectors = new Map();

  for (const sheet of sheets) {
    for (const row of sheet.rows) {
      const name = (row[nameIndex] || '').trim();
      if (!name) continue;

      if (!collectors.has(name)) {
        collectors.set(name, { assembled: 0, grinds: 0 });
      }

      const collector = collectors.get(name);
      if (norm(row[statusIndex]) === 'собран') collector.assembled += 1;
      if (String(row[grindIndex] ?? '').trim() !== '') collector.grinds += 1;
    }
  }

  return [...collectors.entries()]
    .map(([name, data]) => ({
      name,
      ...data,
      score: data.assembled + data.grinds * 2
    }))
    .sort((a, b) =>
      b.score - a.score ||
      b.assembled - a.assembled ||
      b.grinds - a.grinds ||
      a.name.localeCompare(b.name, 'ru')
    );
}

function calcMainTotals(sheets, config) {
  const nameIndex = Number(config.nameCol);
  const statusIndex = Number(config.statusCol);
  const grindIndex = Number(config.grindCol);
  let assembled = 0;
  let grinds = 0;

  for (const sheet of sheets) {
    for (const row of sheet.rows) {
      const name = (row[nameIndex] || '').trim();
      if (!name) continue;

      if (norm(row[statusIndex]) === 'собран') assembled += 1;
      if (String(row[grindIndex] ?? '').trim() !== '') grinds += 1;
    }
  }

  return {
    assembled,
    grinds,
    score: assembled + grinds * 2
  };
}

function isGarbageCollectorName(value) {
  const normalized = norm(value).replace(/\s+/g, '');
  return new Set([
    '-',
    '**фиосборщика',
    'фиосборщика',
    'фио',
    '**фиосборщик'
  ]).has(normalized);
}

function isFbsType(value) {
  return new Set(['озон фбс', 'вб фбс', 'яндекс фбс']).has(norm(value));
}

function rowsByDates(sheetRows, nameIndex, qtyIndex, { typeIndex = -1, fbs = null } = {}) {
  const result = [];
  let currentDate = null;

  for (const row of sheetRows) {
    const marker = row.map(parseDateMarker).find(Boolean);
    if (marker) {
      currentDate = marker;
      continue;
    }

    if (!currentDate) continue;

    const isFbs = typeIndex >= 0 && isFbsType(row[typeIndex]);
    if (fbs === true && !isFbs) continue;
    if (fbs === false && isFbs) continue;

    const name = String(row[nameIndex] ?? '').trim();
    const qty = parseQty(row[qtyIndex]);

    if (!name || norm(name) === 'фио' || isGarbageCollectorName(name) || qty <= 0) {
      continue;
    }

    result.push({ date: new Date(currentDate), name, qty });
  }

  return result;
}

function calcQuantity(rows, start, end) {
  const totals = new Map();

  for (const row of rows) {
    if (row.date < start || row.date > end) continue;
    totals.set(row.name, (totals.get(row.name) || 0) + row.qty);
  }

  return [...totals.entries()]
    .map(([name, qty]) => ({ name, qty }))
    .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'ru'));
}
