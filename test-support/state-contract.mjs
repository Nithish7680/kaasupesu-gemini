// The contract that every state store must meet: the memory adapter always, the Redis adapter when REDIS_TEST_URL is set.
// It sits outside test/ because a .js file under test/ runs as a test. `makeStore(space)` returns a fresh store; two
// stores made with the same space share their state if the adapter is shared (Redis), and are apart if not (memory).
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function defineStateContract(test, label, makeStore, { shared = false } = {}) {
  const space = () => randomBytes(6).toString('hex');

  test(`${label}: a capped counter admits up to the cap, then refuses without counting the refusals`, async () => {
    const store = await makeStore(space());
    const seen = [];
    for (let i = 0; i < 4; i += 1) seen.push(await store.incrCapped('cap:a:2026-12-13', 3, 60));
    assert.deepEqual(seen, [{ ok: true, count: 1 }, { ok: true, count: 2 }, { ok: true, count: 3 }, { ok: false, count: 3 }]);
  });

  test(`${label}: a cap of 0 refuses at once`, async () => {
    assert.deepEqual(await (await makeStore(space())).incrCapped('cap:zero:2026-12-13', 0, 60), { ok: false, count: 0 });
  });

  test(`${label}: 50 concurrent increments never pass the cap`, async () => {
    const store = await makeStore(space());
    const results = await Promise.all(Array.from({ length: 50 }, () => store.incrCapped('cap:race:2026-12-13', 10, 60)));
    assert.equal(results.filter((r) => r.ok).length, 10);
    assert.equal(Math.max(...results.map((r) => r.count)), 10);
  });

  test(`${label}: a counter starts again when its time to live is over`, async () => {
    const store = await makeStore(space());
    assert.equal((await store.incrCapped('cap:ttl:2026-12-13', 1, 1)).ok, true);
    assert.equal((await store.incrCapped('cap:ttl:2026-12-13', 1, 1)).ok, false);
    await sleep(1200);
    assert.equal((await store.incrCapped('cap:ttl:2026-12-13', 1, 1)).ok, true);
  });

  test(`${label}: slots are refused at the maximum, counted, and free again after a release`, async () => {
    const store = await makeStore(space());
    const first = await store.acquire('slots:x', 2, 60_000);
    const second = await store.acquire('slots:x', 2, 60_000);
    assert.equal(first.ok && second.ok, true);
    assert.notEqual(first.token, second.token);
    assert.equal((await store.acquire('slots:x', 2, 60_000)).ok, false);
    assert.equal(await store.active('slots:x'), 2);
    await store.release('slots:x', first.token);
    assert.equal(await store.active('slots:x'), 1);
    assert.equal((await store.acquire('slots:x', 2, 60_000)).ok, true);
  });

  test(`${label}: the slot of a crashed holder expires, and releasing an unknown token does nothing`, async () => {
    const store = await makeStore(space());
    assert.equal((await store.acquire('slots:y', 1, 150)).ok, true);
    assert.equal((await store.acquire('slots:y', 1, 150)).ok, false);
    await store.release('slots:y', 'nobody');
    assert.equal(await store.active('slots:y'), 1);
    await sleep(300);
    assert.equal(await store.active('slots:y'), 0);
    assert.equal((await store.acquire('slots:y', 1, 150)).ok, true);
  });

  test(`${label}: a value can be taken once, and only once, even by two takers at the same time`, async () => {
    const sharedSpace = space();
    const store = await makeStore(sharedSpace);
    const value = { bill: { id: 'b-1', amount: 40000 }, names: ['Ramesh', 'रमेश', 'ரமேஷ்'], note: null };
    await store.put('ticket:one', value, 60_000);
    assert.deepEqual(await store.take('ticket:one'), value);
    assert.equal(await store.take('ticket:one'), null);
    const mine = await makeStore(sharedSpace);
    const other = shared ? await makeStore(sharedSpace) : mine;
    await mine.put('ticket:race', value, 60_000);
    const takes = await Promise.all([mine.take('ticket:race'), other.take('ticket:race')]);
    assert.equal(takes.filter((taken) => taken !== null).length, 1);
  });

  test(`${label}: a value that is not taken in time is gone, and an unknown key gives null`, async () => {
    const store = await makeStore(space());
    await store.put('ticket:short', { a: 1 }, 150);
    await sleep(300);
    assert.equal(await store.take('ticket:short'), null);
    assert.equal(await store.take('ticket:never'), null);
  });

  test(`${label}: bytes come back exactly, including every byte value, for a 300 KB WAV-sized block`, async () => {
    const store = await makeStore(space());
    const bytes = Buffer.concat([Buffer.from('RIFF....WAVE', 'latin1'), randomBytes(300 * 1024), Buffer.from([0x80, 0xff, 0x00, 0xfe])]);
    await store.setBytes('tts:abc', bytes, 60);
    const back = await store.getBytes('tts:abc');
    assert.ok(Buffer.isBuffer(back));
    assert.equal(back.length, bytes.length);
    assert.ok(back.equals(bytes));
    assert.equal(await store.getBytes('tts:missing'), null);
  });

  test(`${label}: bytes are gone after their time to live`, async () => {
    const store = await makeStore(space());
    await store.setBytes('tts:short', Buffer.from([1, 2, 3]), 1);
    assert.ok(await store.getBytes('tts:short'));
    await sleep(1200);
    assert.equal(await store.getBytes('tts:short'), null);
  });
}
