export function concurrencyLimit(max = 4, capacity = 128) {
  if (!Number.isInteger(max) || max < 1 || !Number.isInteger(capacity) || capacity < 0) throw new RangeError('Invalid concurrency limit');
  let active = 0;
  const queue = [];
  return async task => {
    if (active < max) active++;
    else {
      if (queue.length >= capacity) throw Object.assign(Error('Очередь синхронизации заполнена'), {status: 503});
      await new Promise(resolve => queue.push(resolve));
    }
    try { return await task(); }
    finally {
      const next = queue.shift();
      if (next) next(); // Transfer the occupied slot; a newcomer cannot steal it.
      else active--;
    }
  };
}
