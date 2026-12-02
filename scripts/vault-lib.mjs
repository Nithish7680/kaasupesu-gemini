// Pure helpers for the vault checks: the note header (YAML properties), the links, and the note schema.
// They read no file, so a test can call them with a string. The checks on the real notes are in check-vault.mjs.
import path from 'node:path/posix';

// --- Note types: where a note lives and which properties it needs -------------------------------------

export const NOTE_TYPES = Object.freeze({
  index: { place: 'file', file: 'docs/index.md', required: ['type', 'ste'] },
  decision: {
    place: 'folder',
    folder: 'docs/decisions',
    nameRule: /^\d{4}-[a-z0-9-]+\.md$/,
    required: ['type', 'status', 'date', 'ste'],
    statuses: ['proposed', 'accepted', 'rejected', 'deprecated', 'superseded'],
  },
  daily: { place: 'folder', folder: 'docs/daily', required: ['type', 'date', 'ste'], nameIsDate: true },
  'work-order': {
    place: 'folder',
    folder: 'docs/work-orders',
    nameRule: /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$/,
    required: ['type', 'status', 'date', 'ste', 'agent', 'writes'],
    statuses: ['open', 'in-progress', 'done', 'blocked'],
  },
  reference: {
    place: 'direct',
    folder: 'docs',
    required: ['type', 'status', 'date', 'ste'],
    statuses: ['draft', 'current', 'stale'],
  },
});

// --- Header ---------------------------------------------------------------------------------------------

const FRONT_MATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

