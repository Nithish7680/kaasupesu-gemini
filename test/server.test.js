// The server's address rule, checked on a real child process. With no keys, any address gets the page, because a
// judge may open the Docker port by IP. With any key set, only 127.0.0.1 and localhost, so a DNS-rebinding page
// can't spend it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));

// Keys are always given explicitly, so a developer's own .env never decides the result.
function start(port, keys = {}) {
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', OPENAI_API_KEY: '', ELEVENLABS_API_KEY: '',
    LIVE_CALLS: '', GEMINI_TTS: '', GEMINI_STT: '', GEMINI_READ: '', GOOGLE_CLOUD_PROJECT: '', REDIS_URL: '', ...keys };
  const child = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('KaasuPesu prototype')) resolve(child);
    });
    child.on('exit', (code) => reject(new Error(`server exited with code ${code}`)));
  });
}

function statusFor(port, host) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/', headers: { host } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject);
  });
}

const configFor = async (port) => (await fetch(`http://127.0.0.1:${port}/api/config`)).json();

test('with no keys, the page opens at any address, as a judge may open the Docker port by IP', async (t) => {
  const child = await start(8791);
  t.after(() => child.kill());
  assert.equal(await statusFor(8791, '192.168.1.20:8791'), 200);
  assert.equal(await statusFor(8791, 'localhost:8791'), 200);
  const tts = await fetch('http://127.0.0.1:8791/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"text":"hello","language":"en-IN"}' });
  assert.equal(tts.status, 503); // no ElevenLabs key: the browser's voice speaks
  const stt = await fetch('http://127.0.0.1:8791/api/stt', { method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: 'x' });
  assert.equal(stt.status, 503); // no ElevenLabs key: the browser's own recognition hears the owner
  const gemini = await fetch('http://127.0.0.1:8791/api/gemini-tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"text":"hello"}' });
  assert.equal(gemini.status, 503); // no Gemini TTS switch: the browser's voice speaks to the owner
  const sound = await fetch('http://127.0.0.1:8791/sounds/street-market-ambience.mp3');
  assert.equal(sound.status, 200); // the live call's street-market ambience
  assert.equal(sound.headers.get('content-type'), 'audio/mpeg');
});

test('with an OpenAI key set, only 127.0.0.1 and localhost are answered, and the voice stays off', async (t) => {
  const child = await start(8792, { OPENAI_API_KEY: 'test-placeholder' });
  t.after(() => child.kill());
  assert.deepEqual(await configFor(8792), { stt: false, tts: false, llm: true, live: false, geminiTts: false, geminiStt: false, geminiRead: false });
  assert.equal(await statusFor(8792, '192.168.1.20:8792'), 403);
  assert.equal(await statusFor(8792, 'localhost:8792'), 200);
  assert.equal(await statusFor(8792, '127.0.0.1:8792'), 200);
});

test('an ElevenLabs key alone turns on only the voice, and the address rule with it', async (t) => {
  const child = await start(8794, { ELEVENLABS_API_KEY: 'test-placeholder' });
  t.after(() => child.kill());
  assert.deepEqual(await configFor(8794), { stt: false, tts: true, llm: false, live: false, geminiTts: false, geminiStt: false, geminiRead: false });
  assert.equal(await statusFor(8794, '192.168.1.20:8794'), 403);
  const odd = await fetch('http://127.0.0.1:8794/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"text":"hello","language":"en-IN","tone":"shouting"}' });
  assert.equal(odd.status, 400); // a tone the lines never use is refused before ElevenLabs is asked
});

test('ElevenLabs listening is offered only with both keys, because the rules cannot read Tamil or Devanagari script', async (t) => {
  const child = await start(8795, { OPENAI_API_KEY: 'test-placeholder', ELEVENLABS_API_KEY: 'test-placeholder' });
  t.after(() => child.kill());
  assert.deepEqual(await configFor(8795), { stt: true, tts: true, llm: true, live: false, geminiTts: false, geminiStt: false, geminiRead: false });
  const post = (type, body) => fetch('http://127.0.0.1:8795/api/stt', { method: 'POST', headers: { 'Content-Type': type }, body });
  assert.equal((await post('application/json', '{}')).status, 415); // audio only
  assert.equal((await post('audio/webm', '')).status, 400); // an empty recording is refused before ElevenLabs is asked
});

