// The live call core: the session setup, the promise gate on the buyer's own words, and the Gemini message reducer.
// The recordings in spikes/spike1/recorded/ are three real Gemini Live sessions, with the audio bytes replaced by markers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { BILLS, CONTACTS, OWNER, TODAY, buyerLine } from '../src/lines.js';
import { startCall } from '../src/flows.js';
import { LIVE_MODEL, sessionSetup, initialLiveState, onGeminiMessage, costOf } from '../src/application/live-call.js';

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

test('the session asks for audio, both transcripts and two BLOCKING tools: the promise and the WhatsApp bill', () => {
  const setup = sessionSetup(ctx(RAMESH_BILL));
  assert.equal(setup.model, LIVE_MODEL);
  assert.deepEqual(setup.config.responseModalities, ['AUDIO']);
  assert.ok(setup.config.inputAudioTranscription && setup.config.outputAudioTranscription);
  const tools = setup.config.tools[0].functionDeclarations;
  assert.deepEqual(tools.map((tool) => tool.name), ['record_promise', 'send_whatsapp_bill']);
  for (const tool of tools) assert.equal(tool.behavior, 'BLOCKING', tool.name);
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