const unquote = (text) => text.replace(/^(['"])(.*)\1$/, '$2');

function scalar(text) {
  const value = unquote(text.trim());
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

const inlineList = (text) => text.replace(/^\[|\]$/g, '').split(',').map((item) => item.trim()).filter(Boolean).map(unquote);

function readLine(state, line, index) {
  if (/^\s*(#.*)?$/.test(line)) return state;
  const item = /^\s*-\s+(.*)$/.exec(line);
  if (item) {
    if (!state.listKey) throw new Error(`header line ${index + 2}: a list item has no key`);
    return { ...state, data: { ...state.data, [state.listKey]: [...state.data[state.listKey], scalar(item[1])] } };
  }
  const pair = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
  if (!pair) throw new Error(`header line ${index + 2}: cannot read "${line}"`);
  const [, key, rest] = pair;
  if (rest === '') return { data: { ...state.data, [key]: [] }, listKey: key };
  if (rest.startsWith('[')) return { data: { ...state.data, [key]: inlineList(rest) }, listKey: null };
  return { data: { ...state.data, [key]: scalar(rest) }, listKey: null };
}

// Returns null when the note has no header. A header holds flat "key: value" pairs and lists, and nothing nested.
export function parseFrontMatter(text) {
  const match = FRONT_MATTER.exec(text);
  if (!match) return null;
  const { data } = match[1].split(/\r?\n/).reduce(readLine, { data: {}, listKey: null });
  return { data, endLine: (match[0].match(/\n/g) ?? []).length };
}

// --- Links ----------------------------------------------------------------------------------------------

const LINK = /!?\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const FENCE = /^\s*(```|~~~)/;
const blankCodeSpans = (line) => line.replace(/`[^`]*`/g, (span) => ' '.repeat(span.length));

// The lines of a note outside the header and outside fenced code, with code spans blanked and 1-based line numbers.
function proseLines(markdown) {
  const header = FRONT_MATTER.exec(markdown);
  const skipped = header ? (header[0].match(/\n/g) ?? []).length : 0;
  return markdown.split('\n').reduce((state, text, index) => {
    if (FENCE.test(text)) return { ...state, inFence: !state.inFence };
    if (state.inFence || index < skipped) return state;
    return { ...state, lines: [...state.lines, { line: index + 1, text: blankCodeSpans(text) }] };
  }, { lines: [], inFence: false }).lines;
}

export const extractLinks = (markdown) => proseLines(markdown).flatMap(({ line, text }) =>
  [...text.matchAll(LINK)].map((match) => ({ text: match[1], target: match[2], line })));

export function classifyLink(target) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return 'external';
  return target.startsWith('#') ? 'anchor' : 'file';
}

// A repository path (forward slashes, no leading slash) for a relative link written in the note at fromPath.
export function resolveLinkPath(fromPath, target) {
  const clean = decodeURIComponent(target.split('#')[0].split('?')[0]);
  return path.normalize(path.join(path.dirname(fromPath), clean));
}

// --- Syntax that Obsidian reads and GitHub shows as plain text --------------------------------------

const FORBIDDEN = [
  ['embed', /!\[\[[^\]]+\]\]/],
  ['wikilink', /(?<!!)\[\[[^\]]+\]\]/],
  ['highlight', /==[^=\n]+==/],
  ['comment', /%%[^%]*%%/],
  ['anchor', /\]\((?![a-z][a-z0-9+.-]*:)[^)]*#[^)]*\)/i],
  ['block-id', /(?:^|\s)\^[A-Za-z0-9-]+\s*$/],
];

export const forbiddenSyntax = (markdown) => proseLines(markdown).flatMap(({ line, text }) =>
  FORBIDDEN.filter(([, pattern]) => pattern.test(text)).map(([kind]) => ({ kind, line, text: text.trim() })));

// --- Note schema ----------------------------------------------------------------------------------------

const isRealDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

const isEmpty = (value) => value === undefined || value === '' || (Array.isArray(value) && value.length === 0);

const checkRequired = (rule, data) => rule.required.filter((key) => isEmpty(data[key])).map((key) => `missing property: ${key}`);

const checkStatus = (rule, data) => (rule.statuses && data.status !== undefined && !rule.statuses.includes(data.status)
  ? [`status "${data.status}" is not one of: ${rule.statuses.join(', ')}`] : []);

const checkDate = (data) => (data.date !== undefined && !isRealDate(data.date) ? [`date must be a real YYYY-MM-DD date, not "${data.date}"`] : []);

const checkSte = (data) => (data.ste !== undefined && typeof data.ste !== 'boolean' ? ['ste must be true or false'] : []);

function checkPlace(rule, relPath) {
  if (rule.place === 'file') return relPath === rule.file ? [] : [`the home note must be ${rule.file}`];
  if (rule.place === 'direct' && relPath === 'docs/index.md') return ['docs/index.md must have type index'];
  return path.dirname(relPath) === rule.folder ? [] : [`folder: this type belongs in ${rule.folder}/`];
}

function checkName(rule, relPath, data) {
  const name = path.basename(relPath);
  if (rule.nameIsDate && name !== `${data.date}.md`) return [`file name must equal the date: ${data.date}.md`];
  if (rule.nameRule && !rule.nameRule.test(name)) return [`file name "${name}" does not match ${rule.nameRule}`];
  return [];
}

const checkSuperseded = (data) => (data.status === 'superseded' && !data.superseded_by ? ['a superseded decision needs superseded_by'] : []);

function readHeader(text) {
  try {
    return { parsed: parseFrontMatter(text) };
  } catch (error) {
    return { error: error.message };
  }
}

// Returns the list of problems with one note. An empty list means the note follows the schema.
export function validateNote(relPath, text) {
  const { parsed, error } = readHeader(text);
  if (error) return [error];
  if (!parsed) return ['no header: a note starts with --- and the properties'];
  const { data } = parsed;
  const rule = NOTE_TYPES[data.type];
  if (!rule) return [`unknown type "${data.type}"`];
  return [
    ...checkRequired(rule, data),
    ...checkStatus(rule, data),
    ...checkDate(data),
    ...checkSte(data),
    ...checkPlace(rule, relPath),
    ...checkName(rule, relPath, data),
    ...checkSuperseded(data),
  ];
}
