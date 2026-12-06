// The live call on the buyer's phone: one pure function over the events of the /live socket. The main fixture is a
// real Gemini recording (Spike 1, run 1) replayed through the relay, so the events have the shape the browser gets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONTACTS, OWNER, TODAY } from '../src/lines.js';
import { startCall, summarizeCall } from '../src/flows.js';
import { createRelay } from '../src/adapters/server/live-relay.js';
import { billFromRequest } from '../src/adapters/server/live-tickets.js';
import { applyLiveEvent, liveStats, liveStatus, startLiveCall } from '../src/application/live-turns.js';

const RUN1 = JSON.parse(readFileSync(new URL('../spikes/spike1/recorded/agent-platform-run1.json', import.meta.url), 'utf8'));
const REQUEST = Object.freeze({ billId: 'b-ramesh', contactId: 'ramesh', amount: 40000, billDate: '2026-10-12',
  promisedDate: null, language: 'hi' });
const CTX = billFromRequest(REQUEST, { contacts: CONTACTS, owner: OWNER, today: TODAY }).ctx;
// In Spike 1 the buyer spoke first. Through the relay, Gemini always opens the call, so the fixture puts an opening
// in front: its words in two pieces, then the end of the turn.
const OPENING = [
  { serverContent: { outputTranscription: { text: 'नमस्ते रमेश जी, ' } } },
  { serverContent: { outputTranscription: { text: 'मैं KaasuPesu बोल रहा हूँ।' } } },
  { serverContent: { turnComplete: true } },
];
const START_MS = 1000; // performance.now() when the owner confirms the call
const PROMISE = Object.freeze({ type: 'promise', billId: 'b-ramesh', date: '2026-11-30' });
const REFUSAL = 'அதெல்லாம் கட்ட முடியாதுங்க';
const OUTCOME = Object.freeze({ type: 'outcome', billId: 'b-ramesh', intent: 'refused', reason: 'Says he cannot pay', quote: REFUSAL });

// What the browser receives: the relay with a fake socket and session, fed the recorded Gemini messages.
async function wireEvents(messages) {
  const sent = [];
  const socket = { send: (text) => sent.push(JSON.parse(text)), close: () => {}, on: () => {} };
  const session = { sendToolResponse() {}, sendRealtimeInput() {}, sendClientContent() {}, close() {} };
  let nextTimer = 0;
  const timers = { set: () => { nextTimer += 1; return nextTimer; }, clear: () => {} };
  let callbacks = null;
  const connect = async (setup, given) => { callbacks = given; return session; };
  createRelay({ connect, today: TODAY, timers })(socket, CTX);
  await new Promise((resolve) => setImmediate(resolve));
  messages.forEach((message) => callbacks.onmessage(message));
  return sent;
}

const newCall = () => startLiveCall(CTX, { now: START_MS, callTime: '20 Nov, 4:05 pm' });
// The events in order, one second apart, starting a second after `from`.
const play = (call, events, from = START_MS) => events
  .reduce((current, event, i) => applyLiveEvent(current, event, from + (i + 1) * 1000), call);
const opened = () => play(newCall(), [{ type: 'ready' }, { type: 'turnComplete' }]);
const spoken = (call) => call.turns.filter((turn) => !turn.line).map((turn) => [turn.who, turn.text]);

