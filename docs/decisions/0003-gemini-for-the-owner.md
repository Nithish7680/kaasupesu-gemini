---
type: decision
status: accepted
date: 2026-12-06
ste: true
---

# 0003 Gemini for the owner side

Job of this note: record why Gemini does each model step for the owner on the public link.

## Context

Until 6 Dec, the public link used the browser's recognition and voice for the owner. The rules read the note. The old path with OpenAI, ElevenLabs and Wispr needs API keys. The public link on Cloud Run has a service account and no API keys. The jury gives at least 25% of the score to the use of Gemini Enterprise.

## Decision

On the public link, Gemini does each model step for the owner:

- `gemini-3.5-flash-lite`, in the region `global`, changes the hold-to-talk audio of the owner into text. Until 13 Dec this was `gemini-3.8-flash`.
- `gemini-3.5-flash-lite` reads the note: the buyer, the business, the phone number, the amount, the bill date and the call language.
- Gemini TTS, `gemini-3.8-flash-lite-tts` with the voice Kore, speaks the replies to the owner.

Wispr Flow is out of the build. The path with OpenAI and ElevenLabs keys stays for local runs only.

## Reasons

The service account signs in to the four Gemini models, so the public link needs no key. One provider gives one bill.

`gemini-3.8-flash` was too slow for the note, also when warm. So the faster Flash-Lite reads it. The code checks each field again. The rules resolve each date, and an error sends the note to the rules.

On 13 Dec we tested 15 synthetic clips: 13 languages, plus Tanglish and Hinglish. Each clip was a small Opus audio file. `gemini-3.8-flash` gave a transcript for 9 of 15, with a median of 8 s and a worst case of 21 s. Flash-Lite gave a transcript for 15 of 15, with a median of 1.5 s and a worst case of 2.1 s.

A transcript is not always right. Flash-Lite put Tamil words into the Malayalam text and Hindi words into the Odia text. Its Assamese text had words that do not match the speech. No native speaker checked any language.

On the owner's own Tanglish, Flash-Lite is less exact. It wrote the demo note in Hindi, and "Tamil-la call pannu" as "Tamil naikalpana". The reader and the rules still took the right values. In the browser, those transcripts reached the Hindi call and the Tamil call (7 of 7 checks).

On the same day, `gemini-3.8-flash` was right when it answered, but half of the requests ended in a timeout or a capacity error. So Flash-Lite now hears the owner.

## Results

On the public link, the owner can speak, listen and type with no key. The browser's recognition and voice are now only the fallback. Each of the three models has a limit of 300 calls each day on Cloud Run.

The public link no longer uses the keyed path.
