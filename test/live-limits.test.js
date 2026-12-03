// Spend caps for live calls on a public service: calls at once and new calls a day, for everyone together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCallLimits } from '../src/adapters/server/live-limits.js';

const IST_MIDNIGHT = Date.parse('2026-12-03T18:30:00Z'); // 4 Dec, 00:00 in India
const clock = (start) => {
  const time = { now: start };
  return { now: () => time.now, set: (ms) => { time.now = ms; } };
};

test('new calls are admitted until the daily cap, which starts again at midnight in India', () => {
  const time = clock(IST_MIDNIGHT - 60_000);
  const limits = createCallLimits({ maxConcurrent: 5, maxPerDay: 2, now: time.now });
  assert.equal(limits.admit(), null);
  assert.equal(limits.admit(), null);
  assert.equal(limits.admit(), 'daily_limit');
  time.set(IST_MIDNIGHT + 1000);
  assert.equal(limits.admit(), null);
});

test('when the calls at once are at the cap, a new call is refused as busy and the day count does not move', () => {
  const limits = createCallLimits({ maxConcurrent: 1, maxPerDay: 2, now: () => IST_MIDNIGHT });
  assert.equal(limits.admit(), null);
  limits.opened();
  assert.equal(limits.hasRoom(), false);
  assert.equal(limits.admit(), 'busy');
  limits.closed();
  assert.equal(limits.hasRoom(), true);
  assert.equal(limits.admit(), null, 'the refused call did not use up the day');
  assert.equal(limits.admit(), 'daily_limit');
});

test('a close without an open never takes the count below zero', () => {
  const limits = createCallLimits({ maxConcurrent: 1, maxPerDay: 5, now: () => IST_MIDNIGHT });
  limits.closed();
  limits.opened();
  assert.equal(limits.hasRoom(), false);
});
