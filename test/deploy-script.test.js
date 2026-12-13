// The Cloud Run deploy script, run for real against a fake gcloud that records its arguments. Nothing is deployed. The
// script reads only the REDIS_URL and GOOGLE_CLOUD_PROJECT lines of .env, passes the URL to Cloud Run when it has one, and
// never prints it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../scripts/deploy-cloud-run.sh', import.meta.url));
const SECRET_URL = 'rediss://default:AbC123secretToken@eu1-test.upstash.io:6379';
const OTHER_SECRET = 'twilio-auth-token-must-never-be-read';

// A fresh checkout-shaped folder: scripts/deploy-cloud-run.sh, an optional .env, and a fake gcloud on the PATH.
function arrange({ dotenv = '', env = {}, serviceExists = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'kp-deploy-'));
  mkdirSync(path.join(root, 'scripts'));
  mkdirSync(path.join(root, 'bin'));
  copyFileSync(SCRIPT, path.join(root, 'scripts', 'deploy-cloud-run.sh'));
  if (dotenv) writeFileSync(path.join(root, '.env'), dotenv);
  const record = path.join(root, 'gcloud-calls.txt');
  const fake = `#!/bin/sh
printf '%s\\n' "$*" >> "${record}"
case "$*" in
  "config get-value account") echo tester@example.com ;;
  "projects describe"*) echo 123456 ;;
  "run deploy"*) : > "${root}/deployed" ;;
  "run services describe"*) if [ -n "${serviceExists ? '1' : ''}" ] || [ -f "${root}/deployed" ]; then echo https://kaasupesu-abc-el.a.run.app; else exit 1; fi ;;
esac
exit 0
`;
  writeFileSync(path.join(root, 'bin', 'gcloud'), fake);
  chmodSync(path.join(root, 'bin', 'gcloud'), 0o755);
  const run = spawnSync('sh', [path.join(root, 'scripts', 'deploy-cloud-run.sh')], { input: 'y\n', encoding: 'utf8',
    env: { PATH: `${path.join(root, 'bin')}:/usr/bin:/bin`, HOME: root, GOOGLE_CLOUD_PROJECT: '', REDIS_URL: '', VPC_NETWORK: '', VPC_SUBNET: '', ...env } });
  const calls = existsSync(record) ? readFileSync(record, 'utf8').split('\n').filter(Boolean) : []; // none if the script stopped first
  return { run, calls, deploy: calls.find((line) => line.startsWith('run deploy')) ?? '', output: `${run.stdout}${run.stderr}` };
}

test('the script is valid sh', () => {
  assert.equal(spawnSync('sh', ['-n', SCRIPT]).status, 0);
});

