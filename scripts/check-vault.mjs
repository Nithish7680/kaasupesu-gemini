// Checks the real notes of the vault. Run it with: npm run check:vault
// It runs as node:test tests, and it stays out of npm test, so a note can never break the judges' check.
// The pure helpers and their tests are in vault-lib.mjs and test/vault-lib.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path/posix';
import { fileURLToPath } from 'node:url';
import { checkMarkdown, errorsOf } from './ste-check.mjs';
import { parseFrontMatter, extractLinks, classifyLink, resolveLinkPath, forbiddenSyntax, validateNote } from './vault-lib.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (relPath) => readFileSync(path.join(ROOT, relPath), 'utf8');

const ENTRY_FILES = ['README.md', 'CLAUDE.md', 'llms.txt'];
const LEGACY_NOTES = new Set(['docs/PRD.md', 'docs/ARCHITECTURE.md', 'docs/ENGINEERING.md', 'docs/round1.md', 'docs/idea-submission.md']);
const NOT_NOTES = ['docs/templates/', 'docs/private/', 'docs/attachments/'];
const LISTED_IN_INDEX_EXEMPT = new Set(['index', 'daily', 'work-order']);

const markdownFiles = (dir) => readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
  const relPath = `${dir}/${entry.name}`;
  if (entry.isDirectory()) return markdownFiles(relPath);
  return entry.name.endsWith('.md') ? [relPath] : [];
});

const allNotes = () => markdownFiles('docs').filter((file) => !NOT_NOTES.some((prefix) => file.startsWith(prefix)));

// A typed note has a header. The legacy notes have none and the checks skip them.
const typedNotes = () => allNotes().filter((file) => !LEGACY_NOTES.has(file)).map((file) => ({ file, text: read(file) }));

function existsWithExactCase(relPath) {
  const parts = relPath.split('/');
  try {
    return parts.every((part, index) => readdirSync(path.join(ROOT, ...parts.slice(0, index))).includes(part));
  } catch {
    return false;
  }
}

test('every relative link points to a file that exists, with the exact letter case', () => {
  const problems = [...ENTRY_FILES, ...allNotes()].flatMap((file) => extractLinks(read(file))
    .filter((link) => classifyLink(link.target) === 'file')
    .filter((link) => !existsWithExactCase(resolveLinkPath(file, link.target)))
    .map((link) => `${file}:${link.line} links to ${link.target}`));
  assert.deepEqual(problems, []);
});

test('every note follows the schema of its type', () => {
  const problems = typedNotes().flatMap(({ file, text }) => validateNote(file, text).map((message) => `${file}: ${message}`));
  assert.deepEqual(problems, []);
});

test('notes use plain Markdown only: no wikilink, embed, highlight, comment, heading link or block id', () => {
  const problems = typedNotes().flatMap(({ file, text }) => forbiddenSyntax(text).map((hit) => `${file}:${hit.line} ${hit.kind}`));
  assert.deepEqual(problems, []);
});

test('the index lists every typed note, except daily notes and work orders', () => {
  const listed = new Set(extractLinks(read('docs/index.md')).filter((link) => classifyLink(link.target) === 'file')
    .map((link) => resolveLinkPath('docs/index.md', link.target)));
  const missing = typedNotes()
    .filter(({ text }) => !LISTED_IN_INDEX_EXEMPT.has(parseFrontMatter(text)?.data.type))
    .filter(({ file }) => !listed.has(file))
    .map(({ file }) => file);
  assert.deepEqual(missing, []);
});

test('a note with ste: true has no STE error', () => {
  const problems = typedNotes()
    .filter(({ text }) => parseFrontMatter(text)?.data.ste === true)
    .flatMap(({ file, text }) => errorsOf(checkMarkdown(text)).map((flag) => `${file}:${flag.line} [${flag.rule}] ${flag.detail}`));
  assert.deepEqual(problems, []);
});

test('the committed Obsidian settings keep relative Markdown links', () => {
  const settings = JSON.parse(read('.obsidian/app.json'));
  assert.equal(settings.useMarkdownLinks, true);
  assert.equal(settings.newLinkFormat, 'relative');
  assert.equal(settings.alwaysUpdateLinks, true);
});
