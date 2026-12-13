// Local server for the KaasuPesu prototype. Serves the screen and, when keys are set in .env, forwards listening
// and voice to ElevenLabs and reading to OpenAI. Listens on 127.0.0.1 unless HOST says otherwise (the
// Docker image sets 0.0.0.0 and never gets keys); keys never reach the browser. With LIVE_CALLS=1 it also relays
// live calls to Gemini Live, and with GEMINI_TTS=1 speaks the owner's replies with Gemini TTS, both signed in with the
// login of the machine.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import * as ai from './src/ai.js';
import { CONTACTS, OWNER, TODAY } from './src/lines.js';
import { billFromRequest, createTicketStore, sameOrigin } from './src/adapters/server/live-tickets.js';
import { createCallLimits } from './src/adapters/server/live-limits.js';
import { createMemoryState } from './src/adapters/server/state-memory.js';
import { selectState } from './src/adapters/server/state.js';
import { geminiSpeak } from './src/adapters/server/gemini-tts.js';
import { createSpeechCache } from './src/adapters/server/speech-cache.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
loadEnv(path.join(ROOT, '.env'));

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT) || 8787;
const OPENAI_KEY = process.env.OPENAI_API_KEY ?? '';
const ELEVENLABS_KEY = process.env.ELEVENLABS_API_KEY ?? '';
// Live calls need an explicit switch and a Google Cloud project. They sign in with the login of the machine: no key.
const GCP_PROJECT = process.env.GOOGLE_CLOUD_PROJECT ?? '';
const GCP_LOCATION = process.env.GOOGLE_CLOUD_LOCATION || 'asia-south1';
const LIVE_ON = process.env.LIVE_CALLS === '1' && Boolean(GCP_PROJECT);
// Gemini TTS speaks the owner's replies. It spends credit, so it has its own switch, and it needs the same project.
const GEMINI_TTS_ON = process.env.GEMINI_TTS === '1' && Boolean(GCP_PROJECT);
// Gemini listening turns the owner's recordings into text, in place of the browser's recognition: its own switch too.
const GEMINI_STT_ON = process.env.GEMINI_STT === '1' && Boolean(GCP_PROJECT);
// Gemini reading of the owner's note, through the same checks as GPT's (/api/extract): its own switch too.
const GEMINI_READ_ON = process.env.GEMINI_READ === '1' && Boolean(GCP_PROJECT);
// Spend caps, for a public service (Cloud Run): calls at once, new calls a day, and the longest call.
const wholeNumber = (value, fallback) => (Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : fallback);
const LIVE_MAX_CALLS = wholeNumber(process.env.LIVE_MAX_CALLS, 2);
const LIVE_CALLS_PER_DAY = wholeNumber(process.env.LIVE_CALLS_PER_DAY, 50);
const LIVE_CALL_MAX_MS = wholeNumber(process.env.LIVE_CALL_MAX_S, 300) * 1000;
// Lines of Gemini TTS a day, for everyone together. 0 stops them: a kill switch for spend.
const GEMINI_TTS_PER_DAY = process.env.GEMINI_TTS_PER_DAY === '0' ? 0 : wholeNumber(process.env.GEMINI_TTS_PER_DAY, 500);
const GEMINI_STT_PER_DAY = process.env.GEMINI_STT_PER_DAY === '0' ? 0 : wholeNumber(process.env.GEMINI_STT_PER_DAY, 500);
const GEMINI_READ_PER_DAY = process.env.GEMINI_READ_PER_DAY === '0' ? 0 : wholeNumber(process.env.GEMINI_READ_PER_DAY, 500);
// A public service's own names, without a port (Cloud Run gives each service two): PUBLIC_HOST=a.run.app,b.run.app
const PUBLIC_HOSTS = (process.env.PUBLIC_HOST ?? '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean);
const TIMEOUT_MS = 20_000;
// Reading the owner's note fails fast to the rules: a long Tamil note takes up to 8.4 s warm (6 Dec), and a cold first
// request took 18 s and ended in DEADLINE_EXCEEDED (the 6 Dec logs). The warm-up at start absorbs that first request.
const READ_TIMEOUT_MS = 10_000;
const WARMUP_TIMEOUT_MS = 30_000;
// A live call's slot outlives the longest call by this much, so a crashed server frees its slots.
const SLOT_MARGIN_MS = 60_000;
const LIMITS = { json: 16 * 1024, audio: 5 * 1024 * 1024, text: 2000, speech: 1000, asked: 300, contacts: 50 };
const JS = 'text/javascript; charset=utf-8';
// What browsers record: WebM (Chrome, Firefox), MP4 or AAC (Safari), Ogg, WAV and MP3.
const STT_TYPES = new Set(['audio/webm', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/mpeg']);
const STATIC = new Map([
  ['/', ['public/index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['public/app.js', JS]],
  ['/src/lines.js', ['src/lines.js', JS]],
  ['/src/parse.js', ['src/parse.js', JS]],
  ['/src/flows.js', ['src/flows.js', JS]],
  ['/src/adapters/browser/screen.js', ['src/adapters/browser/screen.js', JS]],
  ['/src/adapters/browser/numbers.js', ['src/adapters/browser/numbers.js', JS]],
  ['/src/adapters/browser/voices.js', ['src/adapters/browser/voices.js', JS]],
  ['/src/adapters/browser/live-client.js', ['src/adapters/browser/live-client.js', JS]],
  ['/src/adapters/browser/capture-worklet.js', ['src/adapters/browser/capture-worklet.js', JS]],
  ['/src/application/live-turns.js', ['src/application/live-turns.js', JS]],
  ['/fonts/plus-jakarta-sans-latin.woff2', ['public/fonts/plus-jakarta-sans-latin.woff2', 'font/woff2']],
  ['/fonts/plus-jakarta-sans-latin-ext.woff2', ['public/fonts/plus-jakarta-sans-latin-ext.woff2', 'font/woff2']],
  ['/sounds/street-market-ambience.mp3', ['public/sounds/street-market-ambience.mp3', 'audio/mpeg']],
]);
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob: data:; connect-src 'self'",
};

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

// Minimal .env reader: KEY=value lines; never overrides a variable that is already set.
function loadEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

// What the server keeps between requests: the spend caps, the live-call tickets and slots. Memory, unless REDIS_URL is set:
// then Redis, with the memory store behind it. The start-up check waits for Redis for 3 s at most, so the first request finds
// it ready; a Redis that fails or is slow never stops the server or a request: memory answers.
const memory = createMemoryState();
const redis = await selectState({ env: process.env, memory });
const state = redis.store;
const redisCheck = await redis.check();

// --- Request helpers ------------------------------------------------------------------------------

async function readBody(req, limit) {
  if (Number(req.headers['content-length']) > limit) throw new HttpError(413, 'too_large');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'too_large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'json_required');
  const raw = await readBody(req, LIMITS.json);
  let parsed;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new HttpError(400, 'bad_json');
  }
  return parsed && typeof parsed === 'object' ? parsed : {};
}

function requireText(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new HttpError(400, 'bad_text');
  return value.trim();
}

function sendJson(res, status, body, extraHeaders = {}) {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...HEADERS, ...extraHeaders });
  res.end(JSON.stringify(body));
}

async function sendStatic(res, pathname) {
  const [file, type] = STATIC.get(pathname);
  const data = await readFile(path.join(ROOT, file));
  res.writeHead(200, { 'Content-Type': type, ...HEADERS });
  res.end(data);
}

// --- OpenAI and ElevenLabs -----------------------------------------------------------------------

const bearer = (key) => ({ Authorization: `Bearer ${key}` }); // OpenAI; ElevenLabs takes an xi-api-key header

// One POST to a provider: JSON, or a FormData upload (fetch then sets the multipart Content-Type itself).
// Failures are logged here (never the key) and reach the browser as a 502.
async function callProvider(label, url, auth, body) {
  const isUpload = body instanceof FormData;
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: isUpload ? auth : { ...auth, 'Content-Type': 'application/json' },
      body: isUpload ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    console.error(`[${label}] ${url}: ${err.message}`);
    throw new HttpError(502, `${label}_unavailable`);
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 300);
    console.error(`[${label}] ${url} answered ${response.status}: ${detail}`);
    throw new HttpError(502, `${label}_unavailable`);
  }
  return response;
}

