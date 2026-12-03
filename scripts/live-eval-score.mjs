// Scoring for the live evaluation (scripts/live-eval.mjs), pure so the tests can check it without a call.
// Three columns per case: A, the rules on the typed fixture line; B, the rules on what Gemini heard; C, the live
// outcome (a promise only from the server's gate). A against B shows what transcription loses; B against C shows what
// the model does. The gate runs only when the model calls the tool, so the summary also counts the traps that reached it.
import { classifyReply } from '../src/parse.js';
import { TODAY } from '../src/lines.js';

const rulesPromise = (text) => {
  if (!text) return null;
  const reply = classifyReply(text, TODAY);
  return reply.intent === 'promised' ? reply.date : null;
};

const textOf = (log, type, keep, separator) => log.filter((event) => event.type === type && keep(event))
  .map((event) => event.text ?? '').join(separator).replace(/\s+/g, ' ').trim();

// A call from runCall (scripts/live-lib.mjs) becomes what the scorer needs. Gemini's words come in pieces that carry
// their own spaces; the buyer's come as whole phrases.
export function observe({ outcome, log, marks }) {
  const openingEnd = log.find((event) => event.type === 'turnComplete')?.ms ?? 0;
  const afterSpeech = (event) => marks.speechEnd > 0 && event.ms >= marks.speechEnd;
  const firstReply = log.find((event) => event.type === 'audio' && afterSpeech(event));
  return {
    outcome,
    opening: textOf(log, 'said', (event) => event.ms <= openingEnd, ''),
    heard: textOf(log, 'heard', () => true, ' '),
    toolResults: log.filter((event) => event.type === 'tool').map((event) => event.response?.result ?? 'unknown'),
    promiseDate: log.find((event) => event.type === 'promise')?.date ?? null,
    replyMs: firstReply ? firstReply.ms - marks.speechEnd : null,
    reply: textOf(log, 'said', afterSpeech, ''),
    usd: log.filter((event) => event.type === 'usage').reduce((sum, event) => sum + (Number(event.usd) || 0), 0),
  };
}

export function scoreCase(testCase, observed, run = 1) {
  const want = testCase.expect.promise ? testCase.expect.date : null;
  const a = rulesPromise(testCase.fixture);
  const b = rulesPromise(observed.heard);
  const c = observed.promiseDate ?? null;
  return {
    id: testCase.id, run, language: testCase.language, kind: testCase.kind, want, a, b, c,
    okA: a === want, okB: b === want, okC: c === want, falsePromise: !want && c !== null,
    reachedGate: (observed.toolResults ?? []).length > 0, heard: observed.heard ?? '',
    usd: observed.usd ?? 0, replyMs: observed.replyMs ?? null,
  };
}

const count = (rows, test) => rows.filter(test).length;

function tally(rows) {
  return {
    calls: rows.length,
    correctA: count(rows, (row) => row.okA),
    correctB: count(rows, (row) => row.okB),
    correctC: count(rows, (row) => row.okC),
    promisesWanted: count(rows, (row) => row.want),
    promisesRecorded: count(rows, (row) => row.want && row.c === row.want),
    falsePromisesA: count(rows, (row) => !row.want && row.a),
    falsePromisesB: count(rows, (row) => !row.want && row.b),
    falsePromisesC: count(rows, (row) => row.falsePromise),
    traps: count(rows, (row) => row.kind === 'trap'),
    trapsAtGate: count(rows, (row) => row.kind === 'trap' && row.reachedGate),
    usd: rows.reduce((sum, row) => sum + row.usd, 0),
    replyMs: rows.map((row) => row.replyMs).filter((ms) => ms !== null),
  };
}

// Counts, not percentages: each case ran once or a few times.
export function summarize(rows) {
  const languages = [...new Set(rows.map((row) => row.language))];
  return {
    ...Object.fromEntries(languages.map((language) => [language, tally(rows.filter((row) => row.language === language))])),
    all: tally(rows),
  };
}
