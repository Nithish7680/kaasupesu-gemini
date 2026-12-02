---
type: decision
status: proposed
date: 2026-12-02
ste: true
---

# 0001 Vault architecture

Job of this note: record how we keep the project notes, and why.

## Context

The project notes serve one developer and several agents for four days. The repository is public. The developer opens the notes in Obsidian. Judges and agents read the same files on GitHub.

No research run found a vault layout that a large technology company published. The plan below uses two sources. The first is the decision records and note types in the guides of AWS and Microsoft. The second is the vaults of two people: Steph Ango, who leads Obsidian, and Andrej Karpathy, who describes a wiki that a language model keeps.

## Decision

The repository root is the vault. The notes are in `docs/`. Each note has a `type` property.

We write links as relative Markdown links, not as wikilinks. We keep decisions in `docs/decisions/`. We keep one list of all notes in `docs/index.md`. The rules for agents stay in `CLAUDE.md`.

## Reasons

GitHub shows wikilinks, embeds and highlights as plain text. A relative Markdown link works in Obsidian and on GitHub. A link check can read it.

The root as vault keeps the links to `CLAUDE.md`, `README.md` and `llms.txt` inside the vault. Obsidian then updates them when a note moves.

Typed notes let a script check the properties of each note. The script also checks that each decision is in the right folder.

One index makes a new note easy to find. Agents read it second, after `CLAUDE.md`.

## Results

Run `npm run check:vault` to test the links, the properties and the index. The check does not run in `npm test`, so a note cannot break the judges' test.

We add a note type only when we write its first note. The legacy files in `docs/` stay as they are. The index marks them as stale.

The evidence is thin. We found no big-company Obsidian vault, so do not write that Google or Amazon works this way.
