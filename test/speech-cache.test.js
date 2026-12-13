// The Gemini TTS cache: two tiers (this process, then the shared store), one Gemini call for identical requests that run
// together, and only a valid WAV under 3 MB is kept. Every store here is a fake that counts what it is asked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSpeechCache, speechDigest, MAX_ENTRY_BYTES, CACHE_TTL_S, SPEECH_CACHE_VERSION } from '../src/adapters/server/speech-cache.js';
import { createMemoryState } from '../src/adapters/server/state-memory.js';
import { buildGeminiTtsRequest } from '../src/ai.js';

// A WAV of the shape Gemini sends: a 44 byte header (24 kHz, 16 bit, mono) and `payload` bytes of sound. Its length is 44 + payload.
const wavOf = (payload = 8192, fill = 0x80, { riffSize = 36 + payload, dataSize = payload } = {}) => {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(riffSize, 4);
  header.write('WAVEfmt ', 8, 'latin1');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'latin1');
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, Buffer.alloc(payload, fill)]);
};
const resultOf = (bytes) => ({ audio: bytes.toString('base64'), mime: 'audio/wav' });
const request = (text = 'Vanakkam', options = {}) => buildGeminiTtsRequest(text, options);
const nothing = () => {};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A store that counts calls and can be slowed or broken.
function countingStore(inner = createMemoryState()) {
  const calls = { getBytes: 0, setBytes: 0 };
  return {
    calls,
    gate: null,
    async getBytes(key) { calls.getBytes += 1; return inner.getBytes(key); },
    async setBytes(key, bytes, ttl) { calls.setBytes += 1; if (this.gate) await this.gate; return inner.setBytes(key, bytes, ttl); },
  };
}
const producer = (bytes = wavOf()) => {
  const state = { calls: 0 };
  state.produce = async () => { state.calls += 1; await wait(5); return resultOf(bytes); };
  return state;
};

test('the first request asks Gemini, and the same request after it is answered from memory with no Gemini call', async () => {
  const cache = createSpeechCache({ local: createMemoryState(), log: nothing });
  const gemini = producer();
  const first = await cache.speak(request(), gemini.produce);
  const second = await cache.speak(request(), gemini.produce);
  assert.equal(first.source, 'miss');
  assert.equal(second.source, 'memory');
  assert.deepEqual(second.result, first.result);
  assert.equal(gemini.calls, 1);
});

test('the key is the model, the voice, the style and the text: a change in any of them is a new line', async () => {
  const cache = createSpeechCache({ local: createMemoryState(), log: nothing });
  const gemini = producer();
  for (const asked of [request('A'), request('A', { tone: 'warmly' }), request('A', { role: 'buyer' }), request('B')]) {
    assert.equal((await cache.speak(asked, gemini.produce)).source, 'miss');
  }
  assert.equal(gemini.calls, 4);
  assert.equal((await cache.speak(request('A', { tone: 'warmly' }), gemini.produce)).source, 'memory');
  assert.notEqual(speechDigest(request('A')), speechDigest(request('A', { role: 'buyer' })));
  assert.equal(speechDigest(request('A')), speechDigest(request('A')));
  assert.match(speechDigest(request('A')), /^[0-9a-f]{64}$/);
});

test('identical requests that run together share one Gemini call, because the first is registered before anything awaits', async () => {
  const cache = createSpeechCache({ local: createMemoryState(), log: nothing });
  const gemini = producer();
  const both = await Promise.all([cache.speak(request(), gemini.produce), cache.speak(request(), gemini.produce), cache.speak(request(), gemini.produce)]);
  assert.equal(gemini.calls, 1);
  assert.deepEqual(both.map((answer) => answer.source).sort(), ['joined', 'joined', 'miss']);
  assert.ok(both.every((answer) => answer.result.audio === both[0].result.audio));
});

