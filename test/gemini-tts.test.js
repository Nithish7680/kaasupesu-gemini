// The Gemini TTS adapter, with a fake SDK. Like the Live adapter, it signs in on the Agent Platform with the login of
// the machine (no key). It keeps one client for every line and puts a timeout on each request, so one slow line cannot
// hold the speech queue; it never changes the request it is given.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { geminiSpeak } from '../src/adapters/server/gemini-tts.js';

function fakeSdk(seen) {
  class GoogleGenAI {
    constructor(options) {
      seen.options = options;
      seen.clients = (seen.clients ?? 0) + 1;
    }

    get models() {
      return {
        generateContent: async (request) => {
          seen.request = request;
          return { answered: true };
        },
      };
    }
  }
  return async () => ({ GoogleGenAI });
}

const REQUEST = Object.freeze({
  model: 'gemini-3.8-flash-lite-tts',
  contents: Object.freeze([{ role: 'user', parts: [{ text: 'vanakkam' }] }]),
  config: Object.freeze({ responseModalities: Object.freeze(['AUDIO']) }),
});

test('the adapter signs in to the Agent Platform once, for every line', async () => {
  const seen = {};
  const speak = geminiSpeak({ project: 'p', location: 'global', timeoutMs: 15000, load: fakeSdk(seen) });
  assert.deepEqual(await speak(REQUEST), { answered: true });
  await speak(REQUEST);
  assert.deepEqual(seen.options, { vertexai: true, project: 'p', location: 'global' });
  assert.equal(seen.clients, 1);
});

test('every request carries a timeout, and the request it was given stays as it was', async () => {
  const seen = {};
  const speak = geminiSpeak({ project: 'p', location: 'global', timeoutMs: 15000, load: fakeSdk(seen) });
  await speak(REQUEST);
  assert.equal(seen.request.config.httpOptions.timeout, 15000);
  assert.deepEqual(seen.request.config.responseModalities, ['AUDIO']);
  assert.equal(seen.request.model, 'gemini-3.8-flash-lite-tts');
  assert.equal(REQUEST.config.httpOptions, undefined);
});

test('a request may ask for a longer timeout (the warm-up at start); otherwise the client\'s own applies', async () => {
  const seen = {};
  const speak = geminiSpeak({ project: 'p', location: 'global', timeoutMs: 10000, load: fakeSdk(seen) });
  await speak({ ...REQUEST, config: { ...REQUEST.config, httpOptions: { timeout: 30000 } } });
  assert.equal(seen.request.config.httpOptions.timeout, 30000);
  await speak(REQUEST);
  assert.equal(seen.request.config.httpOptions.timeout, 10000);
});

// The SDK tries a call 5 times by default, each try with its own timeout and a wait between tries. A stuck Tamil line
// then took 97 s on the live service (13 Dec). Two tries bound the worst case to about two timeouts.
test('a request is tried twice at most, not the five times that the SDK does by default', async () => {
  const seen = {};
  const speak = geminiSpeak({ project: 'p', location: 'global', timeoutMs: 10000, load: fakeSdk(seen) });
  await speak(REQUEST);
  assert.deepEqual(seen.request.config.httpOptions.retryOptions, { attempts: 2 });
  assert.equal(REQUEST.config.httpOptions, undefined);
});

test('the number of tries can be set when the adapter is made', async () => {
  const seen = {};
  const speak = geminiSpeak({ project: 'p', location: 'global', timeoutMs: 10000, attempts: 1, load: fakeSdk(seen) });
  await speak(REQUEST);
  assert.deepEqual(seen.request.config.httpOptions.retryOptions, { attempts: 1 });
});