const jsonOf = (response) => response.json().catch(() => null);

// The browser sends the recording as it made it (audio/webm, audio/mp4 ...); ElevenLabs Scribe reads it as it is.
async function handleStt(req, res) {
  const scribe = Boolean(ELEVENLABS_KEY && OPENAI_KEY);
  if (!scribe && !listenWithGemini) throw new HttpError(503, 'stt_not_configured');
  const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (!STT_TYPES.has(type)) throw new HttpError(415, 'audio_required'); // recording formats only: junk never spends the cap
  const audio = await readBody(req, LIMITS.audio);
  if (!audio.length) throw new HttpError(400, 'empty_audio');
  if (!scribe) return sendJson(res, 200, await geminiTranscript(audio, type));
  const form = ai.buildSttForm(audio, type);
  const result = ai.readSttResult(await jsonOf(await callProvider('elevenlabs', ai.ELEVENLABS_STT_URL, { 'xi-api-key': ELEVENLABS_KEY }, form)));
  if (!result) throw new HttpError(502, 'stt_unusable');
  sendJson(res, 200, result);
}

// A recording counts against Gemini listening's daily cap before Google is asked. The log line has sizes and times only,
// never the words.
const listenLimits = createCallLimits({ name: 'stt', maxConcurrent: Infinity, maxPerDay: GEMINI_STT_PER_DAY, now: Date.now, store: state });
const listenWithGemini = GEMINI_STT_ON
  ? geminiSpeak({ project: GCP_PROJECT, location: ai.GEMINI_STT_LOCATION, timeoutMs: TIMEOUT_MS }) // any generateContent call
  : null;

