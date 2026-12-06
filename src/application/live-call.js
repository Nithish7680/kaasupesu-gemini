// The live buyer call on Gemini Live, as pure functions. The relay in src/adapters/server does the input and output.
// The model hears and speaks. The code decides: a promise counts only when the rules gate reads it in the words the
// buyer said, as Gemini transcribed them. The paraphrase the model sends (buyer_quote) is never trusted.
import { startCall } from '../flows.js';
import { OUTCOME_INTENTS, classifyConfirm, classifyReply } from '../parse.js';
import { buyerLine, dayMonth, rupees } from '../lines.js';

export const LIVE_MODEL = 'gemini-3.8-live';
// USD for 1M audio tokens at list price (docs/STACK.md, "Cost"). The real cost comes from the Billing cost table.
export const PRICE_PER_MILLION = Object.freeze({ audioIn: 3.0, audioOut: 12.0 });
const LANGUAGE_NAMES = Object.freeze({ hi: 'Hindi', ta: 'Tamil', en: 'Indian English' });

// The string values match the SDK enums (Behavior.BLOCKING, Type.OBJECT), so this layer needs no SDK import.
export const RECORD_PROMISE = Object.freeze({
  name: 'record_promise',
  description: 'Record the date by which the buyer promised to pay. Call it as soon as the buyer names a date. '
    + 'Pass the exact words of the buyer. Say nothing about the promise until the result arrives.',
  behavior: 'BLOCKING',
  parameters: {
    type: 'OBJECT',
    properties: { buyer_quote: { type: 'STRING', description: 'The exact words of the buyer.' } },
    required: ['buyer_quote'],
  },
});

// After a recorded promise, KaasuPesu offers the bill on WhatsApp; the bill goes only on the buyer's own yes.
export const SEND_WHATSAPP_BILL = Object.freeze({
  name: 'send_whatsapp_bill',
  description: 'Send the bill and payment link on WhatsApp. Call it when the buyer answers the WhatsApp offer, yes or no. '
    + 'Pass the exact words of the buyer. Say nothing about the bill until the result arrives.',
  behavior: 'BLOCKING',
  parameters: RECORD_PROMISE.parameters,
});

// Every other answer about paying: paid, will not pay, a dispute, call later, not the right person, or no clear date.
export const RECORD_OUTCOME = Object.freeze({
  name: 'record_outcome',
  description: 'Record what the buyer answered about paying when it is not a date. Call it when the buyer says the bill is paid, '
    + 'will not pay, disputes the bill, wants a call later, is not the right person, or gives no clear date. '
    + 'Pass the intent, the exact words of the buyer and the reason. Say nothing about it until the result arrives.',
  behavior: 'BLOCKING',
  parameters: {
    type: 'OBJECT',
    properties: {
      intent: { type: 'STRING', enum: [...OUTCOME_INTENTS], description: 'What the buyer answered.' },
      buyer_quote: RECORD_PROMISE.parameters.properties.buyer_quote,
      reason: { type: 'STRING', description: 'Why the buyer said it, in one short English sentence.' },
    },
    required: ['intent', 'buyer_quote', 'reason'],
  },
});
const TOOL_NAMES = new Set([RECORD_PROMISE.name, SEND_WHATSAPP_BILL.name, RECORD_OUTCOME.name]);
const MAX_REASON_CHARS = 120;
const MAX_QUOTE_CHARS = 200;

const lineText = (line) => line.speak?.text ?? line.text;

