// Server-side helpers for the keyed path: request builders and response readers for OpenAI and ElevenLabs.
// Pure functions, tested without network. Any failure returns null; the caller then falls back to the rules
// in parse.js, and flows.js re-checks whatever a model returns.
import { INTENTS } from './parse.js';
import { VOICE_TONES } from './lines.js';

export const MODEL = 'gpt-6-luna'; // OpenAI's most efficient current model; this is labelling, not reasoning
export const TTS_MODEL = 'eleven_v4'; // ElevenLabs' most emotive model: it takes audio tags such as [warmly]
export const TTS_STABILITY = 0.5; // the "Natural" setting: expressive, without drifting from the voice
export const STT_MODEL = 'scribe_v3'; // ElevenLabs' most accurate model for recorded audio; it detects Hindi, Tamil and English itself
// Gemini text-to-speech on the Agent Platform. Flash-Lite is Google's pick for voice-agent replies (Gemini 3.8 Flash TTS
// is the more expressive one). The 3.8 TTS models run in global, us and eu only, not in asia-south1, where Live runs.
export const GEMINI_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const GEMINI_TTS_VOICE = 'Kore'; // the owner's phone
export const GEMINI_TTS_BUYER_VOICE = 'Charon'; // the buyer's phone, so the two phones do not sound alike
const GEMINI_TTS_VOICES = Object.freeze({ owner: GEMINI_TTS_VOICE, buyer: GEMINI_TTS_BUYER_VOICE });
export const GEMINI_TTS_ROLES = Object.freeze(Object.keys(GEMINI_TTS_VOICES));
export const GEMINI_TTS_LOCATION = 'global';
// Gemini listening: the owner's recording to text. 3.8 Flash with thinking off answered in 1.6 to 3.5 s a line (6 Dec).
// 13 Dec: an answer for 15 of 15 test clips in a median of 1.5 s, against 9 of 15 and 8 s for 3.8 Flash, which also hit
// timeouts and capacity errors. It is less exact on Tanglish, but the owner flow still worked (decision 0003).
export const GEMINI_STT_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_STT_LOCATION = 'global';
// Reading the owner's note: Flash-Lite read both of the owner's notes right in 1.0 to 1.5 s, against 1.8 to 3.6 s for 3.8
// Flash, which also passed 8 s at times and ended in DEADLINE_EXCEEDED (6 Dec). Same location, same checks after it.
export const GEMINI_READ_MODEL = 'gemini-3.5-flash-lite';
const MAX_TRANSCRIPT = 600;
// The line's tone, in the words Gemini takes as a style (the ElevenLabs tags carry the same four tones).
const GEMINI_STYLES = Object.freeze({
  warmly: 'warm and friendly', gently: 'soft and gentle', calmly: 'calm and steady', cheerfully: 'cheerful and friendly',
});
export { VOICE_TONES };
export const OPENAI_CHAT_URL = 'https://api.openai.com/v1/chat/completions';
export const ELEVENLABS_TTS_URL = 'https://api.elevenlabs.io/v1/text-to-speech';
export const ELEVENLABS_STT_URL = 'https://api.elevenlabs.io/v1/speech-to-text';
export const TONES = Object.freeze(['calm', 'annoyed', 'unsure']);
export const LANGUAGE_CODES = Object.freeze(['hi-IN', 'ta-IN', 'en-IN']);
// The voice KaasuPesu speaks each language with, from the ElevenLabs library: voices made for human-sounding calls.
const HINDI_VOICE = 'kiaJRdXJzloFWi6AtFBf'; // Tarini, calm and assertive, made for collection and follow-up calls
const TAMIL_VOICE = 'mGboHvCVOXWYeFL8KTR0'; // Yazhini, friendly and warm, made for human-like calling agents
const ENGLISH_VOICE = 'Nda4CxqYPMJ65wadFnhJ'; // Harini, Indian English
export const TTS_VOICES = Object.freeze({ 'hi-IN': HINDI_VOICE, 'ta-IN': TAMIL_VOICE, 'en-IN': ENGLISH_VOICE });

