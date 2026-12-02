// Checks Markdown against the ASD-STE100 Issue 9 writing rules that a script can test. The rule numbers are Issue 9
// numbers, read in the standard on 2 Dec 2026 (the free PDF; the dictionary is not in this repository):
//   5.1 and 6.3  20 words in a procedure sentence, 25 words in descriptive text (counted as in 8.5 and 8.6)
//   6.6          6 sentences in a paragraph
//   3.2 to 3.5   verbs: no perfect tense, no modal with a passive, -ing only in an approved word or a technical name
//   4.2 and GR-8 no contractions, but the possessive 's is allowed
//   8.1          no semicolons
//   1.1 to 1.6   words: a short list of not-approved words, including may, should, shall and would
// A script cannot check the approved dictionary, multi-word nouns of more than 3 words (Rule 2.1), or the topic
// sentence of a paragraph. A person must check those. ASD does not certify any tool, so write "self-checked".
// A flag has a severity. An "error" fails the check. A "warning" asks a person to look at the text.
// Code spans, fenced code blocks and front matter are not checked. A code span counts as one word.
// Usage: node scripts/ste-check.mjs docs/STACK.md   (exit code 1 if there is an error)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const MAX_WORDS_DESCRIPTIVE = 25;
export const MAX_WORDS_PROCEDURE = 20;
export const MAX_SENTENCES_PER_PARAGRAPH = 6;

// Words that end in -ing but are not -ing verb forms, and the -ing words that Rule 3.5 approves.
const ALLOWED_ING = new Set(['nothing', 'something', 'anything', 'everything', 'thing', 'things', 'during',
  'string', 'bring', 'king', 'ring', 'spring',
  'lighting', 'opening', 'routing', 'servicing', 'mating', 'missing', 'remaining']);

// ASD-STE100 allows a technical name that no other word can replace. An -ing form inside one of these names is not
// flagged. Add a name only if it is a product, a standard or a feature name. Do not add an ordinary word.
export const TECHNICAL_NAMES = ['function calling', 'Cloud Billing', 'Cloud Logging', 'Cloud Monitoring',
  'Firebase Hosting', 'type stripping', 'Linking Your Thinking', 'Building a Second Brain'];

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const TECHNICAL_NAME_PATTERN = new RegExp(TECHNICAL_NAMES.map(escapeRegExp).join('|'), 'gi');

// [pattern, approved replacement, severity]. Confirmed in the standard: ensure, utilize, via, prior to, able to,
// gotten, may, should, shall, would. A phrasal verb (Rule 9.3) and "could" need a person: they are warnings.
const UNAPPROVED = [
  [/\butili[sz](e|es|ed)\b/i, 'use'],
  [/\bensur(e|es|ed)\b/i, 'make sure'],
  [/\bvia\b/i, 'through, by, or with'],
  [/\bregarding\b/i, 'about'],
  [/\bprior to\b/i, 'before'],
  [/\bin order to\b/i, 'to'],
  [/\bable to\b/i, 'can'],
  [/\bgotten\b/i, 'obtained or received'],
  [/\b(?:may|should|shall|would)\b/i, 'can or must'],
  [/\bcould\b/i, 'approved only as the past of can: check the meaning', 'warning'],
  [/\bset up\b/i, 'install or prepare: check Rule 9.3', 'warning'],
  [/\bput off\b/i, 'delay: check Rule 9.3', 'warning'],
  [/\bfind out\b/i, 'learn or discover: check Rule 9.3', 'warning'],
  [/\bcall back\b/i, 'telephone again: check Rule 9.3', 'warning'],
  [/\bcome back\b/i, 'return: check Rule 9.3', 'warning'],
];

const CONTRACTION = /\b(?:\w+['’](?:t|re|ll|ve|m|d)|(?:it|that|there|here|what|let|who|where|how|he|she)['’]s)\b/i;
const ING_FORM = /\b[A-Za-z]{2,}ing\b/g;
const LATIN_ABBREVIATION = /(?:^|[^A-Za-z])(e\.g\.|i\.e\.|etc\.|et al\.|cf\.)/i;
const PARTICIPLES = 'made|sent|paid|built|done|given|kept|seen|shown|found|known|written|spoken|heard|told|said|run|set|put|held|left|taken|brought|bought|chosen|grown|hidden|led|lost|met|read|sold|spent|taught|thought|understood';
const PASSIVE = new RegExp(`\\b(?:is|are|was|were|be|been|being)\\s+(?:not\\s+)?(?:\\w+ed|${PARTICIPLES})\\b`, 'i');
const PERFECT = new RegExp(`\\b(?:has|have|had)\\s+(?:been|\\w+ed|${PARTICIPLES}|gone|become|come)\\b`, 'i');
const MODAL_BEFORE = /\b(?:can|must|will|may|should|would|could|shall)\s+(?:not\s+)?$/i;

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^#{1,6}\s+(.*)$/;
const TABLE_ROW = /^\s*\|/;
const TABLE_SEPARATOR = /^\s*\|?[\s:|-]+\|[\s:|-]*$/;
const PROCEDURE_STEP = /^\s*\d+[.)]\s+(.*)$/;
const BULLET_ITEM = /^\s*[-*+]\s+(.*)$/;
const CALLOUT_MARKER = /^\[![A-Za-z-]+\][+-]?\s*/;
const FRONT_MATTER = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;
const PARENTHETICAL = /\(([^()]*)\)/g;

