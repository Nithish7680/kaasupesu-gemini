// Shared by the live checks (live-check.mjs, live-eval.mjs): start server.js with live calls on, ask for a ticket as
// the page does, and run one call over the /live socket with a clip as the buyer. Each call talks to real Gemini.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
const FRAME_BYTES = 1280; // 40 ms of 16 kHz PCM16
const FRAME_MS = 40;
export const PAD_MS = 1200; // every clip ends with 1.2 s of silence
const PAD_BYTES = (PAD_MS / FRAME_MS) * FRAME_BYTES;
const REPLY_GRACE_MS = 800; // the usage report arrives just after the turn ends
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function startServer(port) {
  const env = { ...process.env, LIVE_CALLS: '1', REDIS_URL: '', PORT: String(port), HOST: '127.0.0.1' }; // the caps stay in memory: a check never spends a Redis plan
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

export async function requestTicket(port, bill) {
  const response = await fetch(`http://127.0.0.1:${port}/api/live/ticket`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ billId: bill.id, contactId: bill.contactId, amount: bill.amount, billDate: bill.billDate,
      promisedDate: bill.promisedDate ?? null, language: bill.language ?? null }),
  });
  if (!response.ok) throw new Error(`ticket refused: ${response.status} ${await response.text()}`);
  return (await response.json()).ticket;
}

// Each event is kept with its time in ms since the socket opened; the audio itself is dropped.
const entry = (ms, event) => (event.type === 'audio' ? { ms, type: 'audio' } : {
  ms, type: event.type, text: event.text, response: event.response, date: event.date, usd: event.usd,
  reason: event.reason, message: event.message,
});

// Waits for the opening to end, plays the clip as the buyer in real time, and ends the call when the first turn after
// the buyer's speech ends (or `replyWaitMs` after the clip). marks.speechEnd is when the clip's speech stopped.
export function runCall({ port, ticket, clip, replyWaitMs = 25_000, callTimeoutMs = 90_000 }) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/live?ticket=${ticket}`, { origin: `http://127.0.0.1:${port}` });
  const started = Date.now();
  const now = () => Date.now() - started;
  const log = [];
  const marks = { speechEnd: 0, clipEnd: 0 };
  return new Promise((resolve) => {
    let done = false;
    let speaking = false;
    const timers = [];
    const finish = (outcome) => {
      if (done) return;
      done = true;
      timers.forEach(clearTimeout);
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'end' }));
      setTimeout(() => socket.terminate(), 500);
      resolve({ outcome, log, marks });
    };
    const play = async () => {
      speaking = true;
      for (let i = 0; i < clip.length && !done; i += FRAME_BYTES) {
        if (!marks.speechEnd && i >= clip.length - PAD_BYTES) marks.speechEnd = now();
        socket.send(clip.subarray(i, i + FRAME_BYTES));
        await sleep(FRAME_MS);
      }
      marks.clipEnd = now();
      timers.push(setTimeout(() => finish('no-reply-turn'), replyWaitMs));
    };
    timers.push(setTimeout(() => finish('timeout'), callTimeoutMs));
    socket.on('message', (data) => {
      const event = JSON.parse(String(data));
      log.push(entry(now(), event));
      if (event.type === 'turnComplete' && !speaking) play();
      else if (event.type === 'turnComplete' && marks.speechEnd) timers.push(setTimeout(() => finish('reply'), REPLY_GRACE_MS));
      if (event.type === 'ended') finish(`ended: ${event.reason}`);
    });
    socket.on('error', (error) => finish(`socket error: ${error.message}`));
  });
}
