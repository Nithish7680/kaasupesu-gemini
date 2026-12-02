// The STE checker (scripts/ste-check.mjs) tests the rules of ASD-STE100 that a script can test.
// A person must check the rest (the approved dictionary, noun clusters, one topic per paragraph).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkMarkdown,
  MAX_WORDS_DESCRIPTIVE,
  MAX_WORDS_PROCEDURE,
  MAX_SENTENCES_PER_PARAGRAPH,
  TECHNICAL_NAMES,
} from '../scripts/ste-check.mjs';

const rulesOf = (markdown) => checkMarkdown(markdown).flags.map((flag) => flag.rule);
const sentenceOf = (wordCount) => `${Array(wordCount).fill('data').join(' ')}.`;

test('accepts two short active sentences', () => {
  assert.deepEqual(rulesOf('The server makes a short token. The browser uses the token to open a session.'), []);
});

test('the limits are the ASD-STE100 numbers', () => {
  assert.equal(MAX_WORDS_DESCRIPTIVE, 25);
  assert.equal(MAX_WORDS_PROCEDURE, 20);
  assert.equal(MAX_SENTENCES_PER_PARAGRAPH, 6);
});

test('flags a descriptive sentence of more than 25 words and accepts one of 25', () => {
  assert.deepEqual(rulesOf(sentenceOf(25)), []);
  assert.deepEqual(rulesOf(sentenceOf(26)), ['long']);
});

test('flags a procedure step of more than 20 words and accepts one of 20', () => {
  assert.deepEqual(rulesOf(`1. ${sentenceOf(20)}`), []);
  assert.deepEqual(rulesOf(`1. ${sentenceOf(21)}`), ['long']);
});

test('a bullet item follows the descriptive limit, not the procedure limit', () => {
  assert.deepEqual(rulesOf(`- ${sentenceOf(25)}`), []);
});

test('flags a contraction but not a possessive', () => {
  assert.deepEqual(rulesOf("Don't use the old key."), ['contraction']);
  assert.deepEqual(rulesOf("The server's key stays secret."), []);
});

test('flags an -ing form that is not on the allowed list', () => {
  assert.deepEqual(rulesOf('The agent is starting a session.'), ['ing']);
  assert.deepEqual(rulesOf('Nothing changes during the call.'), []);
});

test('does not check the words inside a code span, and counts a code span as one word', () => {
  assert.deepEqual(rulesOf('Run `npm test --testing` before you push.'), []);
  assert.equal(checkMarkdown('Run `npm test --testing` now.').wordCount, 3);
});

test('flags unapproved words', () => {
  assert.deepEqual(rulesOf('Utilize the token.'), ['unapproved']);
  assert.deepEqual(rulesOf('Ensure the key is safe.'), ['unapproved']);
  assert.deepEqual(rulesOf('Make sure the key is safe.'), []);
});

test('flags a passive voice and accepts the active form', () => {
  assert.deepEqual(rulesOf('The token is created by the server.'), ['passive']);
  assert.deepEqual(rulesOf('The server creates the token.'), []);
});

test('flags a perfect tense', () => {
  assert.deepEqual(rulesOf('The server has sent the token.'), ['tense']);
});

test('flags Latin abbreviations', () => {
  assert.deepEqual(rulesOf('Use a short token, e.g. a one-use token.'), ['abbreviation']);
});

test('flags a paragraph of more than 6 sentences and accepts one of 6', () => {
  const sentence = 'The server makes a token.';
  assert.deepEqual(rulesOf(Array(6).fill(sentence).join(' ')), []);
  assert.deepEqual(rulesOf(Array(7).fill(sentence).join(' ')), ['paragraph']);
});

test('skips fenced code blocks', () => {
  assert.deepEqual(rulesOf("Start the server.\n\n```js\nconst message = \"don't utilize testing\";\n```\n"), []);
});

test('checks the words in a table cell but not its length', () => {
  assert.deepEqual(rulesOf('| Item | Choice |\n|---|---|\n| Token | Short and used once |'), []);
  assert.deepEqual(rulesOf('| Item | Choice |\n|---|---|\n| Token | Utilize a short token |'), ['unapproved']);
});

test('reports the line where the flagged text starts', () => {
  const { flags } = checkMarkdown("The server runs.\n\nDon't do this.");
  assert.equal(flags.length, 1);
  assert.equal(flags[0].line, 3);
});

test('counts sentences and words', () => {
  const result = checkMarkdown('The cat sat. The dog ran.');
  assert.equal(result.sentenceCount, 2);
  assert.equal(result.wordCount, 6);
});

test('keeps a list item that continues on the next line as one item', () => {
  assert.deepEqual(rulesOf('- The server makes a token\n  and the browser uses it.'), []);
});

// Obsidian notes: YAML properties at the top, wikilinks, embeds and callouts.
test('ignores YAML front matter and keeps the line numbers', () => {
  const markdown = ['---', 'title: Using the stack', "note: don't utilize this", '---', '', "Don't do this."].join('\n');
  const { flags } = checkMarkdown(markdown);
  assert.deepEqual(flags.map((flag) => flag.rule), ['contraction']);
  assert.equal(flags[0].line, 6);
});