test('Gemini TTS needs its own switch and a Google Cloud project, and a bad request or a spent cap never reaches Google', async (t) => {
  const noProject = await start(8801, { GEMINI_TTS: '1' });
  t.after(() => noProject.kill());
  assert.equal((await configFor(8801)).geminiTts, false);

  const child = await start(8802, { GEMINI_TTS: '1', GOOGLE_CLOUD_PROJECT: 'test-project', GEMINI_TTS_PER_DAY: '0' });
  t.after(() => child.kill());
  assert.equal((await configFor(8802)).geminiTts, true);
  assert.equal(await statusFor(8802, '192.168.1.20:8802'), 403); // it can spend, so only this machine is answered
  const speak = (body) => fetch('http://127.0.0.1:8802/api/gemini-tts', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await speak({ text: 'vanakkam', tone: 'shouting' })).status, 400); // a tone the lines never use
  assert.equal((await speak({ text: '   ' })).status, 400);
  assert.equal((await speak({ text: 'vanakkam', role: 'judge' })).status, 400); // a role other than the two phones
  assert.equal((await speak({ text: 'vanakkam', role: { x: 1 } })).status, 400);
  const spent = await speak({ text: 'vanakkam', tone: 'warmly', role: 'buyer' });
  assert.equal(spent.status, 429); // the daily cap is spent: refused before Google is asked
  assert.deepEqual(await spent.json(), { error: 'daily_limit' });
});

test('Gemini listening needs its own switch and a project, and bad audio or a spent cap never reaches Google', async (t) => {
  const noProject = await start(8803, { GEMINI_STT: '1' });
  t.after(() => noProject.kill());
  assert.equal((await configFor(8803)).geminiStt, false);

  const child = await start(8804, { GEMINI_STT: '1', GOOGLE_CLOUD_PROJECT: 'test-project', GEMINI_STT_PER_DAY: '0' });
  t.after(() => child.kill());
  const config = await configFor(8804);
  assert.equal(config.geminiStt, true);
  assert.equal(config.stt, true); // the page records and sends the recording, instead of the browser's recognition
  assert.equal(await statusFor(8804, '192.168.1.20:8804'), 403); // it can spend, so only this machine is answered
  const post = (type, body) => fetch('http://127.0.0.1:8804/api/stt', { method: 'POST', headers: { 'Content-Type': type }, body });
  assert.equal((await post('application/json', '{}')).status, 415);
  assert.equal((await post('audio/webm', '')).status, 400);
  assert.equal((await post('audio/x-junk', 'a recording')).status, 415, 'only recording formats spend the cap');
  const spent = await post('audio/webm', 'a recording');
  assert.equal(spent.status, 429); // the daily cap is spent: refused before Google is asked
  assert.deepEqual(await spent.json(), { error: 'daily_limit' });
});

test('Gemini reading of the owner\'s note needs its own switch and a project, and bad input or a spent cap never reaches Google', async (t) => {
  const child = await start(8805, { GEMINI_READ: '1', GOOGLE_CLOUD_PROJECT: 'test-project', GEMINI_READ_PER_DAY: '0' });
  t.after(() => child.kill());
  const config = await configFor(8805);
  assert.equal(config.geminiRead, true);
  assert.equal(config.llm, false, 'GPT stays off: only the owner\'s note is read by Gemini');
  assert.equal(await statusFor(8805, '192.168.1.20:8805'), 403);
  const extract = (body) => fetch('http://127.0.0.1:8805/api/extract', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await extract({ text: '   ' })).status, 400);
  const spent = await extract({ text: 'Nithish-ku call pannu', contacts: [] });
  assert.equal(spent.status, 429);
  assert.deepEqual(await spent.json(), { error: 'daily_limit' });
});

