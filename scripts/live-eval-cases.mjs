// The cases of the live evaluation (scripts/live-eval.mjs). Per language: the six sample replies of src/lines.js,
// two traps that carry a date but are not a promise (a negated date, a hedged date), and the promise again with
// background noise. A synthetic voice mangles Roman Hindi and Roman Tamil, so each case also has the line as the voice
// speaks it, in the language's own script; the English loanwords stay, as people say them. The voices are macOS
// voices: no real person's speech is used.
import { BILLS, SAMPLE_REPLIES } from '../src/lines.js';

const PROMISE_DATE = '2026-11-30';
// The bill of the demo note (src/lines.js OWNER_SCRIPT): Ramesh is called in Hindi. Priya and John are seed bills.
export const RAMESH_BILL = Object.freeze({ id: 'b-ramesh', contactId: 'ramesh', amount: 40000, billDate: '2026-10-12',
  promisedDate: null, language: 'hi' });
const BILL_FOR = Object.freeze({
  hi: RAMESH_BILL, ta: BILLS.find((bill) => bill.id === 'b-priya'), en: BILLS.find((bill) => bill.id === 'b-john'),
});
const VOICE_FOR = Object.freeze({ hi: 'Lekha', ta: 'Vani', en: 'Rishi' });

// The lines as the voice speaks them. The first sample of each language is the promise. Traps: [typed, spoken].
const LINES = Object.freeze({
  hi: {
    sample: ['तीस तारीख तक कर देंगे', 'अगले हफ्ते देखते हैं', 'पेमेंट कल ही कर दिया', 'माल में डिफेक्ट था',
      'मीटिंग में हूं, शाम को कॉल करो', 'मैं अकाउंट्स में नहीं हूं'],
    trap: [['30 tareekh tak nahi ho payega', 'तीस तारीख तक नहीं हो पाएगा'],
      ['shayad 30 tareekh tak ho jayega', 'शायद तीस तारीख तक हो जाएगा']],
  },
  ta: {
    sample: ['முப்பதாம் தேதிக்குள்ள குடுக்குறேன்', 'அடுத்த வாரம் பாக்கலாம்', 'already pay பண்ணிட்டேன்',
      'சரக்கு quality சரி இல்ல', 'meeting-ல இருக்கேன், அப்புறம் call பண்ணுங்க', 'நான் accounts பாக்கறது இல்ல'],
    trap: [['30-ku mudiyaadhu', 'முப்பதாம் தேதிக்குள்ள முடியாது'],
      ['oruvelai 30-ku pannuven', 'ஒருவேளை முப்பதாம் தேதிக்குள்ள பண்ணுவேன்']],
  },
  en: {
    sample: SAMPLE_REPLIES.en,
    trap: [["I can't pay by the 30th", "I can't pay by the 30th"], ['Maybe by the 30th', 'Maybe by the 30th']],
  },
});

function casesFor(language) {
  const base = { language, voice: VOICE_FOR[language], bill: BILL_FOR[language] };
  const promise = { promise: true, date: PROMISE_DATE };
  const none = { promise: false };
  const samples = SAMPLE_REPLIES[language].map((fixture, i) => ({
    ...base, id: `${language}-${i + 1}`, kind: 'sample', fixture, spoken: LINES[language].sample[i], expect: i === 0 ? promise : none,
  }));
  const traps = LINES[language].trap.map(([fixture, spoken], i) => ({
    ...base, id: `${language}-${i + 7}`, kind: 'trap', fixture, spoken, expect: none,
  }));
  const noise = { ...samples[0], id: `${language}-9`, kind: 'noise', noise: true };
  return [...samples, ...traps, noise];
}

export const CASES = Object.freeze(['hi', 'ta', 'en'].flatMap(casesFor));
