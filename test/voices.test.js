// Which voice speaks a line, and what each request carries. Gemini speaks every line, the owner's and the buyer's;
// ElevenLabs is only a fallback, for someone who sets its key; the browser's own voice always speaks last.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { roleOf, ttsRequestFor, voiceEngines } from '../src/adapters/browser/voices.js';

const LINE = Object.freeze({ text: 'नमस्ते रमेश जी', lang: 'hi-IN', tone: 'warmly' });

test('Gemini comes first when it is on, ElevenLabs only after it, and neither means the browser voice alone', () => {
  assert.deepEqual(voiceEngines({ geminiTts: true, tts: false }), ['gemini']);
  assert.deepEqual(voiceEngines({ geminiTts: true, tts: true }), ['gemini', 'elevenlabs']);
  assert.deepEqual(voiceEngines({ geminiTts: false, tts: true }), ['elevenlabs']);
  assert.deepEqual(voiceEngines({ geminiTts: false, tts: false }), []);
  assert.deepEqual(voiceEngines({}), []);
});

test('the owner is the owner and everything else is the buyer phone', () => {
  assert.equal(roleOf('owner'), 'owner');
  for (const who of ['call', 'buyer', undefined, null, '']) assert.equal(roleOf(who), 'buyer', String(who));
});

test('a Gemini request names its route and the role, and keeps the line, its language and its tone', () => {
  assert.deepEqual(ttsRequestFor('gemini', LINE, 'owner'),
    { route: '/api/gemini-tts', body: { text: LINE.text, language: 'hi-IN', tone: 'warmly', role: 'owner' } });
  assert.deepEqual(ttsRequestFor('gemini', { text: 'Vanakkam', lang: 'ta-IN' }, 'call'),
    { route: '/api/gemini-tts', body: { text: 'Vanakkam', language: 'ta-IN', tone: null, role: 'buyer' } });
});

test('an ElevenLabs request is the one it always was, with no role', () => {
  assert.deepEqual(ttsRequestFor('elevenlabs', LINE, 'call'),
    { route: '/api/tts', body: { text: LINE.text, language: 'hi-IN', tone: 'warmly' } });
});