// --- Markdown to blocks ------------------------------------------------------------------------------

function specialBlock(rawLine, line) {
  const heading = HEADING.exec(rawLine);
  if (heading) return { kind: 'heading', text: heading[1], line };
  if (TABLE_ROW.test(rawLine)) return TABLE_SEPARATOR.test(rawLine) ? { kind: 'skip', text: '', line } : { kind: 'table', text: rawLine, line };
  const step = PROCEDURE_STEP.exec(rawLine);
  if (step) return { kind: 'procedure', text: step[1], line };
  const item = BULLET_ITEM.exec(rawLine);
  if (item) return { kind: 'item', text: item[1], line };
  return null;
}

const CONTINUABLE = new Set(['procedure', 'item', 'paragraph']);

function appendToLast(blocks, text) {
  const last = blocks[blocks.length - 1];
  return [...blocks.slice(0, -1), { ...last, text: `${last.text} ${text}` }];
}

function step(state, rawLine, index) {
  const line = index + 1;
  if (FENCE.test(rawLine)) return { ...state, inFence: !state.inFence, open: false };
  if (state.inFence) return state;
  if (rawLine.trim() === '') return { ...state, open: false };
  const special = specialBlock(rawLine, line);
  if (special) return { ...state, blocks: [...state.blocks, special], open: CONTINUABLE.has(special.kind) };
  const text = rawLine.replace(/^\s*>\s?/, '').replace(CALLOUT_MARKER, '').trim();
  if (state.open) return { ...state, blocks: appendToLast(state.blocks, text) };
  return { ...state, blocks: [...state.blocks, { kind: 'paragraph', text, line }], open: true };
}

// YAML properties at the top of a note are data, not prose. Blank them but keep the line count.
function blankFrontMatter(markdown) {
  const match = FRONT_MATTER.exec(markdown);
  if (!match) return markdown;
  const newlines = (match[0].match(/\n/g) ?? []).length;
  return '\n'.repeat(newlines) + markdown.slice(match[0].length);
}

function toBlocks(markdown) {
  const initial = { blocks: [], inFence: false, open: false };
  return blankFrontMatter(markdown).split('\n').reduce(step, initial).blocks.filter((block) => block.kind !== 'skip');
}

// --- Text to sentences (Rules 8.5 and 8.6: quoted text, a number with a unit, and a parenthesis are one word) ---

