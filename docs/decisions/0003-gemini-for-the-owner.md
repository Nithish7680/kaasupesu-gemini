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

- `gemini-3.8-flash`, in the region `global`, changes the hold-to-talk audio of the owner into text.
- `gemini-3.5-flash-lite` reads the note: the buyer, the business, the phone number, the amount, the bill date and the call language.
- Gemini TTS, `gemini-3.8-flash-lite-tts` with the voice Kore, speaks the replies to the owner.

Wispr Flow is out of the build. The path with OpenAI and ElevenLabs keys stays for local runs only.

## Reasons

The service account signs in to the four Gemini models, so the public link needs no key. One provider gives one bill.

`gemini-3.8-flash` was too slow for the note, also when warm. So the faster Flash-Lite reads it. The code checks each field again. The rules resolve each date, and an error sends the note to the rules.

## Results

On the public link, the owner can speak, listen and type with no key. The browser's recognition and voice are now only the fallback. Each of the three models has a limit of 300 calls each day on Cloud Run.

The public link no longer uses the keyed path.
