// The live evaluation: each case plays a synthetic voice as the buyer on a real Gemini Live call through server.js,
// and keeps what Gemini heard, whether it called record_promise, what the gate answered, the reply gap and the cost.
// Each call is appended to a JSONL file as it ends, so a rerun skips what is done. It costs real money (about USD
// 0.006 a call at list price). Needs: npm ci, `gcloud auth application-default login`, GOOGLE_CLOUD_PROJECT in .env,
// the macOS voices Lekha, Vani and Rishi, and ffmpeg. The cases and the scoring: live-eval-cases.mjs, live-eval-score.mjs.
// Run:    node scripts/live-eval.mjs [--ids hi-1,ta-1] [--language ta] [--kind trap] [--repeat 3]
// Report: node scripts/live-eval.mjs --report
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { parseArgs } from 'node:util';
import { CASES } from './live-eval-cases.mjs';
import { observe, scoreCase, summarize } from './live-eval-score.mjs';
import { PAD_MS, requestTicket, runCall, startServer } from './live-lib.mjs';

const EVAL_DIR = new URL('../eval/', import.meta.url);
const CLIP_DIR = new URL('clips/', EVAL_DIR);
const RESULTS = new URL('live-eval.jsonl', EVAL_DIR);
const NOISE = 'anoisesrc=color=pink:amplitude=0.06:sample_rate=16000'; // steady background hiss, under the voice

const { values: opts } = parseArgs({ options: {
  ids: { type: 'string' }, language: { type: 'string' }, kind: { type: 'string' },
  repeat: { type: 'string', default: '1' }, report: { type: 'boolean', default: false },
} });

const freePort = () => new Promise((resolve) => {
  const probe = createServer();
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});

// The clip: the voice speaks the line, then 1.2 s of silence (or of the noise, for a noisy case), as 16 kHz PCM16.
function clipFor(testCase) {
  const out = new URL(`${testCase.id}.pcm`, CLIP_DIR);
  if (existsSync(out)) return readFileSync(out);
  mkdirSync(CLIP_DIR, { recursive: true });
  const aiff = new URL(`${testCase.id}.aiff`, CLIP_DIR).pathname;
  execFileSync('say', ['-v', testCase.voice, '-o', aiff, testCase.spoken]);
  const speech = `[0:a]aresample=16000,apad=pad_dur=${PAD_MS / 1000}`;
  const filter = testCase.noise ? `${speech}[s];${NOISE}[n];[s][n]amix=inputs=2:duration=first:normalize=0` : speech;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', aiff, '-filter_complex', filter, '-ar', '16000', '-ac', '1',
    '-f', 's16le', out.pathname]);
  rmSync(aiff);
  return readFileSync(out);
}

const readResults = () => (existsSync(RESULTS) ? readFileSync(RESULTS, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);

function selectedCases() {
  const ids = opts.ids ? new Set(opts.ids.split(',')) : null;
  return CASES.filter((c) => (!ids || ids.has(c.id)) && (!opts.language || c.language === opts.language)
    && (!opts.kind || c.kind === opts.kind));
}

const short = (text, max = 70) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const mark = (ok) => (ok ? 'ok' : 'NO');

function printRow(row, observed) {
  console.log(`${row.id}#${row.run} ${row.kind.padEnd(6)} live ${mark(row.okC)} (want ${row.want ?? 'none'}, got ${row.c ?? 'none'})`
    + ` | tool ${observed.toolResults.join('/') || '-'} | rules on heard ${mark(row.okB)} | reply ${observed.replyMs ?? '?'} ms`
    + ` | $${observed.usd.toFixed(4)} | heard: ${short(observed.heard || '(nothing)')}`);
}

function report() {
  const byId = new Map(CASES.map((c) => [c.id, c]));
  const rows = readResults().filter((r) => byId.has(r.id)).map((r) => scoreCase(byId.get(r.id), r.observed, r.run));
  const summary = summarize(rows);
  console.log('\nlanguage  calls  live-right  promises  false-promises(A/B/live)  traps-at-gate  usd      reply-ms(median)');
  for (const [language, t] of Object.entries(summary)) {
    const sorted = [...t.replyMs].sort((x, y) => x - y);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : '-';
    console.log(`${language.padEnd(9)} ${String(t.calls).padEnd(6)} ${`${t.correctC}/${t.calls}`.padEnd(11)} `
      + `${`${t.promisesRecorded}/${t.promisesWanted}`.padEnd(9)} ${`${t.falsePromisesA}/${t.falsePromisesB}/${t.falsePromisesC}`.padEnd(25)} `
      + `${`${t.trapsAtGate}/${t.traps}`.padEnd(14)} ${t.usd.toFixed(4).padEnd(8)} ${median}`);
  }
  const misses = rows.filter((row) => !row.okC || !row.okB);
  if (misses.length) console.log(`\nnot right live, or not right by the rules on what was heard:\n${misses.map((row) => `  ${row.id}#${row.run}: want ${row.want ?? 'none'}, rules on heard ${row.b ?? 'none'}, live ${row.c ?? 'none'}; heard "${row.heard}"`).join('\n')}`);
}

async function run() {
  const done = new Set(readResults().map((r) => `${r.id}#${r.run}`));
  const repeat = Math.max(1, Number(opts.repeat) || 1);
  const todo = selectedCases().flatMap((c) => Array.from({ length: repeat }, (_, i) => ({ testCase: c, run: i + 1 })))
    .filter(({ testCase, run: n }) => !done.has(`${testCase.id}#${n}`));
  console.log(`${todo.length} calls to make`);
  if (!todo.length) return;
  const port = await freePort();
  const server = await startServer(port);
  try {
    for (const { testCase, run: n } of todo) {
      try {
        const call = await runCall({ port, ticket: await requestTicket(port, testCase.bill), clip: clipFor(testCase) });
        const observed = observe(call);
        appendFileSync(RESULTS, `${JSON.stringify({ id: testCase.id, run: n, at: new Date().toISOString(), observed })}\n`);
        printRow(scoreCase(testCase, observed, n), observed);
      } catch (error) {
        console.error(`${testCase.id}#${n} failed, not recorded: ${error.message}`);
      }
    }
  } finally {
    server.kill();
  }
}

if (!opts.report) await run();
report();
