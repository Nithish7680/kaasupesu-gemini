// The Redis adapter, on a fake client that records every command. What goes over the wire is checked here (the prefix,
// one round trip for each method, the two timeouts, the size limit); the integration test runs the same contract on a
// real Redis when REDIS_TEST_URL is set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRedisState, describeError, reconnectDelay } from '../src/adapters/server/state-redis.js';
import { isStatePort } from '../src/application/state-port.js';

function fakeClient(replies = {}) {
  const sent = [];
  const record = (name) => async (...args) => {
    sent.push([name, ...args]);
    if (replies.delay) await new Promise((resolve) => setTimeout(resolve, replies.delay));
    if (replies.error) throw replies.error;
    return replies[name];
  };
  const names = ['eval', 'zCount', 'zRem', 'set', 'getDel', 'get'];
  return { sent, ...Object.fromEntries(names.map((name) => [name, record(name)])) };
}
const build = (client, bytesClient = client, extra = {}) => createRedisState({ client, bytesClient, prefix: 'kp:', timeoutMs: 800,
  bytesTimeoutMs: 3000, maxValueBytes: 900_000, now: () => 5000, newToken: () => 'tok', ...extra });

test('the Redis store is a state port', () => {
  assert.equal(isStatePort(build(fakeClient())), true);
});

test('a capped increment is one script call on the prefixed key, and its reply is read as { ok, count }', async () => {
  const client = fakeClient({ eval: [1, 3] });
  assert.deepEqual(await build(client).incrCapped('cap:tts:2026-12-13', 500, 129600), { ok: true, count: 3 });
  assert.equal(client.sent.length, 1);
  const [name, script, options] = client.sent[0];
  assert.equal(name, 'eval');
  assert.match(script, /INCR/);
  assert.deepEqual(options, { keys: ['kp:cap:tts:2026-12-13'], arguments: ['500', '129600'] });
  assert.deepEqual(await build(fakeClient({ eval: [0, 500] })).incrCapped('k', 500, 1), { ok: false, count: 500 });
});

test('a reply that is not what the script returns is an error, not a guess', async () => {
  for (const reply of [null, 'OK', [1], ['x', 'y'], [1, 1.5]]) {
    await assert.rejects(build(fakeClient({ eval: reply })).incrCapped('k', 1, 1), /unexpected reply/);
  }
});

test('slots: one script call to take one, one count to read them, one remove to give one back', async () => {
  const client = fakeClient({ eval: 1, zCount: 2, zRem: 1 });
  const store = build(client);
  assert.deepEqual(await store.acquire('slots:live', 2, 305_000), { ok: true, token: 'tok' });
  assert.deepEqual(client.sent[0][2], { keys: ['kp:slots:live'], arguments: ['5000', '2', '305000', 'tok'] });
  assert.equal(await store.active('slots:live'), 2);
  assert.deepEqual(client.sent[1], ['zCount', 'kp:slots:live', '(5000', '+inf']);
  await store.release('slots:live', 'tok');
  assert.deepEqual(client.sent[2], ['zRem', 'kp:slots:live', 'tok']);
  assert.deepEqual(await build(fakeClient({ eval: 0 })).acquire('slots:live', 1, 1000), { ok: false });
  assert.equal(client.sent.length, 3, 'one round trip for each call');
});

test('a ticket is one SET with a time to live in milliseconds, and one GETDEL to take it', async () => {
  const client = fakeClient({ getDel: JSON.stringify({ a: 1 }) });
  const store = build(client);
  await store.put('ticket:x', { a: 1 }, 60_000);
  assert.deepEqual(client.sent[0], ['set', 'kp:ticket:x', '{"a":1}', { expiration: { type: 'PX', value: 60_000 } }]);
  assert.deepEqual(await store.take('ticket:x'), { a: 1 });
  assert.deepEqual(client.sent[1], ['getDel', 'kp:ticket:x']);
  assert.equal(await build(fakeClient({ getDel: null })).take('ticket:x'), null);
  assert.equal(await build(fakeClient({ getDel: '{broken' })).take('ticket:x'), null, 'a value that is not JSON cannot be a ticket');
});

