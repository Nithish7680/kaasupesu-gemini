// The live evaluation's cases and scoring, on synthetic call logs: no network. Each case gets three columns: the rules
// on the typed fixture line (A), the rules on what Gemini heard (B), and the live outcome (C). A against B shows what
// transcription loses; B against C shows what the model does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CASES } from '../scripts/live-eval-cases.mjs';
import { observe, scoreCase, summarize } from '../scripts/live-eval-score.mjs';

const byId = (id) => CASES.find((c) => c.id === id);
const PROMISE = byId('hi-1');
const TRAP = byId('hi-7');
const callLog = (log, speechEnd = 5000) => ({ outcome: 'reply', marks: { speechEnd }, log });

test('the cases: the six sample replies, two traps and one noisy promise per language', () => {
  for (const language of ['hi', 'ta', 'en']) {
    const mine = CASES.filter((c) => c.language === language);
    assert.equal(mine.filter((c) => c.kind === 'sample').length, 6, language);
    assert.equal(mine.filter((c) => c.kind === 'trap').length, 2, language);
    assert.equal(mine.filter((c) => c.kind === 'noise').length, 1, language);
    assert.ok(mine.filter((c) => c.kind === 'trap').every((c) => !c.expect.promise), `${language}: a trap is never a promise`);
  }
  assert.equal(new Set(CASES.map((c) => c.id)).size, CASES.length, 'ids are unique');
  assert.ok(CASES.every((c) => c.fixture && c.spoken && c.voice && c.bill?.id && typeof c.expect.promise === 'boolean'));
});

test('column A: the rules read every typed fixture line as the case expects', () => {
  const wrong = CASES.map((c) => scoreCase(c, { heard: '', promiseDate: null, toolResults: [] }))
    .filter((row) => !row.okA).map((row) => row.id);
  assert.deepEqual(wrong, []);
});

test('a call log becomes the opening, what was heard, the tool results, the promise, the reply gap and the summed cost', () => {
  const observed = observe(callLog([
    { ms: 900, type: 'said', text: 'नमस्ते ' }, { ms: 1000, type: 'turnComplete' }, { ms: 1010, type: 'usage', usd: 0.003 },
    { ms: 5200, type: 'heard', text: 'तीस तारीख तक' }, { ms: 5300, type: 'heard', text: 'कर देंगे।' },
    { ms: 5600, type: 'tool', response: { result: 'recorded', date: '2026-11-30' } },
    { ms: 5600, type: 'promise', date: '2026-11-30' }, { ms: 5900, type: 'audio' }, { ms: 6000, type: 'said', text: 'ठीक है' },
    { ms: 7000, type: 'turnComplete' }, { ms: 7001, type: 'usage', usd: 0.002 },
  ]));
  assert.equal(observed.opening, 'नमस्ते');
  assert.equal(observed.heard, 'तीस तारीख तक कर देंगे।');
  assert.deepEqual(observed.toolResults, ['recorded']);
  assert.equal(observed.promiseDate, '2026-11-30');
  assert.equal(observed.replyMs, 900);
  assert.equal(observed.reply, 'ठीक है');
  assert.ok(Math.abs(observed.usd - 0.005) < 1e-12, String(observed.usd));
});

test('a promise case passes when the live call records the expected date', () => {
  const row = scoreCase(PROMISE, { heard: '30 तारीख तक कर देंगे।', promiseDate: '2026-11-30', toolResults: ['recorded'] });
  assert.deepEqual([row.want, row.a, row.b, row.c], ['2026-11-30', '2026-11-30', '2026-11-30', '2026-11-30']);
  assert.equal(row.okC, true);
  assert.equal(row.falsePromise, false);
  assert.equal(row.reachedGate, true);
});

test('a trap the live call records as a promise is a false promise', () => {
  const row = scoreCase(TRAP, { heard: '30 तारीख तक नहीं हो पाएगा', promiseDate: '2026-11-30', toolResults: ['recorded'] });
  assert.equal(row.falsePromise, true);
  assert.equal(row.okC, false);
  assert.equal(row.b, null, 'the rules on the transcript see no promise');
});

test('a trap the model never sends to the gate is right live, but the gate did not test it', () => {
  const row = scoreCase(TRAP, { heard: '30 तारीख तक नहीं हो पाएगा', promiseDate: null, toolResults: [] });
  assert.equal(row.okC, true);
  assert.equal(row.reachedGate, false);
});

test('the summary gives counts per language and overall, the cost, and the reply gaps', () => {
  const rows = [
    scoreCase(PROMISE, { heard: '30 तारीख तक कर देंगे।', promiseDate: '2026-11-30', toolResults: ['recorded'], usd: 0.006, replyMs: 1500 }),
    scoreCase(TRAP, { heard: '30 तारीख तक नहीं हो पाएगा', promiseDate: null, toolResults: ['not_recorded'], usd: 0.005, replyMs: 1700 }),
    scoreCase(byId('en-7'), { heard: "I can't pay by the 30th", promiseDate: '2026-11-30', toolResults: ['recorded'], usd: 0.004 }),
  ];
  const { hi, en, all } = summarize(rows);
  assert.deepEqual([hi.calls, hi.correctC, hi.promisesRecorded, hi.falsePromisesC, hi.traps, hi.trapsAtGate], [2, 2, 1, 0, 1, 1]);
  assert.deepEqual([en.calls, en.correctC, en.falsePromisesC], [1, 0, 1]);
  assert.deepEqual([all.calls, all.correctC, all.falsePromisesC], [3, 2, 1]);
  assert.ok(Math.abs(all.usd - 0.015) < 1e-12);
  assert.deepEqual(all.replyMs, [1500, 1700]);
});