async function geminiTranscript(audio, type) {
  const refused = await listenLimits.admit();
  if (refused) throw new HttpError(429, refused);
  const started = Date.now();
  let response;
  try {
    response = await listenWithGemini(ai.buildGeminiSttRequest(audio, type));
  } catch (err) {
    console.error(`[gemini-stt] ${err.message}`);
    throw new HttpError(502, 'gemini_stt_unavailable');
  }
  const result = ai.readGeminiSttResult(response);
  console.log(`[gemini-stt] ${audio.length} bytes, ${Date.now() - started} ms, ${result ? `${result.transcript.length} chars` : 'unusable'}`);
  if (!result) throw new HttpError(502, 'stt_unusable');
  return result;
}

// A spoken line counts against the daily cap like a call does; nothing limits how many run at once.
const speakLimits = createCallLimits({ name: 'tts', maxConcurrent: Infinity, maxPerDay: GEMINI_TTS_PER_DAY, now: Date.now, store: state });
const speakWithGemini = GEMINI_TTS_ON
  ? geminiSpeak({ project: GCP_PROJECT, location: ai.GEMINI_TTS_LOCATION, timeoutMs: TIMEOUT_MS })
  : null;

// Lines are fixed text, so a repeat is answered from the cache: no Gemini call and no cap spent (X-Cache says where from).
const speech = createSpeechCache({ local: memory, shared: redis.shared, fillsPerDay: redis.fillsPerDay });

// Bad input is refused first, so it never reaches the cache or the cap. A miss counts against the cap, then Google is asked.
async function handleGeminiTts(req, res) {
  if (!speakWithGemini) throw new HttpError(503, 'gemini_tts_not_configured');
  const body = await readJson(req);
  const tone = body.tone ?? null;
  if (tone !== null && !ai.VOICE_TONES.includes(tone)) throw new HttpError(400, 'bad_tone');
  const role = body.role ?? 'owner';
  if (!ai.GEMINI_TTS_ROLES.includes(role)) throw new HttpError(400, 'bad_role');
  const request = ai.buildGeminiTtsRequest(requireText(body.text, LIMITS.speech), { tone, role });
  const { result, source } = await speech.speak(request, () => speakFresh(request));
  sendJson(res, 200, result, { 'X-Cache': source });
}

async function speakFresh(request) {
  const refused = await speakLimits.admit();
  if (refused) throw new HttpError(429, refused);
  let response;
  try {
    response = await speakWithGemini(request);
  } catch (err) {
    console.error(`[gemini-tts] ${err.message}`);
    throw new HttpError(502, 'gemini_tts_unavailable');
  }
  const result = ai.readGeminiTtsResult(response);
  if (!result) throw new HttpError(502, 'tts_unusable');
  return result;
}

