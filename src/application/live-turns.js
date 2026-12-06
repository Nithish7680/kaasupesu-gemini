// The live call on the buyer's phone, as one pure function: each event from the /live socket gives a new call object.
// The screen shows the opening lines that startCall made, with their English gloss, so the words Gemini says in the
// opening do not show twice. After the opening, what Gemini says and hears becomes the turns. Gemini's words come in
// pieces and become one turn when the turn ends, so the screen redraws once a turn. Only the 'promise' event of the
// server records a promise: the rules gate on the server read it in the words of the buyer.
import { startCall } from '../flows.js';
import { OUTCOME_INTENTS } from '../parse.js';
import { INTENT_LABELS } from '../lines.js';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TURN_CHARS = 1000;
const MAX_NOTE_CHARS = 60;
const MAX_REASON_CHARS = 120;
// A firm answer can be replaced only by another firm answer: 'vague' never replaces one.
const FIRM = new Set(['promised', ...OUTCOME_INTENTS.filter((intent) => intent !== 'vague')]);
const MAX_GAPS = 20;
const MAX_GAP_MS = 60_000;

const textOf = (value, max = MAX_TURN_CHARS) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const withLive = (call, patch) => ({ ...call, live: { ...call.live, ...patch } });

// ctx: { bill, contact, owner, today }. `now` is the page clock in ms; the times of the turns count from 'ready'.
export function startLiveCall(ctx, { now, callTime }) {
  const { state, replies } = startCall(ctx);
  return {
    billId: ctx.bill.id, contactId: ctx.contact.id, state, startedAt: now, callTime, turns: [], summary: null, callIndex: null,
    live: {
      openingLines: replies, ready: false, openingDone: false, saying: '', sayingAt: 0, confirming: false, closing: false,
      gaps: [], usd: null, error: null, endReason: null,
    },
  };
}

// The words KaasuPesu said so far in this turn become a turn of their own.
function flush(call, cut) {
  const text = textOf(call.live.saying);
  if (!text) return call.live.saying ? withLive(call, { saying: '' }) : call;
  const turn = { who: 'agent', text, at: call.live.sayingAt, ...(cut ? { cut: true } : {}) };
  return { ...call, turns: [...call.turns, turn], live: { ...call.live, saying: '' } };
}

function onReady(call, event, at, now) {
  if (call.live.ready) return call;
  const opening = call.live.openingLines.map((line) => ({ who: 'agent', line, at: 0 }));
  return { ...call, startedAt: now, turns: [...call.turns, ...opening], live: { ...call.live, ready: true } };
}

function onSaid(call, event, at) {
  const piece = typeof event.text === 'string' ? event.text : '';
  if (!piece || !call.live.openingDone) return call;
  const saying = `${call.live.saying}${piece}`.slice(0, MAX_TURN_CHARS);
  return withLive(call, { saying, sayingAt: call.live.saying ? call.live.sayingAt : at });
}

function onHeard(call, event, at) {
  const text = textOf(event.text);
  if (!text) return call;
  const last = call.turns.at(-1);
  const live = { ...call.live, openingDone: true };
  if (last?.who === 'buyer') {
    const merged = { ...last, text: `${last.text} ${text}`.slice(0, MAX_TURN_CHARS) };
    return { ...call, turns: [...call.turns.slice(0, -1), merged], live };
  }
  return { ...call, turns: [...call.turns, { who: 'buyer', text, at, source: 'speech' }], live };
}

// A note on the phone for each tool result, so the tool call and the gate are visible. Replay skips it.
function onTool(call, event, at) {
  const response = event.response && typeof event.response === 'object' ? event.response : {};
  const name = textOf(event.name, MAX_NOTE_CHARS) || 'tool';
  const result = textOf(response.result, MAX_NOTE_CHARS).replace(/_/g, ' ') || 'answered';
  const detail = textOf(response.say_date ?? response.intent, MAX_NOTE_CHARS);
  const text = `${name} → ${result}${detail ? ` (${detail})` : ''}`;
  const next = { ...call, turns: [...call.turns, { who: 'tool', text, at, silent: true }] };
  // The WhatsApp answer is the last question: the next turn with words is the goodbye, and then the call can close.
  return event.name === 'send_whatsapp_bill' ? withLive(next, { confirming: true }) : next;
}

// The server sends this only when the gate read a yes to the WhatsApp offer, after a recorded promise.
// The server saw the goodbye after the final answer: hang up once it has played.
const onClose = (call) => (call.live.closing ? call : withLive(call, { closing: true }));

const onBillSent = (call, event) => (event.billId === call.billId ? { ...call, state: { ...call.state, billSent: true } } : call);

