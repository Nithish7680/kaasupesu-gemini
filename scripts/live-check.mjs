// End-to-end check of a live call without a browser. It starts server.js with LIVE_CALLS=1, asks for a ticket, opens
// the /live socket as the page does, waits for the opening lines of KaasuPesu, plays the Hindi promise clip of Spike 1
// as the buyer, and waits for the promise. It talks to real Gemini, so each run costs a few rupees.
// Needs: npm ci, `gcloud auth application-default login`, GOOGLE_CLOUD_PROJECT in .env, `sh spikes/spike1/make-clips.sh`.
// Run: node scripts/live-check.mjs
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const PORT = Number(process.env.LIVE_CHECK_PORT) || 8798;
const BASE = `http://127.0.0.1:${PORT}`;
const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
const CLIP = new URL('../spikes/spike1/clips/promise.pcm', import.meta.url);
const FRAME_BYTES = 1280; // 40 ms of 16 kHz PCM16
const FRAME_MS = 40;
const CHECK_TIMEOUT_MS = 90_000;
const AFTER_PROMISE_MS = 4000; // let the confirmation play a little before hanging up
const RAMESH = { billId: 'b-ramesh', contactId: 'ramesh', amount: 40000, billDate: '2026-10-12', promisedDate: null, language: 'hi' };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function startServer() {
  const env = { ...process.env, LIVE_CALLS: '1', PORT: String(PORT), HOST: '127.0.0.1' };
  const child = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      const text = String(chunk);
      if (text.includes('live calls: Gemini Live')) resolve(child);
      if (text.includes('live calls: off')) reject(new Error('Live is off: is GOOGLE_CLOUD_PROJECT set in .env?'));
    });
    child.on('exit', (code) => reject(new Error(`server exited with code ${code}`)));
  });
}

async function streamClip(socket) {
  const pcm = readFileSync(CLIP);
  for (let i = 0; i < pcm.length; i += FRAME_BYTES) {
    socket.send(pcm.subarray(i, i + FRAME_BYTES));
    await sleep(FRAME_MS);
  }
}

function runCall(ticket) {
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/live?ticket=${ticket}`, { origin: BASE });
  const started = Date.now();
  const log = [];
  return new Promise((resolve) => {
    let clipStarted = false;
    let clipEnd = 0;
    const finish = (outcome) => { clearTimeout(timer); socket.close(); resolve({ outcome, log, clipEnd }); };
    const timer = setTimeout(() => finish('timeout'), CHECK_TIMEOUT_MS);
    socket.on('message', async (data) => {
      const event = JSON.parse(String(data));
      const { type, text, response, date, usd, reason } = event;
      log.push({ ms: Date.now() - started, type, text, response, date, usd, reason });
      if (type === 'turnComplete' && !clipStarted) {
        clipStarted = true;
        await streamClip(socket);
        clipEnd = Date.now() - started;
      }
      if (type === 'promise') setTimeout(() => finish('promise'), AFTER_PROMISE_MS);
      if (type === 'ended' || type === 'error') finish(type === 'error' ? `error: ${event.message}` : `ended: ${reason}`);
    });
    socket.on('error', (error) => finish(`socket error: ${error.message}`));
  });
}

function report({ outcome, log, clipEnd }) {
  const count = (type) => log.filter((event) => event.type === type).length;
  const firstReply = log.find((event) => event.type === 'audio' && clipEnd && event.ms > clipEnd);
  const tool = log.find((event) => event.type === 'tool');
  const promise = log.find((event) => event.type === 'promise');
  const usage = log.filter((event) => event.type === 'usage').at(-1);
  const joined = (type, separator) => log.filter((event) => event.type === type).map((event) => event.text).join(separator);
  console.log(`outcome: ${outcome}`);
  console.log(`audio chunks from Gemini: ${count('audio')}; turns completed: ${count('turnComplete')}`);
  console.log(`heard: ${joined('heard', ' | ') || '(nothing)'}`);
  console.log(`tool: ${tool ? JSON.stringify(tool.response) : '(no tool call)'}`);
  console.log(`promise: ${promise?.date ?? '(none)'}`);
  console.log(`first reply audio after the clip ended: ${firstReply ? `${firstReply.ms - clipEnd} ms` : '?'} (the clip ends with 1.2 s of silence)`);
  console.log(`usage, last message: ${usage ? `USD ${usage.usd.toFixed(4)}` : '(none)'}`);
  console.log(`said: ${joined('said', '').slice(0, 500) || '(nothing)'}`);
  const pass = outcome === 'promise' && promise?.date === '2026-11-30' && tool?.response?.result === 'recorded';
  console.log(pass ? 'PASS' : 'FAIL');
  return pass;
}

const server = await startServer();
try {
  const response = await fetch(`${BASE}/api/live/ticket`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(RAMESH),
  });
  if (!response.ok) throw new Error(`ticket refused: ${response.status} ${await response.text()}`);
  const { ticket } = await response.json();
  process.exitCode = report(await runCall(ticket)) ? 0 : 1;
} catch (error) {
  console.error(`live-check failed: ${error.message}`);
  process.exitCode = 2;
} finally {
  server.kill();
}
