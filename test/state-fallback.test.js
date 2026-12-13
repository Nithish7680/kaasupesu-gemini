// withFallback: a Redis store backed by a memory store. A failing Redis (an error reply, a timeout, a dead connection)
// never fails a request and never lifts a cap: the memory store answers, one line is logged, and a short breaker keeps
// a dead Redis from slowing every call. It recovers by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withFallback } from '../src/adapters/server/state-fallback.js';
import { createMemoryState } from '../src/adapters/server/state-memory.js';
import { createCallLimits } from '../src/adapters/server/live-limits.js';
import { STATE_METHODS, isStatePort } from '../src/application/state-port.js';

const OPEN_MS = 5000;
const clock = () => {
  const time = { now: 1_000_000 };
  return { now: () => time.now, advance: (ms) => { time.now += ms; } };
};

// A primary that is a memory store, can be made to fail with a given error, and counts its calls.
function flakyPrimary() {
  const inner = createMemoryState();
  const primary = { calls: 0, failure: null, delay: 0 };
  for (const method of STATE_METHODS) {
    primary[method] = async (...args) => {
      primary.calls += 1;
      if (primary.delay) await new Promise((resolve) => setTimeout(resolve, primary.delay));
      if (primary.failAfter) { // a command that reached Redis and was done, but whose answer never came back (a timeout)
        await inner[method](...args);
        throw new Error('timed out after 800 ms');
      }
      if (primary.failure) throw primary.failure;
      return inner[method](...args);
    };
  }
  return primary;
}

function setup(options = {}) {
  const time = clock();
  const lines = [];
  const primary = flakyPrimary();
  const fallback = createMemoryState({ now: time.now });
  const store = withFallback(primary, fallback, { now: time.now, openMs: OPEN_MS, log: (line) => lines.push(line), ...options });
  return { time, lines, primary, fallback, store };
}

test('the composed store is a state port, and with a healthy Redis every call goes to Redis', async () => {
  const { store, primary, fallback } = setup();
  assert.equal(isStatePort(store), true);
  assert.deepEqual(await store.incrCapped('cap:a:1', 2, 60), { ok: true, count: 1 });
  assert.equal(primary.calls, 1);
  assert.equal(fallback.size(), 0);
});

test('an error reply ("max requests limit exceeded") is answered from memory, logged once, and opens the breaker', async () => {
  const { store, primary, lines, time } = setup();
  primary.failure = new Error('ERR max requests limit exceeded');
  assert.deepEqual(await store.incrCapped('cap:a:1', 2, 60), { ok: true, count: 1 });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /max requests limit exceeded/);
  const before = primary.calls;
  await store.incrCapped('cap:a:1', 2, 60);
  await store.active('slots:x');
  assert.equal(primary.calls, before, 'a dead Redis is not asked again while the breaker is open');
  assert.equal(lines.length, 1, 'one line, not one per call');
  time.advance(OPEN_MS - 1);
  await store.active('slots:x');
  assert.equal(primary.calls, before);
});

test('a timeout opens the breaker too, and the call still gets its answer', async () => {
  const { store, primary, lines } = setup();
  primary.failure = new Error('incrCapped: timed out after 800 ms');
  assert.equal((await store.incrCapped('cap:a:1', 1, 60)).ok, true);
  assert.equal((await store.incrCapped('cap:a:1', 1, 60)).ok, false);
  assert.match(lines[0], /timed out after 800 ms/);
});

test('the caps still hold on memory while Redis is down: a cap of 2 admits 2, and the slots stay at their maximum', async () => {
  const { store, primary } = setup();
  primary.failure = new Error('ERR max requests limit exceeded');
  const limits = createCallLimits({ name: 'tts', maxConcurrent: 1, maxPerDay: 2, now: () => Date.parse('2026-12-13T05:00:00Z'), store });
  const slot = await limits.open();
  assert.ok(slot);
  assert.equal(await limits.open(), null);
  assert.equal(await limits.admit(), 'busy');
  await limits.closed(slot);
  assert.equal(await limits.admit(), null);
  assert.equal(await limits.admit(), null);
  assert.equal(await limits.admit(), 'daily_limit', 'never unlimited');
});

test('after the breaker window one call tries Redis again, the others stay on memory, and a good answer closes the breaker', async () => {
  const { store, primary, lines, time } = setup();
  primary.failure = new Error('connection closed');
  await store.active('slots:x');
  const down = primary.calls;
  primary.failure = null;
  primary.delay = 20;
  time.advance(OPEN_MS);
  await Promise.all([store.active('slots:x'), store.active('slots:x'), store.active('slots:x')]);
  assert.equal(primary.calls, down + 1, 'one probe only');
  await store.active('slots:x');
  assert.equal(primary.calls, down + 2, 'the breaker closed: Redis is used again');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /recovered/);
});

