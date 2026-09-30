const GARBAGE_COLLECTOR_NAMES = new Set([
  '-',
  '**фиосборщика',
  'фиосборщика',
  'фио',
  '**фиосборщик'
]);

const FBS_TYPES = new Set(['озон фбс', 'вб фбс', 'яндекс фбс']);

function validColumn(value, headers) {
  if (value === '' || value === null || value === undefined) return -1;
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

function collectMainStats(sheets, config, weights = {}) {
  const nameIndex = Number(config.nameCol);
  const statusIndex = Number(config.statusCol);
  const grindIndex = Number(config.grindCol);
  const collectors = new Map();
  let assembled = 0;
  let grinds = 0;
  let totalScore = 0;

  const getMultiplier = value => {
    const key = typeof weightNorm === 'function' ? weightNorm(value) : norm(value).replace(/\s+/g, ' ');
    const raw = weights && Object.prototype.hasOwnProperty.call(weights, key)
      ? Number(weights[key])
      : 1;
    return Number.isFinite(raw) && raw >= 0 ? raw : 1;
  };

  for (const sheet of sheets) {
    const configuredWeightColumn = typeof weightState !== 'undefined' ? Number(weightState.columnIndex) : -1;
    const sectionIndex = configuredWeightColumn >= 0 && configuredWeightColumn < sheet.headers.length
      ? configuredWeightColumn
      : sheet.headers.findIndex(header => norm(header).replace(/^\*+|\*+$/g, '') === 'раздел');

    for (const row of sheet.rows) {
      const name = String(row[nameIndex] || '').trim();
      if (!name || isGarbageCollectorName(name) || name === '—') continue;

      const isAssembled = norm(row[statusIndex]) === 'собран';
      // Помол является частью собранного заказа и считается только вместе со статусом "собран".
      const hasGrind = isAssembled && String(row[grindIndex] ?? '').trim() !== '';
      const multiplier = getMultiplier(sectionIndex >= 0 ? row[sectionIndex] : '');

      if (isAssembled) assembled += 1;
      if (hasGrind) grinds += 1;

      if (!collectors.has(name)) {
        collectors.set(name, { assembled: 0, grinds: 0, score: 0 });
      }

      const collector = collectors.get(name);
      if (isAssembled) {
        collector.assembled += 1;
        collector.score += multiplier;
        totalScore += multiplier;
      }

      if (hasGrind) {
        collector.grinds += 1;
        collector.score += multiplier * 2;
        totalScore += multiplier * 2;
      }
    }
  }

  const data = [...collectors.entries()]
    .map(([name, stats]) => ({
      name,
      ...stats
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
      score: totalScore
    }
  };
}

function calcMain(sheets, config, weights = {}) {
  return collectMainStats(sheets, config, weights).data;
}

function calcMainTotals(sheets, config, weights = {}) {
  return collectMainStats(sheets, config, weights).totals;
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

