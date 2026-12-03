// The secret scan (Done-means row 6, and the check before any push or submission): every tracked file is searched for
// key-shaped strings and for the values of the local .env. A finding names the file, the line and the kind of key,
// never the value.
// Usage: node scripts/secret-scan.mjs   Prints each finding, and exits 1 if there is any.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIN_VALUE_LENGTH = 12; // shorter values (a port, a flag) are not keys
// Settings that are public by design: the docs name them, so their values are not compared.
const PUBLIC_SETTINGS = new Set(['HOST', 'PORT', 'LIVE_CALLS', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION',
  'SMOKE_PORT', 'LIVE_CHECK_PORT', 'PUBLIC_HOST', 'LIVE_MAX_CALLS', 'LIVE_CALLS_PER_DAY', 'LIVE_CALL_MAX_S']);
export const PATTERNS = Object.freeze([
  ['openai-key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/],
  ['elevenlabs-key', /\bsk_[a-f0-9]{40,}/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}/],
  ['private-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['private-key-json', /"private_key"\s*:/],
  ['refresh-token-json', /"refresh_token"\s*:/],
  ['github-token', /\bgh[pousr]_[A-Za-z0-9]{36,}/],
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['slack-token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
]);

const lineOf = (text, index) => text.slice(0, index).split('\n').length;

// One finding for each kind of key found, then one for each given value found: { kind, line }.
export function findSecrets(text, values) {
  const shaped = PATTERNS.flatMap(([kind, pattern]) => {
    const match = pattern.exec(text);
    return match ? [{ kind, line: lineOf(text, match.index) }] : [];
  });
  const copied = values.flatMap((value) => {
    const index = text.indexOf(value);
    return index >= 0 ? [{ kind: 'env-value', line: lineOf(text, index) }] : [];
  });
  return [...shaped, ...copied];
}

// The values in a .env text that could be secrets.
export function envValues(text) {
  return text.split(/\r?\n/).flatMap((line) => {
    const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || PUBLIC_SETTINGS.has(match[1])) return [];
    const value = match[2].replace(/^(['"])(.*)\1$/, '$2');
    return value.length >= MIN_VALUE_LENGTH ? [value] : [];
  });
}

const isText = (bytes) => !bytes.subarray(0, 8000).includes(0);

// Every tracked file: { file, kind, line }.
export function scanRepo(root) {
  const envFile = path.join(root, '.env');
  const values = existsSync(envFile) ? envValues(readFileSync(envFile, 'utf8')) : [];
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  return files.flatMap((file) => {
    const full = path.join(root, file);
    if (!existsSync(full)) return [];
    const bytes = readFileSync(full);
    if (!isText(bytes)) return [];
    return findSecrets(bytes.toString('utf8'), values).map((finding) => ({ file, ...finding }));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const findings = scanRepo(root);
  findings.forEach(({ file, line, kind }) => console.log(`${file}:${line} ${kind}`));
  console.log(`secret-scan: ${findings.length} findings`);
  process.exitCode = findings.length ? 1 : 0;
}
