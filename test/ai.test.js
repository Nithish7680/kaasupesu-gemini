// Tests for the keyed path's request builders and response readers. No network: these are pure functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { INTENTS, findDate } from '../src/parse.js';
import { TODAY } from '../src/lines.js';
import {
  MODEL, TTS_MODEL, TTS_VOICES, buildExtractRequest, buildClassifyRequest, readJsonResult,
  validateClassification, validateExtraction, buildTtsRequest, STT_MODEL, buildSttForm, readSttResult,
  VOICE_TONES, GEMINI_TTS_MODEL, GEMINI_TTS_VOICE, GEMINI_TTS_BUYER_VOICE, GEMINI_TTS_LOCATION, buildGeminiTtsRequest, readGeminiTtsResult,
  GEMINI_STT_MODEL, GEMINI_STT_LOCATION, buildGeminiSttRequest, readGeminiSttResult,
  buildGeminiExtractRequest, readGeminiExtractResult, GEMINI_READ_MODEL,
} from '../src/ai.js';

test('Gemini reads the owner\'s note: the same fields, plus a phone number and a pay-by date kept apart from the bill date', () => {
  const request = buildGeminiExtractRequest('Nithish call pannanum', [{ name: 'Ramesh', business: 'Sharma Garments' }]);
  // Flash-Lite read both of the owner's notes right in 1.0 to 1.5 s; 3.8 Flash took 1.8 to 3.6 s and over 8 s at times (6 Dec).
  assert.equal(GEMINI_READ_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(request.model, GEMINI_READ_MODEL);
  assert.equal(request.config.thinkingConfig.thinkingBudget, 0);
  assert.equal(request.config.responseMimeType, 'application/json');
  const fields = Object.keys(request.config.responseSchema.properties);
  for (const field of ['contact_name', 'business', 'phone_digits', 'amount_rupees', 'bill_date_text', 'due_date_text', 'call_language']) {
    assert.ok(fields.includes(field), field);
  }
  // Gemini refuses a schema whose enum holds an empty string (400 on 6 Dec), so "no language" is "none".
  assert.deepEqual(request.config.responseSchema.properties.call_language.enum, ['hi', 'ta', 'en', 'none']);
  const prompt = request.contents[0].parts[0].text;
  assert.match(prompt, /Ramesh \(Sharma Garments\)/);
  assert.match(prompt, /pay-by/);
  assert.match(prompt, /Nithish call pannanum$/);
});

test('a Gemini note reading is cleaned like GPT\'s, and a phone number is kept only as 10 to 13 digits', () => {
  const answerOf = (json) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(json) }] } }] });
  const read = { contact_name: ' Nithish ', business: 'Santhanayagi Rice Mill', phone_digits: '98765 43210', amount_rupees: 1500000,
    bill_date_text: '', due_date_text: 'December 7', call_language: 'ta' };
  const x = readGeminiExtractResult(answerOf(read));
  assert.equal(x.contactName, 'Nithish');
  assert.equal(x.business, 'Santhanayagi Rice Mill');
  assert.equal(x.amount, 1500000);
  assert.equal(x.language, 'ta');
  assert.equal(x.phone, '9876543210');
  assert.equal(x.dueDateText, 'December 7');
  assert.ok(!x.billDateText);
  assert.equal(readGeminiExtractResult(answerOf({ ...read, phone_digits: '12345' })).phone, null);
  assert.equal(readGeminiExtractResult({ candidates: [{ content: { parts: [{ text: 'not json' }] } }] }), null);
});

