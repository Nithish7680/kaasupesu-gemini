// The pure helpers of the vault checks (scripts/vault-lib.mjs): the note header, the links, and the note schema.
// The checks on the real notes are in scripts/check-vault.mjs and run with: npm run check:vault
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseFrontMatter,
  extractLinks,
  classifyLink,
  resolveLinkPath,
  forbiddenSyntax,
  validateNote,
} from '../scripts/vault-lib.mjs';

const note = (header, body = '# Title\n\nJob of this note: test.\n') => `---\n${header}\n---\n\n${body}`;

test('parseFrontMatter returns null when a note has no header', () => {
  assert.equal(parseFrontMatter('# Title\n'), null);
});

test('parseFrontMatter reads text, booleans, dates and both list styles', () => {
  const parsed = parseFrontMatter(note('type: decision\nste: true\ndate: 2026-12-02\nwrites:\n  - docs/a.md\n  - docs/b.md\nsources: [one, "two"]\nempty: []'));
  assert.deepEqual(parsed.data, {
    type: 'decision', ste: true, date: '2026-12-02', writes: ['docs/a.md', 'docs/b.md'], sources: ['one', 'two'], empty: [],
  });
});

test('parseFrontMatter reports the number of header lines, so a caller can keep line numbers', () => {
  assert.equal(parseFrontMatter(note('type: daily\ndate: 2026-12-02')).endLine, 4);
});

test('parseFrontMatter rejects a nested map', () => {
  assert.throws(() => parseFrontMatter(note('type: decision\nowner:\n  name: Ana')), /cannot read/);
});

test('extractLinks finds a link and its line, and an image', () => {
  const links = extractLinks('Intro.\n\nSee [the index](../index.md) and ![chart](attachments/chart.png).\n');
  assert.deepEqual(links.map((link) => [link.text, link.target, link.line]), [
    ['the index', '../index.md', 3],
    ['chart', 'attachments/chart.png', 3],
  ]);
});

test('extractLinks ignores links in code spans and in fenced code blocks', () => {
  const markdown = 'Use `[a](b.md)` here.\n\n```md\n[c](d.md)\n```\n\n[real](e.md)\n';
  assert.deepEqual(extractLinks(markdown).map((link) => link.target), ['e.md']);
});

test('classifyLink separates web links, anchors and files', () => {
  assert.equal(classifyLink('https://example.com/a'), 'external');
  assert.equal(classifyLink('mailto:a@example.com'), 'external');
  assert.equal(classifyLink('#section'), 'anchor');
  assert.equal(classifyLink('../index.md'), 'file');
});

test('resolveLinkPath resolves a relative link from the note that holds it', () => {
  assert.equal(resolveLinkPath('docs/decisions/0001-a.md', '../index.md'), 'docs/index.md');
  assert.equal(resolveLinkPath('README.md', 'docs/STACK.md'), 'docs/STACK.md');
  assert.equal(resolveLinkPath('docs/a.md', 'my%20note.md#part'), 'docs/my note.md');
});

test('forbiddenSyntax finds the Obsidian-only syntax that GitHub shows as plain text', () => {
  const markdown = ['A [[wikilink]].', 'An ![[embed.png]].', 'A ==highlight==.', 'A %%comment%%.', 'A [heading link](a.md#part).', 'A block id ^abc123'].join('\n');
  assert.deepEqual(forbiddenSyntax(markdown).map((hit) => hit.kind), ['wikilink', 'embed', 'highlight', 'comment', 'anchor', 'block-id']);
});

test('forbiddenSyntax ignores code and the header', () => {
  const markdown = note('type: reference', 'Use `[[x]]` as text.\n\n```\n[[y]]\n```\n');
  assert.deepEqual(forbiddenSyntax(markdown), []);
});

const DECISION = 'type: decision\nstatus: proposed\ndate: 2026-12-02\nste: true';

test('validateNote accepts a correct decision note', () => {
  assert.deepEqual(validateNote('docs/decisions/0001-vault-architecture.md', note(DECISION)), []);
});

test('validateNote names each problem: no header, unknown type, missing property, bad status, bad date', () => {
  assert.match(validateNote('docs/x.md', '# T\n')[0], /no header/);
  assert.match(validateNote('docs/x.md', note('type: poem'))[0], /unknown type/);
  assert.match(validateNote('docs/decisions/0001-a.md', note('type: decision\nstatus: proposed\nste: true')).join('|'), /missing property: date/);
  assert.match(validateNote('docs/decisions/0001-a.md', note(DECISION.replace('proposed', 'maybe'))).join('|'), /status "maybe"/);
  assert.match(validateNote('docs/decisions/0001-a.md', note(DECISION.replace('2026-12-02', '2 Dec 2026'))).join('|'), /date/);
  assert.match(validateNote('docs/decisions/0001-a.md', note(DECISION.replace('true', 'yes'))).join('|'), /ste must be true or false/);
});

test('validateNote checks that the folder matches the type and the decision file name', () => {
  assert.match(validateNote('docs/stack.md', note(DECISION)).join('|'), /folder/);
  assert.match(validateNote('docs/decisions/vault.md', note(DECISION)).join('|'), /file name/);
});

test('validateNote checks a daily note name against its date, and a work order for writes and agent', () => {
  assert.deepEqual(validateNote('docs/daily/2026-12-02.md', note('type: daily\ndate: 2026-12-02\nste: false')), []);
  assert.match(validateNote('docs/daily/2026-12-03.md', note('type: daily\ndate: 2026-12-02\nste: false')).join('|'), /file name/);
  const order = 'type: work-order\nstatus: open\ndate: 2026-12-02\nste: true\nagent: doc-updater';
  assert.match(validateNote('docs/work-orders/2026-12-02-doc-updater-stack.md', note(order)).join('|'), /missing property: writes/);
  assert.deepEqual(validateNote('docs/work-orders/2026-12-02-doc-updater-stack.md', note(`${order}\nwrites:\n  - docs/STACK.md`)), []);
});

test('validateNote requires superseded_by when a decision is superseded', () => {
  const header = DECISION.replace('proposed', 'superseded');
  assert.match(validateNote('docs/decisions/0001-a.md', note(header)).join('|'), /superseded_by/);
  assert.deepEqual(validateNote('docs/decisions/0001-a.md', note(`${header}\nsuperseded_by: 0002-b.md`)), []);
});

test('validateNote accepts the home note and a reference note in docs', () => {
  assert.deepEqual(validateNote('docs/index.md', note('type: index\nste: false')), []);
  assert.deepEqual(validateNote('docs/STACK.md', note('type: reference\nstatus: draft\ndate: 2026-12-02\nste: true')), []);
  assert.match(validateNote('docs/decisions/STACK.md', note('type: reference\nstatus: draft\ndate: 2026-12-02\nste: true')).join('|'), /folder/);
});
