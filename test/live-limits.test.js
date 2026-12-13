// Spend caps for live calls on a public service: calls at once and new calls a day, for everyone together. The counters
// live in a state store (memory here; Redis on a public service), so every call to a limit is async.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCallLimits } from '../src/adapters/server/live-limits.js';
import { createMemoryState } from '../src/adapters/server/state-memory.js';

const IST_MIDNIGHT = Date.parse('2026-12-03T18:30:00Z'); // 4 Dec, 00:00 in India
const clock = (start) => {
  const time = { now: start };
  return { now: () => time.now, set: (ms) => { time.now = ms; } };
};
const limitsFor = (options, now) => createCallLimits({ name: 'live', now, store: createMemoryState({ now }), ...options });

test('new calls are admitted until the daily cap, which starts again at midnight in India', async () => {
  const time = clock(IST_MIDNIGHT - 60_000);
  const limits = limitsFor({ maxConcurrent: 5, maxPerDay: 2 }, time.now);
  assert.equal(await limits.admit(), null);
  assert.equal(await limits.admit(), null);
  assert.equal(await limits.admit(), 'daily_limit');
  time.set(IST_MIDNIGHT + 1000);
  assert.equal(await limits.admit(), null);
});

test('when the calls at once are at the cap, a new call is refused as busy and the day count does not move', async () => {
  const limits = limitsFor({ maxConcurrent: 1, maxPerDay: 2 }, () => IST_MIDNIGHT);
  assert.equal(await limits.admit(), null);
  const slot = await limits.open();
  assert.ok(slot);
  assert.equal(await limits.hasRoom(), false);
  assert.equal(await limits.open(), null, 'a second socket does not get a slot');
  assert.equal(await limits.admit(), 'busy');
  await limits.closed(slot);
  assert.equal(await limits.hasRoom(), true);
  assert.equal(await limits.admit(), null, 'the refused call did not use up the day');
  assert.equal(await limits.admit(), 'daily_limit');
});

test('closing a slot that was never opened leaves the room as it was', async () => {
  const limits = limitsFor({ maxConcurrent: 1, maxPerDay: 5 }, () => IST_MIDNIGHT);
  await limits.closed('nobody');
  assert.ok(await limits.open());
  assert.equal(await limits.hasRoom(), false);
});

test('the limits of two names count apart, even in one store', async () => {
  const store = createMemoryState();
  const now = () => IST_MIDNIGHT;
  const tts = createCallLimits({ name: 'tts', maxConcurrent: Infinity, maxPerDay: 1, now, store });
  const stt = createCallLimits({ name: 'stt', maxConcurrent: Infinity, maxPerDay: 1, now, store });
  assert.equal(await tts.admit(), null);
  assert.equal(await stt.admit(), null);
  assert.equal(await tts.admit(), 'daily_limit');
});

test('a cap of 0 refuses without asking the store, and no cap of calls at once asks the store for slots', async () => {
  const asked = [];
  const store = new Proxy({}, { get: (_, method) => async (...args) => { asked.push(method); return { ok: true, count: 1 }; } });
  const stopped = createCallLimits({ name: 'tts', maxConcurrent: Infinity, maxPerDay: 0, now: () => IST_MIDNIGHT, store });
  assert.equal(await stopped.admit(), 'daily_limit');
  assert.deepEqual(asked, []);
  const open = createCallLimits({ name: 'tts', maxConcurrent: Infinity, maxPerDay: 5, now: () => IST_MIDNIGHT, store });
  assert.equal(await open.admit(), null);
  assert.deepEqual(asked, ['incrCapped'], 'one round trip: the counter, and no read of slots');
});

test('the slot of a call lives longer than the longest call, so a crashed server frees it', async () => {
  const seen = [];
  const store = { ...createMemoryState(), acquire: async (key, max, ttlMs) => { seen.push(ttlMs); return { ok: true, token: 't' }; } };
  const limits = createCallLimits({ name: 'live', maxConcurrent: 1, maxPerDay: 5, now: () => IST_MIDNIGHT, store, slotTtlMs: 305_000 });
  await limits.open();
  assert.deepEqual(seen, [305_000]);
});

test('with no cap on calls at once, a slot is a plain token and the store is never asked', async () => {
  const asked = [];
  const store = new Proxy({}, { get: (_, method) => async () => { asked.push(method); return { ok: true, token: 'x' }; } });
  const limits = createCallLimits({ name: 'tts', maxConcurrent: Infinity, maxPerDay: 5, now: () => IST_MIDNIGHT, store });
  const slot = await limits.open();
  assert.ok(slot);
  await limits.closed(slot);
  assert.deepEqual(asked, []);
});

test('a day that is spent is remembered: the store is not asked again until the day turns in India', async () => {
  const asked = [];
  const time = clock(IST_MIDNIGHT + 60_000);
  const store = { ...createMemoryState({ now: time.now }), incrCapped: async (...args) => { asked.push(['incrCapped', ...args]); return { ok: false, count: 2 }; },
    active: async () => { asked.push(['active']); return 0; } };
  const limits = createCallLimits({ name: 'live', maxConcurrent: 5, maxPerDay: 2, now: time.now, store });
  assert.equal(await limits.admit(), 'daily_limit');
  const before = asked.length;
  for (let i = 0; i < 5; i += 1) assert.equal(await limits.admit(), 'daily_limit');
  assert.equal(asked.length, before, 'five more requests, no command to the store');
  time.set(IST_MIDNIGHT + 24 * 3600 * 1000 + 1000);
  assert.equal(await limits.admit(), 'daily_limit');
  assert.ok(asked.length > before, 'a new day: the store is asked again');
});

test('a spent day does not hide a refusal reason from a limit that has room: only the same limit is remembered', async () => {
  const store = createMemoryState();
  const now = () => IST_MIDNIGHT + 1000;
  const tts = createCallLimits({ name: 'tts', maxConcurrent: Infinity, maxPerDay: 1, now, store });
  const stt = createCallLimits({ name: 'stt', maxConcurrent: Infinity, maxPerDay: 1, now, store });
  assert.equal(await tts.admit(), null);
  assert.equal(await tts.admit(), 'daily_limit');
  assert.equal(await stt.admit(), null, 'the other limit still has its day');
});