test('Gemini listening sends the recording as it is and asks for one transcript in Roman letters, with thinking off', () => {
  const audio = Buffer.from('a recording');
  const request = buildGeminiSttRequest(audio, 'audio/webm');
  assert.equal(GEMINI_STT_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(GEMINI_STT_LOCATION, 'global');
  assert.equal(request.model, GEMINI_STT_MODEL);
  const [recording, prompt] = request.contents[0].parts;
  assert.deepEqual(recording.inlineData, { mimeType: 'audio/webm', data: audio.toString('base64') });
  assert.match(prompt.text, /Roman letters/);
  assert.match(prompt.text, /digits/);
  assert.equal(request.config.responseMimeType, 'application/json');
  assert.deepEqual(request.config.responseSchema.required, ['transcript']);
  assert.equal(request.config.thinkingConfig.thinkingBudget, 0); // 1.6 to 3.5 s a line with thinking off (6 Dec)
});

test('a Gemini transcript is used only when the answer is JSON with a string transcript', () => {
  const answerOf = (text) => ({ candidates: [{ content: { parts: [{ text }] } }] });
  assert.deepEqual(readGeminiSttResult(answerOf('{"transcript":"  Aama "}')), { transcript: 'Aama' });
  assert.deepEqual(readGeminiSttResult(answerOf('{"transcript":""}')), { transcript: '' });
  assert.equal(readGeminiSttResult(answerOf('Aama')), null);
  assert.equal(readGeminiSttResult(answerOf('{"transcript":5}')), null);
  assert.equal(readGeminiSttResult({ candidates: [] }), null);
  assert.equal(readGeminiSttResult(answerOf(JSON.stringify({ transcript: 'x'.repeat(5000) }))).transcript.length, 600);
});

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

test('the Gemini TTS request names the model and voice, asks for audio, and sends the tone as a style', () => {
  const request = buildGeminiTtsRequest('வணக்கம்', { tone: 'warmly' });
  assert.equal(GEMINI_TTS_MODEL, 'gemini-3.8-flash-lite-tts');
  assert.equal(GEMINI_TTS_LOCATION, 'global'); // the 3.8 TTS models run in global, us and eu only, not in asia-south1
  assert.equal(request.model, GEMINI_TTS_MODEL);
  assert.deepEqual(request.config.responseModalities, ['AUDIO']);
  assert.equal(request.config.speechConfig.voiceConfig.voice, GEMINI_TTS_VOICE);
  assert.deepEqual(request.contents, [{ role: 'user', parts: [{ text: 'வணக்கம்', speechMetadata: { style: 'warm and friendly' } }] }]);
});

test('the buyer phone speaks with its own Gemini voice, the owner keeps hers, and an unknown role is refused', () => {
  const voiceOf = (request) => request.config.speechConfig.voiceConfig.voice;
  assert.equal(voiceOf(buildGeminiTtsRequest('hello')), GEMINI_TTS_VOICE); // no role: the owner's voice, as before
  assert.equal(voiceOf(buildGeminiTtsRequest('hello', { role: 'owner' })), GEMINI_TTS_VOICE);
  assert.equal(voiceOf(buildGeminiTtsRequest('hello', { role: 'buyer' })), GEMINI_TTS_BUYER_VOICE);
  assert.notEqual(GEMINI_TTS_BUYER_VOICE, GEMINI_TTS_VOICE); // two phones, two voices
  for (const role of ['judge', '', null, 7, '__proto__']) assert.throws(() => buildGeminiTtsRequest('hello', { role }), /voice role/, String(role));
});

test('every tone the lines use has a Gemini style, and a line with no tone sends none', () => {
  for (const tone of VOICE_TONES) {
    const style = buildGeminiTtsRequest('hello', { tone }).contents[0].parts[0].speechMetadata?.style;
    assert.equal(typeof style, 'string', tone);
  }
  assert.equal(buildGeminiTtsRequest('hello').contents[0].parts[0].speechMetadata, undefined);
  assert.throws(() => buildGeminiTtsRequest('hello', { tone: 'shouting' })); // only the tones the lines use
});

test('a Gemini TTS answer is used only when it holds a WAV file', () => {
  const wav = Buffer.from('RIFF\0\0\0\0WAVEfmt ').toString('base64');
  const answer = (parts) => ({ candidates: [{ content: { parts } }] });
  assert.deepEqual(readGeminiTtsResult(answer([{ inlineData: { data: wav, mimeType: 'audio/wav' } }])), { audio: wav, mime: 'audio/wav' });
  assert.equal(readGeminiTtsResult(answer([{ text: 'I cannot say that' }])), null);
  assert.equal(readGeminiTtsResult(answer([{ inlineData: { data: Buffer.from('not a wav file').toString('base64') } }])), null);
  assert.equal(readGeminiTtsResult({ candidates: [] }), null);
  assert.equal(readGeminiTtsResult(null), null);
});