function deepFreeze(value) {
  if (value && typeof value === 'object') Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

test('a recorded call: the opening once, the words of the buyer, the tool result and a promise for 30 November', async () => {
  const events = (await wireEvents([...OPENING, ...RUN1])).filter((event) => event.type !== 'audio');
  const call = play(newCall(), [...events, { type: 'ended', reason: 'hangup' }]);
  assert.deepEqual(call.turns.filter((turn) => turn.line).map((turn) => turn.line.text),
    startCall(CTX).replies.map((line) => line.text), 'the opening shows once, as the fixed lines with their gloss');
  assert.deepEqual(spoken(call), [
    ['buyer', '30 तारीख तक कर देंगे।'],
    ['tool', 'record_promise → recorded (30 November)'],
    ['agent', 'ठीक है, मैंने आपकी बात नोट कर ली'],
    ['buyer', 'रुकिए, मेरी बात सुनिए।'],
    ['agent', 'जी, बताइए। मैं सुन रहा हूँ।'],
  ]);
  assert.equal(call.turns.find((turn) => turn.who === 'agent' && !turn.line).cut, true, 'the buyer cut in');
  const promiseWords = call.turns.find((turn) => turn.who === 'buyer');
  assert.equal(call.state.outcome, 'promised');
  assert.equal(call.state.promisedDate, '2026-11-30');
  assert.deepEqual(call.state.keyMoment, { label: 'Promise', at: promiseWords.at });
  assert.equal(call.state.ended, true);
  assert.equal(call.live.closing, false, 'a confirmation the buyer cut into does not hang up');
});

test('after a promise the call waits for the WhatsApp answer; the turn after it, ended without a cut-in, hangs up', () => {
  const offered = play(opened(), [
    { type: 'heard', text: '30 तारीख तक कर देंगे।' },
    { type: 'tool', name: 'record_promise', response: { result: 'recorded', date: '2026-11-30', say_date: '30 November' } },
    PROMISE,
    { type: 'said', text: 'तो, 30 November। क्या मैं बिल और पेमेंट लिंक WhatsApp पर भेज दूँ?' },
    { type: 'turnComplete' },
  ], START_MS + 2000);
  assert.equal(offered.live.closing, false, 'the offer is a question: the buyer answers it first');
  const sent = play(offered, [
    { type: 'heard', text: 'हाँ, भेज दो' },
    { type: 'tool', name: 'send_whatsapp_bill', response: { result: 'sent' } },
    { type: 'billSent', billId: 'b-ramesh' },
    { type: 'said', text: 'WhatsApp पर भेज दिया है। धन्यवाद।' },
  ], START_MS + 6000);
  assert.equal(sent.state.billSent, true);
  assert.equal(sent.live.closing, false, 'not while KaasuPesu still speaks');
  const done = applyLiveEvent(sent, { type: 'turnComplete' }, START_MS + 9000);
  assert.equal(done.live.closing, true);
  assert.deepEqual(spoken(done).at(-1), ['agent', 'WhatsApp पर भेज दिया है। धन्यवाद।']);
});

test('a promise after a firm answer still waits for the WhatsApp answer before hanging up', () => {
  const call = play(opened(), [
    { type: 'heard', text: 'aprom call pannunga' }, { type: 'outcome', billId: 'b-ramesh', intent: 'call_later', reason: 'Busy now', quote: 'aprom call pannunga' },
    { type: 'heard', text: 'sari, 30 tak kar denge' }, PROMISE,
    { type: 'said', text: 'तो, 30 November। क्या मैं बिल और पेमेंट लिंक WhatsApp पर भेज दूँ?' }, { type: 'turnComplete' },
  ], START_MS + 2000);
  assert.equal(call.state.outcome, 'promised');
  assert.equal(call.live.closing, false, 'the WhatsApp question is answered first');
});

test('a turn that ends with nothing said after the WhatsApp answer does not hang up, and another bill\'s event is ignored', () => {
  const call = play(opened(), [
    { type: 'heard', text: '30 tak' }, PROMISE, { type: 'heard', text: 'nahi' },
    { type: 'tool', name: 'send_whatsapp_bill', response: { result: 'not_sent' } },
    { type: 'billSent', billId: 'b-someone-else' }, { type: 'turnComplete' },
  ], START_MS + 2000);
  assert.equal(call.live.closing, false);
  assert.equal(call.live.confirming, true, 'the next turn with words is the goodbye');
  assert.ok(!call.state.billSent);
});

test('what Gemini says comes in pieces and becomes one turn when the turn ends, so the screen redraws once', () => {
  const before = opened();
  const speaking = play(before, [{ type: 'said', text: 'जी, बताइए। मैं ' }, { type: 'said', text: 'सुन रहा हूँ।' }], START_MS + 2000);
  assert.equal(speaking.turns, before.turns, 'the turns are the same list until the turn ends');
  const ended = applyLiveEvent(speaking, { type: 'turnComplete' }, START_MS + 9000);
  assert.deepEqual(spoken(ended), [['agent', 'जी, बताइए। मैं सुन रहा हूँ।']]);
});

test('the words of the buyer in pieces join into one turn', () => {
  const call = play(opened(), [{ type: 'heard', text: '30 तारीख ' }, { type: 'heard', text: 'तक कर देंगे।' }], START_MS + 2000);
  assert.deepEqual(spoken(call), [['buyer', '30 तारीख तक कर देंगे।']]);
});

test('if the buyer cuts into the opening, what KaasuPesu says next shows as a new turn', () => {
  const call = play(newCall(), [{ type: 'ready' }, { type: 'said', text: 'नमस्ते ' }, { type: 'interrupted' },
    { type: 'turnComplete' }, { type: 'heard', text: 'हाँ बोलिए' }, { type: 'said', text: 'जी, मैं KaasuPesu हूँ।' },
    { type: 'turnComplete' }]);
  assert.deepEqual(spoken(call), [['buyer', 'हाँ बोलिए'], ['agent', 'जी, मैं KaasuPesu हूँ।']]);
});

test('only a promise event for this bill with an ISO date records a promise; a tool result alone never does', () => {
  const call = play(opened(), [{ type: 'heard', text: '30 tak' }], START_MS + 2000);
  const recordedTool = { type: 'tool', name: 'record_promise', response: { result: 'recorded', date: '2026-11-30' } };
  assert.equal(applyLiveEvent(call, recordedTool, START_MS + 9000).state.outcome, null);
  assert.equal(applyLiveEvent(call, { ...PROMISE, date: '30 Nov' }, START_MS + 9000), call);
  assert.equal(applyLiveEvent(call, { ...PROMISE, billId: 'b-other' }, START_MS + 9000), call);
  assert.equal(applyLiveEvent(call, PROMISE, START_MS + 9000).state.promisedDate, '2026-11-30');
});

test('a tool result that is not recorded shows why', () => {
  const tool = { type: 'tool', name: 'record_promise', response: { result: 'not_recorded', intent: 'vague' } };
  assert.deepEqual(spoken(applyLiveEvent(opened(), tool, START_MS + 9000)), [['tool', 'record_promise → not recorded (vague)']]);
});

test('the call ends once, and nothing after that changes it', () => {
  const ended = play(opened(), [{ type: 'ended', reason: 'idle' }], START_MS + 2000);
  assert.equal(ended.state.ended, true);
  assert.equal(ended.state.phase, 'ended');
  assert.equal(ended.live.endReason, 'idle');
  for (const event of [{ type: 'heard', text: 'hello' }, PROMISE, { type: 'ended', reason: 'closed' }]) {
    assert.equal(applyLiveEvent(ended, event, START_MS + 9000), ended);
  }
});

// Gemini sends one usage report per turn, and each turn is billed on its own, so the cost of the call is their sum.
// Measured on 2 Dec: 255 output tokens for a 9.96 s opening, then 105 for a 3.94 s confirmation (about 26 a second).
test('the cost adds up the usage report of each turn, the reply gaps are kept, and bad numbers are dropped', () => {
  const call = play(opened(), [{ type: 'usage', usd: 0.000636 }, { type: 'usage', usd: null }, { type: 'usage', usd: -1 },
    { type: 'usage', usd: 0.002142 }, { type: 'latency', ms: 812.4 }, { type: 'latency', ms: -5 },
    { type: 'latency', ms: 'slow' }], START_MS + 2000);
  assert.ok(Math.abs(call.live.usd - 0.002778) < 1e-12, String(call.live.usd));
  assert.deepEqual(call.live.gaps, [812]);
});

test('an error shows on the screen, and the call goes on until it ends', () => {
  const call = applyLiveEvent(opened(), { type: 'error', message: 'Gemini Live reported an error' }, START_MS + 9000);
  assert.equal(call.live.error, 'Gemini Live reported an error');
  assert.equal(call.state.ended, false);
});

test('times count from when Gemini answers, and the opening lines appear then', () => {
  const call = newCall();
  assert.deepEqual(call.turns, [], 'nothing shows while the call connects');
  const ready = applyLiveEvent(call, { type: 'ready' }, 6000);
  assert.equal(ready.turns.length, startCall(CTX).replies.length);
  assert.ok(ready.turns.every((turn) => turn.who === 'agent' && turn.at === 0));
  assert.equal(applyLiveEvent(ready, { type: 'heard', text: 'haan' }, 13400).turns.at(-1).at, 7);
});

test('a scripted call, audio and an unknown event change nothing', () => {
  const scripted = { ...newCall(), live: null };
  assert.equal(applyLiveEvent(scripted, { type: 'heard', text: 'haan' }, START_MS), scripted);
  const call = opened();
  assert.equal(applyLiveEvent(call, { type: 'audio', data: 'AAAA' }, START_MS), call);
  assert.equal(applyLiveEvent(call, { type: 'goAway' }, START_MS), call);
  assert.equal(applyLiveEvent(call, null, START_MS), call);
});

test('the status line says when Gemini answers, and the last reply gap once there is one', () => {
  assert.equal(liveStatus(newCall().live), 'Connecting to Gemini Live…');
  assert.equal(liveStatus(opened().live), 'Gemini Live is listening');
  const measured = applyLiveEvent(opened(), { type: 'latency', ms: 1234 }, START_MS + 9000);
  assert.equal(liveStatus(measured.live), 'Gemini Live is listening · last reply 1.2 s after you stopped');
});

test('after the call, the gaps and the cost are labelled as an upper bound and a partial list price', () => {
  assert.equal(liveStats(opened().live), '');
  const call = play(opened(), [{ type: 'latency', ms: 812 }, { type: 'latency', ms: 1460 }, { type: 'usage', usd: 0.00312 }],
    START_MS + 2000);
  assert.equal(liveStats(call.live), 'Reply gaps: 0.8 s, 1.5 s (upper bound). Gemini audio: $0.0031 at list price (partial).');
});

test('the call it is given is never changed', () => {
  const call = deepFreeze(structuredClone(newCall()));
  assert.doesNotThrow(() => play(call, [{ type: 'ready' }, { type: 'said', text: 'x ' }, { type: 'interrupted' },
    { type: 'turnComplete' }, { type: 'heard', text: 'haan' }, { type: 'tool', name: 'record_promise', response: {} },
    PROMISE, OUTCOME, { type: 'said', text: 'ok' }, { type: 'turnComplete' }, { type: 'usage', usd: 0.01 },
    { type: 'latency', ms: 700 }, { type: 'error', message: 'x' }, { type: 'ended', reason: 'hangup' }]));
});

// --- Every answer of the buyer, not only a promise: the 'outcome' event of the server ----------------

test('a refused outcome sets the outcome, the reason and the key moment, and the goodbye turn closes the call', () => {
  const asked = play(opened(), [
    { type: 'heard', text: REFUSAL },
    { type: 'tool', name: 'record_outcome', response: { result: 'recorded', intent: 'refused' } },
    OUTCOME,
  ], START_MS + 2000);
  const words = asked.turns.find((turn) => turn.who === 'buyer');
  assert.equal(asked.state.outcome, 'refused');
  assert.equal(asked.state.reason, 'Says he cannot pay');
  assert.deepEqual(asked.state.keyMoment, { label: 'Refused', at: words.at });
  assert.equal(asked.live.confirming, true, 'the next turn with words is the goodbye');
  assert.equal(asked.live.closing, false, 'not before the goodbye');
  assert.deepEqual(spoken(asked).at(-1), ['tool', 'record_outcome → recorded (refused)']);
  const said = play(asked, [{ type: 'said', text: 'ठीक है, मैं बता दूँगा। धन्यवाद।' }], START_MS + 6000);
  assert.equal(said.live.closing, false, 'not while KaasuPesu still speaks');
  assert.equal(applyLiveEvent(said, { type: 'turnComplete' }, START_MS + 9000).live.closing, true);
});

test('the key moment of an outcome is the last words of the buyer, and the clock when the buyer said nothing', () => {
  const none = applyLiveEvent(opened(), OUTCOME, START_MS + 9000);
  assert.deepEqual(none.state.keyMoment, { label: 'Refused', at: 8 }, 'the call opened at 2 s, the event came at 10 s');
  const spokenTwice = play(opened(), [{ type: 'heard', text: 'ek minute' }, { type: 'said', text: 'ji' }, { type: 'turnComplete' },
    { type: 'heard', text: REFUSAL }, OUTCOME], START_MS + 2000);
  assert.equal(spokenTwice.state.keyMoment.at, spokenTwice.turns.findLast((turn) => turn.who === 'buyer').at);
});

test('every intent of the outcome list is read, with its label', () => {
  const labels = { paid: 'Says paid', refused: 'Refused', dispute: 'Dispute', call_later: 'Call later', wrong_person: 'Wrong person',
    vague: 'No date given' };
  for (const [intent, label] of Object.entries(labels)) {
    const call = applyLiveEvent(opened(), { ...OUTCOME, intent }, START_MS + 9000);
    assert.equal(call.state.outcome, intent);
    assert.equal(call.state.keyMoment.label, label, intent);
    assert.equal(call.live.confirming, intent !== 'vague', `${intent}: only a firm answer starts the goodbye`);
  }
});

test('a vague outcome never replaces a firm one, and a firm outcome replaces anything', () => {
  const promised = play(opened(), [{ type: 'heard', text: '30 tak' }, PROMISE], START_MS + 2000);
  const vague = applyLiveEvent(promised, { ...OUTCOME, intent: 'vague' }, START_MS + 9000);
  assert.equal(vague, promised, 'nothing changes, so the page does not redraw');
  assert.equal(vague.state.outcome, 'promised');
  const refused = applyLiveEvent(promised, OUTCOME, START_MS + 9000);
  assert.equal(refused.state.outcome, 'refused', 'the last firm answer wins');
  assert.equal(refused.state.reason, 'Says he cannot pay');
  const paid = applyLiveEvent(refused, { ...OUTCOME, intent: 'paid', reason: 'Paid last week' }, START_MS + 10_000);
  assert.deepEqual([paid.state.outcome, paid.state.reason], ['paid', 'Paid last week']);
  assert.equal(applyLiveEvent(paid, { ...OUTCOME, intent: 'vague' }, START_MS + 11_000), paid);
  const again = play(opened(), [{ ...OUTCOME, intent: 'vague', reason: 'No date' }, PROMISE], START_MS + 2000);
  assert.equal(again.state.outcome, 'promised', 'a promise replaces a vague answer');
  assert.equal(applyLiveEvent(applyLiveEvent(opened(), { ...OUTCOME, intent: 'vague' }, START_MS + 9000),
    { ...OUTCOME, intent: 'vague', reason: 'later' }, START_MS + 10_000).state.reason, 'later');
});

test('an outcome for another bill, or with an intent outside the list, changes nothing', () => {
  const call = play(opened(), [{ type: 'heard', text: REFUSAL }], START_MS + 2000);
  assert.equal(applyLiveEvent(call, { ...OUTCOME, billId: 'b-other' }, START_MS + 9000), call);
  for (const intent of ['promised', 'unclear', 'bogus', '', undefined, 7]) {
    assert.equal(applyLiveEvent(call, { ...OUTCOME, intent }, START_MS + 9000), call, String(intent));
  }
  assert.equal(applyLiveEvent(call, { type: 'outcome', intent: 'refused' }, START_MS + 9000), call, 'no bill id');
});

test('the reason is the model\'s reason cut to 120 characters, or the words of the buyer when the model gave none', () => {
  const call = opened();
  const long = applyLiveEvent(call, { ...OUTCOME, reason: `  ${'x'.repeat(200)}  ` }, START_MS + 9000);
  assert.equal(long.state.reason, 'x'.repeat(120));
  const fallback = applyLiveEvent(call, { ...OUTCOME, reason: '' }, START_MS + 9000);
  assert.equal(fallback.state.reason, REFUSAL);
  assert.equal(applyLiveEvent(call, { ...OUTCOME, reason: 7, quote: undefined }, START_MS + 9000).state.reason, '');
});

test('a refused call ends with a summary for the owner: the refused intent, the voice note and the key moment', () => {
  const call = play(opened(), [{ type: 'heard', text: REFUSAL }, OUTCOME, { type: 'said', text: 'धन्यवाद।' },
    { type: 'turnComplete' }, { type: 'ended', reason: 'hangup' }], START_MS + 2000);
  assert.equal(call.state.ended, true);
  const words = call.turns.find((turn) => turn.who === 'buyer');
  const summary = summarizeCall(call.state, CTX);
  assert.equal(summary.intent, 'refused');
  assert.equal(summary.detail, 'Says he cannot pay');
  assert.deepEqual(summary.keyMoment, { label: 'Refused', at: words.at });
  assert.match(summary.voiceNote.text, /pay panna maatennu .*"Says he cannot pay"/);
  assert.notEqual(summary.intent, 'unclear');
});

test('through the relay: Gemini calls record_outcome and the page gets the tool note and the outcome', async () => {
  const sent = await wireEvents([
    ...OPENING,
    { serverContent: { inputTranscription: { text: REFUSAL } } },
    { toolCall: { functionCalls: [{ id: 'o1', name: 'record_outcome',
      args: { intent: 'refused', buyer_quote: 'a paraphrase', reason: 'Says he cannot pay' } }] } },
  ]);
  assert.deepEqual(sent.filter((event) => event.type === 'outcome'), [OUTCOME]);
  const call = play(newCall(), sent.filter((event) => event.type !== 'audio'));
  assert.deepEqual(spoken(call).map(([, text]) => text), [REFUSAL, 'record_outcome → recorded (refused)']);
  assert.equal(call.state.outcome, 'refused');
});

test('the server\'s close event asks the page to hang up once the goodbye has played', () => {
  const call = play(opened(), [{ type: 'close' }], START_MS + 2000);
  assert.equal(call.live.closing, true);
  assert.equal(applyLiveEvent(call, { type: 'close' }, START_MS + 3000), call, 'a second close changes nothing');
});