// The key moment points at the words of the buyer that made the promise.
function onPromise(call, event, at) {
  if (event.billId !== call.billId || !ISO_DATE.test(String(event.date ?? ''))) return call;
  const words = call.turns.findLast((turn) => turn.who === 'buyer');
  const flushed = flush(call, false);
  const keyMoment = { label: 'Promise', at: words?.at ?? at };
  // No hang-up yet: KaasuPesu now offers the bill on WhatsApp, and the buyer answers that first.
  return { ...flushed, state: { ...call.state, outcome: 'promised', promisedDate: event.date, keyMoment }, live: { ...flushed.live, confirming: false } };
}

// The server sends this when the gate recorded an answer that is not a date. The last firm answer wins. A firm answer
// is the last thing the buyer says: the next turn with words is the goodbye. A vague one leaves the call open for a date.
function onOutcome(call, event, at) {
  const { intent } = event;
  if (event.billId !== call.billId || !OUTCOME_INTENTS.includes(intent)) return call;
  if (intent === 'vague' && FIRM.has(call.state.outcome)) return call;
  const words = call.turns.findLast((turn) => turn.who === 'buyer');
  const reason = textOf(event.reason, MAX_REASON_CHARS) || textOf(event.quote, MAX_REASON_CHARS);
  const keyMoment = { label: INTENT_LABELS[intent], at: words?.at ?? at };
  const flushed = flush(call, false);
  const next = { ...flushed, state: { ...call.state, outcome: intent, reason, keyMoment } };
  return intent === 'vague' ? next : withLive(next, { confirming: true });
}

// The buyer cut in: what KaasuPesu said so far stays, marked as cut. A cut confirmation never hangs up.
const onInterrupted = (call) => withLive(flush(call, true), { openingDone: true, confirming: false });

// After the WhatsApp answer, the first turn with words is the goodbye; when it ends without a cut-in, the call can close.
function onTurnComplete(call) {
  const closing = call.live.confirming && Boolean(textOf(call.live.saying));
  return withLive(flush(call, false), {
    openingDone: true, confirming: call.live.confirming && !closing, closing: call.live.closing || closing,
  });
}

// Gemini sends one usage report per turn, and each turn is billed on its own, so the cost of the call is their sum.
function onUsage(call, event) {
  const { usd } = event;
  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd < 0) return call;
  return withLive(call, { usd: (call.live.usd ?? 0) + usd });
}

function onLatency(call, event) {
  const { ms } = event;
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0 || ms > MAX_GAP_MS) return call;
  return withLive(call, { gaps: [...call.live.gaps, Math.round(ms)].slice(-MAX_GAPS) });
}

const onError = (call, event) => withLive(call, { error: textOf(event.message, 200) || 'The live call reported an error.' });

function onEnded(call, event) {
  const flushed = flush(call, false);
  return {
    ...flushed,
    state: { ...call.state, phase: 'ended', ended: true },
    live: { ...flushed.live, endReason: textOf(event.reason, MAX_NOTE_CHARS) || 'ended' },
  };
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

// The line under the live call while it runs.
export function liveStatus({ ready, gaps }) {
  if (!ready) return 'Connecting to Gemini Live…';
  return gaps.length ? `Gemini Live is listening · last reply ${seconds(gaps.at(-1))} after you stopped` : 'Gemini Live is listening';
}

// The line after the call. The browser measures each gap from the last loud microphone frame to the first sound of
// the reply, so it is an upper bound. The cost is Gemini's own usage report at list price, which covers part of the call.
export function liveStats({ gaps, usd }) {
  const gapText = gaps.length ? `Reply gaps: ${gaps.map(seconds).join(', ')} (upper bound).` : '';
  const costText = usd === null ? '' : `Gemini audio: $${usd.toFixed(4)} at list price (partial).`;
  return [gapText, costText].filter(Boolean).join(' ');
}

const HANDLERS = Object.freeze({
  ready: onReady, said: onSaid, heard: onHeard, tool: onTool, promise: onPromise, outcome: onOutcome, billSent: onBillSent, close: onClose,
  interrupted: onInterrupted, turnComplete: onTurnComplete, usage: onUsage, latency: onLatency, error: onError, ended: onEnded,
});

// One event in, a new call out. An event that changes nothing gives back the same call, so the page skips a redraw.
export function applyLiveEvent(call, event, now) {
  const handler = Object.hasOwn(HANDLERS, String(event?.type)) ? HANDLERS[event.type] : null;
  if (!call?.live || call.state.ended || !handler) return call;
  const at = Math.max(0, Math.round((now - call.startedAt) / 1000)) || 0;
  return handler(call, event, at, now);
}
