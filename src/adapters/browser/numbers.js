// The Numbers tab: what the chase is worth to the owner, in rupees and days. Promised and paid are shown apart, because
// a promise is not a payment. The 73 days is Recordent's figure, so the tab names it a vendor claim. Interest saved
// appears only for the yearly rate the owner types, and no rate is ever assumed.
// Two pieces of state live here, by necessity: the rate as typed, and the bills last drawn. The figure under the box
// redraws as the owner types, so the box itself is never rebuilt and keeps the cursor.
import { rupees } from '../../lines.js';
import { AVERAGE_PAYMENT_DAYS, MAX_RATE_PERCENT, roiSummary } from '../../flows.js';

const RATE_ID = 'roi-rate';
const INTEREST_ID = 'roi-interest';
const MAX_RATE_CHARS = 6;

let rateText = '';
let lastView = null;
let listening = false;

// Digits and one decimal point only, so nothing the owner types can reach the markup as markup.
export function cleanRate(text) {
  const [whole, ...fraction] = String(text ?? '').replace(/[^0-9.]/g, '').split('.');
  return (fraction.length ? `${whole}.${fraction.join('')}` : whole).slice(0, MAX_RATE_CHARS);
}

export function rememberRate(text) {
  rateText = cleanRate(text);
  return rateText;
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// While the owner types, a page update must not rebuild the box: it would lose its focus and its cursor.
export const isRateFocused = () => typeof document !== 'undefined' && document.activeElement?.id === RATE_ID;

const RATE_PROMPT = 'Type your yearly rate to see it.';
const RATE_RANGE_HINT = `Use a rate above 0 and up to ${MAX_RATE_PERCENT}.`;

export function renderInterest(summary, text) {
  const typed = cleanRate(text);
  if (summary.interestSaved === null) {
    return `<span class="roi-k">Interest saved</span><span class="meta">${typed === '' ? RATE_PROMPT : RATE_RANGE_HINT}</span>`;
  }
  return `<span class="roi-k">Interest saved</span><span class="roi-v amt">₹${rupees(summary.interestSaved)}</span>`
    + `<span class="meta">at ${Number(typed)}% a year, if every promise is kept</span>`;
}

function onRateInput(event) {
  if (event.target?.id !== RATE_ID || !lastView) return;
  const text = rememberRate(event.target.value);
  if (event.target.value !== text) event.target.value = text;
  const figure = document.getElementById(INTEREST_ID);
  if (figure) figure.innerHTML = renderInterest(roiSummary(lastView.bills, { today: lastView.today, ratePercent: text }), text);
}

function listenForRate() {
  if (listening || typeof document === 'undefined') return;
  listening = true;
  document.addEventListener('input', onRateInput);
}

const NOTE = `<p class="meta roi-note">${AVERAGE_PAYMENT_DAYS} days is Recordent's 2026 figure, a vendor claim. Interest is `
  + 'simple interest on each bill for the days saved, an estimate that holds only if every promise is kept. '
  + 'A promise is not a payment.</p>';

export function renderNumbers(bills, today) {
  lastView = { bills, today };
  listenForRate();
  const summary = roiSummary(bills, { today, ratePercent: rateText });
  if (summary.paid.count + summary.promised.count === 0) {
    return `<div class="list roi"><article class="card"><p class="empty">No promised or paid bills yet. Call a buyer from Bills, then come back.</p>${NOTE}</article></div>`;
  }
  return `<div class="list roi"><article class="card">
    <div class="roi-grid">
      <p><span class="roi-k">Promised, not yet paid</span><span class="roi-v amt">₹${rupees(summary.promised.amount)}</span><span class="meta">${plural(summary.promised.count, 'bill')}</span></p>
      <p><span class="roi-k">Paid, the buyer says</span><span class="roi-v amt">₹${rupees(summary.paid.amount)}</span><span class="meta">${plural(summary.paid.count, 'bill')}</span></p>
    </div>
    <p class="roi-line"><span class="roi-k">Days saved a bill</span><span class="roi-v">${summary.averageDaysSaved}</span><span class="meta">against ${AVERAGE_PAYMENT_DAYS} days, the average time to be paid</span></p>
    <label class="roi-rate"><span class="roi-k">Your yearly interest rate, %</span><input id="${RATE_ID}" type="text" inputmode="decimal" autocomplete="off" value="${rateText}" placeholder="for example, your loan rate"></label>
    <p class="roi-line" id="${INTEREST_ID}">${renderInterest(summary, rateText)}</p>
    ${NOTE}
  </article></div>`;
}
