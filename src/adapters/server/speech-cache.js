// A cache for Gemini TTS lines. The lines are fixed text, and every demo asks for the same ones, so a repeat should cost
// no Gemini call, no cap slot and no wait. Two tiers: `local` (this process, no network) and `shared` (Redis, when the
// service has one). Order: local, shared, then Gemini. A shared hit fills local, so the next hit costs no command.
// Identical requests that run together share one Gemini call. Only a sane WAV of at most 1 MB is kept, for 1 day, and the
// answer to the browser never waits for the write to the shared store. The writes to the shared store have a budget for the
// day, because the plan behind it is metered: over it, a line goes to the local tier only.
import { createHash } from 'node:crypto';
import { dayOf, speechKey } from '../../application/state-port.js';

// Change it when the way a request is made changes, so that audio of the old shape is never served.
export const SPEECH_CACHE_VERSION = 1;
export const CACHE_TTL_S = 24 * 60 * 60;
export const MAX_ENTRY_BYTES = 1024 * 1024;
export const DEFAULT_FILLS_PER_DAY = 150;
const MIN_WAV_BYTES = 4 * 1024;
const WAV_HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;

// The line, as Gemini would speak it: the model, the voice, the style and the text. A change in any gives a new key.
export function speechDigest(request, version = SPEECH_CACHE_VERSION) {
  const part = request.contents[0].parts[0];
  const voice = request.config.speechConfig.voiceConfig.voice;
  return createHash('sha256').update(JSON.stringify([version, request.model, voice, part.speechMetadata?.style ?? null, part.text])).digest('hex');
}

// A WAV that can be played whole: more than 4 KB, a RIFF size that matches the length, and a data chunk that is not empty.
export function isSaneWav(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length <= MIN_WAV_BYTES) return false;
  if (bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WAVE') return false;
  if (bytes.readUInt32LE(4) !== bytes.length - 8) return false;
  let offset = WAV_HEADER_BYTES;
  while (offset + CHUNK_HEADER_BYTES <= bytes.length) {
    const size = bytes.readUInt32LE(offset + 4);
    if (bytes.toString('latin1', offset, offset + 4) === 'data') return size > 0;
    offset += CHUNK_HEADER_BYTES + size + (size % 2); // a chunk is padded to an even length
  }
  return false;
}

const resultOf = (bytes) => ({ audio: bytes.toString('base64'), mime: 'audio/wav' });

export function createSpeechCache({ local, shared = null, fillsPerDay = DEFAULT_FILLS_PER_DAY, now = Date.now, log = console.error }) {
  const inflight = new Map();
  const writes = new Set();
  let fills = { day: '', count: 0, announced: false };

  // The writes to the shared store are counted by the day in India. One log line the first time a day goes over.
  function takeFill() {
    const day = dayOf(now());
    if (fills.day !== day) fills = { day, count: 0, announced: false };
    if (fills.count < fillsPerDay) {
      fills = { ...fills, count: fills.count + 1 };
      return true;
    }
    if (!fills.announced) {
      fills = { ...fills, announced: true };
      log(`[speech-cache] ${fillsPerDay} fills of the shared cache are done today: new lines stay in memory until midnight in India`);
    }
    return false;
  }

  // What a store holds is data from outside, so it is checked before it is served.
  async function read(store, key, tier) {
    const bytes = await store.getBytes(key);
    if (bytes === null || bytes === undefined) return null;
    if (isSaneWav(bytes)) return bytes;
    log(`[speech-cache] ${tier} held an entry that is not a WAV: ignored`);
    return null;
  }

  function writeShared(key, bytes) {
    const write = shared.setBytes(key, bytes, CACHE_TTL_S)
      .catch((err) => log(`[speech-cache] could not write the shared cache: ${err.message}`))
      .finally(() => writes.delete(write));
    writes.add(write);
  }

  async function resolve(key, produce) {
    const own = await read(local, key, 'memory');
    if (own) return { result: resultOf(own), source: 'memory' };
    const remote = shared ? await read(shared, key, 'the shared cache') : null;
    if (remote) {
      await local.setBytes(key, remote, CACHE_TTL_S);
      return { result: resultOf(remote), source: 'shared' };
    }
    const result = await produce();
    const bytes = Buffer.from(result.audio, 'base64');
    if (bytes.length <= MAX_ENTRY_BYTES && isSaneWav(bytes)) {
      await local.setBytes(key, bytes, CACHE_TTL_S);
      if (shared && takeFill()) writeShared(key, bytes);
    }
    return { result, source: 'miss' };
  }

  return {
    // produce() asks Gemini (and spends the cap); it runs only on a miss, and once for requests that run together.
    // The first request is registered before anything awaits, so a second one cannot start its own call.
    speak(request, produce) {
      const key = speechKey(speechDigest(request));
      const running = inflight.get(key);
      if (running) return running.then(({ result }) => ({ result, source: 'joined' }));
      const own = resolve(key, produce).finally(() => inflight.delete(key));
      inflight.set(key, own);
      return own;
    },
    // Resolves when the writes to the shared store that are still running have ended.
    settled: () => Promise.all([...writes]).then(() => undefined),
  };
}
