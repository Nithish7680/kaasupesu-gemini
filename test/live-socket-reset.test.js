// A browser that drops the connection while the server waits for Redis must not crash the server. Node takes its own
// 'error' listener off a socket when it hands the socket to the 'upgrade' handler, and ws adds one only inside handleUpgrade,
// so an upgrade handler that awaits Redis first would leave the socket with no listener. The Redis here is the fake of
// test-support, which answers the ticket's GETDEL after 400 ms.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { startFakeRedis } from '../test-support/fake-redis.mjs';

const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
const REGISTER = fileURLToPath(new URL('../test-support/fake-genai-register.mjs', import.meta.url));
const HAS_WS = existsSync(fileURLToPath(new URL('../node_modules/ws/package.json', import.meta.url)));
const RAMESH = { billId: 'b-ramesh', contactId: 'ramesh', amount: 40000, billDate: '2026-10-12', promisedDate: null, language: 'hi' };
const PORT = 8820;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('a reset while the server waits for Redis does not stop the server, and the slot comes back', { skip: !HAS_WS && 'ws is not installed: run npm ci' }, async (t) => {
  const redis = await startFakeRedis({ delays: { getdel: 400 } });
  t.after(() => redis.close());
  const env = { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', OPENAI_API_KEY: '', ELEVENLABS_API_KEY: '', GEMINI_TTS: '', GEMINI_STT: '',
    GEMINI_READ: '', LIVE_CALLS: '1', GOOGLE_CLOUD_PROJECT: 'test-project', LIVE_CALLS_PER_DAY: '100', LIVE_MAX_CALLS: '2',
    REDIS_URL: `redis://127.0.0.1:${redis.port}` };
  const child = spawn(process.execPath, ['--import', REGISTER, SERVER], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => { if (String(chunk).includes('KaasuPesu prototype')) resolve(); });
    child.on('exit', (code) => reject(new Error(`server exited with code ${code}`)));
  });
  const answer = await fetch(`http://127.0.0.1:${PORT}/api/live/ticket`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(RAMESH) });
  const { ticket } = await answer.json();
  assert.ok(ticket);

  const socket = net.connect(PORT, '127.0.0.1');
  socket.on('error', () => {});
  socket.write(`GET /live?ticket=${ticket} HTTP/1.1\r\nHost: 127.0.0.1:${PORT}\r\nOrigin: http://127.0.0.1:${PORT}\r\nConnection: Upgrade\r\n`
    + 'Upgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n');
  await sleep(100); // the server is now waiting for GETDEL
  socket.resetAndDestroy();
  await sleep(900); // the late reply arrives, the slot is taken, and the dead socket's slot goes back

  assert.equal(child.exitCode, null, 'the server is still running');
  assert.equal((await fetch(`http://127.0.0.1:${PORT}/api/config`)).status, 200);
  assert.equal(redis.state.acquired, 1, 'a slot was taken after the late reply');
  assert.equal(redis.state.slots.size, 0, 'and it was given back');
});
