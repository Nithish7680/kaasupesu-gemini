// The Numbers tab's arithmetic: what the chase is worth in rupees and days. Fixed bills give fixed figures.
// "Promised" is never "recovered": only a bill the buyer says is paid, or a promise still ahead of today, counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { AVERAGE_PAYMENT_DAYS, roiSummary } from '../src/flows.js';

const TODAY = '2026-11-20';
const base = { contactId: 'x', paid: false, disputed: false, refused: false, promisedDate: null, calls: [] };
const bill = (fields) => Object.freeze({ ...base, ...fields });

// 39 days to pay (saves 34 of 73), 41 days to the promise (saves 32), then four bills that count for nothing.
const PAID = bill({ id: 'paid', amount: 40000, billDate: '2026-10-12', paid: true });
const PROMISED = bill({ id: 'promised', amount: 25000, billDate: '2026-10-20', promisedDate: '2026-11-30' });
const MISSED = bill({ id: 'missed', amount: 18000, billDate: '2026-09-15', promisedDate: '2026-11-15' });
const WAITING = bill({ id: 'waiting', amount: 10000, billDate: '2026-11-01' });
const DISPUTED = bill({ id: 'disputed', amount: 7000, billDate: '2026-10-01', promisedDate: '2026-11-30', disputed: true });
const REFUSED = bill({ id: 'refused', amount: 9000, billDate: '2026-10-01', promisedDate: '2026-11-30', refused: true });
const BILLS = Object.freeze([PAID, PROMISED, MISSED, WAITING, DISPUTED, REFUSED]);

test('the benchmark is the 73-day average', () => {
  assert.equal(AVERAGE_PAYMENT_DAYS, 73);
});

test('fixed bills at a typed rate of 12% give a fixed figure', () => {
  const summary = roiSummary(BILLS, { today: TODAY, ratePercent: 12 });
  assert.deepEqual(summary.paid, { count: 1, amount: 40000 });
  assert.deepEqual(summary.promised, { count: 1, amount: 25000 });
  assert.equal(summary.averageDaysSaved, 33); // (34 + 32) / 2
  // 40000 x 12% x 34 / 365 = 447.12, 25000 x 12% x 32 / 365 = 263.01, together 710.14
  assert.equal(summary.interestSaved, 710);
});

test('a rate typed as text works, and a different rate gives a different figure', () => {
  assert.equal(roiSummary(BILLS, { today: TODAY, ratePercent: '10' }).interestSaved, 592); // 372.60 + 219.18
  assert.equal(roiSummary(BILLS, { today: TODAY, ratePercent: '12.5' }).interestSaved, 740); // 12.5% is 739.73
});

test('no rate is ever assumed: without a valid rate the interest is null, not zero', () => {
  const INVALID = [undefined, null, '', ' ', 'abc', 0, '0', -5, '-5', 100.5, '101', Number.NaN, Infinity];
  for (const ratePercent of INVALID) {
    assert.equal(roiSummary(BILLS, { today: TODAY, ratePercent }).interestSaved, null, `rate ${String(ratePercent)}`);
  }
  assert.equal(roiSummary(BILLS, { today: TODAY }).interestSaved, null);
  assert.equal(roiSummary(BILLS).interestSaved, null);
});

test('a rate of exactly 100 is valid, and the figure follows from it', () => {
  // 40000 x 100% x 34 / 365 = 3726.03, 25000 x 100% x 32 / 365 = 2191.78, together 5917.81
  assert.equal(roiSummary(BILLS, { today: TODAY, ratePercent: 100 }).interestSaved, 5918);
  assert.equal(roiSummary(BILLS, { today: TODAY, ratePercent: '100' }).interestSaved, 5918);
});

test('the days and the rupees do not need a rate', () => {
  const summary = roiSummary(BILLS, { today: TODAY });
  assert.equal(summary.averageDaysSaved, 33);
  assert.equal(summary.paid.amount + summary.promised.amount, 65000);
});

test('a missed, waiting, disputed or refused bill counts for nothing', () => {
  const summary = roiSummary([MISSED, WAITING, DISPUTED, REFUSED], { today: TODAY, ratePercent: 12 });
  assert.deepEqual(summary.paid, { count: 0, amount: 0 });
  assert.deepEqual(summary.promised, { count: 0, amount: 0 });
  assert.equal(summary.averageDaysSaved, 0);
  assert.equal(summary.interestSaved, 0);
});

test('a promise slower than the 73-day average saves no days, never negative ones', () => {
  const slow = bill({ id: 'slow', amount: 50000, billDate: '2026-08-01', promisedDate: '2026-11-30' }); // 121 days
  const summary = roiSummary([slow], { today: TODAY, ratePercent: 12 });
  assert.deepEqual(summary.promised, { count: 1, amount: 50000 });
  assert.equal(summary.averageDaysSaved, 0);
  assert.equal(summary.interestSaved, 0);
});

test('a promise due today still counts, and a promise one day late does not', () => {
  const dueToday = bill({ id: 'due', amount: 1000, billDate: '2026-11-10', promisedDate: TODAY });
  const lateByOne = bill({ id: 'late', amount: 1000, billDate: '2026-11-10', promisedDate: '2026-11-19' });
  assert.equal(roiSummary([dueToday], { today: TODAY }).promised.count, 1);
  assert.equal(roiSummary([lateByOne], { today: TODAY }).promised.count, 0);
});

test('no bills gives zeros, and frozen bills are left alone', () => {
  const empty = roiSummary([], { today: TODAY, ratePercent: 12 });
  assert.deepEqual(empty, { paid: { count: 0, amount: 0 }, promised: { count: 0, amount: 0 }, averageDaysSaved: 0, interestSaved: 0 });
  assert.ok(Object.isFrozen(BILLS) && Object.isFrozen(PAID));
  roiSummary(BILLS, { today: TODAY, ratePercent: 12 }); // a mutation of a frozen bill would throw
});
