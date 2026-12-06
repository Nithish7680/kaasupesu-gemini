// The live buyer call on Gemini Live, as pure functions. The relay in src/adapters/server does the input and output.
// The model hears and speaks. The code decides: a promise counts only when the rules gate reads it in the words the
// buyer said, as Gemini transcribed them. The paraphrase the model sends (buyer_quote) is never trusted.
import { startCall } from '../flows.js';
import { classifyConfirm, classifyReply } from '../parse.js';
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
const TOOL_NAMES = new Set([RECORD_PROMISE.name, SEND_WHATSAPP_BILL.name]);

const lineText = (line) => line.speak?.text ?? line.text;

// Built only from the bill, the contact, the owner and the fixed lines: never from text that a browser sends.
function instructionFor(ctx, opening, language) {
  const name = LANGUAGE_NAMES[language] ?? LANGUAGE_NAMES.en;
  const buyer = ctx.contact.callName ?? ctx.contact.name;
  const fixed = (key) => lineText(buyerLine(key, language, {}));
  return [
    `You are KaasuPesu, a polite automated assistant. You call a buyer about one unpaid bill for ${ctx.owner.business}, ${ctx.owner.city}.`,
    `Speak only ${name}, in short sentences. The buyer can mix languages. Answer in ${name}.`,
    'Start the call by saying these lines, in this order, word for word:',
    ...opening.map((line, index) => `${index + 1}. ${lineText(line)}`),
    `Facts: the buyer is ${buyer} of ${ctx.contact.business}. The bill is ₹${rupees(ctx.bill.amount)}, dated ${dayMonth(ctx.bill.billDate)}.`,
    'Your goal is one date by which the buyer will pay.',
    'When the buyer names a date, call record_promise with the exact words of the buyer. Say nothing about the promise until the result arrives.',
    `If the result is "recorded", repeat the date, then ask, word for word: ${fixed('offerBill')}`,
    'When the buyer answers that question, call send_whatsapp_bill with the exact words of the buyer. Say nothing about the bill until the result arrives.',
    `If its result is "sent", say, word for word: ${fixed('billSent')} Then thank the buyer and end the call politely.`,
    'If its result is "not_sent", thank the buyer and end the call politely.',
    'If the result is "not_recorded", the date was not clear or not firm. Ask once more, politely, for one clear date.',
    'If the buyer says the bill is paid, thank them and say that the owner will check.',
    'Never threaten. Never say an amount, a date, a fee or a legal claim that is not in these instructions.',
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
      systemInstruction: instructionFor(ctx, replies, state.language),
      tools: [{ functionDeclarations: [RECORD_PROMISE, SEND_WHATSAPP_BILL] }],
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    },
  };
}

// --- One Gemini message in, a new state and a list of effects out ---------------------------------------

export const initialLiveState = ({ billId }) => ({ billId, heard: '', handled: {}, pending: null, promise: null, usage: null });

const toolResponse = (call, response) => ({ type: 'toolResponse', id: call.id, name: call.name, response });

// The bill goes only after a recorded promise, on a yes in the buyer's own words, and only once.
function decideBill(state, call) {
  const sent = Boolean(state.promise) && classifyConfirm(state.heard) === 'yes';
  const response = { result: sent ? 'sent' : 'not_sent' };
  return {
    state: { ...state, heard: '', pending: null, handled: { ...state.handled, [call.id]: response }, billSent: state.billSent || sent },
    effects: [toolResponse(call, response), ...(sent && !state.billSent ? [{ type: 'billSent', billId: state.billId }] : [])],
  };
}

// The gate. The words the buyer said since the last tool result decide. A known call id answers as before.
function decide(state, call, today) {
  const known = state.handled[call.id];
  if (known) return { state, effects: [toolResponse(call, known)] };
  if (call.name === SEND_WHATSAPP_BILL.name) return decideBill(state, call);
  const reply = classifyReply(state.heard, today);
  const response = reply.intent === 'promised'
    ? { result: 'recorded', date: reply.date, say_date: dayMonth(reply.date) }
    : { result: 'not_recorded', intent: reply.intent };
  const recorded = response.result === 'recorded';
  return {
    state: { ...state, heard: '', pending: null, handled: { ...state.handled, [call.id]: response },
      promise: recorded ? response.date : state.promise },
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
  return {
    state: pending.state,
    effects: [
      ...audio,
      ...(heardText ? [{ type: 'heard', text: heardText }] : []),
      ...pending.effects,
      ...(saidText ? [{ type: 'said', text: saidText }] : []),
      ...(content.interrupted ? [{ type: 'interrupted' }] : []),
      ...(content.turnComplete ? [{ type: 'turnComplete' }] : []),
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
