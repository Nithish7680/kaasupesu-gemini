// The default state store: everything in this process, so the service runs as one instance. It is also the fallback of
// the Redis store. The clock is injected, so a test moves time. The byte cache is a small LRU bounded by entries and bytes.
import { randomBytes } from 'node:crypto';

export const MAX_CACHE_ENTRIES = 256;
export const MAX_CACHE_BYTES = 48 * 1024 * 1024;

export function createMemoryState({ now = Date.now, maxEntries = MAX_CACHE_ENTRIES, maxBytes = MAX_CACHE_BYTES } = {}) {
  const counters = new Map(); // key -> { count, expires }
  const values = new Map(); // key -> { json, expires }
  const slots = new Map(); // key -> Map(token -> expires)
  const cache = new Map(); // key -> { bytes, expires }; the first entry is the oldest
  let cacheBytes = 0;

  const alive = (expires) => expires >= now();
  const sweep = (map) => [...map].filter(([, entry]) => !alive(entry.expires)).forEach(([key]) => map.delete(key));
  const liveSlots = (key) => new Map([...(slots.get(key) ?? [])].filter(([, expires]) => alive(expires)));
  const dropCached = (key) => {
    const old = cache.get(key);
    if (old) cacheBytes -= old.bytes.length;
    cache.delete(key);
    return old;
  };

  return {
    async incrCapped(key, cap, ttlSeconds) {
      sweep(counters);
      const entry = counters.get(key);
      const count = entry?.count ?? 0;
      if (count >= cap) return { ok: false, count };
      counters.set(key, { count: count + 1, expires: entry?.expires ?? now() + ttlSeconds * 1000 });
      return { ok: true, count: count + 1 };
    },

    async active(key) {
      return liveSlots(key).size;
    },

    async acquire(key, max, ttlMs) {
      const held = liveSlots(key);
      if (held.size >= max) return { ok: false };
      const token = randomBytes(8).toString('hex');
      slots.set(key, new Map([...held, [token, now() + ttlMs]]));
      return { ok: true, token };
    },

    async release(key, token) {
      const held = liveSlots(key);
      held.delete(token);
      if (held.size) slots.set(key, held);
      else slots.delete(key);
    },

    // JSON in and out, as Redis does, so a caller cannot reach into a stored value.
    async put(key, value, ttlMs) {
      sweep(values);
      values.set(key, { json: JSON.stringify(value), expires: now() + ttlMs });
    },

    async take(key) {
      const entry = values.get(key);
      values.delete(key);
      return entry && alive(entry.expires) ? JSON.parse(entry.json) : null;
    },

    async getBytes(key) {
      const entry = dropCached(key);
      if (!entry || !alive(entry.expires)) return null;
      cache.set(key, entry); // read again: now the youngest
      cacheBytes += entry.bytes.length;
      return entry.bytes;
    },

    async setBytes(key, bytes, ttlSeconds) {
      dropCached(key);
      if (bytes.length > maxBytes) return;
      while (cache.size >= maxEntries || cacheBytes + bytes.length > maxBytes) dropCached(cache.keys().next().value);
      cache.set(key, { bytes, expires: now() + ttlSeconds * 1000 });
      cacheBytes += bytes.length;
    },

    // For tests: how many counters, values and slot lists the store holds (not the byte cache).
    size() {
      sweep(counters);
      sweep(values);
      return counters.size + values.size + slots.size;
    },
  };
}
