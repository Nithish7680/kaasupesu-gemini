// The live call core: the session setup, the promise gate on the buyer's own words, and the Gemini message reducer.
// The recordings in spikes/spike1/recorded/ are three real Gemini Live sessions, with the audio bytes replaced by markers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { BILLS, CONTACTS, OWNER, TODAY, buyerLine } from '../src/lines.js';
import { startCall } from '../src/flows.js';
import { LIVE_MODEL, sessionSetup, initialLiveState, onGeminiMessage, resolvePending, costOf } from '../src/application/live-call.js';

const RECORDED = new URL('../spikes/spike1/recorded/', import.meta.url);
const recordings = readdirSync(RECORDED).filter((file) => file.endsWith('.json')).sort()
  .map((file) => JSON.parse(readFileSync(new URL(file, RECORDED), 'utf8')));
const contact = (id) => CONTACTS.find((c) => c.id === id);
const seedBill = (contactId) => BILLS.find((bill) => bill.contactId === contactId);
const RAMESH_BILL = Object.freeze({ id: 'b-ramesh', contactId: 'ramesh', amount: 40000, billDate: '2026-10-12',
  promisedDate: null, paid: false, disputed: false, language: null, calls: [] });
const ctx = (bill, owner = OWNER) => ({ bill, contact: contact(bill.contactId), owner, today: TODAY });

const replay = (messages) => messages.reduce(({ state, effects }, message) => {
  const step = onGeminiMessage(state, message, TODAY);
  return { state: step.state, effects: [...effects, ...step.effects] };
}, { state: initialLiveState({ billId: 'b-test' }), effects: [] });
const ofType = (effects, type) => effects.filter((effect) => effect.type === type);
const heard = (text) => ({ serverContent: { inputTranscription: { text } } });
const toolCall = (id, quote = '30 tareekh tak kar denge') => ({
  toolCall: { functionCalls: [{ id, name: 'record_promise', args: { buyer_quote: quote } }] },
});
const outcomeCall = (id, args) => ({
  toolCall: { functionCalls: [{ id, name: 'record_outcome', args: { buyer_quote: 'the model\'s paraphrase', reason: 'Says he cannot pay', ...args } }] },
});

test('the session asks for audio, both transcripts and three BLOCKING tools: the promise, the WhatsApp bill and the outcome', () => {
  const setup = sessionSetup(ctx(RAMESH_BILL));
  assert.equal(setup.model, LIVE_MODEL);
  assert.deepEqual(setup.config.responseModalities, ['AUDIO']);
  assert.ok(setup.config.inputAudioTranscription && setup.config.outputAudioTranscription);
  const tools = setup.config.tools[0].functionDeclarations;
  assert.deepEqual(tools.map((tool) => tool.name), ['record_promise', 'send_whatsapp_bill', 'record_outcome']);
  for (const tool of tools) assert.equal(tool.behavior, 'BLOCKING', tool.name);
});

test('record_outcome takes the intent from a fixed list, the exact words of the buyer and a reason', () => {
  const [, , outcome] = sessionSetup(ctx(RAMESH_BILL)).config.tools[0].functionDeclarations;
  assert.equal(outcome.parameters.type, 'OBJECT');
  assert.deepEqual(outcome.parameters.properties.intent.enum, ['paid', 'refused', 'dispute', 'call_later', 'wrong_person', 'vague']);
  for (const name of ['intent', 'buyer_quote', 'reason']) assert.equal(outcome.parameters.properties[name].type, 'STRING', name);
  assert.deepEqual(outcome.parameters.required, ['intent', 'buyer_quote', 'reason']);
});

test('the instructions send each answer that is not a date to record_outcome, and say what to do for each intent', () => {
  const text = sessionSetup(ctx(RAMESH_BILL)).config.systemInstruction;
  assert.match(text, /anything about paying other than a date.*call record_outcome with the intent, the exact words of the buyer and the reason\. Say nothing about it until the result arrives/);
  assert.match(text, /intent is refused or dispute.*Lakshmi Fabrics will be told.*thank the buyer.*end the call/);
  assert.match(text, /intent is paid.*thank the buyer.*check the bank.*end the call/);
  assert.match(text, /intent is call_later.*call back later.*thank the buyer.*end the call/);
  assert.match(text, /intent is wrong_person.*find the right person.*thank the buyer.*end the call/);
  assert.match(text, /intent is vague.*once more.*one clear date/);
});

