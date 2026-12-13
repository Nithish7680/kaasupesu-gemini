// A test that starts server.js must say what REDIS_URL is, because server.js reads .env and the owner's .env can hold the
// URL of a real Redis. Without this, `npm test` on the owner's machine would send commands to that database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('./', import.meta.url));

test('every test that starts the server sets REDIS_URL itself', () => {
  const starters = readdirSync(DIR).filter((name) => name.endsWith('.test.js') && name !== 'no-real-redis-in-tests.test.js')
    .filter((name) => /spawn\(/.test(readFileSync(DIR + name, 'utf8')) && /server\.js|SERVER\b/.test(readFileSync(DIR + name, 'utf8')))
    .filter((name) => !/spawnSync\('sh'/.test(readFileSync(DIR + name, 'utf8')));
  assert.ok(starters.length >= 5, `found ${starters.join(', ')}`);
  const unsafe = starters.filter((name) => !readFileSync(DIR + name, 'utf8').includes('REDIS_URL'));
  assert.deepEqual(unsafe, []);
});