test('with no REDIS_URL, the deploy has no Redis variable and no network flags', () => {
  const { run, deploy } = arrange({ dotenv: 'GOOGLE_CLOUD_PROJECT=demo-project\n' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(deploy, /--set-env-vars \^;\^LIVE_CALLS=1;GOOGLE_CLOUD_PROJECT=demo-project;/);
  assert.equal(deploy.includes('REDIS_URL'), false);
  assert.equal(deploy.includes('--network'), false);
});

test('a REDIS_URL in .env goes to Cloud Run as a variable, is never printed, and no other line of .env is read', () => {
  const { run, calls, deploy, output } = arrange({ dotenv: `TWILIO_AUTH_TOKEN=${OTHER_SECRET}\nGOOGLE_CLOUD_PROJECT=demo-project\nREDIS_URL=${SECRET_URL}\n` });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(deploy.includes(`;REDIS_URL=${SECRET_URL}`), 'the URL reaches the deploy');
  assert.equal(output.includes('AbC123secretToken'), false, 'the script never prints the URL');
  assert.equal(calls.join('\n').includes(OTHER_SECRET), false);
  assert.equal(output.includes(OTHER_SECRET), false);
  assert.match(output, /Redis: on/);
});

test('a quoted URL in .env loses its quotes, and the shell value wins over .env', () => {
  const quoted = arrange({ dotenv: `GOOGLE_CLOUD_PROJECT=demo-project\nREDIS_URL="${SECRET_URL}"\n` });
  assert.ok(quoted.deploy.includes(`;REDIS_URL=${SECRET_URL}`));
  assert.equal(quoted.deploy.includes('"'), false);
  const fromShell = arrange({ dotenv: 'GOOGLE_CLOUD_PROJECT=demo-project\nREDIS_URL=rediss://from-file\n', env: { REDIS_URL: 'rediss://from-shell' } });
  assert.ok(fromShell.deploy.includes(';REDIS_URL=rediss://from-shell'));
  assert.equal(fromShell.deploy.includes('from-file'), false);
});

test('the network flags are added only when both VPC_NETWORK and VPC_SUBNET are set, and keep the internet for Gemini', () => {
  const both = arrange({ dotenv: 'GOOGLE_CLOUD_PROJECT=demo-project\n', env: { VPC_NETWORK: 'default', VPC_SUBNET: 'run-subnet' } });
  assert.match(both.deploy, /--network default --subnet run-subnet --vpc-egress private-ranges-only/);
  const one = arrange({ dotenv: 'GOOGLE_CLOUD_PROJECT=demo-project\n', env: { VPC_NETWORK: 'default' } });
  assert.equal(one.deploy.includes('--network'), false);
});

test('the script never sources .env and never prints the URL variable', () => {
  const text = readFileSync(SCRIPT, 'utf8');
  assert.doesNotMatch(text, /^\s*(\.|source)\s+\.?\/?\.env/m);
  assert.doesNotMatch(text, /(echo|printf)[^\n]*\$\{?REDIS_URL/);
});

test('the REDIS_URL line may have spaces around the = sign, as server.js allows, and a Windows line end is dropped', () => {
  const spaced = arrange({ dotenv: `GOOGLE_CLOUD_PROJECT=demo-project\nREDIS_URL = ${SECRET_URL}  \n` });
  assert.equal(spaced.run.status, 0, spaced.run.stderr);
  assert.ok(spaced.deploy.includes(`;REDIS_URL=${SECRET_URL}`) && !spaced.deploy.includes(`${SECRET_URL} `), spaced.deploy);
  const windows = arrange({ dotenv: `GOOGLE_CLOUD_PROJECT=demo-project\nREDIS_URL=${SECRET_URL}\r\n` });
  assert.ok(windows.deploy.includes(`;REDIS_URL=${SECRET_URL}`));
  assert.equal(windows.deploy.includes('\r'), false);
});

test('a URL with a semicolon is refused before anything is deployed, and the message never shows it', () => {
  const secret = 'rediss://default:pa;ss-word-xyz@semi.example.com:6379';
  for (const { dotenv, env } of [{ dotenv: `GOOGLE_CLOUD_PROJECT=demo-project\nREDIS_URL=${secret}\n`, env: {} },
    { dotenv: 'GOOGLE_CLOUD_PROJECT=demo-project\n', env: { REDIS_URL: secret } }]) {
    const { run, deploy, output } = arrange({ dotenv, env });
    assert.notEqual(run.status, 0);
    assert.equal(deploy, '', 'no deploy call was made');
    assert.match(output, /semicolon/);
    assert.ok(!output.includes('pa;ss-word-xyz') && !output.includes('semi.example.com'), output);
  }
});

// On 13 Dec the Mac slept between the two steps of a redeploy. The new revision had no PUBLIC_HOST for 2.5 hours, so it
// answered 403 on its public names. Nobody visited in that time. A redeploy now sends PUBLIC_HOST with the first step.
test('a redeploy sends PUBLIC_HOST with the first step, so the new revision never answers 403, and runs no second update', () => {
  const { run, calls, deploy } = arrange({ dotenv: 'GOOGLE_CLOUD_PROJECT=demo-project\n' });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(deploy.includes(';PUBLIC_HOST=kaasupesu-123456.asia-south1.run.app,kaasupesu-abc-el.a.run.app'), deploy);
  assert.equal(calls.some((line) => line.startsWith('run services update')), false, calls.join('\n'));
});

test('the first deploy of a new service sets PUBLIC_HOST in a second step, once Cloud Run has named it', () => {
  const { run, calls, deploy } = arrange({ dotenv: 'GOOGLE_CLOUD_PROJECT=demo-project\n', serviceExists: false });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(deploy.includes('PUBLIC_HOST'), false);
  const update = calls.find((line) => line.startsWith('run services update')) ?? '';
  assert.ok(update.includes('PUBLIC_HOST=kaasupesu-123456.asia-south1.run.app,kaasupesu-abc-el.a.run.app'), update);
});
