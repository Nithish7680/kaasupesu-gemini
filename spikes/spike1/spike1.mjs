// Spike 1 (docs/STACK.md): one Hindi promise, one BLOCKING tool call and one barge-in on gemini-3.8-live.
// Run `sh make-clips.sh` once. Then run `node spike1.mjs agent-platform` or `node spike1.mjs developer`.
// agent-platform needs GOOGLE_CLOUD_PROJECT and `gcloud auth application-default login`.
// developer needs GEMINI_API_KEY in the shell. Never put the key in a file that git tracks.
// LIVE_BASE_URL=http://localhost:8799 aims the script at fake-live-server.mjs: a test of this script, not of Google.
import { GoogleGenAI, Behavior, Modality, Type } from '@google/genai';
import { readFileSync, writeFileSync } from 'node:fs';

const MODEL = 'gemini-3.8-live';
const FRAME_MS = 40;
const FRAME_BYTES = 16 * 2 * FRAME_MS; // 16 kHz, 2 bytes for each sample
const PRICE_PER_M = { in: 3.0, out: 12.0 }; // USD for 1M audio tokens, list price
const AUDIO_SIDE_EVENTS = ['toolCallCancellation', 'voiceActivity', 'voiceActivityDetectionSignal', 'goAway'];
const mode = process.argv[2] ?? 'agent-platform';
const t0 = performance.now();
const events = [];
const raw = [];
const text = { heard: '', said: '' };
let usage;
let call;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const note = (kind, extra = {}) => events.push({ t: Math.round(performance.now() - t0), kind, ...extra });
const first = (kind, after = -1) => events.find((e) => e.kind === kind && e.t > after);
const until = async (done, ms) => {
  for (const end = performance.now() + ms; performance.now() < end && !done();) await sleep(25);
  return done();
};

const tool = {
  name: 'record_promise', behavior: Behavior.BLOCKING, description: 'Record the date the buyer promised to pay.',
  parameters: { type: Type.OBJECT, properties: { buyer_quote: { type: Type.STRING } }, required: ['buyer_quote'] },
};
const system = 'You are KaasuPesu, calling a buyer about an unpaid bill. Speak Hindi. When the buyer promises a date, call '
  + "record_promise with the buyer's exact words. Do not say it is recorded until the tool result arrives.";

function onMessage(message) {
  raw.push(message);
  const content = message.serverContent;
  if ((content?.modelTurn?.parts ?? []).some((part) => part.inlineData?.data)) note('audio');
  if (message.toolCall) { [call] = message.toolCall.functionCalls; note('toolCall', { id: call.id }); }
  for (const key of ['interrupted', 'turnComplete']) if (content?.[key]) note(key);
  for (const key of AUDIO_SIDE_EVENTS) if (message[key]) note(key);
  text.heard += content?.inputTranscription?.text ?? '';
  text.said += content?.outputTranscription?.text ?? '';
  if (message.usageMetadata) usage = message.usageMetadata;
}

async function play(session, name) {
  const pcm = readFileSync(new URL(`./clips/${name}.pcm`, import.meta.url));
  for (let i = 0; i < pcm.length; i += FRAME_BYTES) {
    session.sendRealtimeInput({ audio: { data: pcm.subarray(i, i + FRAME_BYTES).toString('base64'), mimeType: 'audio/pcm;rate=16000' } });
    await sleep(FRAME_MS);
  }
  note('input-end', { clip: name });
}

function open() {
  const options = mode === 'developer' ? { apiKey: process.env.GEMINI_API_KEY }
    : { vertexai: true, project: process.env.GOOGLE_CLOUD_PROJECT, location: process.env.GOOGLE_CLOUD_LOCATION ?? 'asia-south1' };
  const baseUrl = process.env.LIVE_BASE_URL;
  const ai = new GoogleGenAI({ ...options, ...(baseUrl && { httpOptions: { baseUrl } }) });
  return ai.live.connect({
    model: MODEL,
    callbacks: { onmessage: onMessage, onerror: (e) => note('error', { message: e.message }), onclose: () => note('close') },
    config: { responseModalities: [Modality.AUDIO], systemInstruction: system, tools: [{ functionDeclarations: [tool] }],
      inputAudioTranscription: {}, outputAudioTranscription: {} },
  });
}

function report() {
  const hide = (key, value) => (key === 'data' && typeof value === 'string' && value.length > 200 ? `<${value.length} base64 chars>` : value);
  writeFileSync(new URL(`./out/frames-${mode}-${Date.now()}.json`, import.meta.url), JSON.stringify(raw, hide, 1));
  const toolAt = first('toolCall')?.t ?? Infinity;
  const answerAt = first('toolResponse')?.t ?? Infinity;
  const silent = events.filter((e) => e.kind === 'audio' && e.t > toolAt && e.t < answerAt).length;
  const cutEnd = events.find((e) => e.kind === 'input-end' && e.clip === 'cutin')?.t ?? Infinity;
  const reply = first('audio', cutEnd)?.t;
  const sum = (details = []) => details.filter((d) => d.modality === 'AUDIO').reduce((n, d) => n + (d.tokenCount ?? 0), 0);
  const tokens = { in: sum(usage?.promptTokensDetails), out: sum(usage?.responseTokensDetails) };
  const usd = (tokens.in * PRICE_PER_M.in + tokens.out * PRICE_PER_M.out) / 1e6;
  const minutes = (events.at(-1)?.t ?? 1) / 60000;
  const seen = AUDIO_SIDE_EVENTS.filter((key) => first(key)).join(', ') || 'none';
  const rows = [
    ['audio within 3 s of the last input', reply !== undefined && reply - cutEnd <= 3000, reply === undefined ? 'no audio' : `${reply - cutEnd} ms`],
    ['toolCall, silence until our answer, then speech', toolAt < Infinity && silent === 0 && Boolean(first('audio', answerAt)), `silent chunks: ${silent}`],
    ['interrupted when we cut in', Boolean(first('interrupted')), `also seen: ${seen}`],
    ['usageMetadata has audio tokens', tokens.in + tokens.out > 0, `in ${tokens.in}, out ${tokens.out}, $${usd.toFixed(4)}, about $${(usd / minutes).toFixed(3)} a minute`],
  ];
  rows.forEach(([name, ok, detail]) => console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (${detail})`));
  console.log(`Check 1 is yours: read Billing > Credits.\nHeard: ${text.heard || '(nothing)'}\nSaid: ${text.said || '(nothing)'}`);
  process.exitCode = rows.every(([, ok]) => ok) ? 0 : 1;
}

let session;
try {
  session = await open();
} catch (error) {
  console.error(`Cannot connect (${mode}): ${error.message}`);
  console.error('agent-platform: set GOOGLE_CLOUD_PROJECT and run: gcloud auth application-default login');
  process.exit(2);
}
await play(session, 'promise');
if (await until(() => call, 15000)) {
  await sleep(1500); // the model must stay silent while the BLOCKING call waits
  note('toolResponse');
  session.sendToolResponse({ functionResponses: [{ id: call.id, name: call.name, response: { result: 'recorded' } }] });
  await until(() => first('audio', first('toolResponse').t), 10000);
  await sleep(600);
  await play(session, 'cutin');
  await until(() => first('interrupted'), 6000);
  await sleep(1500);
}
session.close();
report();
