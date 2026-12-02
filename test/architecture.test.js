// Architecture guard: the import rules of docs/STACK.md ("Architecture").
// Every fixture is an inline string. A .js file under test/ runs as a test, so no fixture file lives there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  MAX_LINES, RATCHET, findImports, findHostGlobals, layerOf, checkRepo, staleTransitions, loadRepo,
} from '../scripts/arch-scan.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rulesOf = (files) => checkRepo(new Map(Object.entries(files))).map((violation) => violation.rule);
const specifiersOf = (source) => findImports(source).specifiers;
const linesOf = (count) => 'x\n'.repeat(count);

test('finds every static import form, including an import with no spaces', () => {
  assert.deepEqual(specifiersOf("import a from './a.js';\nimport './b.js';\nimport{c}from'./c.js';"),
    ['./a.js', './b.js', './c.js']);
  assert.deepEqual(specifiersOf("import {\n  d,\n  e,\n} from './d.js';\nimport * as f from './f.js';"), ['./d.js', './f.js']);
});

test('finds export-from and dynamic imports, including a backtick specifier', () => {
  assert.deepEqual(specifiersOf("export * from './a.js';\nexport { b } from './b.js';"), ['./a.js', './b.js']);
  assert.deepEqual(specifiersOf("await import('./c.js');\nimport(\"./d.js\");\nimport(`./e.js`);"),
    ['./c.js', './d.js', './e.js']);
});

test('ignores imports in comments, and a URL in a string is not a comment', () => {
  assert.deepEqual(specifiersOf("// import x from 'node:fs'\n/* import y from './y.js' */\nimport z from './z.js';"), ['./z.js']);
  assert.deepEqual(specifiersOf("const url = 'https://example.com/a';\nimport k from './k.js';"), ['./k.js']);
});

test('a regex literal with quotes in it does not hide the code after it', () => {
  assert.deepEqual(specifiersOf("const quote = /['\"]/g;\nimport r from './r.js';"), ['./r.js']);
});

test('counts an import() whose specifier is computed', () => {
  assert.equal(findImports('import(`./${name}.js`);\nimport(target);').computed, 2);
});

test('finds host globals, including globalThis.fetch, but not inside strings or as members', () => {
  assert.deepEqual(findHostGlobals("globalThis.fetch('/x');"), ['globalThis']);
  assert.deepEqual(findHostGlobals('const t = Date.now();'), ['Date.now']);
  assert.deepEqual(findHostGlobals("const label = 'window';\nconfig.process = 1;\nconst fetchAll = 2;"), []);
});

test('a domain file may not import an adapter', () => {
  assert.deepEqual(rulesOf({
    'src/domain/rules.js': "import { send } from '../adapters/server/ai.js';",
    'src/adapters/server/ai.js': 'export const send = 1;',
  }), ['layer']);
});

test('domain and application code may not import node: modules or packages', () => {
  assert.deepEqual(rulesOf({ 'src/domain/a.js': "import { readFileSync } from 'node:fs';" }), ['node-import']);
  assert.deepEqual(rulesOf({ 'src/application/b.js': "import WebSocket from 'ws';" }), ['package-import']);
});

test('server adapters and the server edge may import node: modules and packages', () => {
  assert.deepEqual(rulesOf({
    'src/adapters/server/live.js': "import { readFileSync } from 'node:fs';\nimport WebSocket from 'ws';",
    'server.js': "import http from 'node:http';\nimport * as live from './src/adapters/server/live.js';",
  }), []);
});

test('the browser edge imports through /src/ URLs, and never a server adapter', () => {
  const files = { 'src/domain/a.js': '', 'src/adapters/server/b.js': '' };
  assert.deepEqual(rulesOf({ ...files, 'public/app.js': "import { a } from '/src/domain/a.js';" }), []);
  assert.deepEqual(rulesOf({ ...files, 'public/app.js': "import { b } from '/src/adapters/server/b.js';" }), ['layer']);
});

test('the server edge may not import a browser adapter', () => {
  assert.deepEqual(rulesOf({
    'src/adapters/browser/mic.js': '',
    'server.js': "import { mic } from './src/adapters/browser/mic.js';",
  }), ['layer']);
});

test('domain code may not touch host globals', () => {
  assert.deepEqual(rulesOf({ 'src/domain/a.js': "export const load = () => globalThis.fetch('/x');" }), ['host-global']);
});

test('finds an import cycle', () => {
  assert.deepEqual(rulesOf({ 'src/domain/a.js': "import './b.js';", 'src/domain/b.js': "import './a.js';" }), ['cycle']);
});

test('an import of a missing file and a computed import() are violations', () => {
  assert.deepEqual(rulesOf({ 'src/domain/a.js': "import './gone.js';" }), ['missing']);
  assert.deepEqual(rulesOf({ 'src/domain/a.js': 'export const load = (name) => import(name);' }), ['computed-import']);
});

test('a file over 800 lines fails, and public/app.js may keep 867 lines but not grow', () => {
  assert.equal(MAX_LINES, 800);
  assert.equal(RATCHET['public/app.js'], 867);
  assert.deepEqual(rulesOf({ 'src/domain/big.js': linesOf(801) }), ['size']);
  assert.deepEqual(rulesOf({ 'public/app.js': linesOf(867) }), []);
  assert.deepEqual(rulesOf({ 'public/app.js': linesOf(868) }), ['size']);
});

// This test passes its own map, so it keeps passing while files move and the live TRANSITION map empties.
test('a flat src file needs a TRANSITION entry, and a stale entry is reported', () => {
  const transition = { 'src/x.js': 'domain' };
  assert.equal(layerOf('src/x.js', transition), 'domain');
  assert.deepEqual(rulesOf({ 'src/new.js': '' }), ['unknown-layer']);
  assert.deepEqual(staleTransitions(new Map(), transition).map((violation) => violation.rule), ['transition-stale']);
});

test('the real repo follows every rule today', () => {
  const files = loadRepo(ROOT);
  assert.ok(files.has('public/app.js') && files.has('server.js'));
  assert.deepEqual([...checkRepo(files), ...staleTransitions(files)], []);
});

test('every domain and application file loads in Node, so coverage counts it', async () => {
  const pure = [...loadRepo(ROOT).keys()].filter((file) => ['domain', 'application'].includes(layerOf(file)));
  assert.ok(pure.length >= 3);
  for (const file of pure) await import(pathToFileURL(path.join(ROOT, file)).href);
});
