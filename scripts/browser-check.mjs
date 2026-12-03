// The browser check: the page in headless Chromium, driven like a person would, through server.js.
//   keyless  no keys and no live calls: the simulated demo from the owner's note to "Promise at" and Bills Promised.
//   demo     live on real Gemini: the owner's note, the read-back, "Aamaa", and Ramesh's call in Hindi.
//   priya    live: Bills -> Call Priya, in Tamil.         john: Bills -> Call John, in English.
//   bargein  live: the demo, with the buyer cutting into the opening.
// A fake microphone (an init script) plays a synthetic clip as the buyer once the opening has played. The live modes
// cost about USD 0.01 a call. Needs playwright-core with its Chromium; set PLAYWRIGHT_CORE to its folder if it is not
// installed here. Clips: `sh spikes/spike1/make-clips.sh`, and `node scripts/live-eval.mjs --ids ta-1,en-1` for Tamil
// and English.
// Run: PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core node scripts/browser-check.mjs priya
// BASE_URL=https://… runs a live mode against a deployed service instead of a local server.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODE = process.argv[2] ?? 'keyless';
const LIVE = MODE !== 'keyless';
const WHO = ['priya', 'john'].includes(MODE) ? MODE : null;
const CLIP_FILE = WHO ? `eval/clips/${WHO === 'priya' ? 'ta-1' : 'en-1'}.pcm` : 'spikes/spike1/clips/promise.pcm';
const NO_KEYS = { OPENAI_API_KEY: '', ELEVENLABS_API_KEY: '', WISPR_API_KEY: '', GEMINI_API_KEY: '' };
const VOICE_RATE = 24000;
const { chromium } = await import(process.env.PLAYWRIGHT_CORE
  ? pathToFileURL(path.join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href : 'playwright-core');

const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: Boolean(ok), detail });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const freePort = () => new Promise((resolve) => {
  const probe = createServer();
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});

// The page's microphone is a MediaStreamDestination; window.__speak plays 16 kHz PCM16 into it.
const FAKE_MIC = () => {
  const context = new AudioContext();
  const destination = context.createMediaStreamDestination();
  navigator.mediaDevices.getUserMedia = async () => { await context.resume(); return destination.stream; };
  window.__speak = async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    const buffer = context.createBuffer(1, bytes.length >> 1, 16000);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < channel.length; i += 1) channel[i] = view.getInt16(i * 2, true) / 0x8000;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(destination);
    source.start();
  };
};

async function startServer(port) {
  const env = { ...process.env, ...NO_KEYS, LIVE_CALLS: LIVE ? '1' : '', HOST: '127.0.0.1', PORT: String(port) };
  const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server.js did not start')), 10000);
    child.stdout.on('data', (chunk) => { if (String(chunk).includes('live calls:')) { clearTimeout(timer); resolve(); } });
  });
  return child;
}

// What the socket carries, to time the clip after the opening has played.
function watchSocket(page) {
  const wire = { types: [], ended: null, sentFrames: 0, firstAudioAt: 0, openingMs: 0, openingDone: 0 };
  page.on('websocket', (socket) => {
    socket.on('framesent', ({ payload }) => { if (typeof payload !== 'string') wire.sentFrames += 1; });
    socket.on('framereceived', ({ payload }) => {
      const event = JSON.parse(String(payload));
      wire.types.push(event.type);
      if (event.type === 'ended') wire.ended = event.reason;
      if (event.type === 'audio' && !wire.openingDone) {
        wire.firstAudioAt ||= Date.now();
        wire.openingMs += (Buffer.from(event.data, 'base64').length / 2 / VOICE_RATE) * 1000;
      }
      if (event.type === 'turnComplete' && !wire.openingDone) wire.openingDone = Date.now();
    });
  });
  return wire;
}

const textOf = (page, id) => page.textContent(`#${id}`);
const waitText = (page, id, pattern, timeout = 5000) => page.waitForFunction(
  ([elementId, source]) => new RegExp(source).test(document.getElementById(elementId).textContent), [id, pattern.source], { timeout });

async function placeCall(page) {
  if (WHO) {
    await page.click('[data-tab="bills"]');
    await page.click(`[data-action="call-bill"][data-bill="b-${WHO}"]`);
    return;
  }
  await page.click('.chip:has-text("Say the script")');
  await waitText(page, 'owner-screen', /pannattuma|பண்ணட்டுமா/);
  await page.click('.chip:has-text("Aamaa")');
}

