// The live link's AI routes, run as one Vercel Function: vercel.json rewrites /api/<route> to /api/ai?route=<route>.
// Keys come from the Vercel project's Environment Variables and never reach the browser; with none set, every route
// answers as the keyless demo does. The checks repeat server.js's routes (which `npm start` and the Docker image use)
// and share src/ai.js's request builders and answer checks; only this HTTP glue is repeated, so server.js and the
// Docker image stay as they are. Wispr listening is not offered here: it has no key.
import * as ai from '../src/ai.js';

const TIMEOUT_MS = 20_000;
const LIMITS = { json: 16 * 1024, text: 2000, speech: 1000, asked: 300, contacts: 50 };
// The page asks for every line's voice at once, so one whole demo is a few dozen calls. This stops a script, not a
// judge; the real cap is the spend limit on the keys themselves.
export const RATE_LIMIT = Object.freeze({ max: 300, windowMs: 60 * 60 * 1000 });
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: HEADERS });
const keys = () => ({ openai: process.env.OPENAI_API_KEY ?? '', elevenlabs: process.env.ELEVENLABS_API_KEY ?? '' });

// AI calls per visitor, counted in this instance's memory.
const visits = new Map();
function overLimit(ip, now = Date.now()) {
  const seen = visits.get(ip);
  if (!seen || now - seen.start > RATE_LIMIT.windowMs) {
    if (visits.size > 10_000) visits.clear();
    visits.set(ip, { start: now, count: 1 });
    return false;
  }
  const count = seen.count + 1;
  visits.set(ip, { start: seen.start, count });
  return count > RATE_LIMIT.max;
}

async function readJson(request) {
  if (!String(request.headers.get('content-type') ?? '').startsWith('application/json')) throw new HttpError(415, 'json_required');
  if (Number(request.headers.get('content-length')) > LIMITS.json) throw new HttpError(413, 'too_large');
  const raw = await request.text();
  if (Buffer.byteLength(raw) > LIMITS.json) throw new HttpError(413, 'too_large');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'bad_json');
  }
  return parsed && typeof parsed === 'object' ? parsed : {};
}

function requireText(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new HttpError(400, 'bad_text');
  return value.trim();
}

// One POST to a provider. Failures are logged here (never the key) and reach the browser as a 502.
async function callProvider(label, url, auth, body) {
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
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

async function speak(request, { elevenlabs }) {
  if (!elevenlabs) throw new HttpError(503, 'tts_not_configured');
  const body = await readJson(request);
  if (!ai.LANGUAGE_CODES.includes(body.language)) throw new HttpError(400, 'bad_language');
  const tone = body.tone ?? null;
  if (tone !== null && !ai.VOICE_TONES.includes(tone)) throw new HttpError(400, 'bad_tone');
  const { url, body: payload } = ai.buildTtsRequest(requireText(body.text, LIMITS.speech), body.language, { tone });
  const response = await callProvider('elevenlabs', url, { 'xi-api-key': elevenlabs }, payload);
  const audio = Buffer.from(await response.arrayBuffer());
  if (!audio.length) throw new HttpError(502, 'tts_unusable');
  return reply(200, { audio: audio.toString('base64'), mime: 'audio/mpeg' });
}

async function askOpenAi(openai, params, validate) {
  const response = await callProvider('openai', ai.OPENAI_CHAT_URL, { Authorization: `Bearer ${openai}` }, params);
  const json = await response.json().catch(() => null);
  const result = ai.readJsonResult(json, validate);
  if (!result) {
    console.error(`[openai] unusable answer (finish_reason=${json?.choices?.[0]?.finish_reason})`);
    throw new HttpError(502, 'llm_unusable');
  }
  return reply(200, result);
}

async function extract(request, { openai }) {
  if (!openai) throw new HttpError(503, 'llm_not_configured');
  const body = await readJson(request);
  const contacts = (Array.isArray(body.contacts) ? body.contacts : []).slice(0, LIMITS.contacts)
    .map((c) => ({ name: String(c?.name ?? '').slice(0, 60), business: String(c?.business ?? '').slice(0, 80) }));
  return askOpenAi(openai, ai.buildExtractRequest(requireText(body.text, LIMITS.text), contacts), ai.validateExtraction);
}

async function classify(request, { openai }) {
  if (!openai) throw new HttpError(503, 'llm_not_configured');
  const body = await readJson(request);
  const asked = typeof body.asked === 'string' ? body.asked.slice(0, LIMITS.asked) : '';
  return askOpenAi(openai, ai.buildClassifyRequest(requireText(body.text, LIMITS.text), asked), ai.validateClassification);
}

const ROUTES = {
  'GET config': (request, { openai, elevenlabs }) => reply(200, { stt: false, tts: Boolean(elevenlabs), llm: Boolean(openai) }),
  'POST tts': speak,
  'POST extract': extract,
  'POST classify': classify,
};

const visitorOf = (request) =>
  request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown';

export default {
  async fetch(request) {
    try {
      const name = `${request.method} ${new URL(request.url).searchParams.get('route') ?? ''}`;
      if (!Object.hasOwn(ROUTES, name)) return reply(404, { error: 'not_found' });
      if (request.method === 'POST' && overLimit(visitorOf(request))) return reply(429, { error: 'rate_limited' });
      return await ROUTES[name](request, keys());
    } catch (err) {
      if (err instanceof HttpError) return reply(err.status, { error: err.code });
      console.error('[api] unexpected error:', err);
      return reply(500, { error: 'server_error' });
    }
  },
};
