---
type: index
ste: true
---

# Index

Job of this note: list every note of this vault, with one line for each. Add a line when you add a note.

## Start here

- [CLAUDE.md](../CLAUDE.md): the rules for agents and the project memory. Read it first.
- [README.md](../README.md): what KaasuPesu is and how to run it.
- [llms.txt](../llms.txt): the same map, for language models.

## Note types

| Type | Folder | Job |
|---|---|---|
| index | docs/ | This note. The only list of notes. |
| decision | docs/decisions/ | One decision and its reasons. Frozen once accepted. |
| daily | docs/daily/ | The log of one day, oldest entry first. |
| work-order | docs/work-orders/ | One task for one agent, with its result. |
| reference | docs/ | A stable description, for example the stack. |

The template for each type is in `docs/templates/`. A new type gets its first note and its template on the same day.

## Reference notes

- [STACK.md](STACK.md): the stack of the Gemini Live prototype, the costs, the plan and the open decisions. Read it second.

## Decisions

- [0001-vault-architecture.md](decisions/0001-vault-architecture.md): how this vault is built. Status: proposed.
- [0002-gemini-live-stack.md](decisions/0002-gemini-live-stack.md): the voice stack, and the earlier decisions it reverses. Status: proposed.
- [0003-gemini-for-the-owner.md](decisions/0003-gemini-for-the-owner.md): Gemini hears, reads and speaks for the owner on the public link. Status: accepted.
- [0004-one-warm-instance.md](decisions/0004-one-warm-instance.md): one warm Cloud Run instance and a warm-up at start. Status: accepted.
- [0005-a-human-call-voice.md](decisions/0005-a-human-call-voice.md): the call voice: language code, local accent, natural words and a quiet street market. Status: accepted.
- [0006-optional-redis-shared-state.md](decisions/0006-optional-redis-shared-state.md): optional Redis for the caps, the tickets and a two-tier speech cache, with a fall back to memory. Status: proposed.

## Legacy notes

These notes describe the Wispr entry, not the Gemini build. They are stale. Do not cite them as current. On 8 Dec the words of PRD, ARCHITECTURE and ENGINEERING changed to STE form, and their facts did not change.

- [PRD.md](PRD.md): the product requirements of the Wispr entry.
- [ARCHITECTURE.md](ARCHITECTURE.md): the architecture of the Wispr entry.
- [ENGINEERING.md](ENGINEERING.md): how the Wispr entry was built and checked.
- [round1.md](round1.md): the Round 1 texts. Never reword them.
- [idea-submission.md](idea-submission.md): the text sent to the Gemini hackathon form. Never reword it.