const MAX_OUTPUT_TOKENS = 400;
const LIMITS = { name: 60, business: 80, dateText: 60, reason: 120 };

// Names and dates come back in English letters because the code re-reads them with the Roman-script rules.
const EXTRACT_SYSTEM = `You read the transcript of a short voice note from an Indian small-business owner who wants an unpaid bill chased. It is usually Tanglish (Tamil mixed with English), may be in Tamil script, English letters or both, and may be transcribed imperfectly.
Return:
- contact_name: the person to call, in English letters ('' if not said)
- business: the buyer's business name, in English letters ('' if not said)
- amount_rupees: the unpaid amount in rupees as a whole number (0 if not said)
- bill_date_text: the bill date in English words or digits, for example "October 12" or "12th" ('' if not said)
- call_language: hi, ta or en if the owner asked for a calling language, otherwise ''
Use only what the transcript says. Never guess a value.`;

const CLASSIFY_SYSTEM = `You label one reply from a buyer's accounts person, said on a phone call about an unpaid bill. Replies are often Hinglish, Tanglish or English, in Devanagari, Tamil script or English letters.
intent, exactly one of:
- promised: gives a specific payment date
- vague: no specific date ("next week", "soon", "let's see")
- paid: says it is already paid
- dispute: complains about the goods or the bill
- call_later: asks to be called at another time
- wrong_person: says they don't handle payments
- unclear: anything else
date_text: the payment date the buyer said, in English words or digits, for example "30 November" or "30th" ('' if none).
reason: for dispute, the complaint in a few English words; for call_later, when to call, in English letters; otherwise ''.
tone: calm, annoyed or unsure.`;

const EXTRACT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['contact_name', 'business', 'amount_rupees', 'bill_date_text', 'call_language'],
  properties: {
    contact_name: { type: 'string' },
    business: { type: 'string' },
    amount_rupees: { type: 'integer' },
    bill_date_text: { type: 'string' },
    call_language: { type: 'string', enum: ['hi', 'ta', 'en', ''] },
  },
};

const CLASSIFY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['intent', 'date_text', 'reason', 'tone'],
  properties: {
    intent: { type: 'string', enum: [...INTENTS] },
    date_text: { type: 'string' },
    reason: { type: 'string' },
    tone: { type: 'string', enum: [...TONES] },
  },
};

// A labelling task: no reasoning, and a short answer that must match the JSON schema.
function request(system, content, name, schema) {
  return {
    model: MODEL,
    reasoning_effort: 'none',
    max_completion_tokens: MAX_OUTPUT_TOKENS,
    messages: [{ role: 'developer', content: system }, { role: 'user', content }],
    response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
  };
}

export function buildExtractRequest(text, contacts) {
  const known = contacts.map((c) => `${c.name} (${c.business})`).join(', ') || 'none';
  return request(EXTRACT_SYSTEM, `Known contacts: ${known}\n\nVoice note transcript:\n${text}`, 'owner_note', EXTRACT_SCHEMA);
}

export function buildClassifyRequest(text, asked) {
  const content = `KaasuPesu asked: ${asked || 'By what date can you clear the bill?'}\n\nThe buyer replied:\n${text}`;
  return request(CLASSIFY_SYSTEM, content, 'buyer_reply', CLASSIFY_SCHEMA);
}

// Only a finished, non-refused answer that parses and validates is used.
export function readJsonResult(response, validate) {
  const choice = response?.choices?.[0];
  const content = choice?.message?.content;
  if (choice?.finish_reason !== 'stop' || choice.message?.refusal || typeof content !== 'string') return null;
  try {
    return validate(JSON.parse(content));
  } catch {
    return null;
  }
}

const clean = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

export function validateClassification(x) {
  if (!x || typeof x !== 'object' || !INTENTS.includes(x.intent)) return null;
  return {
    intent: x.intent,
    dateText: clean(x.date_text, LIMITS.dateText),
    reason: clean(x.reason, LIMITS.reason),
    tone: TONES.includes(x.tone) ? x.tone : 'calm',
  };
}