test('reads a wikilink as its display text', () => {
  const markdown = 'Read [[decision-use-live-api|the Live API note]] first.';
  assert.deepEqual(rulesOf(markdown), []);
  assert.equal(checkMarkdown(markdown).wordCount, 6);
});

test('drops an embed, and drops the callout marker but still checks the callout text', () => {
  assert.deepEqual(rulesOf('![[diagram.png]]'), []);
  assert.deepEqual(rulesOf("> [!warning] Don't skip this."), ['contraction']);
  assert.equal(checkMarkdown('> [!note]- Short title').wordCount, 2);
});

test('an -ing form inside a named technical name is allowed, and flagged outside it', () => {
  assert.ok(TECHNICAL_NAMES.includes('function calling'));
  assert.deepEqual(rulesOf('Gemini function calling starts the tool.'), []);
  assert.deepEqual(rulesOf('The server is calling the tool.'), ['ing']);
});

// Rules checked against ASD-STE100 Issue 9 by a skeptic who re-read the standard (2 Dec 2026).
const flagsOf = (markdown) => checkMarkdown(markdown).flags.map((flag) => `${flag.rule}:${flag.severity}`);

test('get, gets and got are approved words; gotten and getting are not (Part 2, GET)', () => {
  assert.deepEqual(rulesOf('Get the correct tools.'), []);
  assert.deepEqual(rulesOf('The server gets a token.'), []);
  assert.deepEqual(rulesOf('The server got a token.'), []);
  assert.ok(rulesOf('The token gotten here is old.').includes('unapproved'));
  assert.ok(rulesOf('The server is getting a token.').includes('ing'));
});

test('the approved -ing words of Rule 3.5 are not flagged', () => {
  for (const word of ['lighting', 'opening', 'routing', 'servicing', 'mating', 'missing', 'remaining']) {
    assert.deepEqual(rulesOf(`Look at the ${word} part.`), [], word);
  }
});

test('flags is and has contractions with an apostrophe s, but not a possessive (Rule 4.2, GR-8)', () => {
  for (const text of ["It's ready.", "That's the key.", "There's a token.", "Let's start.", "What's next?"]) {
    assert.deepEqual(rulesOf(text), ['contraction'], text);
  }
  assert.deepEqual(rulesOf("Refer to the manufacturer's instructions."), []);
});

test('may, should, shall and would are not approved, and can and must are', () => {
  for (const text of ['The server may stop.', 'The server should stop.', 'The server shall stop.', 'The server would stop.']) {
    assert.deepEqual(rulesOf(text), ['unapproved'], text);
  }
  assert.deepEqual(rulesOf('The server can stop. The server must stop.'), []);
});

test('could is a warning: it is approved only as the past of can', () => {
  assert.deepEqual(flagsOf('The server could stop.'), ['unapproved:warning']);
});

test('flags a semicolon (Rule 8.1)', () => {
  assert.deepEqual(rulesOf('Open the valve; close the vent.'), ['punctuation']);
  assert.deepEqual(rulesOf('Use the A&amp;B plan.'), []);
});

test('a passive with an agent or a modal is an error, and a participle used as an adjective is a warning (Rule 3.3, 3.4)', () => {
  assert.deepEqual(flagsOf('The token is created by the server.'), ['passive:error']);
  assert.deepEqual(flagsOf('The volume control can be adjusted.'), ['passive:error']);
  assert.deepEqual(flagsOf('Make sure that the mating surfaces are not damaged.'), ['passive:warning']);
});

test('Latin abbreviations are a warning, because GR-6 is a recommendation and not a rule', () => {
  assert.deepEqual(flagsOf('Use a short token, e.g. a one-use token.'), ['abbreviation:warning']);
});

test('text in parentheses counts as one word in the host sentence and is a sentence on its own (Rule 8.5)', () => {
  const inner = Array(12).fill('data').join(' ');
  const host = `The server (${inner}) starts now.`;
  assert.deepEqual(rulesOf(host), []);
  assert.equal(checkMarkdown(host).sentenceCount, 2);
  const longInner = Array(26).fill('data').join(' ');
  assert.deepEqual(rulesOf(`The server (${longInner}) starts now.`), ['long']);
});

test('quoted text and a number with a unit count as one word each (Rule 8.6)', () => {
  const quoted = Array(30).fill('data').join(' ');
  assert.deepEqual(rulesOf(`Say "${quoted}" now.`), []);
  assert.equal(checkMarkdown('Send audio at 16 kHz now.').wordCount, 5);
});

test('words inside quoted text are not checked, because the text cannot change (category 10)', () => {
  assert.deepEqual(rulesOf('The buyer says "Main kal payment karunga, don\'t worry" on the call.'), []);
});

test('the month May in a date is not the modal verb may', () => {
  assert.deepEqual(rulesOf('The model shuts down on 7 May 2027.'), []);
  assert.deepEqual(rulesOf('The model shuts down in May 2027.'), []);
  assert.deepEqual(rulesOf('The server may stop.'), ['unapproved']);
});
