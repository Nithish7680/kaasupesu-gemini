---
type: work-order
status: open
date: 2026-12-02
ste: true
agent: tdd-guide
writes:
  - src/
  - public/app.js
  - server.js
  - scripts/arch-scan.mjs
  - scripts/smoke.js
  - api/ai.js
  - test/
  - README.md
  - llms.txt
---

# 2026-12-02 move the flat src files into the layer folders

Job of this note: give one agent one task, and keep its result.

## Read first

1. [CLAUDE.md](../../CLAUDE.md)
2. [index.md](../index.md)
3. [STACK.md](../STACK.md), the section "Architecture"

## Task

Move the five flat files in `src/` into their layer folders. Make one rename in each commit, in this order.

1. `src/lines.js` to `src/domain/lines.js`
2. `src/parse.js` to `src/domain/parse.js`
3. `src/flows.js` to `src/application/flows.js`
4. `src/audio.js` to `src/adapters/browser/audio.js`
5. `src/ai.js` to `src/adapters/server/ai.js`

In the same commit as each rename, change every file that names the old path. Today these files name a flat path: `public/app.js`, `server.js` (the `STATIC` map and the imports), `scripts/smoke.js`, `api/ai.js`, the tests in `test/`, `README.md` and `llms.txt`. Delete the entry of the moved file from `TRANSITION` in `scripts/arch-scan.mjs`. The file `src/ai.js` is server-only, so it gets no `STATIC` entry.

Do not change any behavior. Use `git mv`, so that the history follows each file. Commit only. A push needs the words "push it" from the developer.

## Done means

Run these checks after each rename. Each check must pass before the commit.

1. `npm test` reports 0 failures, and the count stays at 167 or more.
2. `npm run check:arch` reports 0 violations.
3. `npm run check:vault` passes.
4. `git grep` finds the old path only in `docs/ARCHITECTURE.md`, `docs/ENGINEERING.md` and `test/static-serving.test.js`.

The two notes are stale and name the paths in code spans only. Keep `/src/ai.js` in the 404 list of `test/static-serving.test.js`: server code must never be served, before or after the move.

## Result

Paste the real output of each check. Log each step as: [HH:MM] kind | title.