test('bytes are read with the byte client, as a Buffer, and anything else is a miss', async () => {
  const plain = fakeClient();
  const raw = fakeClient({ get: Buffer.from([0x80, 0xff]) });
  const store = build(plain, raw);
  assert.deepEqual([...(await store.getBytes('tts:a'))], [0x80, 0xff]);
  assert.deepEqual(raw.sent[0], ['get', 'kp:tts:a']);
  assert.equal(plain.sent.length, 0);
  assert.equal(await build(plain, fakeClient({ get: 'a string' })).getBytes('tts:a'), null);
  assert.equal(await build(plain, fakeClient({ get: null })).getBytes('tts:a'), null);
});

test('bytes are written as they are with a time to live in seconds, and bytes over REDIS_MAX_VALUE_BYTES send nothing', async () => {
  const client = fakeClient();
  const store = build(client, client, { maxValueBytes: 1000 });
  const small = Buffer.alloc(1000, 7);
  await store.setBytes('tts:a', small, 604800);
  assert.deepEqual(client.sent[0], ['set', 'kp:tts:a', small, { expiration: { type: 'EX', value: 604800 } }]);
  await store.setBytes('tts:b', Buffer.alloc(1001, 7), 604800);
  assert.equal(client.sent.length, 1, 'the entry that is too big stays out of Redis');
});

test('counters and tickets stop at the short timeout, and cache bytes get the long one', async () => {
  const slow = fakeClient({ delay: 120, eval: [1, 1], get: Buffer.from('RIFF') });
  const store = build(slow, slow, { timeoutMs: 40, bytesTimeoutMs: 400 });
  await assert.rejects(store.incrCapped('k', 1, 1), /timed out after 40 ms/);
  assert.ok(await store.getBytes('tts:a'), 'the same delay is fine for bytes');
  const tooSlow = build(fakeClient({ delay: 120, get: Buffer.from('x') }), undefined, { bytesTimeoutMs: 30 });
  await assert.rejects(tooSlow.getBytes('tts:a'), /timed out after 30 ms/);
});

test('a failed command throws an error without the Redis URL or its password', async () => {
  const url = 'rediss://default:s3cret@db.example.com:6379';
  const client = fakeClient({ error: Object.assign(new Error(`connect ECONNREFUSED ${url}`), { code: 'ECONNREFUSED' }) });
  const store = build(client, client, { describe: (err) => describeError(err, url) });
  await assert.rejects(store.active('k'), (err) => {
    assert.ok(!err.message.includes('s3cret'));
    assert.ok(!err.message.includes(url));
    assert.match(err.message, /ECONNREFUSED/);
    return true;
  });
});

test('describeError hides the whole URL and the password, in any place of the message, and keeps the reason', () => {
  const url = 'rediss://default:p%40ss@db.example.com:6379';
  const text = describeError(new Error(`bad ${url} and p@ss and p%40ss again`), url);
  assert.ok(!/p@ss|p%40ss|rediss:/.test(text), text);
  assert.match(text, /bad/);
  assert.equal(describeError({ code: 'ETIMEDOUT', message: 'slow' }, 'redis://h'), 'ETIMEDOUT: slow');
  assert.equal(describeError('plain', 'redis://h'), 'plain');
});

test('the reconnect delay grows by steps, stays at 3 s at most, and stops for a wrong password', () => {
  assert.equal(reconnectDelay(0), 200);
  assert.equal(reconnectDelay(4), 1000);
  assert.equal(reconnectDelay(1000), 3000);
  const wrong = new Error('WRONGPASS invalid username-password pair');
  assert.equal(reconnectDelay(0, wrong), wrong, 'the client gives up instead of asking again and again');
  assert.equal(reconnectDelay(0, new Error('ECONNRESET')), 200);
});
