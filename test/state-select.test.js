// Choosing the state store from the environment, and connecting to Redis without ever blocking the server or showing the URL.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createClient, RESP_TYPES } from 'redis';
import { readRedisConfig, selectState, isPrivateHost } from '../src/adapters/server/state.js';
import { connectRedisState, redisClientOptions, redisLabel } from '../src/adapters/server/state-redis.js';
import { createMemoryState } from '../src/adapters/server/state-memory.js';

const cleanup = [];
after(() => cleanup.forEach((fn) => fn()));
const URL_WITH_SECRET = 'rediss://default:s3cret@eu-1.example.upstash.io:6379';

// A client that does not touch the network: it records its options, and connect() and ping() do what the test says.
function fakeRedis({ connect = () => Promise.resolve(), ping = async () => 'PONG', create } = {}) {
  const made = { options: null, listeners: {}, destroyed: false, zCounts: 0 };
  const client = {
    on: (event, listener) => { made.listeners[event] = listener; return client; },
    connect: () => connect(),
    ping: () => ping(),
    withTypeMapping: () => client,
    zCount: async () => { made.zCounts += 1; return 0; },
    destroy: () => { made.destroyed = true; },
  };
  return { made, load: async () => ({ RESP_TYPES: { BLOB_STRING: 36 }, createClient: (options) => { made.options = options; if (create) create(); return client; } }) };
}
const connectWith = (fake, extra = {}) => connectRedisState({ url: URL_WITH_SECRET, prefix: 'kp:', timeoutMs: 800, bytesTimeoutMs: 3000,
  maxValueBytes: 900_000, load: fake.load, ...extra });

test('the settings have defaults, and a value that is not a whole number above 0 falls back to its default', () => {
  assert.deepEqual(readRedisConfig({}), { url: '', prefix: 'kp:', timeoutMs: 800, bytesTimeoutMs: 3000, maxValueBytes: 900_000,
    dailyCommands: 15_000, fillsPerDay: 150 });
  assert.deepEqual(readRedisConfig({ REDIS_URL: URL_WITH_SECRET, REDIS_PREFIX: 'x:', REDIS_TIMEOUT_MS: '250', REDIS_BYTES_TIMEOUT_MS: '5000',
    REDIS_MAX_VALUE_BYTES: '3000000', REDIS_DAILY_COMMANDS: '9000', REDIS_FILLS_PER_DAY: '20' }),
  { url: URL_WITH_SECRET, prefix: 'x:', timeoutMs: 250, bytesTimeoutMs: 5000, maxValueBytes: 3_000_000, dailyCommands: 9000, fillsPerDay: 20 });
  const odd = readRedisConfig({ REDIS_TIMEOUT_MS: 'fast', REDIS_BYTES_TIMEOUT_MS: '-1', REDIS_MAX_VALUE_BYTES: '0', REDIS_DAILY_COMMANDS: 'lots',
    REDIS_FILLS_PER_DAY: '1.5' });
  assert.deepEqual([odd.timeoutMs, odd.bytesTimeoutMs, odd.maxValueBytes, odd.dailyCommands, odd.fillsPerDay], [800, 3000, 900_000, 15_000, 150]);
});

test('with no REDIS_URL the state is memory, nothing is imported, and the check has nothing to say', async () => {
  const memory = createMemoryState();
  const lines = [];
  const state = await selectState({ env: {}, memory, log: (line) => lines.push(line), load: () => { throw new Error('must not load'); } });
  assert.equal(state.label, 'memory');
  assert.equal(state.store, memory);
  assert.equal(state.shared, null);
  assert.equal(await state.check(), null);
  assert.deepEqual(lines, []);
});

test('with a REDIS_URL the label is host:port with no user and no password, and the store falls back to memory', async () => {
  const fake = fakeRedis();
  const memory = createMemoryState();
  const state = await selectState({ env: { REDIS_URL: URL_WITH_SECRET }, memory, log: () => {}, load: fake.load });
  assert.equal(state.label, 'Redis (eu-1.example.upstash.io:6379)');
  assert.notEqual(state.store, memory);
  assert.equal(state.shared, state.store);
  assert.equal((await state.check()).ok, true);
  assert.equal(redisLabel('redis://localhost'), 'localhost:6379');
});

test('a URL that cannot be read gives memory and a warning that does not show the value', async () => {
  const lines = [];
  const bad = 'rediss://default:s3cret@@@:::not a url';
  const state = await selectState({ env: { REDIS_URL: bad }, memory: createMemoryState(), log: (line) => lines.push(line) });
  assert.equal(state.label, 'memory');
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes('s3cret') && !lines[0].includes(bad), lines[0]);
});

test('the client options: offline queue off, a bounded connect time, a bounded reconnect, and the URL as it came', () => {
  const options = redisClientOptions(URL_WITH_SECRET);
  assert.equal(options.url, URL_WITH_SECRET);
  assert.equal(options.disableOfflineQueue, true);
  assert.ok(options.socket.connectTimeout > 0 && options.socket.connectTimeout <= 5000);
  assert.equal(typeof options.socket.reconnectStrategy, 'function');
  assert.equal(options.socket.tls, undefined, 'TLS comes from the rediss: scheme, and a mismatch would put the URL in an error');
});

