export function createMemo(now = Date.now) {
  const cache = new Map(), pending = new Map();
  return function memo(key, ttl, fn) {
    const hit = cache.get(key);
    if (hit && hit.until > now()) return Promise.resolve(hit.value);
    if (pending.has(key)) return pending.get(key);
    const task = fn().then(value => {
      if (cache.size >= 100) cache.delete(cache.keys().next().value);
      cache.set(key, { until: now() + ttl, value }); return value;
    }).finally(() => pending.delete(key));
    pending.set(key, task); return task;
  };
}
