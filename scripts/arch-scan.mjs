// Architecture guard: checks the import rules of docs/STACK.md ("Architecture").
// Usage: node scripts/arch-scan.mjs   Prints each violation, and exits 1 if there is any.
// In scope: src/**, public/app.js (the browser edge) and server.js (the server edge).
// Out of scope: scripts/, test/, spikes/ and api/ (api/ is to be deleted). They are tools, tests and spikes, not the app.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_LINES = 800;
// A file listed here may keep its current size until it is split, but it must not grow.
export const RATCHET = Object.freeze({ 'public/app.js': 855 });
// A flat src/ file keeps its target layer until it moves into its folder. Delete its entry in the same commit.
export const TRANSITION = Object.freeze({
  'src/lines.js': 'domain',
  'src/parse.js': 'domain',
  'src/flows.js': 'application',
  'src/audio.js': 'adapters/browser',
  'src/ai.js': 'adapters/server',
});
// What each layer may import. Only the server side may import node: modules and npm packages.
export const ALLOWED = Object.freeze({
  domain: ['domain'],
  application: ['domain', 'application'],
  'adapters/browser': ['domain', 'application', 'adapters/browser'],
  'adapters/server': ['domain', 'application', 'adapters/server'],
  'edge/browser': ['domain', 'application', 'adapters/browser'],
  'edge/server': ['domain', 'application', 'adapters/server'],
});
const SERVER_SIDE = new Set(['adapters/server', 'edge/server']);
const PURE = new Set(['domain', 'application']);
const HOST_GLOBALS = ['window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'process', 'globalThis',
  'self', 'fetch', 'XMLHttpRequest', 'WebSocket', 'performance', 'setTimeout', 'setInterval', 'Date.now'];
const GLOBAL_PATTERN = new RegExp(
  `(?<![.\\w$])(?:${HOST_GLOBALS.map((name) => name.replace('.', '\\.')).join('|')})(?![\\w$])`, 'g');