export function validateExtraction(x) {
  if (!x || typeof x !== 'object') return null;
  const amount = Number.isInteger(x.amount_rupees) && x.amount_rupees > 0 && x.amount_rupees < 1e9 ? x.amount_rupees : null;
  return {
    contactName: clean(x.contact_name, LIMITS.name),
    business: clean(x.business, LIMITS.business),
    amount,
    billDateText: clean(x.bill_date_text, LIMITS.dateText),
    language: ['hi', 'ta', 'en'].includes(x.call_language) ? x.call_language : null,
  };
}

// ElevenLabs speech-to-text: the browser's recording as it is (WebM, MP4 or WAV; Scribe reads them all), the Scribe model,
// and numbers as digits so "30 tareekh" reaches the date rules as 30. No language is named: Scribe detects it, which
// suits the owner's Tanglish and the buyers' Hindi, Tamil or English.
export function buildSttForm(audioBytes, mimeType) {
  const form = new FormData();
  form.append('model_id', STT_MODEL);
  form.append('numbers_format', 'digits');
  form.append('file', new Blob([audioBytes], { type: mimeType }), 'speech');
  return form;
}

// A single-channel answer has the text at the top. The multichannel shape ({ transcripts }) is never asked for.
export function readSttResult(json) {
  if (typeof json?.text !== 'string') return null;
  return { transcript: json.text.trim(), language: typeof json.language_code === 'string' ? json.language_code : null };
}

// Gemini speech-to-text: the browser's recording as it is (WebM from Chrome), and one transcript in Roman letters, the
// script the rules read. No names go in the prompt: with names, Gemini made a sentence out of a silent clip.
const GEMINI_STT_PROMPT = 'Transcribe the speech in this recording exactly as it was said. The speaker mixes Tamil, Hindi '
  + 'and English. Write every word in Roman letters, as Indians type in chat, and write amounts and dates in digits. '
  + 'If no person speaks, return an empty transcript. Never add words that were not said.';

export function buildGeminiSttRequest(audioBytes, mimeType) {
  return {
    model: GEMINI_STT_MODEL,
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType, data: Buffer.from(audioBytes).toString('base64') } }, { text: GEMINI_STT_PROMPT }] }],
    config: {
      responseMimeType: 'application/json',
      responseSchema: { type: 'OBJECT', properties: { transcript: { type: 'STRING' } }, required: ['transcript'] },
      thinkingConfig: { thinkingBudget: 0 },
    },
  };
}

// The JSON a Gemini answer carries in its text parts, or null.
function geminiJson(response) {
  const text = (response?.candidates?.[0]?.content?.parts ?? []).map((part) => part?.text ?? '').join('');
  try { return JSON.parse(text); } catch { return null; }
}

// Only JSON with a string transcript is used; anything else is a failed transcription.
export function readGeminiSttResult(response) {
  const json = geminiJson(response);
  if (typeof json?.transcript !== 'string') return null;
  return { transcript: json.transcript.trim().slice(0, MAX_TRANSCRIPT) };
}

// Gemini reads the owner's note: the fields GPT reads, plus the phone number of a new contact and a pay-by date, which
// is kept apart because it is never the bill date ("December 7-kulla kattanum" read as a bill date was 349 days old).
const GEMINI_EXTRACT_PROMPT = `You read one voice note from the owner of a small business in Tiruppur, Tamil Nadu, who wants an unpaid bill chased. The note is usually Tamil mixed with English, in Tamil script, English letters or both, and may be transcribed imperfectly.
Return, in English letters:
- contact_name: the person to call ('' if not said)
- business: the buyer's business name ('' if not said)
- phone_digits: the phone number of the person to call, digits only ('' if not said)
- amount_rupees: the unpaid amount in rupees as a whole number; "15 lakh" is 1500000 and "1 crore" is 10000000 (0 if not said)
- bill_date_text: the date the bill was raised, for example "October 12" ('' if not said)
- due_date_text: a pay-by date, for example "December 7" from "December 7-kulla kattanum" ('' if not said). A pay-by date is never the bill date.
- call_language: hi, ta or en only if the owner asked for a calling language, otherwise none
Use only what the note says. Never guess a value.`;
const STRING = { type: 'STRING' };
const GEMINI_EXTRACT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    contact_name: STRING, business: STRING, phone_digits: STRING, amount_rupees: { type: 'INTEGER' },
    bill_date_text: STRING, due_date_text: STRING, call_language: { type: 'STRING', enum: ['hi', 'ta', 'en', 'none'] },
  },
  required: ['contact_name', 'business', 'phone_digits', 'amount_rupees', 'bill_date_text', 'due_date_text', 'call_language'],
};

