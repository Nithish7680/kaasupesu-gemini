// Tests for the keyed path's request builders and response readers. No network: these are pure functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { INTENTS, findDate } from '../src/parse.js';
import { TODAY } from '../src/lines.js';
import {
  MODEL, TTS_MODEL, TTS_VOICES, buildExtractRequest, buildClassifyRequest, readJsonResult,
  validateClassification, validateExtraction, buildTtsRequest, STT_MODEL, buildSttForm, readSttResult,
} from '../src/ai.js';

const answer = (json, extra = {}) => ({
  choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(json), refusal: null }, ...extra }],
});

test('the classification request asks GPT for one of the seven intents as strict JSON, with no reasoning', () => {
  const body = buildClassifyRequest('30 tareekh tak kar denge', 'By what date can you clear it?');
  assert.equal(body.model, MODEL);
  assert.equal(MODEL, 'gpt-6-luna');
  assert.equal(body.reasoning_effort, 'none');
  assert.equal(body.response_format.type, 'json_schema');
  assert.equal(body.response_format.json_schema.strict, true);
  const { schema } = body.response_format.json_schema;
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.properties.intent.enum, INTENTS);
  assert.equal(body.messages[0].role, 'developer');
  assert.match(body.messages[1].content, /30 tareekh tak kar denge/);
});

test('the extraction request lists the known contacts and asks for names and dates in English letters', () => {
  const body = buildExtractRequest('Ramesh-ku call pannu', [{ name: 'Ramesh', business: 'Sharma Garments' }]);
  assert.match(body.messages[1].content, /Ramesh \(Sharma Garments\)/);
  assert.match(body.messages[0].content, /English letters/);
  assert.equal(body.response_format.json_schema.schema.additionalProperties, false);
});

test('every date example in the prompts is one the code can resolve', () => {
  const prompts = [buildExtractRequest('x', []), buildClassifyRequest('x', '')].map((body) => body.messages[0].content);
  const examples = prompts.flatMap((p) => [...p.matchAll(/for example "([^"]+)" or "([^"]+)"/g)].flatMap((m) => [m[1], m[2]]));
  assert.equal(examples.length, 4);
  for (const example of examples) {
    assert.ok(findDate(example, TODAY, 'past') || findDate(example, TODAY, 'future'), example);
  }
});

test('reads the JSON answer from the first choice', () => {
  const result = readJsonResult(
    answer({ intent: 'promised', date_text: '30th', reason: '', tone: 'calm' }),
    validateClassification,
  );
  assert.deepEqual(result, { intent: 'promised', dateText: '30th', reason: '', tone: 'calm' });
});

test('a refusal, a cut-off answer and bad JSON all fall back to the rules', () => {
  const ok = { intent: 'paid', date_text: '', reason: '', tone: 'calm' };
  const refused = answer(ok, { message: { role: 'assistant', content: null, refusal: 'I cannot help with that.' } });
  assert.equal(readJsonResult(refused, validateClassification), null);
  assert.equal(readJsonResult(answer(ok, { finish_reason: 'length' }), validateClassification), null);
  assert.equal(readJsonResult({ choices: [{ finish_reason: 'stop', message: { content: '{oops' } }] }, validateClassification), null);
  assert.equal(readJsonResult({ choices: [] }, validateClassification), null);
  assert.equal(readJsonResult(null, validateClassification), null);
});

test('labels outside the seven intents are rejected, and tone defaults to calm', () => {
  assert.equal(validateClassification({ intent: 'refund', date_text: '', reason: '', tone: 'calm' }), null);
  assert.equal(validateClassification({ intent: 'vague', date_text: '', reason: '', tone: 'furious' }).tone, 'calm');
});

test('an extraction is cleaned before the code uses it', () => {
  assert.deepEqual(
    validateExtraction({ contact_name: ' Ramesh ', business: 'Sharma Garments', amount_rupees: 40000, bill_date_text: 'October 12', call_language: 'hi' }),
    { contactName: 'Ramesh', business: 'Sharma Garments', amount: 40000, billDateText: 'October 12', language: 'hi' },
  );
  const odd = validateExtraction({ contact_name: '', business: '', amount_rupees: -5, bill_date_text: '', call_language: 'fr' });
  assert.equal(odd.amount, null);
  assert.equal(odd.language, null);
  assert.equal(validateExtraction('nope'), null);
});

test('the ElevenLabs request speaks each line with the voice for its language, as MP3, in the tone the line asks for', () => {
  const hindi = buildTtsRequest('नमस्ते', 'hi-IN', { tone: 'warmly' });
  assert.equal(TTS_MODEL, 'eleven_v4'); // ElevenLabs' most emotive model; it takes audio tags, at v3's price
  // The tone goes in as an audio tag; "Natural" stability keeps the voice expressive without drifting.
  assert.deepEqual(hindi.body, { text: '[warmly] नमस्ते', model_id: TTS_MODEL, voice_settings: { stability: 0.5 } });
  assert.equal(hindi.url, `https://api.elevenlabs.io/v1/text-to-speech/${TTS_VOICES['hi-IN']}?output_format=mp3_44100_128`);
  assert.equal(buildTtsRequest('नमस्ते', 'hi-IN').body.text, 'नमस्ते'); // no tone, no tag
  assert.equal(TTS_VOICES['hi-IN'], 'kiaJRdXJzloFWi6AtFBf'); // Tarini, a calm and assertive recovery-call voice
  assert.equal(TTS_VOICES['ta-IN'], 'mGboHvCVOXWYeFL8KTR0'); // Yazhini, a warm voice for human-like calling agents
  assert.equal(TTS_VOICES['en-IN'], 'Nda4CxqYPMJ65wadFnhJ'); // Harini, Indian English
  assert.ok(buildTtsRequest('வணக்கம்', 'ta-IN', { format: 'pcm_16000' }).url.endsWith('output_format=pcm_16000'));
  assert.throws(() => buildTtsRequest('hello', 'fr-FR'));
  assert.throws(() => buildTtsRequest('hello', 'en-IN', { tone: 'shouting' })); // only the tones the lines use
});

test('the ElevenLabs speech-to-text form carries the recording, the Scribe model and digits for numbers', async () => {
  const form = buildSttForm(new Uint8Array([1, 2, 3]), 'audio/webm;codecs=opus');
  assert.equal(STT_MODEL, 'scribe_v3');
  assert.equal(form.get('model_id'), 'scribe_v3');
  assert.equal(form.get('numbers_format'), 'digits'); // "30 tareekh" must reach the rules as a number
  const file = form.get('file');
  assert.equal(file.type, 'audio/webm;codecs=opus');
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [1, 2, 3]);
});

test('ElevenLabs transcripts are read defensively', () => {
  assert.deepEqual(readSttResult({ text: ' 30 tareekh ', language_code: 'hin' }), { transcript: '30 tareekh', language: 'hin' });
  assert.deepEqual(readSttResult({ text: '' }), { transcript: '', language: null }); // silence is an answer, not an error
  assert.equal(readSttResult({ transcripts: [{ text: 'x' }] }), null); // the multichannel shape is never asked for
  assert.equal(readSttResult({ detail: { status: 'invalid_api_key' } }), null);
  assert.equal(readSttResult(null), null);
});