test('a probe that fails opens the breaker again, with no new line while the outage goes on', async () => {
  const { store, primary, lines, time } = setup();
  primary.failure = new Error('connection closed');
  await store.active('slots:x');
  time.advance(OPEN_MS);
  await store.active('slots:x');
  time.advance(OPEN_MS);
  await store.active('slots:x');
  assert.equal(lines.length, 1);
});

test('a ticket kept in memory during an outage can still be taken after Redis is back, and once only', async () => {
  const { store, primary, time } = setup();
  primary.failure = new Error('connection closed');
  await store.put('ticket:t1', { n: 1 }, 60_000);
  primary.failure = null;
  time.advance(OPEN_MS);
  assert.deepEqual(await store.take('ticket:t1'), { n: 1 });
  assert.equal(await store.take('ticket:t1'), null);
});

test('a slot taken in memory during an outage is released after Redis is back', async () => {
  const { store, primary, time, fallback } = setup();
  primary.failure = new Error('connection closed');
  const { token } = await store.acquire('slots:live', 1, 60_000);
  primary.failure = null;
  time.advance(OPEN_MS);
  await store.release('slots:live', token);
  assert.equal(await fallback.active('slots:live'), 0);
});

test('every method answers when Redis fails, and none of them rejects', async () => {
  const { store, primary } = setup();
  primary.failure = new Error('boom');
  await store.incrCapped('k', 1, 1);
  await store.active('k');
  const { token } = await store.acquire('k', 1, 1000);
  await store.release('k', token);
  await store.put('k', { a: 1 }, 1000);
  assert.deepEqual(await store.take('k'), { a: 1 });
  await store.setBytes('b', Buffer.from([1]), 10);
  assert.deepEqual([...(await store.getBytes('b'))], [1]);
});

test('the log line never holds the password of the Redis URL when the adapter hid it', async () => {
  const { store, primary, lines } = setup();
  primary.failure = new Error('connect ECONNREFUSED ***');
  await store.active('k');
  assert.ok(lines.every((line) => !line.includes('s3cret')));
});

test('a ticket that arrived in Redis although its put timed out is taken once: both stores are asked, and the first answer wins', async () => {
  const { store, primary, time } = setup();
  primary.failAfter = true;
  await store.put('ticket:t9', { n: 9 }, 60_000); // stored in Redis, and in memory because the put looked like a failure
  primary.failAfter = false;
  time.advance(OPEN_MS);
  assert.deepEqual(await store.take('ticket:t9'), { n: 9 });
  assert.equal(await store.take('ticket:t9'), null, 'the copy in memory went with the first take');
});

const NEXT_IST_MIDNIGHT = 66_600_000; // 1 Jan 1970 18:30 UTC, the end of the day of the test clock (1,000,000 ms)

test('a daily budget of Redis commands: when it is spent, memory answers until midnight in India, with one log line', async () => {
  const { store, primary, lines, time } = setup({ dailyCommands: 3 });
  for (let i = 0; i < 6; i += 1) await store.active('slots:x');
  assert.equal(primary.calls, 3, 'the 4th command and the later ones never reached Redis');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /budget/);
  assert.ok(!/rediss?:/.test(lines[0]), 'no URL in the line');
  assert.equal((await store.incrCapped('cap:a:1', 1, 60)).ok, true, 'memory still counts the caps');
  assert.equal((await store.incrCapped('cap:a:1', 1, 60)).ok, false);
  time.advance(NEXT_IST_MIDNIGHT - time.now() + 1);
  await store.active('slots:x');
  assert.equal(primary.calls, 4, 'the budget is new at midnight in India');
  assert.equal(lines.length, 1, 'a new day is not a new outage');
});

test('the budget counts the commands that go to Redis, and not the calls that memory answers', async () => {
  const { store, primary, lines } = setup({ dailyCommands: 2 });
  primary.failure = new Error('connection closed');
  await store.active('slots:x'); // one command, which failed
  await store.active('slots:x'); // the breaker is open: memory answers, and no command is spent
  await store.active('slots:x');
  assert.equal(primary.calls, 1);
  assert.equal(lines.some((line) => /budget/.test(line)), false, 'one command of two is spent: the budget is not spent');
});
