// The quiet phone-line ambience under KaasuPesu's voice on a live call. Only the noise maker is pure; the browser plays it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brownNoise, AMBIENCE_GAIN } from '../src/adapters/browser/live-client.js';

test('the ambience is soft brown noise: bounded, never silent, and changing slowly like a room or a phone line', () => {
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const noise = brownNoise(48000, random);
  assert.equal(noise.length, 48000);
  assert.ok(noise.every((sample) => sample >= -1 && sample <= 1));
  assert.ok(noise.some((sample) => Math.abs(sample) > 0.01), 'not silent');
  const step = noise.slice(1).reduce((sum, sample, i) => sum + Math.abs(sample - noise[i]), 0) / (noise.length - 1);
  assert.ok(step < 0.05, `changes slowly (mean step ${step})`);
  assert.ok(AMBIENCE_GAIN > 0 && AMBIENCE_GAIN <= 0.1, 'quiet: never over the words');
});
