---
type: decision
status: accepted
date: 2026-12-06
ste: true
---

# 0005 A more human call voice

Job of this note: record how the live call sounds, and why.

## Context

In the tests of the owner on 6 Dec, the call voice sounded like a robot. Gemini said the fixed opening lines word for word. Affective dialog is not available for this project on the Agent Platform. One line in the instruction made Gemini refuse a change to English when the buyer asked.

## Decision

- Each call sets the language code of the speech: `hi-IN`, `ta-IN` or `en-IN`.
- The instruction adds a local accent for each language. Tamil sounds like Tiruppur and Coimbatore.
- Gemini says the points of the opening lines in its own everyday words, in the same order.
- If the buyer asks for another language, or continues to answer in it, the call changes to that language.
- A quiet sound of an Indian street market plays under the call, at gain 0.12. The README credits the sound file.

The owner picked this voice by ear from a set of samples. The owner asked two times for less noise, so the gain went from 0.9 to 0.3 and then to 0.12.

## Reasons

A real person does not read a script. A local accent and a little street noise make the call sound like a call from a real shop.

The code still decides each result. The tools check the words of the buyer, so other words in the opening do not change a promise.

## Results

The phone screen still shows the fixed opening lines. Gemini says the same points in its own words, so the screen and the voice can differ a little. The sound file is less than 1 MB, and a test keeps the gain at 0.15 or less.