const plain = (text) => text
  .replace(/`[^`]*`/g, 'CODE')
  .replace(/!\[\[[^\]]*\]\]/g, ' ')
  .replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1')
  .replace(/\[\[([^\]]*)\]\]/g, '$1')
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&[A-Za-z#0-9]+;/g, ' ')
  .replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
  .replace(/“[^”]*”|"[^"]*"/g, 'QUOTE')
  .replace(/\b(\d{1,2})\s+May\b/g, '$1 MONTH')
  .replace(/\bMay\s+(\d{1,4})\b/g, 'MONTH $1')
  .replace(/\b\d+(?:[.,]\d+)*\s?(?:kHz|Hz|ms|mm|cm|km|kg|MB|KB|GB|USD|INR|%)(?![A-Za-z])/g, 'NUMUNIT')
  .replace(/\s+/g, ' ')
  .trim();

export const splitSentences = (text) => text.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/).filter(Boolean);

// The host sentence keeps one word for each parenthesis, and the words inside it make a sentence of their own.
function sentencesOf(text) {
  const cleaned = plain(text);
  const inner = [...cleaned.matchAll(PARENTHETICAL)].map((match) => match[1].trim()).filter(Boolean);
  return [...splitSentences(cleaned.replace(PARENTHETICAL, 'PAREN')), ...inner.flatMap(splitSentences)];
}

const countWords = (sentence) => sentence.split(/\s+/).filter((word) => /[A-Za-z0-9]/.test(word)).length;

// --- Rules: each takes the text and the context and returns a list of {rule, detail, severity?} ------

const longSentence = (text, { procedure }) => {
  const limit = procedure ? MAX_WORDS_PROCEDURE : MAX_WORDS_DESCRIPTIVE;
  const count = countWords(text);
  return count > limit ? [{ rule: 'long', detail: `${count} words, the limit is ${limit}` }] : [];
};

// An agent ("by the server") or a modal ("can be adjusted") is an error. A participle used as an adjective is allowed.
const passiveVoice = (text) => {
  const match = PASSIVE.exec(text);
  if (!match) return [];
  const hasAgent = /\bby\b/i.test(text.slice(match.index));
  const hasModal = MODAL_BEFORE.test(text.slice(0, match.index));
  return [{ rule: 'passive', detail: `"${match[0]}"`, severity: hasAgent || hasModal ? 'error' : 'warning' }];
};

const perfectTense = (text) => {
  const match = PERFECT.exec(text);
  return match ? [{ rule: 'tense', detail: `perfect tense "${match[0]}"` }] : [];
};

const contractions = (text) => {
  const match = CONTRACTION.exec(text);
  return match ? [{ rule: 'contraction', detail: `"${match[0]}"` }] : [];
};

const ingForms = (text) => (text.replace(TECHNICAL_NAME_PATTERN, 'NAME').match(ING_FORM) ?? [])
  .filter((word) => !ALLOWED_ING.has(word.toLowerCase()))
  .map((word) => ({ rule: 'ing', detail: `"${word}"` }));

const unapprovedWords = (text) => UNAPPROVED
  .map(([pattern, advice, severity]) => ({ match: pattern.exec(text), advice, severity }))
  .filter(({ match }) => match)
  .map(({ match, advice, severity }) => ({ rule: 'unapproved', detail: `"${match[0]}" -> ${advice}`, severity }));

const latinAbbreviations = (text) => {
  const match = LATIN_ABBREVIATION.exec(text);
  return match ? [{ rule: 'abbreviation', detail: `"${match[1]}" (GR-6 recommends against it)`, severity: 'warning' }] : [];
};

const semicolons = (text) => (text.includes(';') ? [{ rule: 'punctuation', detail: 'semicolon (Rule 8.1)' }] : []);

const WORD_RULES = [contractions, ingForms, unapprovedWords, latinAbbreviations, semicolons];
const SENTENCE_RULES = [longSentence, passiveVoice, perfectTense, ...WORD_RULES];

const applyRules = (rules, text, context, line) => rules
  .flatMap((rule) => rule(text, context))
  .map((flag) => ({ severity: 'error', ...flag, line, text }));

// --- Blocks to flags ---------------------------------------------------------------------------------

function checkProse(block) {
  const sentences = sentencesOf(block.text);
  const context = { procedure: block.kind === 'procedure' };
  const sentenceFlags = sentences.flatMap((sentence) => applyRules(SENTENCE_RULES, sentence, context, block.line));
  const tooLong = block.kind === 'paragraph' && sentences.length > MAX_SENTENCES_PER_PARAGRAPH;
  const paragraphFlags = tooLong
    ? [{ rule: 'paragraph', severity: 'error', detail: `${sentences.length} sentences, the limit is ${MAX_SENTENCES_PER_PARAGRAPH}`, line: block.line, text: block.text }]
    : [];
  return {
    flags: [...sentenceFlags, ...paragraphFlags],
    sentenceCount: sentences.length,
    wordCount: sentences.reduce((total, sentence) => total + countWords(sentence), 0),
  };
}

function checkFragments(block) {
  const cells = block.kind === 'table' ? block.text.split('|') : [block.text];
  const flags = cells.map(plain).filter(Boolean).flatMap((cell) => applyRules(WORD_RULES, cell, {}, block.line));
  return { flags, sentenceCount: 0, wordCount: 0 };
}

const PROSE_KINDS = new Set(['paragraph', 'procedure', 'item']);

export function checkMarkdown(markdown) {
  const results = toBlocks(markdown).map((block) => (PROSE_KINDS.has(block.kind) ? checkProse(block) : checkFragments(block)));
  return {
    flags: results.flatMap((result) => result.flags),
    sentenceCount: results.reduce((total, result) => total + result.sentenceCount, 0),
    wordCount: results.reduce((total, result) => total + result.wordCount, 0),
  };
}

export const errorsOf = (report) => report.flags.filter((flag) => flag.severity === 'error');

// --- Command line ------------------------------------------------------------------------------------

function printReport(path, report) {
  report.flags.forEach((flag) => console.log(`${path}:${flag.line} [${flag.rule}] (${flag.severity}) ${flag.detail}\n    ${flag.text.slice(0, 160)}`));
  const errors = errorsOf(report).length;
  console.log(`${path}: ${report.sentenceCount} sentences, ${report.wordCount} words, ${errors} errors, ${report.flags.length - errors} warnings`);
}

function main(paths) {
  if (paths.length === 0) {
    console.error('Usage: node scripts/ste-check.mjs <file.md> [more files]');
    process.exitCode = 2;
    return;
  }
  const reports = paths.map((path) => ({ path, report: checkMarkdown(readFileSync(path, 'utf8')) }));
  reports.forEach(({ path, report }) => printReport(path, report));
  process.exitCode = reports.some(({ report }) => errorsOf(report).length > 0) ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