async function handleTts(req, res) {
  if (!ELEVENLABS_KEY) throw new HttpError(503, 'tts_not_configured');
  const body = await readJson(req);
  if (!ai.LANGUAGE_CODES.includes(body.language)) throw new HttpError(400, 'bad_language');
  const tone = body.tone ?? null;
  if (tone !== null && !ai.VOICE_TONES.includes(tone)) throw new HttpError(400, 'bad_tone');
  const { url, body: payload } = ai.buildTtsRequest(requireText(body.text, LIMITS.speech), body.language, { tone });
  const response = await callProvider('elevenlabs', url, { 'xi-api-key': ELEVENLABS_KEY }, payload);
  const audio = Buffer.from(await response.arrayBuffer());
  if (!audio.length) throw new HttpError(502, 'tts_unusable');
  sendJson(res, 200, { audio: audio.toString('base64'), mime: 'audio/mpeg' });
}

async function askOpenAi(params, validate) {
  const json = await jsonOf(await callProvider('openai', ai.OPENAI_CHAT_URL, bearer(OPENAI_KEY), params));
  const result = ai.readJsonResult(json, validate);
  if (!result) {
    console.error(`[openai] unusable answer (finish_reason=${json?.choices?.[0]?.finish_reason})`);
    throw new HttpError(502, 'llm_unusable');
  }
  return result;
}

// Gemini reads the owner's note when no OpenAI key is set. A note counts against its daily cap before Google is asked;
// the log line has times only, never the words.
const readLimits = createCallLimits({ name: 'read', maxConcurrent: Infinity, maxPerDay: GEMINI_READ_PER_DAY, now: Date.now, store: state });
const readWithGemini = GEMINI_READ_ON
  ? geminiSpeak({ project: GCP_PROJECT, location: ai.GEMINI_STT_LOCATION, timeoutMs: READ_TIMEOUT_MS }) // any generateContent call
  : null;

async function geminiReading(text, contacts) {
  const refused = await readLimits.admit();
  if (refused) throw new HttpError(429, refused);
  const started = Date.now();
  let response;
  try {
    response = await readWithGemini(ai.buildGeminiExtractRequest(text, contacts));
  } catch (err) {
    console.error(`[gemini-read] ${err.message}`);
    throw new HttpError(502, 'gemini_read_unavailable');
  }
  const result = ai.readGeminiExtractResult(response);
  console.log(`[gemini-read] ${Date.now() - started} ms, ${result ? 'read' : 'unusable'}`);
  if (!result) throw new HttpError(502, 'llm_unusable');
  return result;
}

async function handleExtract(req, res) {
  if (!OPENAI_KEY && !readWithGemini) throw new HttpError(503, 'llm_not_configured');
  const body = await readJson(req);
  const contacts = (Array.isArray(body.contacts) ? body.contacts : []).slice(0, LIMITS.contacts)
    .map((c) => ({ name: String(c?.name ?? '').slice(0, 60), business: String(c?.business ?? '').slice(0, 80) }));
  const text = requireText(body.text, LIMITS.text);
  if (!OPENAI_KEY) return sendJson(res, 200, await geminiReading(text, contacts));
  sendJson(res, 200, await askOpenAi(ai.buildExtractRequest(text, contacts), ai.validateExtraction));
}

async function handleClassify(req, res) {
  if (!OPENAI_KEY) throw new HttpError(503, 'llm_not_configured');
  const body = await readJson(req);
  const asked = typeof body.asked === 'string' ? body.asked.slice(0, LIMITS.asked) : '';
  const params = ai.buildClassifyRequest(requireText(body.text, LIMITS.text), asked);
  sendJson(res, 200, await askOpenAi(params, ai.validateClassification));
}

// --- Server ---------------------------------------------------------------------------------------

const tickets = createTicketStore({ store: state, randomId: () => randomBytes(16).toString('hex') });
const callLimits = createCallLimits({ name: 'live', maxConcurrent: LIVE_MAX_CALLS, maxPerDay: LIVE_CALLS_PER_DAY, now: Date.now,
  store: state, slotTtlMs: LIVE_CALL_MAX_MS + SLOT_MARGIN_MS });

// A one-use ticket for a live call. The browser sends bill facts, and only validated facts reach the model. A valid
// request past a spend cap gets 429 ('busy' or 'daily_limit'), and the page falls back to the simulated call.
async function handleLiveTicket(req, res) {
  if (!LIVE_ON) throw new HttpError(503, 'live_off');
  const result = billFromRequest(await readJson(req), { contacts: CONTACTS, owner: OWNER, today: TODAY });
  if (result.error) throw new HttpError(400, `bad_${result.error}`);
  const refused = await callLimits.admit();
  if (refused) throw new HttpError(429, refused);
  sendJson(res, 200, { ticket: await tickets.issue(result.ctx) });
}