// How KaasuPesu sounds, chosen by ear on 6 Dec from ten real recordings (sample 10): the buyer's Indian locale (Google's
// language codes), a local accent asked for in words, and the opening in natural words instead of read like a script.
// Affective dialog was refused for this project ("not yet supported"), so the tone comes from the instruction. Google's
// "RESPOND UNMISTAKABLY IN …" line is left out: with it, Gemini refused a buyer who asked for English (6 Dec).
const LANGUAGE_CODES = Object.freeze({ hi: 'hi-IN', ta: 'ta-IN', en: 'en-IN' });
const ACCENTS = Object.freeze({
  ta: 'Speak Tamil the way people in Tiruppur and Coimbatore speak on the phone: a natural Kongu Tamil accent, warm and relaxed, conversational, with English words where people use them. Never sound like a news reader.',
  hi: 'Speak Hindi the way a friendly office person in Delhi speaks on the phone: warm, relaxed, conversational, with English words where people use them. Never sound like a news reader.',
  en: 'Speak Indian English the way a friendly office person in Chennai speaks on the phone: warm, relaxed, conversational. Never sound like a news reader.',
});
// The demo's pinned today, so Gemini's "day after tomorrow" matches the code's (the 6 Dec call said 8 December for 22 November).
const weekdayOf = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
const styleFor = (city) => `How you sound: like a warm, friendly person from ${city} talking on the phone. Natural pace, gentle rises and falls, a smile in the voice, short pauses between ideas. Respectful and calm, never flat, never robotic, never pushy.`;

// Built only from the bill, the contact, the owner and the fixed lines: never from text that a browser sends.
function instructionFor(ctx, opening, language) {
  const name = LANGUAGE_NAMES[language] ?? LANGUAGE_NAMES.en;
  const buyer = ctx.contact.callName ?? ctx.contact.name;
  const fixed = (key) => lineText(buyerLine(key, language, {}));
  return [
    `You are KaasuPesu, a polite automated assistant. You call a buyer about one unpaid bill for ${ctx.owner.business}, ${ctx.owner.city}.`,
    `Start in ${name}, in short sentences. The buyer can mix languages. If the buyer asks for another language, or keeps answering in it, switch to that language (Hindi, Tamil or English) for the rest of the call.`,
    `Start the call by saying what these lines say, in this order, in your own natural, everyday spoken ${name}, the way a friendly person from ${ctx.owner.city} talks on the phone. Do not read them like a script. Keep every name, amount, date and legal fact exactly as written:`,
    ...opening.map((line, index) => `${index + 1}. ${lineText(line)}`),
    `Facts: the buyer is ${buyer} of ${ctx.contact.business}. The bill is ₹${rupees(ctx.bill.amount)}, dated ${dayMonth(ctx.bill.billDate)}.`,
    `Today is ${weekdayOf(ctx.today)}, ${dayMonth(ctx.today)} ${ctx.today.slice(0, 4)}. Work out "today", "tomorrow" and "the day after tomorrow" from this date.`,
    'Your goal is one date by which the buyer will pay.',
    'Call record_promise once for each answer of the buyer. Never call it again before the buyer speaks again.',
    'When the buyer names a date, call record_promise with the exact words of the buyer. Say nothing about the promise until the result arrives.',
    `If the result of record_promise is "recorded", repeat the date, then ask, word for word: ${fixed('offerBill')}`,
    'When the buyer answers that question, call send_whatsapp_bill with the exact words of the buyer. Say nothing about the bill until the result arrives.',
    `If its result is "sent", say, word for word: ${fixed('billSent')} Then thank the buyer and end the call politely.`,
    'If its result is "not_sent", thank the buyer and end the call politely.',
    'If the result of record_promise is "not_recorded", the date was not clear or not firm. Ask once more, politely, for one clear date.',
    'When the buyer answers anything about paying other than a date (already paid, will not pay, disputes the bill, call later, not the right person, or no clear date), '
      + 'call record_outcome with the intent, the exact words of the buyer and the reason. Say nothing about it until the result arrives.',
    `If the result of record_outcome is "recorded" and the intent is refused or dispute, say politely that ${ctx.owner.business} will be told, thank the buyer and end the call.`,
    `If the result of record_outcome is "recorded" and the intent is paid, thank the buyer, say that ${ctx.owner.business} will check the bank and end the call.`,
    'If the result of record_outcome is "recorded" and the intent is call_later, say that KaasuPesu will call back later, thank the buyer and end the call.',
    `If the result of record_outcome is "recorded" and the intent is wrong_person, say that ${ctx.owner.business} will find the right person, thank the buyer and end the call.`,
    'If the result of record_outcome is "recorded" and the intent is vague, ask once more, politely, for one clear date.',
    'Never threaten. Never say an amount, a date, a fee or a legal claim that is not in these instructions.',
    styleFor(ctx.owner.city),
    ACCENTS[language] ?? ACCENTS.en,
    'If the buyer starts to speak, stop and listen.',
  ].join('\n');
}

