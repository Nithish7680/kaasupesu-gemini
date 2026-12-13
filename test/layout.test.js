// The two devices on the page. The owner is on a laptop (a wide screen with a window bar and a thin base) and the buyer
// is on a phone, as in the ElevenLabs entry. The calls stay simulated: this is the frame, not telephony. The wide
// stage must fit in the app, and the fit in screen.js must be laid out for the same width, or the laptop is squeezed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const screen = readFileSync(new URL('../src/adapters/browser/screen.js', import.meta.url), 'utf8');

const STORY_COLUMN = 360; // the widest the story column gets
const APP_GAP = 44;
const APP_PADDING = 56; // 28 px on each side
const STAGE_GAP = 28;

function section(id) {
  const start = html.indexOf(`aria-labelledby="${id}"`);
  assert.ok(start > 0, `the page has the ${id} section`);
  return html.slice(html.lastIndexOf('<section', start), html.indexOf('</section>', start));
}

function stageColumns() {
  const match = html.match(/\.stage \{[^}]*grid-template-columns: minmax\(0, (\d+)px\) minmax\(0, (\d+)px\)/);
  assert.ok(match, 'the stage has one laptop column and then one phone column');
  return { laptop: Number(match[1]), phone: Number(match[2]) };
}

test('the owner is on a laptop and the buyer is on a phone', () => {
  assert.match(html, /<section class="phone laptop" aria-labelledby="owner-label">/);
  assert.match(html, /<section class="phone" id="buyer-phone" aria-labelledby="buyer-label">/);
  assert.doesNotMatch(section('buyer-label'), /laptop/);
});

test('the laptop has a window bar with three lights and no phone signal', () => {
  const owner = section('owner-label');
  assert.match(owner, /<span class="lights" aria-hidden="true"><i><\/i><i><\/i><i><\/i><\/span>/);
  assert.doesNotMatch(owner, /5G|4G/);
  assert.match(section('buyer-label'), /4G/); // the phone keeps its signal
});

test('the laptop frame is drawn: a thin base, and red, yellow and green lights', () => {
  assert.match(html, /\.laptop \.device \{[^}]*border-radius: 18px 18px 8px 8px/);
  assert.match(html, /\.laptop::after \{/);
  assert.match(html, /\.laptop \.statusbar \.lights i:nth-child\(2\) \{ background: #febc2e; \}/);
  const from = html.indexOf('@media (max-width: 819px) {');
  assert.ok(from > 0, 'the page has the narrow-window rules');
  const narrow = html.slice(from, html.indexOf('\n  }', from)); // the block ends at the next line that starts with "  }"
  assert.match(narrow, /\.laptop::after \{ margin: -6px 0 0; \}/); // stacked: the base stays inside the window
});

test('the laptop column is wider than the phone column', () => {
  const { laptop, phone } = stageColumns();
  assert.ok(laptop > phone, `${laptop} against ${phone}`);
});

test('the app and the fit in screen.js are wide enough for the laptop and the phone', () => {
  const { laptop, phone } = stageColumns();
  const needed = STORY_COLUMN + APP_GAP + laptop + STAGE_GAP + phone + APP_PADDING;
  const appMax = Number(html.match(/\.app \{ max-width: (\d+)px/)[1]);
  const layoutWidth = Number(screen.match(/LAYOUT_SIZE = \{ width: (\d+)/)[1]);
  assert.ok(appMax >= needed, `.app is ${appMax} px wide and the stage needs ${needed}`);
  assert.ok(layoutWidth >= needed, `the fit is laid out for ${layoutWidth} px and the stage needs ${needed}`);
});
