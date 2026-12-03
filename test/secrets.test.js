// Done-means row 6: no key reaches git or the browser. The scan looks for key-shaped strings and for the values of the
// local .env in every tracked file, and a server started with made-up keys must never send them back. Findings name the
// file and the kind of key, never the value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { envValues, findSecrets, scanRepo } from '../scripts/secret-scan.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Made up for this test, shaped like the real ones.
const FAKE = Object.freeze({
  OPENAI_API_KEY: `sk-proj-${'A1b2C3d4'.repeat(6)}`,
  ELEVENLABS_API_KEY: `sk_${'0a1b2c3d'.repeat(6)}`,
  WISPR_API_KEY: `fl-${'Z9y8X7w6'.repeat(5)}`,
});

// The samples are put together at run time, so this file does not trip its own scan.
test('the scan finds key-shaped strings and the given values, and names only the kind', () => {
  const text = [`const a = '${FAKE.OPENAI_API_KEY}';`, `google: AIza${'x'.repeat(35)}`,
    `-----BEGIN ${'PRIVATE'} KEY-----`, `"private${'_'}key": "abc"`, `token ghp_${'a'.repeat(36)}`, 'plain words only'].join('\n');
  const kinds = findSecrets(text, ['my-own-value-12345']).map((finding) => finding.kind);
  assert.deepEqual(kinds, ['openai-key', 'google-api-key', 'private-key', 'private-key-json', 'github-token']);
  assert.deepEqual(findSecrets('the value my-own-value-12345 leaked', ['my-own-value-12345']).map((f) => f.kind), ['env-value']);
  assert.ok(findSecrets(text, []).every((finding) => !JSON.stringify(finding).includes(FAKE.OPENAI_API_KEY)), 'no value in a finding');
});

test('only .env values long enough to be keys are compared; empty ones and public settings are skipped', () => {
  assert.deepEqual(envValues('A=\nB=short\nC=a-long-enough-value\n# D=commented-out-value\nE="quoted-long-value"\n'),
    ['a-long-enough-value', 'quoted-long-value']);
  assert.deepEqual(envValues('GOOGLE_CLOUD_PROJECT=a-public-project-id\nGOOGLE_CLOUD_LOCATION=asia-south1-long\n'), []);
});

test('no tracked file carries a key-shaped string or a value of the local .env', () => {
  assert.deepEqual(scanRepo(ROOT), []);
});

function freePort() {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
  });
}

test('a server with keys never sends them: the page, its scripts and the config', async () => {
  const port = await freePort();
  const env = { ...process.env, ...FAKE, LIVE_CALLS: '', HOST: '127.0.0.1', PORT: String(port) };
  const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((resolve, reject) => {
      child.stdout.on('data', (chunk) => String(chunk).includes('KaasuPesu prototype') && resolve());
      child.once('exit', (code) => reject(new Error(`server.js exited with code ${code}`)));
    });
    const paths = ['/', '/app.js', '/api/config', '/src/adapters/browser/live-client.js', '/src/lines.js'];
    const bodies = await Promise.all(paths.map(async (pathname) => {
      const response = await fetch(`http://127.0.0.1:${port}${pathname}`);
      return [pathname, response.status, await response.text()];
    }));
    assert.deepEqual(bodies.filter(([, status]) => status !== 200).map(([pathname]) => pathname), []);
    const leaks = bodies.filter(([, , body]) => findSecrets(body, Object.values(FAKE)).length > 0).map(([pathname]) => pathname);
    assert.deepEqual(leaks, []);
  } finally {
    child.kill();
  }
});
