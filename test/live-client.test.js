// The street-market ambience under KaasuPesu's voice on a live call (the owner's choice, 6 Dec): a short recording of an
// Indian street market, looped by the browser. Only its settings and the file are checkable here; the browser plays it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { AMBIENCE_URL, AMBIENCE_GAIN } from '../src/adapters/browser/live-client.js';

test('the ambience is the street-market loop, small, an MP3, and never louder than the recording', () => {
  assert.equal(AMBIENCE_URL, '/sounds/street-market-ambience.mp3');
  const file = new URL(`../public${AMBIENCE_URL}`, import.meta.url);
  const bytes = readFileSync(file);
  assert.ok(statSync(file).size < 1_000_000, 'under 1 MB, so a call never waits on it');
  assert.ok(bytes.subarray(0, 3).toString('latin1') === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0), 'an MP3');
  assert.ok(AMBIENCE_GAIN > 0 && AMBIENCE_GAIN <= 0.15, 'a faint street sound: the owner found 0.9, then 0.3, too loud (6 Dec)');
});
