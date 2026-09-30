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

  const date = new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
  const valid =
    date.getFullYear() === Number(match[3]) &&
    date.getMonth() === Number(match[2]) - 1 &&
    date.getDate() === Number(match[1]);

  return valid ? date : null;
}