export function sessionSetup(ctx) {
  const { state, replies } = startCall(ctx);
  return {
    model: LIVE_MODEL,
    language: state.language,
    opening: replies,
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: { languageCode: LANGUAGE_CODES[state.language] ?? LANGUAGE_CODES.en },
      systemInstruction: instructionFor(ctx, replies, state.language),
      tools: [{ functionDeclarations: [RECORD_PROMISE, SEND_WHATSAPP_BILL, RECORD_OUTCOME] }],
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    },
  };
}

// --- One Gemini message in, a new state and a list of effects out ---------------------------------------

// finishing: the final answer is in (the WhatsApp answer, or a firm outcome); the next Gemini turn with audio is the goodbye.
export const initialLiveState = ({ billId }) => ({
  billId, heard: '', handled: {}, pending: null, promise: null, usage: null, finishing: false, spokeAfterFinal: false, closeSent: false,
});

const finishing = (state, on) => (on ? { ...state, finishing: true, spokeAfterFinal: false } : state);

const toolResponse = (call, response) => ({ type: 'toolResponse', id: call.id, name: call.name, response });

// The bill goes only after a recorded promise, on a yes in the buyer's own words, and only once.
function decideBill(state, call) {
  const sent = Boolean(state.promise) && classifyConfirm(state.heard) === 'yes';
  const response = { result: sent ? 'sent' : 'not_sent' };
  return {
    state: finishing({ ...state, heard: '', pending: null, handled: { ...state.handled, [call.id]: response }, billSent: state.billSent || sent }, true),
    effects: [toolResponse(call, response), ...(sent && !state.billSent ? [{ type: 'billSent', billId: state.billId }] : [])],
  };
}

const cleaned = (text, max) => (typeof text === 'string' ? text.trim().slice(0, max) : '');

// Any other answer is recorded under an intent from the list. The intent is the model's label; the quote is the words the
// buyer said, never buyer_quote. Whether the answer is firm is for the page to decide.
function decideOutcome(state, call) {
  const { intent, reason } = call.args ?? {};
  const recorded = OUTCOME_INTENTS.includes(intent);
  const response = recorded ? { result: 'recorded', intent } : { result: 'not_recorded' };
  return {
    state: finishing({ ...state, heard: '', pending: null, handled: { ...state.handled, [call.id]: response } }, recorded && intent !== 'vague'),
    effects: [toolResponse(call, response), ...(recorded ? [{ type: 'outcome', billId: state.billId, intent,
      reason: cleaned(reason, MAX_REASON_CHARS), quote: cleaned(state.heard, MAX_QUOTE_CHARS) }] : [])],
  };
}

// The gate. The words the buyer said since the last tool result decide. A known call id answers as before.
function decide(state, call, today) {
  const known = state.handled[call.id];
  if (known) return { state, effects: [toolResponse(call, known)] };
  if (call.name === SEND_WHATSAPP_BILL.name) return decideBill(state, call);
  if (call.name === RECORD_OUTCOME.name) return decideOutcome(state, call);
  // No new words since the last answer: Gemini called again on its own (the 6 Dec loop). It is told to wait, not that the
  // date was unclear, which made it ask the buyer for a "firm date" again and again.
  if (!state.heard.trim()) {
    const response = { result: 'not_recorded', reason: 'no_new_words: wait for the buyer to speak' };
    return { state: { ...state, pending: null, handled: { ...state.handled, [call.id]: response } }, effects: [toolResponse(call, response)] };
  }
  const reply = classifyReply(state.heard, today);
  const response = reply.intent === 'promised'
    ? { result: 'recorded', date: reply.date, say_date: dayMonth(reply.date) }
    : { result: 'not_recorded', intent: reply.intent };
  const recorded = response.result === 'recorded';
  return {
    state: { ...state, heard: '', pending: null, handled: { ...state.handled, [call.id]: response },
      promise: recorded ? response.date : state.promise, finishing: recorded ? false : state.finishing }, // a promise: the WhatsApp question comes first
    effects: [toolResponse(call, response), ...(recorded ? [{ type: 'promise', billId: state.billId, date: response.date }] : [])],
  };
}

