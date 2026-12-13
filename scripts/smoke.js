// Live check of the keyed path: `npm run smoke`, with OPENAI_API_KEY and ELEVENLABS_API_KEY in .env.
// Starts the server on a spare port and calls each AI route once: GPT reads the scripted owner note and labels a
// promise in Roman and Devanagari Hindi, and ElevenLabs speaks a Hindi and a Tamil line. Prints what each step
// returned; exits 1 if any check fails.
import { once } from 'node:events';
import { TODAY, CONTACTS, OWNER_SCRIPT } from '../src/lines.js';
import { findDate } from '../src/parse.js';

process.env.PORT = process.env.SMOKE_PORT ?? '8797';
process.env.REDIS_URL = ''; // the smoke run keeps its state in memory: it never spends a Redis plan
const { server } = await import('../server.js');
if (!server.listening) await once(server, 'listening');

const BASE = `http://127.0.0.1:${process.env.PORT}`;
const ASKED = 'By what date can you clear it?';
const results = [];

function check(name, passed, detail) {
  results.push(passed);
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}\n      ${detail}`);
}

async function post(route, body) {
  const response = await fetch(`${BASE}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
}

const config = await (await fetch(`${BASE}/api/config`)).json();
if (!config.llm) {
  console.log('OPENAI_API_KEY is not set. Copy .env.example to .env, add OPENAI_API_KEY and ELEVENLABS_API_KEY, then run again.');
  process.exit(1);
}

const note = await post('/api/extract', { text: OWNER_SCRIPT, contacts: CONTACTS.map(({ name, business }) => ({ name, business })) });
check(
  'GPT reads the owner note (Ramesh, 40000, 12 October)',
  note.status === 200 && note.json.contactName === 'Ramesh' && note.json.amount === 40000
    && findDate(note.json.billDateText ?? '', TODAY, 'past') === '2026-10-12',
  JSON.stringify(note.json),
);

for (const reply of ['30 tareekh tak kar denge', '30 तारीख तक कर देंगे']) {
  const label = await post('/api/classify', { text: reply, asked: ASKED });
  check(
    `GPT labels "${reply}" as a promise for 30 November`,
    label.status === 200 && label.json.intent === 'promised' && findDate(label.json.dateText ?? '', TODAY, 'future') === '2026-11-30',
    JSON.stringify(label.json),
  );
}

const SPOKEN = [
  ['Hindi', 'hi-IN', 'नमस्ते रमेश जी, यह लक्ष्मी फैब्रिक्स का ऑटोमेटेड असिस्टेंट है।'],
  ['Tamil', 'ta-IN', 'வணக்கம், இது லக்ஷ்மி ஃபேப்ரிக்ஸ்.'],
];
for (const [name, language, text] of SPOKEN) {
  const voice = config.tts ? await post('/api/tts', { text, language }) : { status: 0, json: {} };
  const chars = voice.json.audio?.length ?? 0;
  const isMp3 = /^(SUQz|\/\/)/.test(voice.json.audio ?? ''); // an ID3 tag or an MPEG frame header, in base64
  check(`ElevenLabs speaks a ${name} line`, voice.status === 200 && chars > 1000 && isMp3,
    config.tts ? `${chars} base64 characters of MP3` : 'ELEVENLABS_API_KEY is not set');
}

const failed = results.filter((passed) => !passed).length;
console.log(failed ? `\n${failed} of ${results.length} checks failed.` : `\nAll ${results.length} checks passed.`);
process.exit(failed ? 1 : 0);
