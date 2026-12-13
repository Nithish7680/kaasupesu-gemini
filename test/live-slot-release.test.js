// A live call's slot must come back, however the socket ends: a handshake that is refused, or a call that runs and closes.
// With LIVE_MAX_CALLS=1, a slot that leaks shows at once: the next ticket is answered "busy". Gemini is the fake of test-support.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
const REGISTER = fileURLToPath(new URL('../test-support/fake-genai-register.mjs', import.meta.url));
const HAS_WS = existsSync(fileURLToPath(new URL('../node_modules/ws/package.json', import.meta.url)));
const RAMESH = { billId: 'b-ramesh', contactId: 'ramesh', amount: 40000, billDate: '2026-10-12', promisedDate: null, language: 'hi' };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function start(port) {
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', OPENAI_API_KEY: '', ELEVENLABS_API_KEY: '', GEMINI_TTS: '', GEMINI_STT: '',
    GEMINI_READ: '', REDIS_URL: '', LIVE_CALLS: '1', GOOGLE_CLOUD_PROJECT: 'test-project', LIVE_MAX_CALLS: '1', LIVE_CALLS_PER_DAY: '100' };
  const child = spawn(process.execPath, ['--import', REGISTER, SERVER], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => { if (String(chunk).includes('KaasuPesu prototype')) resolve(child); });
    child.on('exit', (code) => reject(new Error(`server exited with code ${code}`)));
  });
}
const ticket = async (port) => {
  const response = await fetch(`http://127.0.0.1:${port}/api/live/ticket`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(RAMESH) });
  return { status: response.status, body: await response.json() };
};
// An upgrade request with a key that is not a WebSocket key: the server refuses the handshake with 400.
const badHandshake = (port, id) => new Promise((resolve, reject) => {
  const request = http.request({ host: '127.0.0.1', port, path: `/live?ticket=${id}`, headers: { Connection: 'Upgrade', Upgrade: 'websocket',
    'Sec-WebSocket-Key': 'not-a-key', 'Sec-WebSocket-Version': '13', Origin: `http://127.0.0.1:${port}` } });
  request.on('response', (response) => { response.resume(); resolve(response.statusCode); });
  request.on('upgrade', () => reject(new Error('the handshake was accepted')));
  request.on('error', () => resolve(0));
  request.end();
});

test('a refused handshake gives its slot back', { skip: !HAS_WS && 'ws is not installed: run npm ci' }, async (t) => {
  const child = await start(8818);
  t.after(() => child.kill());
  const first = await ticket(8818);
  assert.equal(first.status, 200);
  assert.notEqual(await badHandshake(8818, first.body.ticket), 0);
  await sleep(100);
  assert.equal((await ticket(8818)).status, 200, 'the next call is not told "busy"');
});

test('a call that opens holds its slot, and gives it back when it ends', { skip: !HAS_WS && 'ws is not installed: run npm ci' }, async (t) => {
  const child = await start(8819);
  t.after(() => child.kill());
  const { default: WebSocket } = await import('ws');
  const first = await ticket(8819);
  const socket = new WebSocket(`ws://127.0.0.1:8819/live?ticket=${first.body.ticket}`, { origin: 'http://127.0.0.1:8819' });
  await new Promise((resolve, reject) => { socket.on('open', resolve); socket.on('error', reject); });
  const whileOpen = await ticket(8819);
  assert.equal(whileOpen.status, 429, 'the call really opened: its slot is taken');
  assert.deepEqual(whileOpen.body, { error: 'busy' });
  socket.close();
  let after = { status: 0 };
  for (let i = 0; i < 40 && after.status !== 200; i += 1) {
    await sleep(50);
    after = await ticket(8819);
  }
  assert.equal(after.status, 200, 'the slot came back when the call ended');
});
