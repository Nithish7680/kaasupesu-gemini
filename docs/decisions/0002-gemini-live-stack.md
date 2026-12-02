---
type: decision
status: proposed
date: 2026-12-02
ste: true
---

# 0002 Gemini Live stack

Job of this note: record the voice stack of the Gemini prototype and the earlier decisions it reverses.

## Context

The prototype stage asks for a live voice agent on Gemini native audio. Our first plan sent browser audio straight to Google with a one-use token. Research on 2 Dec found that Google gives such tokens for the Developer API only. Nobody knows yet if the coupon pays for the Agent Platform. We did not run a Live session.

## Decision

We build a Node 24 relay between the browser and Gemini Live. The relay signs in to the Agent Platform with a service account. The Developer API, with a key on the server, is the second upstream.

The relay uses the Gen AI SDK for Node inside one adapter, and `ws` for the browser socket. A raw WebSocket adapter stays as the fallback. We use no Python and no ADK in the voice path. The code has four folders and two edges, and tests enforce the import rule.

An optional text agent in Node can join the Gemini Enterprise app. Spike 2 decides if we build it. [STACK.md](../STACK.md) holds the details, the costs and the plan.

## Reasons

A relay keeps the Google credential, the tools, the ledger and the cost meter on the server. The browser holds only our own one-use ticket.

The SDK brings the Google sign-in and the message types. Google's pages disagree on some wire details, so a fallback adapter limits the risk.

Google's `agents-cli` publish skill says a live voice agent cannot register in the Gemini Enterprise app. So Python and ADK add a second runtime and no registration. The rules are JavaScript, and they also run in the browser.

The brief asks for visible clean architecture. Four folders show the dependency rule, and two tests keep it.

## Results

These earlier decisions end.

| Earlier decision | Now |
|---|---|
| The browser connects to Google with a one-use token (29 Nov) | The browser connects to our relay |
| Add a dependency only when the prompt needs it | Two direct packages: `@google/genai` and `ws` |
| No layer folders (28 Nov) | Four folders and two edges |
| No SDK (the first critic, 2 Dec) | The SDK inside one adapter, with a raw fallback |
| Vercel and `api/` | Dropped from this repository |

We can no longer say that the app has no dependencies. The Dockerfile now runs `npm ci`. A keyless `docker compose up` must still serve the page, and a test checks it.

Spike 1 decides if this decision becomes accepted. If Spike 1 fails on the Agent Platform, only the access path changes. If the relay adds more than about 300 ms to the first audio, we review browser-direct tokens.
