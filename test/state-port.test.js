// The state port: its method list, the day that turns at midnight in India, and the key names both adapters share.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STATE_METHODS, isStatePort, dayOf, capKey, slotsKey, ticketKey, DAY_KEY_TTL_S } from '../src/application/state-port.js';

test('the port lists the eight methods, and a store that lacks one is not a port', () => {
  assert.deepEqual([...STATE_METHODS].sort(), ['acquire', 'active', 'getBytes', 'incrCapped', 'put', 'release', 'setBytes', 'take']);
  const full = Object.fromEntries(STATE_METHODS.map((name) => [name, () => {}]));
  assert.equal(isStatePort(full), true);
  assert.equal(isStatePort({ ...full, take: undefined }), false);
  assert.equal(isStatePort(null), false);
});

test('the day turns at midnight in India, which is 18:30 UTC', () => {
  assert.equal(dayOf(Date.parse('2026-12-03T18:29:59Z')), '2026-12-03');
  assert.equal(dayOf(Date.parse('2026-12-03T18:30:00Z')), '2026-12-04');
});

test('the keys carry the name of the limit and the day, and a day key lives for 36 hours', () => {
  assert.equal(capKey('tts', Date.parse('2026-12-13T00:00:00Z')), 'cap:tts:2026-12-13');
  assert.equal(slotsKey('live'), 'slots:live');
  assert.equal(ticketKey('ab12'), 'ticket:ab12');
  assert.equal(DAY_KEY_TTL_S, 36 * 3600);
});
