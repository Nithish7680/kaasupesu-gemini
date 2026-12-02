// The rules gate on a live call. Gemini transcribes the buyer in Devanagari, in Tamil script or in English letters.
// A promise in any script must count; a negated or hedged one must never count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyReply, romanise } from '../src/parse.js';
import { TODAY } from '../src/lines.js';

const read = (text) => {
  const reply = classifyReply(text, TODAY);
  return reply.date ? `${reply.intent} ${reply.date}` : reply.intent;
};

test('a promise counts in English letters, Devanagari and Tamil script', () => {
  assert.equal(read('30 tareekh tak kar denge'), 'promised 2026-11-30');
  assert.equal(read('30 तारीख तक कर देंगे।'), 'promised 2026-11-30'); // the real transcript from Spike 1
  assert.equal(read('३० तारीख़ तक पेमेंट कर दूंगा'), 'promised 2026-11-30');
  assert.equal(read('30 नवंबर तक भेज देंगे'), 'promised 2026-11-30');
  assert.equal(read('30-ஆம் தேதிக்குள் கொடுத்துடுவேன்'), 'promised 2026-11-30');
  assert.equal(read('நவம்பர் 30-க்குள் அனுப்புறேன்'), 'promised 2026-11-30');
});

test('a negated or hedged promise never counts, in any script', () => {
  const never = [
    '30 tak nahi ho payega',
    '30 तक नहीं हो पाएगा',
    'शायद 30 तक कर देंगे',
    '30 तक कोशिश करेंगे',
    'पता नहीं, 30 तक देखते हैं',
    '30-க்குள் முடியாது',
    '30-க்குள் கொடுக்க மாட்டேன்',
    'ஒருவேளை 30-க்குள் கொடுப்பேன்',
    '30-க்குள் முயற்சி பண்றேன்',
    '30 kkulla kudukka maatten',
  ];
  for (const line of never) assert.notEqual(classifyReply(line, TODAY).intent, 'promised', line);
});

test('adding a negation word to any promise makes it not count', () => {
  const promises = ['30 tareekh tak kar denge', '30 तारीख तक कर देंगे', '30-ஆம் தேதிக்குள் கொடுத்துடுவேன்'];
  const negations = ['nahi', 'नहीं', 'मत', 'முடியாது', 'இல்லை', 'மாட்டேன்', 'வேண்டாம்', 'maatten'];
  for (const promise of promises) {
    for (const word of negations) {
      assert.notEqual(classifyReply(`${promise} ${word}`, TODAY).intent, 'promised', `${promise} ${word}`);
    }
  }
});

test('"no problem" in Devanagari or Tamil is not a negation', () => {
  assert.equal(read('कोई बात नहीं, 30 तक कर देंगे'), 'promised 2026-11-30');
  assert.equal(read('பரவாயில்லை, 30-க்குள் கொடுத்துடுவேன்'), 'promised 2026-11-30');
});

test('romanise rewrites only the native words the rules know, and leaves English letters as they are', () => {
  assert.equal(romanise('30 tareekh tak kar denge'), '30 tareekh tak kar denge');
  assert.match(romanise('३० तारीख़'), /30\s+tareekh/);
  assert.match(romanise('30-க்குள் முடியாது'), /30-\s*kkulla\s+mudiyaadhu/);
});
