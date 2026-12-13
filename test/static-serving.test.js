// Static-serving guard: the page loads every module it imports, and server-only and private files stay private.
// It catches a moved module whose entry in STATIC (server.js) was not updated: the unit tests still pass in that case.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findImports, lex } from '../scripts/arch-scan.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const START_TIMEOUT_MS = 5000;
const JS_TYPE = /^text\/javascript\b/;
const MODULE_SCRIPT = /<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/g;
const FONT_FILE = /url\(\s*["']?(\/fonts\/[^"')]+\.woff2)["']?\s*\)/g;
const ADD_MODULE = /\baddModule\s*\(\s*(['"`])([^'"`\n$]+)\1\s*\)/g;
const PRIVATE_PATHS = ['/server.js', '/.env', '/package.json', '/CLAUDE.md', '/docs/private/terms-notes.md',
  '/src/ai.js', '/src/adapters/server/ai.js', '/spikes/spike1/spike1.mjs', '/api/ai.js', '/src/'];
const NO_KEYS = { OPENAI_API_KEY: '', ELEVENLABS_API_KEY: '', GEMINI_API_KEY: '', LIVE_CALLS: '' };

let server;
let base;
let page;
let site;

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function startServer(port) {
  const env = { ...process.env, ...NO_KEYS, REDIS_URL: '', HOST: '127.0.0.1', PORT: String(port) };
  const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server.js did not start in time')), START_TIMEOUT_MS);
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('KaasuPesu prototype')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server.js exited with code ${code}`));
    });
  });
  return { child, ready };
}

// A browser resolves only paths. A bare name such as 'ws' fails in the browser, so it is reported, not followed.
const isPath = (specifier) => /^(?:\/|\.\.?\/)/.test(specifier);
const specifiersOf = (source) => [...findImports(source).specifiers,
  ...[...lex(source).code.matchAll(ADD_MODULE)].map((match) => match[2])];

async function crawl(entries) {
  const modules = new Map();
  const bare = [];
  const queue = [...entries];
  while (queue.length > 0) {
    const url = queue.shift();
    if (modules.has(url)) continue;
    const response = await fetch(url);
    const body = await response.text();
    modules.set(url, { status: response.status, type: response.headers.get('content-type') ?? '',
      nosniff: response.headers.get('x-content-type-options') });
    const specifiers = response.ok ? specifiersOf(body) : [];
    bare.push(...specifiers.filter((specifier) => !isPath(specifier)).map((specifier) => `${url} -> ${specifier}`));
    queue.push(...specifiers.filter(isPath).map((specifier) => new URL(specifier, url).href));
  }
  return { modules, bare };
}

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = startServer(port);
  await server.ready;
  page = await fetch(`${base}/`);
  const html = await page.text();
  const entries = [...html.matchAll(MODULE_SCRIPT)].map((match) => new URL(match[1], `${base}/`).href);
  site = { entries, ...(await crawl(entries)) };
});

after(() => server?.child.kill());

const pathOf = (url) => new URL(url).pathname;

test('the page has a module entry, and the crawl reaches the modules it imports', () => {
  assert.equal(page.status, 200);
  assert.ok(site.entries.length >= 1, 'no <script type="module"> on the page');
  assert.ok(site.modules.size >= 5, `only ${site.modules.size} modules found`);
});

test('every module the page imports answers 200 with a JavaScript content type', () => {
  const broken = [...site.modules].filter(([, module]) => module.status !== 200 || !JS_TYPE.test(module.type))
    .map(([url, module]) => `${pathOf(url)} -> ${module.status} ${module.type}`);
  assert.deepEqual(broken, []);
});

test('no served module imports a bare package name, which a browser cannot resolve', () => {
  assert.deepEqual(site.bare, []);
});

test('the page and every module send the security headers', () => {
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  const missing = [...site.modules].filter(([, module]) => module.nosniff !== 'nosniff').map(([url]) => pathOf(url));
  assert.deepEqual(missing, []);
});

// The owner chose Plus Jakarta Sans (Google Fonts, SIL OFL). It is self-hosted because the page's CSP has no font host.
test('the page sets Plus Jakarta Sans first, and every font file it names is served as font/woff2', async () => {
  const html = await (await fetch(`${base}/`)).text();
  assert.match(html, /--sans:\s*"Plus Jakarta Sans"/);
  assert.doesNotMatch(html, /Bricolage/);
  const files = [...html.matchAll(FONT_FILE)].map((match) => match[1]);
  assert.ok(files.length >= 2, 'the latin and latin-ext files must both be named');
  const answers = await Promise.all(files.map(async (pathname) => {
    const response = await fetch(`${base}${pathname}`);
    await response.arrayBuffer();
    return `${pathname} -> ${response.status} ${response.headers.get('content-type')}`;
  }));
  assert.deepEqual(answers.filter((answer) => !answer.endsWith('-> 200 font/woff2')), []);
});

test('server-only and private paths answer 404', async () => {
  const answers = await Promise.all(PRIVATE_PATHS.map(async (pathname) => {
    const response = await fetch(`${base}${pathname}`);
    await response.arrayBuffer();
    return `${pathname} -> ${response.status}`;
  }));
  assert.deepEqual(answers.filter((answer) => !answer.endsWith('-> 404')), []);
});
