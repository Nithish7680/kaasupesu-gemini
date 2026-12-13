// The Gemini TTS route end to end, on a real child server whose Gemini is a fake (test-support/fake-genai.mjs). The fake
// answers with the number of its call, so a cached answer and a new call can be told apart without spending anything.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
const REGISTER = fileURLToPath(new URL('../test-support/fake-genai-register.mjs', import.meta.url));

function start(port, env = {}) {
  const full = { ...process.env, PORT: String(port), HOST: '127.0.0.1', OPENAI_API_KEY: '', ELEVENLABS_API_KEY: '', LIVE_CALLS: '',
    GEMINI_STT: '', GEMINI_READ: '', REDIS_URL: '', GEMINI_TTS: '1', GOOGLE_CLOUD_PROJECT: 'test-project', ...env };
  const child = spawn(process.execPath, ['--import', REGISTER, SERVER], { env: full, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => { if (String(chunk).includes('KaasuPesu prototype')) resolve(child); });
    child.on('exit', (code) => reject(new Error(`server exited with code ${code}`)));
  });
}

const speak = (port, body) => fetch(`http://127.0.0.1:${port}/api/gemini-tts`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const read = async (response) => ({ status: response.status, cache: response.headers.get('x-cache'), body: await response.json() });

test('a repeated line is answered from the cache with no new Gemini call and no cap spent, and a pair at once spends one', async (t) => {
  const child = await start(8811, { GEMINI_TTS_PER_DAY: '2' });
  t.after(() => child.kill());
  const a = await read(await speak(8811, { text: 'vanakkam', tone: 'warmly' }));
  assert.equal(a.status, 200);
  assert.equal(a.cache, 'miss');
  const again = await read(await speak(8811, { text: 'vanakkam', tone: 'warmly' }));
  assert.equal(again.status, 200);
  assert.equal(again.cache, 'memory');
  assert.deepEqual(again.body, a.body, 'the same bytes, not a second Gemini answer');

  const pair = await Promise.all([speak(8811, { text: 'namaste' }), speak(8811, { text: 'namaste' })].map((p) => p.then(read)));
  assert.deepEqual(pair.map((answer) => answer.status), [200, 200]);
  assert.deepEqual(pair.map((answer) => answer.cache).sort(), ['joined', 'miss']);
  assert.deepEqual(pair[0].body, pair[1].body);

  const third = await read(await speak(8811, { text: 'a new line' }));
  assert.equal(third.status, 429, 'the cap of 2 was spent by the first line and the pair, and nothing else');
  assert.deepEqual(third.body, { error: 'daily_limit' });
  const cached = await read(await speak(8811, { text: 'vanakkam', tone: 'warmly' }));
  assert.equal(cached.status, 200, 'a cached line is still served when the cap is spent');
});

test('bad input is refused before the cache and the cap, and an answer that is not a WAV is never cached', async (t) => {
  const child = await start(8812, { GEMINI_TTS_PER_DAY: '1' });
  t.after(() => child.kill());
  assert.equal((await speak(8812, { text: 'x', tone: 'shouting' })).status, 400);
  assert.equal((await speak(8812, { text: '   ' })).status, 400);
  const broken = await read(await speak(8812, { text: 'broken' }));
  assert.equal(broken.status, 502);
  assert.deepEqual(broken.body, { error: 'tts_unusable' });
  const spent = await read(await speak(8812, { text: 'broken' }));
  assert.equal(spent.status, 429, 'the bad answer used the one slot, so it was not served from a cache');
});
