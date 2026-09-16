const GARBAGE_COLLECTOR_NAMES = new Set([
  '-',
  '**фиосборщика',
  'фиосборщика',
  'фио',
  '**фиосборщик'
]);

const FBS_TYPES = new Set(['озон фбс', 'вб фбс', 'яндекс фбс']);

function validColumn(value, headers) {
  const index = Number(value);
  return Number.isInteger(index) && index >= 0 && index < headers.length && headers[index] !== undefined && headers[index] !== ''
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

function normalizeSurname(value) {
  return norm(value)
    .replace(/ё/g, 'е')
    .replace(/[^а-яa-z\s-]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')[0] || '';
}

function parseBonus(value) {
  return parseQty(value);
}

function collectBonusStats(rows, nameIndex, statusIndex, bonusIndex) {
  const result = new Map();
  const today = new Date();

  for (const row of rows) {
    if (norm(row[statusIndex]) !== 'собран') continue;

    const marker = row.map(parseDateMarker).find(Boolean);
    if (!marker) continue;

    const markerDay = new Date(marker.getFullYear(), marker.getMonth(), marker.getDate());
    const currentDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (markerDay > currentDay) continue;

    const surname = normalizeSurname(row[nameIndex]);
    if (!surname || isGarbageCollectorName(surname)) continue;

    const bonus = parseBonus(row[bonusIndex]);
    if (!bonus) continue;

    result.set(surname, (result.get(surname) || 0) + bonus);
  }

  return result;
}

function collectMainStats(sheets, config) {
  const nameIndex = Number(config.nameCol);
  const statusIndex = Number(config.statusCol);
  const grindIndex = Number(config.grindCol);
  const collectors = new Map();
  let assembled = 0;
  let grinds = 0;

  for (const sheet of sheets) {
    for (const row of sheet.rows) {
      const name = (row[nameIndex] || '').trim();
      if (!name) continue;

      const isAssembled = norm(row[statusIndex]) === 'собран';
      const hasGrind = isAssembled && String(row[grindIndex] ?? '').trim() !== '';

      if (isAssembled) assembled += 1;
      if (hasGrind) grinds += 1;

      if (!collectors.has(name)) {
        collectors.set(name, { assembled: 0, grinds: 0 });
      }

      const collector = collectors.get(name);
      if (isAssembled) collector.assembled += 1;
      if (hasGrind) collector.grinds += 1;
    }
  }

  const data = [...collectors.entries()]
    .map(([name, stats]) => ({
      name,
      ...stats,
      score: stats.assembled + stats.grinds * 2
    }))
    .sort((a, b) =>
      b.score - a.score ||
      b.assembled - a.assembled ||
      b.grinds - a.grinds ||
      a.name.localeCompare(b.name, 'ru')
    );

  return {
    data,
    totals: {
      assembled,
      grinds,
      score: assembled + grinds * 2
    }
  };
}

function calcMain(sheets, config) {
  return collectMainStats(sheets, config).data;
}

function calcMainTotals(sheets, config) {
  return collectMainStats(sheets, config).totals;
}

function isGarbageCollectorName(value) {
  const normalized = norm(value).replace(/\s+/g, '');
  return GARBAGE_COLLECTOR_NAMES.has(normalized);
}

function isFbsType(value) {
  return FBS_TYPES.has(norm(value));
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

    if (!name || norm(name) === 'фио' || isGarbageCollectorName(name) || qty <= 0) continue;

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