async function speakAfterOpening(page, wire) {
  if (MODE === 'bargein') {
    while (!wire.firstAudioAt) await sleep(50);
    await sleep(1500);
  } else {
    const start = Date.now();
    while (!wire.openingDone && Date.now() - start < 30000) await sleep(50);
    check('Gemini spoke the opening and ended its turn', wire.openingDone > 0);
    await sleep(Math.max(0, wire.firstAudioAt + wire.openingMs + 400 - Date.now()) + 600);
  }
  await page.evaluate((clip) => window.__speak(clip), readFileSync(path.join(ROOT, CLIP_FILE)).toString('base64'));
}

async function checkOutcome(page, buyer, turns) {
  await page.click('[data-tab="owner"]');
  const owner = await textOf(page, 'owner-screen');
  check('Owner chat has the summary with the promise moment', /Promise at 0:\d\d/.test(owner), owner.slice(-300));
  await page.click('[data-tab="bills"]');
  check(`Bills shows ${WHO ?? 'Ramesh'} promised for 30 November`, /promised 30 November/.test(await textOf(page, 'owner-screen')));
  if (!LIVE) return;
  check('the words of the buyer show', turns.some((turn) => turn.startsWith('buyer') && /30/.test(turn)), turns.join(' | '));
  check('the tool call shows as recorded for 30 November', turns.some((turn) => /record_promise → recorded \(30 November\)/.test(turn)));
  check('the call-end note gives the reply gaps', /Reply gaps: \d+\.\d s/.test(buyer), buyer.slice(-200));
}

async function runLive(page, wire) {
  await waitText(page, 'mode', /Gemini Live calls/);
  await placeCall(page);
  await waitText(page, 'buyer-screen', /Gemini Live/);
  await speakAfterOpening(page, wire);
  await waitText(page, 'buyer-screen', /Call ended/, 60000);
  const turns = await page.$$eval('#buyer-screen .turn', (items) => items.map((li) => `${li.className.replace('turn ', '')}: ${li.querySelector('div').textContent.trim()}`));
  turns.forEach((turn) => console.log(`  ${turn}`));
  check('mic audio went up the socket', wire.sentFrames > 50, String(wire.sentFrames));
  if (MODE === 'bargein') return void check('the buyer cut in: interrupted arrived', wire.types.includes('interrupted'));
  // English lines carry no separate English gloss.
  if (WHO !== 'john') check('the opening shows with its English gloss', (await page.$$('#buyer-screen .turn.agent .gloss')).length >= 1);
  check('the call hung up by itself after the confirmation', wire.ended === 'hangup', String(wire.ended));
  await checkOutcome(page, await textOf(page, 'buyer-screen'), turns);
}

async function runKeyless(page) {
  await placeCall(page);
  await waitText(page, 'buyer-screen', /On call/);
  await page.click('#buyer-screen .chip:has-text("30")');
  await page.waitForSelector('#buyer-screen .chip:has-text("Haan")');
  await page.click('#buyer-screen .chip:has-text("Haan")');
  await waitText(page, 'buyer-screen', /Call ended/);
  check('the simulated call sends the WhatsApp bill', (await page.$('#buyer-screen .wa')) !== null);
  await checkOutcome(page, '', []);
}

const BASE_URL = process.env.BASE_URL ?? '';
const port = BASE_URL ? 0 : await freePort();
const server = BASE_URL ? null : await startServer(port);
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const errors = [];
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await page.addInitScript(FAKE_MIC);
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(String(error)));
  const wire = watchSocket(page);
  await page.goto(BASE_URL || `http://localhost:${port}/`);
  await (LIVE ? runLive(page, wire) : runKeyless(page));
} catch (error) {
  check('the run finished', false, error.message);
} finally {
  await browser.close();
  server?.kill();
}
check('zero console errors', errors.length === 0, errors.join(' | '));
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.ok ? '' : ` -- ${r.detail}`}`);
const passed = results.filter((r) => r.ok).length;
console.log(`browser-check ${MODE}: ${passed}/${results.length}`);
process.exitCode = passed === results.length ? 0 : 1;