test('node-redis accepts a rediss:// URL with a user and a password, and turns TLS on from the scheme (nothing connects)', () => {
  const client = createClient(redisClientOptions(URL_WITH_SECRET));
  assert.equal(client.options.socket.tls, true);
  assert.equal(client.options.socket.host, 'eu-1.example.upstash.io');
  assert.equal(client.options.username, 'default');
  assert.equal(client.options.password, 's3cret');
  assert.equal(typeof RESP_TYPES.BLOB_STRING, 'number');
});

test('the client gets an error listener, so a failure on the socket is never an unhandled error', async () => {
  const fake = fakeRedis();
  await connectWith(fake);
  assert.equal(typeof fake.made.listeners.error, 'function');
  assert.doesNotThrow(() => fake.made.listeners.error(new Error(`connect ECONNREFUSED ${URL_WITH_SECRET}`)));
});

test('connecting never blocks the caller, even when Redis never answers, and the check fails on its own timeout', async () => {
  const fake = fakeRedis({ connect: () => new Promise(() => {}) });
  const started = Date.now();
  const redis = await connectWith(fake, { checkTimeoutMs: 60 });
  assert.ok(Date.now() - started < 50, 'connect() was not awaited');
  const result = await redis.check();
  assert.equal(result.ok, false);
  assert.match(result.reason, /timed out after 60 ms/);
});

test('a check that fails gives a reason without the URL or the password', async () => {
  const fake = fakeRedis({ connect: () => Promise.reject(new Error(`connect ECONNREFUSED ${URL_WITH_SECRET} (s3cret)`)) });
  const result = await (await connectWith(fake)).check();
  assert.equal(result.ok, false);
  assert.ok(!result.reason.includes('s3cret') && !result.reason.includes('rediss://'), result.reason);
});

test('a client that cannot be made from the URL is an error with a fixed message, never the URL', async () => {
  const fake = fakeRedis({ create: () => { throw new TypeError(`bad URL ${URL_WITH_SECRET}`); } });
  await assert.rejects(connectWith(fake), (err) => {
    assert.ok(!err.message.includes('s3cret'));
    return true;
  });
});

test('a service with no reachable Redis starts at once, serves from memory, and a limit still holds', async () => {
  const lines = [];
  const state = await selectState({ env: { REDIS_URL: 'redis://127.0.0.1:6391', REDIS_TIMEOUT_MS: '200' }, memory: createMemoryState(),
    log: (line) => lines.push(line), checkTimeoutMs: 300 });
  cleanup.push(() => state.close());
  const started = Date.now();
  assert.deepEqual(await state.store.incrCapped('cap:x:2026-12-13', 1, 60), { ok: true, count: 1 });
  assert.deepEqual(await state.store.incrCapped('cap:x:2026-12-13', 1, 60), { ok: false, count: 1 });
  assert.ok(Date.now() - started < 500, `answered in ${Date.now() - started} ms`);
  const check = await state.check();
  assert.equal(check.ok, false);
  assert.ok(lines.some((line) => /Redis/.test(line)));
});

test('a host is private if it is a loopback name or address, or in a private range', () => {
  for (const host of ['localhost', '127.0.0.1', '127.9.9.9', '[::1]', '::1', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.2', '169.254.1.1', 'fd12:3456::1', '[fc00::1]']) {
    assert.equal(isPrivateHost(host), true, host);
  }
  for (const host of ['example.com', 'eu1-test.upstash.io', '8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.0.1', '11.0.0.1', '', 'redis']) {
    assert.equal(isPrivateHost(host), false, host);
  }
});

test('a plain redis:// URL is refused unless its host is private, with no URL in the warning, and rediss:// is always allowed', async () => {
  const fake = fakeRedis();
  for (const url of ['redis://default:s3cret@db.example.com:6379', 'redis://8.8.8.8', 'redis://172.32.0.1:6379']) {
    const lines = [];
    const state = await selectState({ env: { REDIS_URL: url }, memory: createMemoryState(), log: (line) => lines.push(line), load: fake.load });
    assert.equal(state.label, 'memory', url);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /rediss:\/\//);
    assert.ok(!lines[0].includes('s3cret') && !lines[0].includes('example.com') && !lines[0].includes('8.8.8.8'), lines[0]);
  }
  for (const url of ['redis://127.0.0.1:6392', 'redis://localhost', 'redis://10.1.2.3:6379', 'redis://192.168.0.9', 'rediss://default:pw@db.example.com:6379']) {
    const state = await selectState({ env: { REDIS_URL: url }, memory: createMemoryState(), log: () => {}, load: fake.load });
    assert.match(state.label, /^Redis \(/, url);
  }
});

test('the daily command budget and the fill budget reach the pieces that use them', async () => {
  const fake = fakeRedis();
  const lines = [];
  const state = await selectState({ env: { REDIS_URL: URL_WITH_SECRET, REDIS_DAILY_COMMANDS: '2', REDIS_FILLS_PER_DAY: '9' }, memory: createMemoryState(),
    log: (line) => lines.push(line), load: fake.load });
  assert.equal(state.fillsPerDay, 9);
  for (let i = 0; i < 5; i += 1) await state.store.active('slots:x');
  assert.equal(fake.made.zCounts, 2, 'Redis was asked twice, and memory answered the rest');
  assert.equal(lines.length, 1);
});
