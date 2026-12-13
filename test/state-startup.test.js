// What the server prints and does at start, with and without Redis, on a real child process. The Redis here is a port
// that nothing listens on, so the test needs no Redis; Gemini is the fake of test-support.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
const REGISTER = fileURLToPath(new URL('../test-support/fake-genai-register.mjs', import.meta.url));
const PASSWORD = 's3cret-redis-password';

function start(port, env = {}) {
  const full = { ...process.env, PORT: String(port), HOST: '127.0.0.1', OPENAI_API_KEY: '', ELEVENLABS_API_KEY: '', LIVE_CALLS: '', GEMINI_STT: '',
    GEMINI_READ: '', GEMINI_TTS: '', GOOGLE_CLOUD_PROJECT: '', REDIS_URL: '', ...env };
  const child = spawn(process.execPath, ['--import', REGISTER, SERVER], { env: full, stdio: ['ignore', 'pipe', 'pipe'] });
  const output = { text: '' };
  child.stdout.on('data', (chunk) => { output.text += chunk; });
  child.stderr.on('data', (chunk) => { output.text += chunk; });
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => { if (output.text.includes('KaasuPesu prototype')) { clearInterval(timer); resolve({ child, output }); } }, 20);
    child.on('exit', (code) => { clearInterval(timer); reject(new Error(`server exited with code ${code}`)); });
  });
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// The start-up lines can arrive in more than one chunk, and stdout and stderr are two pipes: wait for the text, up to 2 s.
async function seen(output, pattern) {
  for (let i = 0; i < 100 && !pattern.test(output.text); i += 1) await sleep(20);
  return pattern.test(output.text);
}

test('with no REDIS_URL the start-up line says memory, and the keyless path is as before', async (t) => {
  const { child, output } = await start(8816);
  t.after(() => child.kill());
  assert.equal(await seen(output, /^ {2}state: memory$/m), true, output.text);
  assert.deepEqual(Object.keys(await (await fetch('http://127.0.0.1:8816/api/config')).json()),
    ['stt', 'tts', 'llm', 'live', 'geminiTts', 'geminiStt', 'geminiRead']);
});

test('with a Redis that cannot be reached, the server starts, says so once without the URL, and every cap and cache still works', async (t) => {
  const { child, output } = await start(8817, { REDIS_URL: `rediss://default:${PASSWORD}@127.0.0.1:6391`, REDIS_TIMEOUT_MS: '200',
    GEMINI_TTS: '1', GOOGLE_CLOUD_PROJECT: 'test-project', GEMINI_TTS_PER_DAY: '1' });
  t.after(() => child.kill());
  assert.equal(await seen(output, /^ {2}state: Redis \(127\.0\.0\.1:6391\)$/m), true, output.text);
  const speak = async (text) => {
    const response = await fetch('http://127.0.0.1:8817/api/gemini-tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
    return { status: response.status, cache: response.headers.get('x-cache') };
  };
  const started = Date.now();
  assert.deepEqual(await speak('vanakkam'), { status: 200, cache: 'miss' });
  assert.deepEqual(await speak('vanakkam'), { status: 200, cache: 'memory' });
  assert.deepEqual((await speak('another line')).status, 429, 'the cap of 1 still holds on memory');
  assert.ok(Date.now() - started < 3000, `three requests took ${Date.now() - started} ms`);
  assert.equal(await seen(output, /Redis check failed/), true, output.text);
  assert.equal(output.text.includes(PASSWORD), false, 'the password is nowhere in the output');
  assert.equal(output.text.includes('rediss://'), false, 'the URL is nowhere in the output');
});