// The relay calls this when a waiting tool call has waited long enough: it is decided on the words heard so far.
export function resolvePending(state, today) {
  return state.pending ? decide(state, state.pending, today) : { state, effects: [] };
}

// A tool call that arrives before the transcript of the buyer waits for it (the relay limits the wait).
function onToolCall(state, call, today) {
  if (!TOOL_NAMES.has(call.name)) return { state, effects: [toolResponse(call, { result: 'unknown_tool' })] };
  if (state.handled[call.id] || state.heard.trim()) return decide(state, call, today);
  return { state: { ...state, pending: call }, effects: [] };
}

const chain = (start, steps) => steps.reduce(({ state, effects }, step) => {
  const next = step(state);
  return { state: next.state, effects: [...effects, ...next.effects] };
}, { state: start, effects: [] });

function contentStep(state, content, today) {
  if (!content) return { state, effects: [] };
  const audio = (content.modelTurn?.parts ?? []).filter((part) => part.inlineData?.data)
    .map((part) => ({ type: 'audio', data: part.inlineData.data, mimeType: part.inlineData.mimeType }));
  const heardText = content.inputTranscription?.text ?? '';
  const saidText = content.outputTranscription?.text ?? '';
  const heardState = heardText ? { ...state, heard: `${state.heard} ${heardText}`.trim() } : state;
  const pending = heardText && heardState.pending ? decide(heardState, heardState.pending, today)
    : { state: heardState, effects: [] };
  // The end of the call is decided from Gemini's audio, not its transcript, which can come after the turn ends; a cut-in
  // does not cancel it. The page hangs up once the goodbye has played.
  const spoke = pending.state.spokeAfterFinal || (pending.state.finishing && audio.length > 0);
  const close = Boolean(content.turnComplete) && pending.state.finishing && spoke && !pending.state.closeSent;
  return {
    state: { ...pending.state, spokeAfterFinal: spoke, closeSent: pending.state.closeSent || close },
    effects: [
      ...audio,
      ...(heardText ? [{ type: 'heard', text: heardText }] : []),
      ...pending.effects,
      ...(saidText ? [{ type: 'said', text: saidText }] : []),
      ...(content.interrupted ? [{ type: 'interrupted' }] : []),
      ...(content.turnComplete ? [{ type: 'turnComplete' }] : []),
      ...(close ? [{ type: 'close' }] : []),
    ],
  };
}

const audioTokens = (details = []) => details.filter((detail) => detail.modality === 'AUDIO')
  .reduce((sum, detail) => sum + (detail.tokenCount ?? 0), 0);

export const costOf = (usage) => (audioTokens(usage?.promptTokensDetails) * PRICE_PER_MILLION.audioIn
  + audioTokens(usage?.responseTokensDetails) * PRICE_PER_MILLION.audioOut) / 1e6;

function metaStep(state, message) {
  const cancelled = message.toolCallCancellation?.ids ?? [];
  const usage = message.usageMetadata;
  return {
    state: {
      ...state,
      pending: state.pending && cancelled.includes(state.pending.id) ? null : state.pending,
      usage: usage ?? state.usage,
    },
    effects: [
      ...(cancelled.length > 0 ? [{ type: 'toolCancelled', ids: cancelled }] : []),
      ...(usage ? [{ type: 'usage', inputAudioTokens: audioTokens(usage.promptTokensDetails),
        outputAudioTokens: audioTokens(usage.responseTokensDetails), usd: costOf(usage) }] : []),
      ...(message.goAway ? [{ type: 'goAway' }] : []),
    ],
  };
}

export function onGeminiMessage(state, message, today) {
  const calls = message.toolCall?.functionCalls ?? [];
  return chain(state, [
    (current) => contentStep(current, message.serverContent, today),
    ...calls.map((call) => (current) => onToolCall(current, call, today)),
    (current) => metaStep(current, message),
  ]);
}