test('when the shared Gemini call fails, every waiting request fails, and the next request tries again', async () => {
  const cache = createSpeechCache({ local: createMemoryState(), log: nothing });
  let calls = 0;
  const failing = async () => { calls += 1; await wait(5); throw new Error('gemini down'); };
  const results = await Promise.allSettled([cache.speak(request(), failing), cache.speak(request(), failing)]);
  assert.deepEqual(results.map((r) => r.status), ['rejected', 'rejected']);
  assert.equal(calls, 1);
  const retry = producer();
  assert.equal((await cache.speak(request(), retry.produce)).source, 'miss');
});

test('an answer that is not a WAV is returned but never kept', async () => {
  const cache = createSpeechCache({ local: createMemoryState(), log: nothing });
  const junk = producer(Buffer.from('not a wav file at all'));
  await cache.speak(request(), junk.produce);
  await cache.speak(request(), junk.produce);
  assert.equal(junk.calls, 2);
});

test('an answer over 1 MB is returned but kept in neither tier, and one of exactly 1 MB is kept', async () => {
  const local = countingStore();
  const shared = countingStore();
  const cache = createSpeechCache({ local, shared, log: nothing });
  const big = producer(wavOf(MAX_ENTRY_BYTES - 43)); // 1 MB and one byte
  await cache.speak(request(), big.produce);
  await cache.settled();
  assert.equal(local.calls.setBytes + shared.calls.setBytes, 0);
  const edge = producer(wavOf(MAX_ENTRY_BYTES - 44)); // exactly 1 MB
  await cache.speak(request('edge'), edge.produce);
  assert.equal(local.calls.setBytes, 1, 'exactly 1 MB is allowed');
});

test('a line only the shared store has is served from it with no Gemini call, and the next one costs no shared read', async () => {
  const shared = countingStore();
  const local = createMemoryState();
  const key = speechDigest(request());
  await shared.setBytes(`tts:${key}`, wavOf(), CACHE_TTL_S);
  shared.calls.setBytes = 0;
  const cache = createSpeechCache({ local, shared, log: nothing });
  const gemini = producer();
  const first = await cache.speak(request(), gemini.produce);
  const second = await cache.speak(request(), gemini.produce);
  assert.equal(first.source, 'shared');
  assert.equal(second.source, 'memory');
  assert.equal(gemini.calls, 0);
  assert.equal(shared.calls.getBytes, 1, 'the second hit came from this process');
});

test('an entry in the shared store that is not a WAV is logged and ignored, and a fresh answer replaces it', async () => {
  const shared = countingStore();
  await shared.setBytes(`tts:${speechDigest(request())}`, Buffer.from('<html>oops</html>'), CACHE_TTL_S);
  const lines = [];
  const cache = createSpeechCache({ local: createMemoryState(), shared, log: (line) => lines.push(line) });
  const gemini = producer();
  assert.equal((await cache.speak(request(), gemini.produce)).source, 'miss');
  await cache.settled();
  assert.equal(lines.length, 1);
  assert.match(lines[0], /not a WAV/);
  const again = createSpeechCache({ local: createMemoryState(), shared, log: nothing });
  assert.equal((await again.speak(request(), gemini.produce)).source, 'shared');
});

test('a miss answers as soon as Gemini does, and the write to the shared store goes on in the background', async () => {
  const shared = countingStore();
  let release;
  shared.gate = new Promise((resolve) => { release = resolve; });
  const cache = createSpeechCache({ local: createMemoryState(), shared, log: nothing });
  const started = Date.now();
  const answer = await cache.speak(request(), producer().produce);
  assert.equal(answer.source, 'miss');
  assert.ok(Date.now() - started < 1000, 'the browser did not wait for the shared write');
  assert.equal(await shared.getBytes(`tts:${speechDigest(request())}`), null, 'the write has not finished');
  release();
  await cache.settled();
  assert.ok(await shared.getBytes(`tts:${speechDigest(request())}`));
});

test('a shared write that fails is logged once and never reaches the caller', async () => {
  const lines = [];
  const shared = { getBytes: async () => null, setBytes: async () => { throw new Error('limit exceeded'); } };
  const cache = createSpeechCache({ local: createMemoryState(), shared, log: (line) => lines.push(line) });
  const answer = await cache.speak(request(), producer().produce);
  await cache.settled();
  assert.equal(answer.source, 'miss');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /limit exceeded/);
});

