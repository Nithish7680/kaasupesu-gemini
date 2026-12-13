// The Redis adapter on a real Redis. Skipped unless REDIS_TEST_URL is set, so `npm test` needs no Redis. Run it with:
//   docker run --rm -d --name kp-redis-test -p 6392:6379 redis:7-alpine
//   REDIS_TEST_URL=redis://127.0.0.1:6392 node --test test/state-redis.integration.test.js
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createClient, RESP_TYPES } from 'redis';
import { createRedisState, redisClientOptions } from '../src/adapters/server/state-redis.js';
import { createCallLimits } from '../src/adapters/server/live-limits.js';
import { createTicketStore } from '../src/adapters/server/live-tickets.js';
import { dayOf } from '../src/application/state-port.js';
import { defineStateContract } from '../test-support/state-contract.mjs';

const REDIS = process.env.REDIS_TEST_URL;
const skip = !REDIS && 'REDIS_TEST_URL is not set';
const guarded = (name, fn) => test(name, { skip }, fn);
const clients = [];
after(() => clients.forEach((client) => client.destroy()));

async function connect() {
  const client = createClient(redisClientOptions(REDIS));
  client.on('error', () => {});
  clients.push(client);
  await client.connect();
  return client;
}
async function makeStore(space, overrides = {}) {
  const client = await connect();
  return createRedisState({ client, bytesClient: client.withTypeMapping({ [RESP_TYPES.BLOB_STRING]: Buffer }), prefix: `kptest:${space}:`,
    timeoutMs: 2000, bytesTimeoutMs: 5000, maxValueBytes: 900_000, ...overrides });
}

defineStateContract(guarded, 'redis', makeStore, { shared: true });

guarded('redis: two clients at once never pass a cap together', async () => {
  const space = randomBytes(4).toString('hex');
  const [a, b] = await Promise.all([makeStore(space), makeStore(space)]);
  const results = await Promise.all(Array.from({ length: 60 }, (_, i) => (i % 2 ? a : b).incrCapped('cap:two:2026-12-13', 7, 60)));
  assert.equal(results.filter((r) => r.ok).length, 7);
});

guarded('redis: a day counter is named by the day in India, and it expires in 36 hours at most', async () => {
  const space = randomBytes(4).toString('hex');
  const store = await makeStore(space);
  const limits = createCallLimits({ name: 'tts', maxConcurrent: Infinity, maxPerDay: 5, now: Date.now, store });
  assert.equal(await limits.admit(), null);
  const raw = await connect();
  const keys = await raw.keys(`kptest:${space}:*`);
  assert.deepEqual(keys, [`kptest:${space}:cap:tts:${dayOf(Date.now())}`]);
  const ttl = await raw.ttl(keys[0]);
  assert.ok(ttl > 36 * 3600 - 60 && ttl <= 36 * 3600, `ttl ${ttl}`);
});

guarded('redis: the daily cap starts again at midnight in India, and the calls at once are counted across clients', async () => {
  const space = randomBytes(4).toString('hex');
  const time = { now: Date.parse('2026-12-03T18:29:00Z') };
  const make = async () => createCallLimits({ name: 'live', maxConcurrent: 1, maxPerDay: 2, now: () => time.now, store: await makeStore(space) });
  const [one, two] = await Promise.all([make(), make()]);
  assert.equal(await one.admit(), null);
  assert.equal(await two.admit(), null);
  assert.equal(await one.admit(), 'daily_limit');
  time.now = Date.parse('2026-12-03T18:31:00Z');
  assert.equal(await two.admit(), null, 'a new day, a new counter');
  const slot = await one.open();
  assert.ok(slot);
  assert.equal(await two.open(), null, 'the other server sees the slot');
  assert.equal(await two.admit(), 'busy');
  await one.closed(slot);
  assert.ok(await two.open());
});

guarded('redis: a ticket made on one client is redeemed once on another, with a real context', async () => {
  const space = randomBytes(4).toString('hex');
  const maker = createTicketStore({ store: await makeStore(space), randomId: () => randomBytes(16).toString('hex') });
  const redeemer = createTicketStore({ store: await makeStore(space), randomId: () => 'unused' });
  const ctx = { bill: { id: 'b-1', amount: 40000, calls: [] }, contact: { id: 'ramesh', name: 'Ramesh' }, owner: { name: 'Nithish' }, today: '2026-11-20' };
  const id = await maker.issue(ctx);
  assert.deepEqual(await redeemer.redeem(id), ctx);
  assert.equal(await maker.redeem(id), null);
});

guarded('redis: an entry over the size limit never reaches Redis, one at the limit does, and a 1.2 MB entry fits when allowed', async () => {
  const space = randomBytes(4).toString('hex');
  const store = await makeStore(space, { maxValueBytes: 900_000 });
  await store.setBytes('tts:over', Buffer.alloc(900_001, 1), 60);
  await store.setBytes('tts:edge', Buffer.alloc(900_000, 2), 60);
  assert.equal(await store.getBytes('tts:over'), null);
  assert.equal((await store.getBytes('tts:edge')).length, 900_000);
  const big = await makeStore(space, { maxValueBytes: 3_000_000 });
  await big.setBytes('tts:big', Buffer.alloc(1_200_000, 3), 60);
  assert.equal((await big.getBytes('tts:big')).length, 1_200_000);
});
