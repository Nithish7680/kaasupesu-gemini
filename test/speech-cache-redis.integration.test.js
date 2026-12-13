// The two cache tiers across two servers, on a real Redis and a fake Gemini. Skipped unless REDIS_TEST_URL is set.
// Server A answers a line (a miss) and writes it to Redis in the background. Server B starts with nothing in memory, so
// the same line comes from Redis (no Gemini call, no cap), and the next one from B's own memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createClient } from 'redis';

const REDIS = process.env.REDIS_TEST_URL;
const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
const REGISTER = fileURLToPath(new URL('../test-support/fake-genai-register.mjs', import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function start(port, prefix, perDay) {
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', OPENAI_API_KEY: '', ELEVENLABS_API_KEY: '', LIVE_CALLS: '', GEMINI_STT: '',
    GEMINI_READ: '', GEMINI_TTS: '1', GOOGLE_CLOUD_PROJECT: 'test-project', GEMINI_TTS_PER_DAY: String(perDay), REDIS_URL: REDIS, REDIS_PREFIX: prefix };
  const child = spawn(process.execPath, ['--import', REGISTER, SERVER], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => { if (String(chunk).includes('KaasuPesu prototype')) resolve(child); });
    child.on('exit', (code) => reject(new Error(`server exited with code ${code}`)));
  });
}
const speak = async (port, text) => {
  const response = await fetch(`http://127.0.0.1:${port}/api/gemini-tts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
  return { status: response.status, cache: response.headers.get('x-cache'), body: await response.json() };
};

test('a line written by one server is served by another from Redis, with no Gemini call and no cap', { skip: !REDIS && 'REDIS_TEST_URL is not set' }, async (t) => {
  const prefix = `kptest:${randomBytes(4).toString('hex')}:`;
  const raw = createClient({ url: REDIS });
  raw.on('error', () => {});
  await raw.connect();
  t.after(() => raw.destroy());
  const a = await start(8814, prefix, 1);
  t.after(() => a.kill());
  const first = await speak(8814, 'vanakkam');
  assert.deepEqual([first.status, first.cache], [200, 'miss']);
  for (let i = 0; i < 50 && (await raw.keys(`${prefix}tts:*`)).length === 0; i += 1) await sleep(50); // the write is in the background
  assert.equal((await raw.keys(`${prefix}tts:*`)).length, 1);

  const b = await start(8815, prefix, 1);
  t.after(() => b.kill());
  const fromRedis = await speak(8815, 'vanakkam');
  assert.deepEqual([fromRedis.status, fromRedis.cache], [200, 'shared']);
  assert.deepEqual(fromRedis.body, first.body, 'the same bytes, not a second Gemini answer');
  assert.deepEqual((await speak(8815, 'vanakkam')).cache, 'memory', 'the Redis hit filled the memory of B');
  const refused = await speak(8815, 'a different line');
  assert.equal(refused.status, 429, 'the cap of 1 is shared: A spent it, and the hits spent nothing');
});