test('the cache works on this process alone when there is no shared store', async () => {
  const cache = createSpeechCache({ local: createMemoryState(), shared: null, log: nothing });
  const gemini = producer();
  await cache.speak(request(), gemini.produce);
  assert.equal((await cache.speak(request(), gemini.produce)).source, 'memory');
});

test('the limits of this cache: lines live for 1 day, and an entry is at most 1 MB', () => {
  assert.equal(CACHE_TTL_S, 24 * 60 * 60);
  assert.equal(MAX_ENTRY_BYTES, 1024 * 1024);
});

test('both tiers are written with the 1 day time to live', async () => {
  const ttls = [];
  const spy = (inner) => ({ getBytes: (key) => inner.getBytes(key), setBytes: (key, bytes, ttl) => { ttls.push(ttl); return inner.setBytes(key, bytes, ttl); } });
  const cache = createSpeechCache({ local: spy(createMemoryState()), shared: spy(createMemoryState()), log: nothing });
  await cache.speak(request(), producer().produce);
  await cache.settled();
  assert.deepEqual(ttls, [86400, 86400]);
});

test('the key holds a version, so a change in how requests are made cannot serve old audio', () => {
  assert.equal(typeof SPEECH_CACHE_VERSION, 'number');
  assert.notEqual(speechDigest(request('A')), speechDigest(request('A'), SPEECH_CACHE_VERSION + 1));
});

test('audio that is not a sane WAV is returned, but written to neither tier', async () => {
  const sizeWrong = wavOf(8192, 0x80, { riffSize: 99 });
  const emptyData = wavOf(8192, 0x80, { dataSize: 0 });
  const tooShort = wavOf(2000);
  const noDataChunk = (() => { const wav = wavOf(8192); wav.write('junk', 36, 'latin1'); return wav; })();
  for (const [name, bytes] of [['a RIFF size that is not the length minus 8', sizeWrong], ['an empty data chunk', emptyData],
    ['4 KB or less', tooShort], ['no data chunk', noDataChunk]]) {
    const local = countingStore();
    const shared = countingStore();
    const cache = createSpeechCache({ local, shared, log: nothing });
    const answer = await cache.speak(request(name), producer(bytes).produce);
    await cache.settled();
    assert.equal(answer.source, 'miss', name);
    assert.equal(local.calls.setBytes + shared.calls.setBytes, 0, `${name}: nothing was written`);
  }
});

test('an entry that a store holds is served only if it is a sane WAV', async () => {
  const shared = countingStore();
  await shared.setBytes(`tts:${speechDigest(request())}`, wavOf(8192, 0x80, { riffSize: 5 }), CACHE_TTL_S);
  const gemini = producer();
  const cache = createSpeechCache({ local: createMemoryState(), shared, log: nothing });
  assert.equal((await cache.speak(request(), gemini.produce)).source, 'miss');
});

test('writes to the shared store stop at the budget of fills for the day, memory keeps every line, and a new day in India starts again', async () => {
  const time = { now: Date.parse('2026-12-13T05:00:00Z') };
  const local = countingStore();
  const shared = countingStore();
  const lines = [];
  const cache = createSpeechCache({ local, shared, fillsPerDay: 2, now: () => time.now, log: (line) => lines.push(line) });
  for (const text of ['one', 'two', 'three']) await cache.speak(request(text), producer().produce);
  await cache.settled();
  assert.equal(shared.calls.setBytes, 2);
  assert.equal(local.calls.setBytes, 3);
  assert.equal(lines.length, 1, 'one line for the day');
  assert.match(lines[0], /fill/);
  assert.equal((await cache.speak(request('three'), producer().produce)).source, 'memory');
  time.now = Date.parse('2026-12-13T19:00:00Z'); // after midnight in India
  await cache.speak(request('four'), producer().produce);
  await cache.settled();
  assert.equal(shared.calls.setBytes, 3);
});
