---
type: decision
status: accepted
date: 2026-12-06
ste: true
---

# 0004 One warm instance on Cloud Run

Job of this note: record why the public link keeps one instance on, and what that costs.

## Context

On 6 Dec, the first note of the owner on the public link waited too long. Cloud Run started a new instance, and the first Gemini calls of that instance were slow. A judge sees this first wait before anything else.

## Decision

- Cloud Run keeps one instance on: `--min-instances 1 --max-instances 1`.
- At start, the server sends one small request to each Gemini model of the owner side: the reader, the listener and the owner voice. Each of these requests has a limit of 30 seconds.
- Gemini has 10 seconds to hear or read a note of the owner. The rules read a note that Gemini does not read in time.

## Reasons

A warm instance and warm models remove the two slow steps. After the change, the first note on the public link took 1.7 to 1.9 seconds.

## Results

An instance that is on costs money each hour, also with no visitors. After the judges finish, set `--min-instances 0` again.
