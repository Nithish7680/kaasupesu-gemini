// The Numbers tab's markup. Promised and paid stay apart ("promised" is never "recovered"), the 73 days is named as a
// vendor claim, and the interest shows only for a rate the owner typed: the box starts empty, with no default rate.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { roiSummary } from '../src/flows.js';
import { cleanRate, rememberRate, renderInterest, renderNumbers } from '../src/adapters/browser/numbers.js';

const TODAY = '2026-11-20';
const base = { contactId: 'x', paid: false, disputed: false, refused: false, promisedDate: null, calls: [] };
const BILLS = Object.freeze([
  Object.freeze({ ...base, id: 'paid', amount: 40000, billDate: '2026-10-12', paid: true }),
  Object.freeze({ ...base, id: 'promised', amount: 25000, billDate: '2026-10-20', promisedDate: '2026-11-30' }),
  Object.freeze({ ...base, id: 'waiting', amount: 10000, billDate: '2026-11-01' }),
]);
const RATE_BOX = /<input[^>]*id="roi-rate"[^>]*>/;

afterEach(() => rememberRate('')); // the typed rate is module state: leave it empty for the next test

test('promised and paid are shown apart, with their rupees and bill counts', () => {
  const html = renderNumbers(BILLS, TODAY);
  assert.match(html, /Promised, not yet paid[\s\S]*₹25,000[\s\S]*1 bill/);
  assert.match(html, /Paid, the buyer says[\s\S]*₹40,000[\s\S]*1 bill/);
  assert.doesNotMatch(html, /recovered/i);
});

test('the 73 days is named as Recordent\'s figure and a vendor claim, next to the days saved', () => {
  const html = renderNumbers(BILLS, TODAY);
  assert.match(html, /Days saved a bill[\s\S]*33[\s\S]*73 days/);
  assert.match(html, /Recordent/);
  assert.match(html, /vendor claim/);
});

test('without a typed rate the box is empty and the interest is not shown', () => {
  const html = renderNumbers(BILLS, TODAY);
  assert.match(html, RATE_BOX);
  assert.match(html.match(RATE_BOX)[0], /value=""/);
  assert.match(html, /Type your yearly rate/);
  assert.doesNotMatch(html, /a year/);
});

test('a typed rate fills the box and shows the interest saved at that rate', () => {
  rememberRate('12');
  const html = renderNumbers(BILLS, TODAY);
  assert.match(html.match(RATE_BOX)[0], /value="12"/);
  assert.match(html, /₹710[\s\S]*12% a year/);
  assert.doesNotMatch(html, /Type your yearly rate/);
});

test('renderInterest asks for a rate when there is none, and names the rate when there is one', () => {
  assert.match(renderInterest(roiSummary(BILLS, { today: TODAY }), ''), /Type your yearly rate/);
  assert.match(renderInterest(roiSummary(BILLS, { today: TODAY, ratePercent: '10' }), '10'), /₹592[\s\S]*10% a year/);
});

test('a rate is cleaned to digits and one decimal point, so no typed text reaches the markup', () => {
  assert.equal(cleanRate('12.5'), '12.5');
  assert.equal(cleanRate('1"><img src=x onerror=alert>2'), '12');
  assert.equal(cleanRate(null), '');
  assert.equal(cleanRate('1.2.3'), '1.23');
  assert.equal(cleanRate('1234567890'), '123456');
  rememberRate('"><b>');
  assert.match(renderNumbers(BILLS, TODAY).match(RATE_BOX)[0], /value=""/);
});

test('a rate outside 0 to 100 gets a hint of its own, not the prompt for an empty box', () => {
  for (const typed of ['150', '0', '.']) {
    rememberRate(typed);
    const html = renderNumbers(BILLS, TODAY);
    assert.match(html, /Use a rate above 0 and up to 100/, `typed ${typed}`);
    assert.doesNotMatch(html, /Type your yearly rate/, `typed ${typed}`);
    assert.doesNotMatch(html, /a year/, `typed ${typed}`);
  }
});

test('the rate is shown as a number: a trailing point and leading zeros are not repeated', () => {
  rememberRate('5.');
  assert.match(renderNumbers(BILLS, TODAY), /at 5% a year/);
  rememberRate('007');
  assert.match(renderNumbers(BILLS, TODAY), /at 7% a year/);
  rememberRate('12.50');
  assert.match(renderNumbers(BILLS, TODAY), /at 12\.5% a year/);
});

test('with no promised or paid bill the tab says so, and shows no rate box', () => {
  const html = renderNumbers([BILLS[2]], TODAY);
  assert.match(html, /No promised or paid bills yet/);
  assert.doesNotMatch(html, RATE_BOX);
  assert.match(html, /vendor claim/);
});