// --- Live calls --------------------------------------------------------------------------------------

const postTicket = (port, body) => fetch(`http://127.0.0.1:${port}/api/live/ticket`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const RAMESH = { billId: 'b-ramesh', contactId: 'ramesh', amount: 40000, billDate: '2026-10-12', promisedDate: null, language: 'hi' };
const HAS_WS = existsSync(fileURLToPath(new URL('../node_modules/ws/package.json', import.meta.url)));

// Resolves true if the socket opens, false if the server refuses it. A refused socket never reaches Gemini.
async function socketOpens(port, { origin, ticket }) {
  const { default: WebSocket } = await import('ws');
  return new Promise((resolve) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/live?ticket=${ticket}`, origin ? { origin } : {});
    socket.on('open', () => { socket.close(); resolve(true); });
    socket.on('error', () => resolve(false));
  });
}

test('live calls stay off unless LIVE_CALLS=1, and a ticket is refused while they are off', async (t) => {
  const child = await start(8796);
  t.after(() => child.kill());
  assert.equal((await configFor(8796)).live, false);
  assert.equal((await postTicket(8796, RAMESH)).status, 503);
});

test('with LIVE_CALLS=1, a ticket needs valid bill facts, and the socket needs the same origin and a real ticket',
  { skip: !HAS_WS && 'ws is not installed: run npm ci' }, async (t) => {
    const child = await start(8797, { LIVE_CALLS: '1', GOOGLE_CLOUD_PROJECT: 'test-project' });
    t.after(() => child.kill());
    assert.equal((await configFor(8797)).live, true);
    assert.equal(await statusFor(8797, '192.168.1.20:8797'), 403);
    assert.equal((await postTicket(8797, { ...RAMESH, contactId: 'nobody' })).status, 400);
    const { ticket } = await (await postTicket(8797, RAMESH)).json();
    assert.match(ticket, /^[0-9a-f]{32}$/);
    const origin = 'http://127.0.0.1:8797';
    assert.equal(await socketOpens(8797, { ticket }), false, 'no origin');
    assert.equal(await socketOpens(8797, { origin: 'https://evil.example', ticket }), false, 'wrong origin');
    assert.equal(await socketOpens(8797, { origin, ticket: 'f'.repeat(32) }), false, 'unknown ticket');
  });

// Cloud Run answers on its own names (two of them), with no port; PUBLIC_HOST lists them.
test('on a public service, its own names are answered and any other host is refused',
  { skip: !HAS_WS && 'ws is not installed: run npm ci' }, async (t) => {
    const child = await start(8789, { LIVE_CALLS: '1', GOOGLE_CLOUD_PROJECT: 'test-project',
      PUBLIC_HOST: 'kaasupesu-123.asia-south1.run.app, KaasuPesu-ab12-el.a.run.app' });
    t.after(() => child.kill());
    assert.equal(await statusFor(8789, 'kaasupesu-123.asia-south1.run.app'), 200);
    assert.equal(await statusFor(8789, 'kaasupesu-ab12-el.a.run.app'), 200);
    assert.equal(await statusFor(8789, 'localhost:8789'), 200);
    assert.equal(await statusFor(8789, 'evil.run.app'), 403);
  });

test('past the daily cap, a new call ticket is refused with 429 before Gemini is asked',
  { skip: !HAS_WS && 'ws is not installed: run npm ci' }, async (t) => {
    const child = await start(8788, { LIVE_CALLS: '1', GOOGLE_CLOUD_PROJECT: 'test-project', LIVE_CALLS_PER_DAY: '1' });
    t.after(() => child.kill());
    assert.equal((await postTicket(8788, { ...RAMESH, contactId: 'nobody' })).status, 400, 'a bad request uses no call');
    assert.equal((await postTicket(8788, RAMESH)).status, 200);
    const second = await postTicket(8788, RAMESH);
    assert.equal(second.status, 429);
    assert.deepEqual(await second.json(), { error: 'daily_limit' });
  });
