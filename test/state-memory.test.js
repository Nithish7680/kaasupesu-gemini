// The memory adapter: the default state store, and the fallback of the Redis one. The contract is shared with Redis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryState } from '../src/adapters/server/state-memory.js';
import { isStatePort } from '../src/application/state-port.js';
import { defineStateContract } from '../test-support/state-contract.mjs';

defineStateContract(test, 'memory', () => createMemoryState());

const clock = (start = 0) => {
  const time = { now: start };
  return { now: () => time.now, advance: (ms) => { time.now += ms; } };
};
const bytesOf = (size, fill = 1) => Buffer.alloc(size, fill);

test('the memory store is a state port', () => {
  assert.equal(isStatePort(createMemoryState()), true);
});

test('a ticket-sized value is copied in and out, so a later change by the caller does not reach the store', async () => {
  const store = createMemoryState();
  const value = { bill: { amount: 1 } };
  await store.put('k', value, 1000);
  value.bill.amount = 2;
  assert.deepEqual(await store.take('k'), { bill: { amount: 1 } });
});

test('a value is gone one millisecond after its time, by the injected clock', async () => {
  const time = clock(1000);
  const store = createMemoryState({ now: time.now });
  await store.put('k', 1, 500);
  time.advance(500);
  assert.equal(await store.take('k'), 1, 'still there at the last millisecond');
  await store.put('k', 1, 500);
  time.advance(501);
  assert.equal(await store.take('k'), null);
});

test('the byte cache drops the oldest entry when it holds too many, and a read keeps an entry young', async () => {
  const store = createMemoryState({ maxEntries: 2 });
  await store.setBytes('a', bytesOf(10), 60);
  await store.setBytes('b', bytesOf(10), 60);
  assert.ok(await store.getBytes('a'));
  await store.setBytes('c', bytesOf(10), 60);
  assert.ok(await store.getBytes('a'), 'a was read last, so b went');
  assert.equal(await store.getBytes('b'), null);
  assert.ok(await store.getBytes('c'));
});

test('the byte cache drops old entries to stay under its byte limit, and refuses one that can never fit', async () => {
  const store = createMemoryState({ maxBytes: 100 });
  await store.setBytes('a', bytesOf(60), 60);
  await store.setBytes('b', bytesOf(60), 60);
  assert.equal(await store.getBytes('a'), null);
  assert.ok(await store.getBytes('b'));
  await store.setBytes('huge', bytesOf(101), 60);
  assert.equal(await store.getBytes('huge'), null);
  assert.ok(await store.getBytes('b'), 'the refused entry did not push b out');
});

test('writing the same key again replaces it and does not count its bytes twice', async () => {
  const store = createMemoryState({ maxBytes: 100 });
  await store.setBytes('a', bytesOf(60), 60);
  await store.setBytes('a', bytesOf(70, 2), 60);
  await store.setBytes('b', bytesOf(30), 60);
  assert.equal((await store.getBytes('a')).length, 70);
  assert.ok(await store.getBytes('b'));
});

test('bytes expire by the injected clock', async () => {
  const time = clock(0);
  const store = createMemoryState({ now: time.now });
  await store.setBytes('a', bytesOf(5), 10);
  time.advance(10_001);
  assert.equal(await store.getBytes('a'), null);
});

test('old day counters are swept, so a day of counters does not stay in memory for ever', async () => {
  const time = clock(0);
  const store = createMemoryState({ now: time.now });
  await store.incrCapped('cap:x:2026-12-12', 5, 60);
  time.advance(61_000);
  await store.incrCapped('cap:x:2026-12-13', 5, 60);
  assert.equal(store.size(), 1);
});