// ElevenLabs listening is offered only with GPT reading on: Scribe may write Tamil or Devanagari, which the rules can't read.
const ROUTES = {
  'GET /api/config': (req, res) => sendJson(res, 200, {
    stt: Boolean(ELEVENLABS_KEY && OPENAI_KEY) || GEMINI_STT_ON, tts: Boolean(ELEVENLABS_KEY), llm: Boolean(OPENAI_KEY),
    live: LIVE_ON, geminiTts: GEMINI_TTS_ON, geminiStt: GEMINI_STT_ON && !(ELEVENLABS_KEY && OPENAI_KEY),
    geminiRead: GEMINI_READ_ON && !OPENAI_KEY,
  }),
  'POST /api/live/ticket': handleLiveTicket,
  'POST /api/stt': handleStt,
  'POST /api/tts': handleTts,
  'POST /api/gemini-tts': handleGeminiTts,
  'POST /api/extract': handleExtract,
  'POST /api/classify': handleClassify,
};

// With a key set, only answer requests addressed to this machine, so a DNS-rebinding page cannot spend it.
// Without keys there is nothing to spend, and a judge may open the Docker port by IP.
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, ...PUBLIC_HOSTS]);
const CHECK_HOST = Boolean(OPENAI_KEY || ELEVENLABS_KEY || LIVE_ON || GEMINI_TTS_ON || GEMINI_STT_ON || GEMINI_READ_ON);

export const server = http.createServer(async (req, res) => {
  try {
    if (CHECK_HOST && !ALLOWED_HOSTS.has(String(req.headers.host ?? '').toLowerCase())) return sendJson(res, 403, { error: 'wrong_host' });
    const { pathname } = new URL(req.url ?? '/', `http://${HOST}`);
    const route = ROUTES[`${req.method} ${pathname}`];
    if (route) return await route(req, res);
    if (req.method === 'GET' && STATIC.has(pathname)) return await sendStatic(res, pathname);
    return sendJson(res, 404, { error: 'not_found' });
  } catch (err) {
    if (err instanceof HttpError) return sendJson(res, err.status, { error: err.code });
    console.error('[server] unexpected error:', err);
    return sendJson(res, 500, { error: 'server_error' });
  }
});

// Live calls: the socket server and the Gen AI SDK load only when LIVE_CALLS=1, so the keyless app needs neither.
// A socket opens only on /live, from this page (same host and origin), with a one-use ticket.
if (LIVE_ON) {
  const [{ WebSocketServer }, { createRelay }, { geminiConnect }] = await Promise.all([
    import('ws'), import('./src/adapters/server/live-relay.js'), import('./src/adapters/server/gemini-live.js'),
  ]);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const handleCall = createRelay({
    connect: geminiConnect({ project: GCP_PROJECT, location: GCP_LOCATION }), today: TODAY, capMs: LIVE_CALL_MAX_MS,
    timers: { set: setTimeout, clear: clearTimeout }, log: (...parts) => console.error('[live]', ...parts),
  });
  server.on('upgrade', async (req, socket, head) => {
    // Node takes its own 'error' listener off the socket when it calls this handler, and ws adds one only inside
    // handleUpgrade. A reset while we wait for Redis would be an unhandled 'error' and end the process. A dropped
    // browser is normal, so nothing is logged here: the close event gives the slot back.
    socket.on('error', () => {});
    try {
      const url = new URL(req.url ?? '/', `http://${HOST}`);
      const host = String(req.headers.host ?? '').toLowerCase();
      const allowed = url.pathname === '/live' && ALLOWED_HOSTS.has(host) && sameOrigin(req.headers.origin, host);
      const ctx = allowed ? await tickets.redeem(url.searchParams.get('ticket') ?? '') : null;
      const slot = ctx ? await callLimits.open() : null;
      if (!slot) return void socket.destroy();
      // The slot goes back when the socket closes, however it ends: a refused handshake, a call or a browser that left.
      if (socket.destroyed) return void (await callLimits.closed(slot));
      socket.once('close', () => callLimits.closed(slot));
      sockets.handleUpgrade(req, socket, head, (ws) => handleCall(ws, ctx));
    } catch (err) {
      console.error('[live] upgrade failed:', err.message); // a rejection here would be unhandled
      socket.destroy();
    }
  });
}