const STATIC_IMPORT = /\bimport\b\s*(?:[\w$*{},\s]+?\s*from\s*)?(['"])([^'"\n]+)\1/g;
const EXPORT_FROM = /\bexport\s*(?:\*\s*(?:as\s+[\w$]+\s*)?|\{[^}]*\}\s*)from\s*(['"])([^'"\n]+)\1/g;
const DYNAMIC_IMPORT = /\bimport\s*\(/g;
const LITERAL_ARGUMENT = /^\s*(['"`])([^'"`\n$]*)\1\s*\)/;
const LAYER_FOLDER = /^src\/(domain|application|adapters\/browser|adapters\/server)\//;
const WORD_CHAR = /[\w$]/;
const REGEX_AFTER = new Set([...'(,=:[!&|?{};+-*%<>~^']);
const REGEX_AFTER_WORDS = new Set(['return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void', 'throw', 'else',
  'do', 'await', 'yield']);
const START = Object.freeze({ char: '', word: '', gap: false });

// --- A small lexer: code, strings, template literals, regex literals and comments ---------------------

const blank = (text) => text.replace(/[^\n]/g, ' ');
const lineEnd = (s, i) => (s.indexOf('\n', i) === -1 ? s.length : s.indexOf('\n', i));
const blockEnd = (s, i) => (s.indexOf('*/', i + 2) === -1 ? s.length : s.indexOf('*/', i + 2) + 2);
const startsRegex = (prev) => prev.char === '' || REGEX_AFTER.has(prev.char) || REGEX_AFTER_WORDS.has(prev.word);

function quoteEnd(s, i, quote) {
  let j = i + 1;
  while (j < s.length && s[j] !== quote && s[j] !== '\n') j += s[j] === '\\' ? 2 : 1;
  return Math.min(j + 1, s.length);
}

function regexEnd(s, i) {
  let j = i + 1;
  let inClass = false;
  while (j < s.length && s[j] !== '\n' && (inClass || s[j] !== '/')) {
    if (s[j] === '\\') j += 1;
    else if (s[j] === '[') inClass = true;
    else if (s[j] === ']') inClass = false;
    j += 1;
  }
  j += 1;
  while (j < s.length && /[a-z]/i.test(s[j])) j += 1;
  return Math.min(j, s.length);
}

function templateEnd(s, i) {
  let j = i + 1;
  while (j < s.length && s[j] !== '`') {
    if (s[j] === '\\') j += 2;
    else if (s[j] === '$' && s[j + 1] === '{') j = expressionEnd(s, j + 2);
    else j += 1;
  }
  return Math.min(j + 1, s.length);
}

function expressionEnd(s, i) {
  let depth = 0;
  let j = i;
  let prev = { ...START, char: '(' };
  while (j < s.length && !(s[j] === '}' && depth === 0)) {
    const { kind, end } = nextToken(s, j, prev);
    const text = s.slice(j, end);
    if (kind === 'code') depth += text === '{' ? 1 : text === '}' ? -1 : 0;
    prev = kind === 'comment' ? prev : advance(prev, kind, text);
    j = end;
  }
  return j + 1;
}

function nextToken(s, i, prev) {
  const pair = s.slice(i, i + 2);
  const ch = s[i];
  if (pair === '//') return { kind: 'comment', end: lineEnd(s, i) };
  if (pair === '/*') return { kind: 'comment', end: blockEnd(s, i) };
  if (ch === "'" || ch === '"') return { kind: 'string', end: quoteEnd(s, i, ch) };
  if (ch === '`') return { kind: 'string', end: templateEnd(s, i) };
  if (ch === '/' && startsRegex(prev)) return { kind: 'string', end: regexEnd(s, i) };
  return { kind: 'code', end: i + 1 };
}

function advance(prev, kind, text) {
  if (kind === 'string') return { char: text.at(-1) ?? '', word: '', gap: false };
  if (/\s/.test(text)) return { ...prev, gap: true };
  if (!WORD_CHAR.test(text)) return { char: text, word: '', gap: false };
  const joined = !prev.gap && WORD_CHAR.test(prev.char);
  return { char: text, word: joined ? prev.word + text : text, gap: false };
}

// Two views of the source, of the same length: `code` blanks comments; `bare` also blanks strings and regexes.
export function lex(source) {
  const code = [];
  const bare = [];
  let prev = START;
  for (let i = 0; i < source.length;) {
    const { kind, end } = nextToken(source, i, prev);
    const text = source.slice(i, end);
    code.push(kind === 'comment' ? blank(text) : text);
    bare.push(kind === 'code' ? text : blank(text));
    prev = kind === 'comment' ? prev : advance(prev, kind, text);
    i = end;
  }
  return { code: code.join(''), bare: bare.join('') };
}

// --- What a file imports and touches ----------------------------------------------------------------

// Static imports and export-from statements whose keyword is code, not text inside a string.
function staticImportMatches(code, bare) {
  const keywordInCode = (match) => bare.startsWith(match[0].slice(0, 6), match.index);
  return [...code.matchAll(STATIC_IMPORT), ...code.matchAll(EXPORT_FROM)]
    .filter(keywordInCode).sort((a, b) => a.index - b.index);
}

export function findImports(source) {
  const { code, bare } = lex(source);
  const dynamic = [...bare.matchAll(DYNAMIC_IMPORT)]
    .map((match) => LITERAL_ARGUMENT.exec(code.slice(match.index + match[0].length)));
  return {
    specifiers: [...staticImportMatches(code, bare).map((match) => match[2]),
      ...dynamic.filter(Boolean).map((literal) => literal[2])],
    computed: dynamic.filter((literal) => !literal).length,
  };
}

// A name bound by an import (import WebSocket from 'ws') is a local name, not the host global, so imports are blanked.
export function findHostGlobals(source) {
  const { code, bare } = lex(source);
  const visible = staticImportMatches(code, bare).reduce((text, match) => {
    const end = match.index + match[0].length;
    return text.slice(0, match.index) + blank(text.slice(match.index, end)) + text.slice(end);
  }, bare);
  return [...new Set([...visible.matchAll(GLOBAL_PATTERN)].map((match) => match[0]))];
}

export function classify(specifier, fromFile) {
  if (specifier.startsWith('node:')) return { type: 'node' };
  if (/^[a-z][a-z0-9+.-]*:/i.test(specifier)) return { type: 'url' };
  if (specifier.startsWith('/src/')) return { type: 'file', target: specifier.slice(1) };
  if (specifier.startsWith('/')) return { type: 'url' };
  if (specifier.startsWith('.')) return { type: 'file', target: path.posix.join(path.posix.dirname(fromFile), specifier) };
  return { type: 'package' };
}

export function layerOf(file, transition = TRANSITION) {
  if (file === 'public/app.js') return 'edge/browser';
  if (file === 'server.js') return 'edge/server';
  return LAYER_FOLDER.exec(file)?.[1] ?? transition[file] ?? 'unknown';
}

// --- Rules ------------------------------------------------------------------------------------------

const violation = (rule, file, detail) => ({ rule, file, detail });
const lineCount = (source) => (source === '' ? 0 : source.split('\n').length - (source.endsWith('\n') ? 1 : 0));
const inScope = (file) => /^src\/.+\.m?js$/.test(file) || file === 'public/app.js' || file === 'server.js';

function importViolation(file, layer, specifier, files, transition) {
  const target = classify(specifier, file);
  if (target.type === 'node' || target.type === 'package') {
    return SERVER_SIDE.has(layer) ? [] : [violation(`${target.type}-import`, file, specifier)];
  }
  if (target.type === 'url') return [violation('url-import', file, specifier)];
  if (!files.has(target.target)) return [violation('missing', file, `${specifier} (${target.target})`)];
  const targetLayer = layerOf(target.target, transition);
  return ALLOWED[layer].includes(targetLayer) ? []
    : [violation('layer', file, `${layer} may not import ${targetLayer}: ${target.target}`)];
}

function sizeViolations(file, source) {
  const lines = lineCount(source);
  const limit = RATCHET[file] ?? MAX_LINES;
  return lines > limit ? [violation('size', file, `${lines} lines, the limit is ${limit}`)] : [];
}

function checkFile(file, source, files, transition) {
  const layer = layerOf(file, transition);
  if (layer === 'unknown') return [violation('unknown-layer', file, 'not in a layer folder and not in TRANSITION')];
  const { specifiers, computed } = findImports(source);
  return [
    ...(computed > 0 ? [violation('computed-import', file, `${computed} import() with a computed specifier`)] : []),
    ...specifiers.flatMap((specifier) => importViolation(file, layer, specifier, files, transition)),
    ...(PURE.has(layer) ? findHostGlobals(source).map((name) => violation('host-global', file, name)) : []),
    ...sizeViolations(file, source),
  ];
}

function importGraph(files) {
  const targets = (file) => findImports(files.get(file)).specifiers.map((specifier) => classify(specifier, file))
    .filter((target) => target.type === 'file' && files.has(target.target)).map((target) => target.target);
  return new Map([...files.keys()].filter(inScope).map((file) => [file, targets(file)]));
}

const cycleKey = (cycle) => {
  const first = cycle.indexOf([...cycle].sort()[0]);
  return [...cycle.slice(first), ...cycle.slice(0, first)].join(' > ');
};

export function findCycles(graph) {
  const found = new Map();
  const finished = new Set();
  const walk = (node, trail) => {
    const start = trail.indexOf(node);
    if (start !== -1) return void found.set(cycleKey(trail.slice(start)), trail.slice(start));
    if (finished.has(node)) return undefined;
    (graph.get(node) ?? []).forEach((next) => walk(next, [...trail, node]));
    return void finished.add(node);
  };
  [...graph.keys()].forEach((node) => walk(node, []));
  return [...found.values()];
}

export function checkRepo(files, transition = TRANSITION) {
  const scoped = [...files.keys()].filter(inScope);
  return [
    ...scoped.flatMap((file) => checkFile(file, files.get(file), files, transition)),
    ...findCycles(importGraph(files)).map((cycle) => violation('cycle', cycle[0], [...cycle, cycle[0]].join(' > '))),
  ];
}

export function staleTransitions(files, transition = TRANSITION) {
  return Object.keys(transition).filter((file) => !files.has(file))
    .map((file) => violation('transition-stale', file, 'moved or deleted: remove it from TRANSITION'));
}

// --- Reading the repo -------------------------------------------------------------------------------

function listFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? listFiles(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
}

export function loadRepo(root) {
  const relative = (file) => path.relative(root, file).split(path.sep).join('/');
  const edges = ['public/app.js', 'server.js'].filter((file) => existsSync(path.join(root, file)));
  const names = [...listFiles(path.join(root, 'src')).map(relative).filter((file) => /\.m?js$/.test(file)), ...edges];
  return new Map(names.map((file) => [file, readFileSync(path.join(root, file), 'utf8')]));
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const files = loadRepo(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  const violations = [...checkRepo(files), ...staleTransitions(files)];
  violations.forEach(({ rule, file, detail }) => console.log(`${file} [${rule}] ${detail}`));
  console.log(`arch-scan: ${files.size} files, ${violations.length} violations`);
  process.exitCode = violations.length > 0 ? 1 : 0;
}