export function buildGeminiExtractRequest(text, contacts) {
  const known = contacts.map((c) => `${c.name} (${c.business})`).join(', ') || 'none';
  return {
    model: GEMINI_READ_MODEL,
    contents: [{ role: 'user', parts: [{ text: `${GEMINI_EXTRACT_PROMPT}\n\nKnown contacts: ${known}\n\nVoice note transcript:\n${text}` }] }],
    config: { responseMimeType: 'application/json', responseSchema: GEMINI_EXTRACT_SCHEMA, thinkingConfig: { thinkingBudget: 0 } },
  };
}

// The same cleaning as GPT's reading, plus a phone number of 10 to 13 digits and the pay-by date.
export function readGeminiExtractResult(response) {
  const json = geminiJson(response);
  const fields = validateExtraction(json);
  if (!fields) return null;
  const digits = String(json.phone_digits ?? '').replace(/\D/g, '');
  return { ...fields, phone: digits.length >= 10 && digits.length <= 13 ? digits : null, dueDateText: clean(json.due_date_text, LIMITS.dateText) };
}

// Gemini text-to-speech: the line, with its tone as a style for the voice, and the voice of the phone that speaks it
// (the owner's or the buyer's). Gemini detects the language from the script, so none is named.
export function buildGeminiTtsRequest(text, { tone = null, role = 'owner' } = {}) {
  if (tone !== null && !Object.hasOwn(GEMINI_STYLES, tone)) throw new Error(`unknown tone: ${tone}`);
  if (!Object.hasOwn(GEMINI_TTS_VOICES, role)) throw new Error(`unknown voice role: ${role}`);
  const part = tone ? { text, speechMetadata: { style: GEMINI_STYLES[tone] } } : { text };
  return {
    model: GEMINI_TTS_MODEL,
    contents: [{ role: 'user', parts: [part] }],
    config: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice: GEMINI_TTS_VOICES[role] } } },
  };
}

// A normal request answers with a complete WAV file (24 kHz, 16-bit, mono) as base64. Anything else is not used.
export function readGeminiTtsResult(response) {
  const part = response?.candidates?.[0]?.content?.parts?.find((p) => typeof p?.inlineData?.data === 'string');
  if (!part) return null;
  const head = Buffer.from(part.inlineData.data.slice(0, 16), 'base64'); // the first 12 bytes: RIFF, a size, WAVE
  if (head.toString('latin1', 0, 4) !== 'RIFF' || head.toString('latin1', 8, 12) !== 'WAVE') return null;
  return { audio: part.inlineData.data, mime: 'audio/wav' };
}

// ElevenLabs text-to-speech: the voice for the line's language, MP3 unless a format is given, and the line's tone as
// an audio tag in front of the text. The model speaks the language of the script it is given.
export function buildTtsRequest(text, languageCode, { tone = null, format = 'mp3_44100_128' } = {}) {
  if (!LANGUAGE_CODES.includes(languageCode)) throw new Error(`unsupported language: ${languageCode}`);
  if (tone !== null && !VOICE_TONES.includes(tone)) throw new Error(`unsupported tone: ${tone}`);
  const body = { text: tone ? `[${tone}] ${text}` : text, model_id: TTS_MODEL, voice_settings: { stability: TTS_STABILITY } };
  return { url: `${ELEVENLABS_TTS_URL}/${TTS_VOICES[languageCode]}?output_format=${format}`, body };
}