test('each result line names its tool, so a recorded outcome never starts the WhatsApp offer', () => {
  const text = sessionSetup(ctx(RAMESH_BILL)).config.systemInstruction;
  assert.match(text, /result of record_promise is "recorded", repeat the date/);
  assert.match(text, /result of record_promise is "not_recorded"/);
  assert.doesNotMatch(text, /If the result is "/, 'no result line may leave its tool unnamed');
  assert.doesNotMatch(text, /bill is paid, thank them/, 'the old paid line is replaced by the paid intent');
});

test('after a recorded promise, the instructions offer the WhatsApp bill in the buyer\'s language, word for word', () => {
  const lineText = (line) => line.speak?.text ?? line.text;
  for (const bill of [RAMESH_BILL, seedBill('priya')]) {
    const setup = sessionSetup(ctx(bill));
    const text = setup.config.systemInstruction;
    assert.ok(text.includes(lineText(buyerLine('offerBill', setup.language, {}))), setup.language);
    assert.ok(text.includes(lineText(buyerLine('billSent', setup.language, {}))), setup.language);
    assert.match(text, /send_whatsapp_bill/);
  }
});

test('the WhatsApp bill goes only on the buyer\'s own yes, and only after a recorded promise', () => {
  const billCall = (id, quote = 'haan bhej do') => ({
    toolCall: { functionCalls: [{ id, name: 'send_whatsapp_bill', args: { buyer_quote: quote } }] },
  });
  const promised = [heard('30 tareekh tak kar denge'), toolCall('p1')];
  const yes = replay([...promised, heard('हाँ, भेज दो'), billCall('b1')]);
  assert.equal(ofType(yes.effects, 'toolResponse')[1].response.result, 'sent');
  assert.deepEqual(ofType(yes.effects, 'billSent'), [{ type: 'billSent', billId: 'b-test' }]);
  const no = replay([...promised, heard('nahi, mat bhejo'), billCall('b1')]); // the model's quote says yes; the buyer said no
  assert.equal(ofType(no.effects, 'toolResponse')[1].response.result, 'not_sent');
  assert.deepEqual(ofType(no.effects, 'billSent'), []);
  const early = replay([heard('haan bhej do'), billCall('b1')]);
  assert.equal(ofType(early.effects, 'toolResponse')[0].response.result, 'not_sent', 'no promise, no bill');
  assert.deepEqual(ofType(early.effects, 'billSent'), []);
});

test('the instructions carry the fixed opening lines and the bill facts, in the language of the buyer', () => {
  const setup = sessionSetup(ctx(seedBill('priya')));
  const text = setup.config.systemInstruction;
  assert.match(text, /Tamil/);
  assert.match(text, /25,000/);
  assert.ok(setup.opening.length >= 2);
  for (const line of setup.opening) assert.ok(text.includes(line.speak?.text ?? line.text), line.key);
});

test('the MSME line is in the instructions only when the rules say so', () => {
  const legalOf = (setup) => setup.opening.find((line) => line.key === 'legal');
  const john = sessionSetup(ctx(seedBill('john')));
  assert.ok(legalOf(john), 'John is past 45 days');
  assert.ok(john.config.systemInstruction.includes(legalOf(john).speak?.text ?? legalOf(john).text));
  assert.equal(legalOf(sessionSetup(ctx(RAMESH_BILL))), undefined, 'Ramesh is at 39 days');
  assert.equal(legalOf(sessionSetup(ctx(seedBill('john'), { ...OWNER, kind: 'trader' }))), undefined, 'a trader never');
  assert.deepEqual(sessionSetup(ctx(RAMESH_BILL)).opening.map((line) => line.key),
    startCall(ctx(RAMESH_BILL)).replies.map((line) => line.key));
});

test('each real recording ends with the promise recorded for 30 November', () => {
  assert.equal(recordings.length, 3);
  for (const messages of recordings) {
    const { effects } = replay(messages);
    const [response] = ofType(effects, 'toolResponse');
    assert.equal(response?.response.result, 'recorded');
    assert.equal(response?.response.date, '2026-11-30');
    assert.deepEqual(ofType(effects, 'promise').map((effect) => effect.date), ['2026-11-30']);
    assert.ok(ofType(effects, 'interrupted').length >= 1);
    assert.ok(ofType(effects, 'heard').some((effect) => effect.text.includes('30')));
  }
});

test('the gate decides on the words of the buyer, not on buyer_quote from the model', () => {
  const { effects } = replay([heard('30 तक नहीं हो पाएगा'), toolCall('c1', '30 tareekh tak kar denge')]);
  assert.equal(ofType(effects, 'toolResponse')[0].response.result, 'not_recorded');
  assert.deepEqual(ofType(effects, 'promise'), []);
});

test('the same tool call id never writes twice', () => {
  const { effects } = replay([heard('30 tareekh tak kar denge'), toolCall('c1'), toolCall('c1')]);
  const responses = ofType(effects, 'toolResponse');
  assert.equal(responses.length, 2);
  assert.deepEqual(responses[0].response, responses[1].response);
  assert.equal(ofType(effects, 'promise').length, 1);
});

test('a tool call that arrives before its transcript waits for it', () => {
  const early = replay([toolCall('c2')]);
  assert.deepEqual(ofType(early.effects, 'toolResponse'), []);
  const { effects } = replay([toolCall('c2'), heard('30 tareekh tak kar denge')]);
  assert.equal(ofType(effects, 'toolResponse')[0].response.result, 'recorded');
});

test('audio passes through, and usage gives a cost at list price', () => {
  const audio = { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAAA' } }] } } };
  assert.deepEqual(ofType(replay([audio]).effects, 'audio').map((effect) => effect.data), ['AAAA']);
  const usage = { promptTokensDetails: [{ modality: 'AUDIO', tokenCount: 1e6 }],
    responseTokensDetails: [{ modality: 'AUDIO', tokenCount: 1e6 }] };
  assert.equal(costOf(usage), 15);
});

const REFUSAL = 'அதெல்லாம் கட்ட முடியாதுங்க';

test('record_outcome records the intent with the words the buyer said, never the buyer_quote of the model', () => {
  const { effects, state } = replay([heard(REFUSAL), outcomeCall('o1', { intent: 'refused' })]);
  assert.deepEqual(ofType(effects, 'toolResponse')[0].response, { result: 'recorded', intent: 'refused' });
  assert.deepEqual(ofType(effects, 'outcome'),
    [{ type: 'outcome', billId: 'b-test', intent: 'refused', reason: 'Says he cannot pay', quote: REFUSAL }]);
  assert.equal(state.heard, '', 'the words are used once');
});

test('every intent in the list is recorded', () => {
  for (const intent of ['paid', 'refused', 'dispute', 'call_later', 'wrong_person', 'vague']) {
    const { effects } = replay([heard('some words'), outcomeCall('o1', { intent })]);
    assert.equal(ofType(effects, 'toolResponse')[0].response.result, 'recorded', intent);
    assert.equal(ofType(effects, 'outcome')[0].intent, intent);
  }
});

test('an intent outside the list, including promised, is not recorded and has no effect', () => {
  for (const intent of ['promised', 'unclear', 'bogus', '', undefined, 7, null]) {
    const { effects, state } = replay([heard(REFUSAL), outcomeCall('o1', { intent })]);
    assert.deepEqual(ofType(effects, 'toolResponse')[0].response, { result: 'not_recorded' }, String(intent));
    assert.deepEqual(ofType(effects, 'outcome'), [], String(intent));
    assert.equal(state.heard, '');
  }
});

test('the reason is cleaned and the quote is cut: trimmed, at most 120 and 200 characters', () => {
  const long = 'x'.repeat(300);
  const { effects } = replay([heard(`  ${long}  `), outcomeCall('o1', { intent: 'dispute', reason: `  ${long}  ` })]);
  const [outcome] = ofType(effects, 'outcome');
  assert.equal(outcome.reason, 'x'.repeat(120));
  assert.equal(outcome.quote, 'x'.repeat(200));
  const bad = replay([heard('haan'), outcomeCall('o2', { intent: 'paid', reason: { not: 'text' } })]);
  assert.equal(ofType(bad.effects, 'outcome')[0].reason, '');
  const trimmed = replay([heard('haan'), outcomeCall('o3', { intent: 'paid', reason: '  Paid last week \n' })]);
  assert.equal(ofType(trimmed.effects, 'outcome')[0].reason, 'Paid last week');
});

test('the same record_outcome call id never records twice', () => {
  const { effects } = replay([heard(REFUSAL), outcomeCall('o1', { intent: 'refused' }), outcomeCall('o1', { intent: 'refused' })]);
  const responses = ofType(effects, 'toolResponse');
  assert.equal(responses.length, 2);
  assert.deepEqual(responses[0].response, responses[1].response);
  assert.equal(ofType(effects, 'outcome').length, 1);
});

test('a record_outcome call that arrives before its transcript waits for it', () => {
  const early = replay([outcomeCall('o2', { intent: 'refused' })]);
  assert.deepEqual(ofType(early.effects, 'toolResponse'), []);
  assert.equal(early.state.pending.id, 'o2');
  const { effects } = replay([outcomeCall('o2', { intent: 'refused' }), heard(REFUSAL)]);
  assert.equal(ofType(effects, 'toolResponse')[0].response.result, 'recorded');
  assert.equal(ofType(effects, 'outcome')[0].quote, REFUSAL);
});

test('a waiting record_outcome that the relay resolves after its wait is decided on the words heard by then', () => {
  const waiting = replay([outcomeCall('o2', { intent: 'refused' })]).state;
  const { effects, state } = resolvePending(waiting, TODAY);
  assert.equal(ofType(effects, 'toolResponse')[0].response.result, 'recorded');
  assert.equal(ofType(effects, 'outcome')[0].quote, '', 'nothing was heard in time: the quote is empty');
  assert.equal(state.pending, null);
});

test('a promise still goes through record_promise only: record_outcome never records one', () => {
  const { effects } = replay([heard('30 tareekh tak kar denge'), outcomeCall('o1', { intent: 'promised' })]);
  assert.deepEqual(ofType(effects, 'promise'), []);
  assert.deepEqual(ofType(effects, 'outcome'), []);
});

// --- Ending the call: the server decides from Gemini's audio, not from the transcript -------------------------------
const AUDIO = { serverContent: { modelTurn: { parts: [{ inlineData: { data: 'AAAA', mimeType: 'audio/pcm;rate=24000' } }] } } };
const DONE = { serverContent: { turnComplete: true } };
const CUT = { serverContent: { interrupted: true } };
const answerBill = (id) => ({ toolCall: { functionCalls: [{ id, name: 'send_whatsapp_bill', args: { buyer_quote: 'haan' } }] } });
const answerOutcome = (id, intent) => ({ toolCall: { functionCalls: [{ id, name: 'record_outcome', args: { intent, buyer_quote: 'x', reason: 'r' } }] } });
const PROMISED = [heard('30 tareekh tak kar denge'), toolCall('p1'), AUDIO, DONE];

test('after the WhatsApp answer, the first Gemini turn with audio ends the call, even when its words come later', () => {
  const offered = replay(PROMISED);
  assert.deepEqual(ofType(offered.effects, 'close'), [], 'the confirmation and the WhatsApp question never end the call');
  const silent = replay([...PROMISED, heard('हाँ, भेज दो'), answerBill('b1'), DONE]);
  assert.deepEqual(ofType(silent.effects, 'close'), [], 'a turn with no audio after the answer is not the goodbye');
  const ended = replay([...PROMISED, heard('हाँ, भेज दो'), answerBill('b1'), AUDIO, DONE, AUDIO, DONE]);
  assert.deepEqual(ofType(ended.effects, 'close'), [{ type: 'close' }], 'exactly once');
  const no = replay([...PROMISED, heard('nahi'), answerBill('b1'), AUDIO, DONE]);
  assert.equal(ofType(no.effects, 'close').length, 1, 'a no to the bill ends the call too');
});

test('a cut-in after the final answer does not cancel the end: the next turn with audio ends the call', () => {
  const { effects } = replay([...PROMISED, heard('हाँ, भेज दो'), answerBill('b1'), AUDIO, CUT, heard('ok, thanks'), AUDIO, DONE]);
  assert.equal(ofType(effects, 'close').length, 1);
});

test('a firm outcome ends the call after the goodbye; a vague one keeps the call open', () => {
  const refused = replay([heard('அதெல்லாம் கட்ட முடியாதுங்க'), answerOutcome('o1', 'refused'), AUDIO, DONE]);
  assert.equal(ofType(refused.effects, 'close').length, 1);
  const vague = replay([heard('paakkalam'), answerOutcome('o2', 'vague'), AUDIO, DONE]);
  assert.deepEqual(ofType(vague.effects, 'close'), []);
  const laterPromise = replay([heard('aprom call pannunga'), answerOutcome('o3', 'call_later'), heard('sari, 30 tak'), toolCall('p9', '30 tak'), AUDIO, DONE]);
  assert.deepEqual(ofType(laterPromise.effects, 'close'), [], 'a promise after a firm answer asks the WhatsApp question first');
});

// --- A human-sounding voice: the buyer's Indian locale, a local accent and natural words (chosen by ear on 6 Dec) -------
test('the voice speaks the buyer\'s language with its Indian locale, a local accent and natural words', () => {
  const cases = [[RAMESH_BILL, 'hi-IN', /Start in Hindi/, /Delhi/], [seedBill('priya'), 'ta-IN', /Start in Tamil/, /Kongu Tamil/],
    [seedBill('john'), 'en-IN', /Start in Indian English/, /Indian English/]];
  for (const [bill, code, respond, accent] of cases) {
    const setup = sessionSetup(ctx(bill));
    const text = setup.config.systemInstruction;
    assert.equal(setup.config.speechConfig.languageCode, code, code);
    assert.match(text, respond);
    assert.match(text, accent);
    assert.match(text, /in your own natural, everyday spoken/, 'the opening in its own words, not read like a script');
    assert.match(text, /Keep every name, amount, date and legal fact exactly as written/);
    assert.doesNotMatch(text, /these lines, in this order, word for word/);
    assert.match(text, /never robotic/);
  }
});

test('Gemini knows the demo\'s today, and calls record_promise once for each answer of the buyer', () => {
  const text = sessionSetup(ctx(RAMESH_BILL)).config.systemInstruction;
  assert.match(text, /Today is Friday, 20 November 2026\./);
  assert.match(text, /Call record_promise once for each answer of the buyer/);
});

test('a record_promise with no new words from the buyer is told to wait, not that the date was unclear', () => {
  const { effects } = replay([heard('30 tareekh tak kar denge'), toolCall('p1', 'x'), heard('nahi pata'), toolCall('p2', 'x'), toolCall('p3', 'x')]);
  const responses = ofType(effects, 'toolResponse').map((effect) => effect.response);
  assert.equal(responses.length, 2, 'the third call waits for words');
  const { state } = replay([heard('30 tareekh tak kar denge'), toolCall('p1', 'x'), toolCall('p2', 'x')]);
  const waited = resolvePending(state, TODAY);
  assert.deepEqual(ofType(waited.effects, 'toolResponse')[0].response, { result: 'not_recorded', reason: 'no_new_words: wait for the buyer to speak' });
});

test('the buyer can ask for another language: Gemini switches instead of refusing (the 6 Dec Hindi call)', () => {
  const text = sessionSetup(ctx(RAMESH_BILL)).config.systemInstruction;
  assert.match(text, /If the buyer asks for another language, or keeps answering in it, switch to that language/);
  assert.doesNotMatch(text, /Speak only/);
  assert.doesNotMatch(text, /UNMISTAKABLY/);
});