// 0.0.0.0 means every address of the machine, so point people at localhost: Chrome allows the mic only there or on HTTPS.
const SHOWN_HOST = HOST === '0.0.0.0' ? 'localhost' : HOST;

server.listen(PORT, HOST, () => {
  console.log(`KaasuPesu prototype: http://${SHOWN_HOST}:${PORT}`);
  const voice = ELEVENLABS_KEY ? `ElevenLabs (${ai.TTS_MODEL})` : 'browser';
  const reading = OPENAI_KEY ? `OpenAI (${ai.MODEL})`
    : GEMINI_READ_ON ? `Gemini (${ai.GEMINI_READ_MODEL}, ${ai.GEMINI_STT_LOCATION}) for the owner's note, at most ${GEMINI_READ_PER_DAY} a day` : 'built-in rules';
  const listening = ELEVENLABS_KEY && OPENAI_KEY ? `ElevenLabs (${ai.STT_MODEL})`
    : GEMINI_STT_ON ? `Gemini (${ai.GEMINI_STT_MODEL}, ${ai.GEMINI_STT_LOCATION}), at most ${GEMINI_STT_PER_DAY} a day` : 'browser';
  console.log(`  listening: ${listening} · voice: ${voice} · reading: ${reading}`);
  console.log(`  state: ${redis.label}`);
  if (GEMINI_TTS_ON) console.log(`  voice: Gemini TTS (${ai.GEMINI_TTS_MODEL}, ${ai.GEMINI_TTS_LOCATION}), at most ${GEMINI_TTS_PER_DAY} lines a day`);
  if (!OPENAI_KEY) console.log('  OpenAI key not set: GPT reading is off (see the README, "Environment variables").');
  if (!ELEVENLABS_KEY) console.log(`  ElevenLabs key not set: the browser's voice speaks (see the README, "Environment variables").`);
  console.log(LIVE_ON ? `  live calls: Gemini Live (${GCP_PROJECT}, ${GCP_LOCATION})`
    : '  live calls: off (set LIVE_CALLS=1 and GOOGLE_CLOUD_PROJECT)');
  warmUpGemini();
  if (redisCheck?.ok) console.log(`  state: Redis answered a PING in ${redisCheck.ms} ms`);
  else if (redisCheck) console.error(`  state: Redis check failed (${redisCheck.reason}): running on memory until Redis answers`);
});

// The first request a new server sends to Gemini took 18 s on Google's side and ended in DEADLINE_EXCEEDED (the 6 Dec
// logs: the owner's first note waited, then fell back to the rules). One tiny request per Gemini client at start takes
// that wait before anyone is waiting. It is skipped for a client whose daily cap is 0, and it is not counted in a cap.
function warmUpGemini() {
  const slow = { httpOptions: { timeout: WARMUP_TIMEOUT_MS } };
  const warmUps = [
    [readWithGemini && !OPENAI_KEY && GEMINI_READ_PER_DAY > 0, 'reading', () => {
      const request = ai.buildGeminiExtractRequest('Ramesh-ku call pannu', []);
      return readWithGemini({ ...request, config: { ...request.config, ...slow } });
    }],
    [listenWithGemini && GEMINI_STT_PER_DAY > 0, 'listening', () => listenWithGemini({ model: ai.GEMINI_STT_MODEL,
      contents: [{ role: 'user', parts: [{ text: 'Say OK.' }] }], config: { thinkingConfig: { thinkingBudget: 0 }, ...slow } })],
    [speakWithGemini && GEMINI_TTS_PER_DAY > 0, 'voice', () => {
      const request = ai.buildGeminiTtsRequest('Vanakkam');
      return speakWithGemini({ ...request, config: { ...request.config, ...slow } });
    }],
  ];
  for (const [on, name, run] of warmUps) {
    if (!on) continue;
    const started = Date.now();
    run().then(() => console.log(`[gemini-warmup] ${name} ready in ${Date.now() - started} ms`),
      (err) => console.error(`[gemini-warmup] ${name} failed after ${Date.now() - started} ms: ${err.message}`));
  }
}
