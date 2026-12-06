---
type: reference
status: draft
date: 2026-12-02
ste: true
---

# Stack

Job of this note: state the stack of the Gemini Live prototype, the reason for each choice, and what stays open.

An AI tool helped write this note. It follows the ASD-STE100 Issue 9 rules, and a script checks the rules that a script can check. A person must check the rest. ASD does not certify this note.

## Decision in short

KaasuPesu becomes a voice agent on the Gemini Live API. A Node.js relay sits between the browser and Gemini. The relay runs on Cloud Run and signs in to Google with a service account. So no Google key reaches the browser.

The model hears and speaks. The code decides what happens. A rules engine checks each tool call before the ledger changes.

We use no Python and no Agent Development Kit (ADK) in the voice path. An optional text agent in Node can join the Gemini Enterprise app. A test on 2 Dec decides if we build it.

The organisers' email of 2 Dec sets the target: a prototype that works on Gemini Enterprise, and a demo video of 1 to 2 minutes. The deadline is 23:59 IST on 6 Dec. Two facts are still open. We do not know if the coupon pays for the Live API. We do not know what the jury counts as Gemini Enterprise usage.

## The stack

| Area | Choice | Reason | Cost |
|---|---|---|---|
| Voice model | `gemini-3.8-live`, in one constant. Fallback: `gemini-live-2.5-flash-native-audio`. | It takes audio in and gives audio out. It has barge-in and tool calls. Hindi and Tamil are on its language list. Each call sets a language code and a local accent. See [decision 0005](decisions/0005-a-human-call-voice.md). | USD 3.00 per 1M audio tokens in, USD 12.00 out |
| Access path | A relay on Cloud Run. First upstream: the Live API on the Gemini Enterprise Agent Platform, with a service account. Second upstream: the Developer API, with a key on the server. | Google gives browser tokens for the Developer API only. The relay also holds the tools, the ledger and the cost meter. | Credits, if the coupon scope fits |
| Live client | The Gen AI SDK for Node, `@google/genai`, pinned to one exact version and used in one adapter only. A raw WebSocket adapter stays as the fallback. | The SDK brings the Google sign-in and the message types. Google's pages disagree on some wire details. | 41 packages, about 31 MB |
| Language | Node 24 LTS. Plain JavaScript modules with JSDoc types. No build step. | The current rules and tests run unchanged in the browser and in Node. | USD 0 |
| Relay server | `ws` 8.23.1, pinned exactly. Never below 8.23.0. | Node has a WebSocket client and no server. Three advisories of 2026 hit older versions. | USD 0 |
| Browser audio | A capture worklet at 16 kHz and a playback worklet at 24 kHz. The playback queue clears on `interrupted`. | These are the audio formats of the Live API. A cleared queue is the barge-in must-show. | USD 0 |
| Owner side | `gemini-3.8-flash` hears the owner. `gemini-3.5-flash-lite` reads the note. Gemini TTS speaks to the owner. See [decision 0003](decisions/0003-gemini-for-the-owner.md). | The public link has no API keys. The rules stay as the fallback. | A limit of 300 calls each day for each model |
| Host | One Cloud Run service in `asia-south1`. Flags: `--port=8787 --timeout=3600 --max-instances=1`. Since 6 Dec, also `--min-instances=1`. See [decision 0004](decisions/0004-one-warm-instance.md). The relay also runs on a laptop for the video. | Cloud Run documents WebSockets for up to 60 minutes. | About USD 3 |
| Session guard | A one-use signed ticket, valid for 60 seconds. An Origin list. A limit for each address. A daily cost limit. | No Google credential reaches the browser. | USD 0 |
| Telephony | One real test call to the developer's own phone on Sat 5 Dec, through Twilio Media Streams into the same relay. The developer picked it on 2 Dec. | The feedback asks for live hooks. Carrier fees cannot come from credits. | Own money, about USD 20 (estimate) |
| WhatsApp | A simulated bill and an append-only log. The live call offers the bill. The tool `send_whatsapp_bill` sends it after a promise and a yes. Optional: one real send to the developer's own number. | A simulated send is allowed. The test number is free. | USD 0 |
| Gemini Enterprise app | Roadmap. The developer picked the phone call on 2 Dec, so Spike 2 does not run. | The app takes text agents only. A live voice agent cannot register there. | USD 0 |
| Architecture | Four folders, two edges and one import rule. Two tests enforce it. | A reader sees the dependency rule in the folder tree. | USD 0 |
| Tests | `node:test` at the root. A scripted Live session. Three browser tests in `e2e/`. | The root stays free of test packages. | USD 0 |
| Notes | An Obsidian vault in this repository. | See [decision 0001](decisions/0001-vault-architecture.md). | USD 0 |

The two Flash-Lite candidates are `gemini-3.5-flash-lite` and `gemini-3.1-flash-lite`. The first costs USD 0.30 in and USD 2.50 out for each 1M tokens, and it has no shutdown date. The second costs USD 0.25 in and USD 1.50 out, and it shuts down on 7 May 2027. On 6 Dec we picked `gemini-3.5-flash-lite`, the one with no shutdown date. We did not test the two side by side.

## Options we scored

We scored eight options on six axes of 5 points each. The axes are Gemini Enterprise evidence, build risk in four days, enterprise grade, fit with clean architecture, reuse of the current code, and cost. The scores are judgement. We measured nothing.

| Option | Score of 30 | Verdict |
|---|---|---|
| F. Node relay on the Gen AI SDK, the baseline below, and a gated text front door | 26 | Chosen. |
| A. Node relay on raw `ws`, no SDK | 25 | Best reuse. Least Gemini Enterprise evidence. F keeps it as the fallback adapter. |
| D. ADK for TypeScript, `runLive` in the same process | 19 | The live part is Experimental. The install is 215 packages and 131 MB. ADK then owns the tool loop. |
| E. A plus a Python ADK text agent on Agent Runtime | 19 | Adds Python and a cash cost. F gets the same evidence in Node. |
| B. Python ADK voice agent, rules as a separate tool service | 18 | Second runtime and second container. The gate leaves the process that holds the transcript. |
| H. CX Agent Studio managed voice agent | 16 | Hindi and Tamil voice are Preview. It hides barge-in and latency. |
| C. Python ADK, rules rewritten in Python | 13 | Two rule engines drift apart. It takes 1.5 to 2 of the 4 days. |
| G. ADK voice agent on Agent Runtime, registered in Gemini Enterprise | 11 | It cannot work. Google's tool says live agents cannot publish there. |

## Why no Python

Python is not wrong. Python leads at the ADK layer. The ADK pages for a live custom server, events, guardrails and evaluation are Python-only. LiveKit Agents and Pipecat, two voice frameworks, also use Python.

Six facts weigh against a Python voice agent.

1. Google's own `agents-cli` publish skill says the Gemini app does not support live voice agents. A live agent loses its A2A card and cannot publish. No rewrite, in any language, puts the buyer call inside the Gemini Enterprise app.
2. Only a text agent can register. Registration accepts agents on any platform, so that agent can be Node.
3. ADK live is Experimental in its docs and in the Python, JavaScript and Kotlin code. Every ADK language has live code. Python is the best documented option, not the only one.
4. ADK saves about 4 to 6 hours of wire code. It adds a second runtime and about 6 to 10 hours of seam work. These are estimates. No ADK language handles `toolCallCancellation`, so idempotent writes stay our job.
5. The rules are about 1,000 lines of JavaScript with tests, and they also run in the browser. A Python agent means two rule engines, or an HTTP hop that splits the gate from the transcript.
6. A researcher ran an echo test with 200 audio streams. Node used 21 to 24 percent of one core. Python used 27 to 28 percent. Google did not publish this test.

Enterprise grade here means keyless identity, an audit trail, guardrails in code, cost caps, typed contracts and a client that the vendor supports. None of these needs Python.

Use ADK in the voice path only if the organisers state in an email that the voice agent must use ADK. Then ADK for TypeScript comes first, because it keeps the rules in the same process. Python comes only if ADK for TypeScript cannot carry `gemini-3.8-live` audio. We estimate 6 to 10 more hours. ADK then becomes a second adapter behind `LiveSessionPort`.

## Access path and credits

### The relay

Google gives one-use browser tokens for the Developer API only. The Agent Platform Live API is server-to-server. So a relay is the default for both paths. The relay also keeps the tools, the ledger and the cost meter on the server.

The browser connects to our own origin. So the content security policy needs only `ws:` and `wss:` entries for that origin, and a Chromium test checks them.

No public page says what the coupon pays for. After you redeem it, read `Billing > Credits`. Write down the scope, the end date and the account that pays. Use a Google Cloud project made for this build only. Then cost and permissions stay apart from your other projects.

### Spike 1

Run Spike 1 on Wed 2 Dec, before any feature code. It takes 60 minutes and tests the access path and the coupon.

1. Read `Billing > Credits`. Write down the scope, the end date and the account that pays.
2. Enable the Agent Platform API. Give your user `roles/aiplatform.user`. Run `gcloud auth application-default login`.
3. Make the two Hindi test clips with `sh make-clips.sh`, from inside `spikes/spike1/`.
4. Run `node spike1.mjs agent-platform` in that folder. The script uses the SDK, the region `asia-south1` and the model `gemini-3.8-live`.
5. The script sends a promise clip and declares the tool `record_promise` with `BLOCKING`. It answers the call, cuts in with a second clip and saves every server message.
6. Read the quota of the model. Run the script three times.

The spike passes if all five checks hold in three runs in a row.

- `Billing > Credits` shows an end date after 19 Dec. A day after the first call, the cost table shows the credit applied to the Agent Platform usage.
- A 24 kHz audio chunk arrives within 3 seconds of the last input chunk.
- A `toolCall` with an id arrives. The model stays silent until we send the `toolResponse`. Then it speaks.
- `serverContent.interrupted` is true when we cut in. Note if `toolCallCancellation` or `voiceActivity` also arrives.
- `usageMetadata` shows audio token counts. The script prints the cost of each minute at list price.

If a check fails, use the rule for that check.

- Sign-in, permission, quota or region error: run `node spike1.mjs developer` with `GEMINI_API_KEY` set in your shell. The architecture does not change.
- The SDK cannot do a needed thing, such as explicit voice-activity settings or raw frames: use the raw WebSocket adapter for that file.
- The model is not available: use `gemini-live-2.5-flash-native-audio`.

Keep the saved frames. They become the fixture of the scripted Live session.

Result on 2 Dec: all four measured checks passed in three runs in a row, in `asia-south1`. The model called the tool, stayed silent until the answer, and stopped when we cut in. `voiceActivity` messages arrived, and `toolCallCancellation` did not, because nothing needed a cancel. The transcript was Devanagari in two runs and Roman Hindi in one, so the gate must read both scripts. Each session sent one `usageMetadata` message that covered only part of the call, so the real cost comes from the cost table. The latency check started at the end of the padded clip, so the real meter needs the time when speech ends.

### Cost

The list price is USD 0.005 each minute for audio in and USD 0.018 for audio out. That is about USD 0.0225 each minute if both directions bill all the time. Proactive audio is always on, so Google bills input while the model listens. Live also bills the whole context again on each turn. So the real cost is higher than the list price.

We plan at 3 times the list price, USD 0.07 a minute, until Spike 1 shows real `usageMetadata`. The budget uses USD 0.36 for a 3-minute call, about 5 times the list price. The worst case is USD 1.13 for 5 minutes, 10 times the list price. At the 3 times rate, a 3-minute call costs about USD 0.21, or about INR 18. The idea form said INR 11 at most for a chased bill. We must restate that number from measured usage.

| Item | USD |
|---|---|
| Day-1 spikes and frame records | 1 |
| Rehearsal calls (about 30 calls of 3 minutes) | 11 |
| Evaluation runs (24 cases, about 6 runs) | 4 |
| Long-call tests (3 calls of 10 minutes) | 5 |
| Demo video takes (about 15 takes of 3 minutes) | 6 |
| Hook tests, Gemini part only | 2 |
| Judges' window, 7 to 13 Dec, at most USD 2.50 each day | 15 |
| Demo Day, 18 to 19 Dec (about 10 runs of 5 minutes) | 12 |
| Cloud Run, Secret Manager, Cloud Logging and Artifact Registry | 3 |
| Test clips from Gemini speech, and the optional text model | 1 |
| Reserve | 40 |
| Total | 100 |

Planned spend is USD 60. Keep the reserve until 18:00 on 4 Dec. The credits must last to 19 Dec, not to 6 Dec. The coupon ends on 1 Jan 2027, so the judges' line holds.

The credits cannot pay for three things. The first is the USD 5 deposit of a Prepay Developer API account. The second is any phone carrier fee. The third is WhatsApp messages in production, at INR 0.115 for each delivered utility message. Meta charges INR 0.8631 if it puts a message in the `marketing` category.

No Google control is an instant hard cap. Budgets that only alert stay silent while credits pay. Spend-cap budgets lag, and open sessions finish. So the relay enforces its own limits.

- A call lasts 5 minutes at most.
- The relay hangs up after 20 seconds without speech.
- A daily cost limit: USD 2.50 on the public link, USD 10 for development.
- One Cloud Run instance at most, and a kill switch.
- A limit for each address.
- Budget alerts on gross cost with Savings unchecked, and a spend cap near USD 80 as a late backstop.

## Architecture

The code has four folders and two edges. A folder imports only the folders in the last column.

| Folder | Holds | Imports only |
|---|---|---|
| `src/domain` | `parse.js`, `lines.js`, the bill rules and the gate | Nothing |
| `src/application` | The conversation flows, the call reducer, the tool executor, the cost and latency maths | `domain` |
| `src/adapters/browser` | The audio worklets and the relay client | `domain`, `application` |
| `src/adapters/server` | The upstream adapters, the `ws` server, the ticket, the token provider, the ledger, the audit log | `domain`, `application` |
| `public/app.js` | Browser edge: the screen | `domain`, `application`, `adapters/browser` |
| `server.js` | Server edge: HTTP and the assembly of adapters | All folders except `adapters/browser` |

The call reducer takes the state and an event. It returns the new state and a list of effects. It never changes its input. The reducer and the protocol codec use no `node:` module and no host global. A test checks this.

A port exists only where a second adapter or a test fake exists today.

| Port | Adapters |
|---|---|
| `LiveSessionPort` | The Gen AI SDK on the Agent Platform, raw WebSocket on the Developer API, a scripted fake |
| `AccessTokenPort` | The Cloud Run metadata server, the local `gcloud` sign-in, an API key |
| `LedgerPort` | In-memory, with seed data and a reset route. Firestore is next. |
| `TextModelPort` | Rules only, Gemini Flash-Lite, and the old OpenAI path (kept, not extended) |
| `AuditLogPort` | JSON lines on stdout, an in-memory fake |
| `ClockPort`, `IdPort` | The system, and a fake for latency, idle and cost tests |
| `CallerIdentityPort` | The signed one-use ticket for the browser. A Google ID token for the front door. |

The WhatsApp and telephony ports start with their first real adapter. Not before.

Two guards come first, and each starts as a test that fails.

- The static-file test starts `server.js` and follows every import and every `addModule(` address. It expects 200 for each browser file. It expects 404 for `/src/adapters/server`, `/server.js` and `/.env`.
- The architecture test scans static, `export from`, dynamic and URL imports. It also scans host globals, cycles and file size. Inline-string fixtures try the known bypasses: an import with no space, a backtick specifier and `globalThis.fetch`.

Then move the files, one rename for each commit. The `STATIC` list in `server.js` changes in the same commit. One skeptic moved five files and left `STATIC` alone. All tests passed, and 4 of 6 page requests returned 404. The first Live UI commits took `public/app.js` from 867 to 855 lines. It stays on the ratchet list until it has 800 lines or fewer.

| Clean-code rule | Check |
|---|---|
| A function has 50 lines or fewer | ESLint `max-lines-per-function`, as a gate |
| Blocks nest 4 levels deep at most | ESLint `max-depth`, as a gate |
| A file has 400 lines or fewer, and never more than 800 | ESLint `max-lines` and the architecture test |
| Functions return new values and never change their input | Review by `silent-failure-hunter` and `code-reviewer` |
| Each boundary checks its input | One schema for each tool and each route |
| Each error has a handler and a log line | Review by `silent-failure-hunter` |
| New folders pass `tsc --noEmit` in strict mode | An opt-in check. Old files are not strict yet. |

ESLint and `tsc` are dev tools. They add no package to the Docker image. The Dockerfile moves to `node:24-alpine` and runs `npm ci --omit=dev --ignore-scripts`. The SDK loads only when a Live call starts, so a keyless `docker compose up` still serves the page.

## Enterprise baseline

The baseline is about 6 to 7 hours of work. Part of it was already in the plan.

| Item | When | Hours |
|---|---|---|
| Service identity: a user-managed service account with `roles/aiplatform.user` and no key file | Now | 0.5 |
| Secrets in Secret Manager, with pinned versions, for the WhatsApp token and the Developer API key only | Now | 0.3 |
| Audit log: one JSON line for each tool call and gate verdict, never audio | Now | 0.75 |
| Latency and cost meter, from relay timestamps and `usageMetadata` | Now | 0.75 |
| Typed tool contract in one `tools.schema.js`, with `behavior` set on every tool | Now | 1 |
| Idempotent writes by call id, and a rule for cancelled calls | Now | 0.75 |
| Tenant id on every ledger call, tool context and log line, taken from the signed ticket | Now | 0.3 |
| Abuse and cost guards, as in the cost section | Now | 1 |
| Data protection: no stored audio, resumption off, an automated-caller line at call start | Now | 0.5 |
| Supply chain: exact pins, a lockfile, `npm ci --omit=dev --ignore-scripts` | Now | 0.25 |
| Deploy gate: `deploy.sh` refuses to run unless tests, the architecture test and the coverage gate pass | Now | 0.75 |
| Ledger port with an in-memory adapter, seed data and a reset route | Now | 0.75 |
| Gemini Enterprise front door, with the relay's internal API and an ID-token check | Gated | 6 to 7 |
| Model Armor on text paths | Later | 0.5 |
| Firestore adapter over REST | Later | 1.5 to 2 |
| Owner sign-in with Identity Platform | Later | 3 |
| Agent Registry entry for the tool service | Later | 0.5 |
| OpenTelemetry to Cloud Trace, Terraform, keyless CI | Later | 6 |
| Compliance review: TRAI A2P and DLT rules, DPDP consent, AI-caller disclosure on real calls | Later | Legal work |
| Agent Gateway and Agent Identity | Skip | 0 |
| Cloud Armor with a load balancer | Skip | 0 |
| IAP on the voice path | Skip | 0 |
| Session resumption | Skip | 0 |

Four notes explain the table.

- Cloud Audit Logs list no Live method, and Data Access logs are off by default. So the app log is the audit trail.
- Session resumption stores audio for up to 24 hours. So it stays off. A drop ends the call with "I'll call back later", and the relay redials.
- The README says only what the code does. It makes no zero-retention claim, because abuse checks log prompts. It makes no India-only claim for the `asia-south1` endpoint.
- We skip Agent Gateway because it needs heavy network setup, and agents that register directly bypass it. We skip IAP because Google says it adds latency and checks WebSocket auth only on the first request.

Production use of WhatsApp for debt collection needs a policy check first. Meta lists debt collection among its restricted categories, at its own discretion.

## Gemini Enterprise

Decided on 2 Dec: the developer picked the phone call for Saturday. So Spike 2 does not run, and the front door is on the roadmap. The plan below stays for later.

The Gemini Enterprise app is a web app where staff talk to registered agents in text. Google's `agents-cli` publish skill says it does not support live voice agents. So the buyer call stays on the relay. A text agent can register, and we call it the front door.

The front door has three tools: `list_overdue_bills`, `get_bill` and `start_chase`. It has no ledger. It calls an internal route of the relay. The relay checks the Google ID token itself, because Cloud Run does not check an ID token on a public service.

Build the front door with ADK for TypeScript and its `toA2a` function, on a private Cloud Run service. The fallback is `@a2a-js/sdk` 0.3.13. The ADK package adds 215 packages and 131 MB. So the front door gets its own package and its own image.

Spike 2 decides if we build it. It takes 90 minutes on Wed 2 Dec.

1. Create a Gemini Enterprise app in the same Google Cloud project.
2. Start the Standard or Plus trial. Or use Pay-as-you-go with a USD 5 prepay. The Business edition cannot register full-code agents.
3. Grant the Admin role. Enable the Discovery Engine API.
4. Register Google's sample A2A agent. Ask it one question in the web app.

Build the front door only if Spike 2 passes and the developer picks it over the phone call. Decide at 12:00 on Fri 4 Dec. The build box is Sat 5 Dec, 07:00 to 12:00 IST, with a hard stop at 12:30. If the agent does not answer in the web app by then, cut it. The README then says "roadmap".

The idea form said "ADK agent registered in Gemini Enterprise". That changes, because a voice agent cannot register. The README, the deck and the video must say that the registered agent is a text assistant, or that it is on the roadmap. Claim "ADK agent over A2A" only if we build it with `toA2a`.

The README carries a card with four parts: Build, Scale, Govern and Optimize. It names only what the code does. It makes no Agent Gateway claim. It says Model Armor covers text only. Judges cannot sign in to the app. So the front door gets about 12 seconds of video, and the README carries the rest.

## Phone call

The developer picked one real phone call for Saturday. The call goes from Twilio to the developer's own phone, never to a real buyer.

Before 18:00 on Fri 4 Dec, the developer does these steps.

1. Make a Twilio account on the free trial. Our research says the trial blocks the audio stream, so we test that first. Upgrade only if the test fails.
2. In the voice geo permissions of Twilio, turn on India.
3. Buy one Twilio number with voice. It is the caller ID.

The relay gets one new adapter. Twilio Media Streams sends 8 kHz mu-law audio to the relay over a WebSocket. The adapter converts it to 16 kHz PCM for Gemini, and it converts the 24 kHz audio of Gemini back to 8 kHz mu-law. On `interrupted`, the adapter sends Twilio a `clear` message, so the phone stops the old audio. The rules gate, the tools and the cost meter do not change.

Twilio needs a public `wss` address, so the call uses the Cloud Run relay that we deploy on Friday. Call only between 10:00 and 21:00 IST. The first line of the call says that an AI assistant calls. If the phone does not ring by 12:30 on Saturday, stop.

## Order of work

| Day | Work | Check |
|---|---|---|
| Wed 2 Dec, from 17:00 | Spike 1. Spike 2. Budget alerts. The email to the organisers. Decision 0002. No feature code. | Spike 1 passes, or the flip rule applies. |
| Thu 3 Dec | The two guards, each as a test that fails first. The pure core. A thin end-to-end call with the SDK adapter. Identity, secrets, tenant id, typed tools and exact pins. | `npm test` passes. The thin call works by 21:00. |
| Fri 4 Dec | Hindi, Tamil and code-switched speech. Barge-in. Noise. The 24-case evaluation. The real WhatsApp send, if picked. Then the audit log, the meter, idempotency, data rules and `deploy.sh`. | At 18:00 all five must-shows pass in one recorded run. If not, drop the hooks. |
| Sat 5 Dec | The phone call, 07:00 to 12:30 IST. Then the five docs that judges read, in STE, the video and two LinkedIn posts. | `ste-check` reports 0 errors. The video plays in a private window. |
| Sun 6 Dec | Freeze at 12:00 IST. Final evaluation. A fresh-clone test. A secret scan. Submit before the cut-off hour. | The checklist is complete. Push only when told "push it". |

Cut in this order if time runs out. Stop at the first cut that frees enough time.

1. The phone call.
2. The real WhatsApp send.
3. The text model. Keep the rules path.
4. The extra dev tools. Keep the two guards.
5. The public link. Demo from the laptop relay and the video.
6. The replay screen.
7. The browser tests, down to one.

Never cut these items.

- The five must-shows and the two guards.
- Identity, secrets, cost guards and data protection.
- The cost readout from `usageMetadata`.
- The STE check and the secret scan.

## Method

The method follows the four rules of the Karpathy guidelines skill. The skill cites his post of 26 Jan 2026 on mistakes that AI agents make in code. The order of work follows his 2019 post "A Recipe for Training Neural Networks". We say "inspired by", not "approved by". The numbers in the table are ours, not his.

| Idea | Our rule | Check |
|---|---|---|
| Think before you write code | Write each assumption. Ask when unsure. | The section "Open decisions" |
| Simplicity first | One relay. Two direct packages. No port without a second adapter or a fake. | `package.json` |
| Surgical changes | One change in each commit. Guards before moves. | The commit list |
| Goal-driven work | Write the test first and show the red run. | `npm test` |
| Look at the data first | Write the 24 evaluation cases from the current text fixtures: 8 each for English, Hindi and Tamil, with code-switched speech. Read them before you tune anything. | `eval/cases.json` |
| Start with a dumb baseline | The current turn-based engine is the oracle and the keyless fallback. | The scripted-session replay |
| Overfit one case | One English call with one tool call passes 20 of 20 before anything else. | `RESULTS.md` |
| Add one thing at a time | Log each change in `RESULTS.md`: the change, the metrics, the commit hash. Log discarded tests too. | `RESULTS.md` |
| Keep a hold-out | 30 percent of the cases are never tuned on. Report pass rates over k repeats, with n. | The evaluation report |
| Keep a person in the loop | A person reads every diff. A diff is about 200 lines. `npm test` runs in under 10 seconds. | The commit list |

On 2 Oct 2026 Karpathy posted that he asks a language model to explain a topic in ASD-STE100. We use the same style for the project notes.

Five must-shows define done.

1. Barge-in flushes the playback queue.
2. A spoken request triggers a tool call that changes the ledger through the rules gate.
3. The screen shows the latency of every turn.
4. Hindi, Tamil or code-switched speech works once, with background noise.
5. The cost of each call and of each chased bill comes from `usageMetadata`.

We do not claim a lift in the collection rate. A real pilot must show that. We report tool-call accuracy, the false-promise rate, latency, cost and a pilot design.

## Tests and agents

Every level runs with no key, except the evaluation.

| Level | Count | Where it runs |
|---|---|---|
| Unit | About 70 | `test/`, under 5 seconds, no network |
| Integration | About 22 | In process, with a scripted Live session and an in-memory ledger |
| Browser | 3 | `e2e/`, Playwright, one browser process for each test |
| Evaluation | 24 cases | By hand, with a key, capped at USD 5 |

A scripted-session file holds frames recorded from one real session, with no secrets. Two players read it. An in-memory transport serves `node:test`. Playwright `page.routeWebSocket` serves the three browser tests: the microphone path, the barge-in flush and a socket error.

The evaluation runs the 24 cases clean, and at noise levels of SNR 10 dB and 5 dB. A silence control must produce zero tool calls. The evaluation reports these metrics.

- Tool-call accuracy.
- The false-promise rate before and after the gate.
- Whether the legal line plays.
- Latency at p50 and p95, with n.
- Cost for each call.

The coverage gate covers `src/` and sets 80 percent for lines, functions and branches. Today `src/` shows more than 99 percent of lines. The whole repository shows 52 to 56 percent, because `public/app.js`, `server.js` and `scripts/smoke.js` count as 0. The README states the scope. The architecture test imports every gated file, so unloaded files count.

Each agent below runs as an `ecc:` agent type. All of them appear in the agent list of this session on 2 Dec. The reviewers cannot edit files, so the lead agent applies their findings. Tell `security-reviewer` to report only.

| Job | Lead | Reviewers | Done when |
|---|---|---|---|
| Rules, tool-call gate, use cases (16 tests) | `tdd-guide` | `pr-test-analyzer`, `code-reviewer` | `npm test` has 0 failures and the coverage gate exits 0 |
| Live protocol builders and parsers (14) | `tdd-guide` | `type-design-analyzer`, `typescript-reviewer` | A test lists each message name in the Live reference. It fails if a name has no fixture. |
| Tool handlers (12) | `tdd-guide` | `silent-failure-hunter`, `security-reviewer` | Each handler has an ok case, a bad-argument case, a repeat case and a cancelled-id case |
| Latency and cost maths (10) | `tdd-guide` | `mle-reviewer` | p50 and p95 equal hand-computed values on 20 samples. No `Date.now` in the module. |
| Architecture test (3) | `tdd-guide`, with `architect` for the import matrix | `architect` | A forbidden import in a domain file fails the test. Keep that output once. |
| Scripted Live session (10 scenarios) | `tdd-guide`, with `code-architect` for the blueprint | `pr-test-analyzer`, `silent-failure-hunter` | The suite passes for random-order seeds 1 to 20 |
| Token endpoint (6) | `tdd-guide` | `security-reviewer` (must) | No response holds the key sentinel. A missing key gives 503. A wrong method gives 405. |
| Browser page against the scripted server (3) | `e2e-runner` (tell it to use `playwright-core`) | `pr-test-analyzer` | 3 tests pass 10 runs in a row, with 0 console errors |
| Docker with no key (2, opt-in) | `e2e-runner` | `security-reviewer` | The page loads at `localhost` and by IP. The image holds no `.env`. |
| Live record and the 24-case evaluation | `tdd-guide` | `mle-reviewer` | `npm run eval:live -- --max-usd 5` prints one report with accuracy, false actions and latency |
| Notes | `doc-updater` | `comment-analyzer` | `npm run check:vault` passes |

The ten scripted scenarios are these.

- A promise.
- A vague answer, then a second question.
- A payment claim.
- A dispute.
- A call that the gate blocks.
- A barge-in.
- A tool call that arrives before its transcript.
- A cancellation after execution.
- A `goAway` reconnect.
- A socket close.

Every agent prompt carries these rules.

1. Write the test first and show the red run.
2. Use `node:test` and `node:assert/strict` only. Add no package at the root.
3. Pass the clock, the ledger and the transport as arguments in domain and use-case code.
4. Treat fixtures, the evaluation harness and the gate as read-only.
5. Run each done command yourself. A claim of "done" is not proof.

## Style rules

Project notes follow the ASD-STE100 Issue 9 rules. The script `scripts/ste-check.mjs` checks the sentence length, the paragraph length, contractions, verb forms, semicolons and a short list of words. It cannot check the approved dictionary or the topic sentence of a paragraph. A person must check those.

Notes with `ste: true` must pass with no error. Notes that quote outside text have `ste: false`. We never commit the standard or its dictionary. We write "follows the ASD-STE100 Issue 9 rules, self-checked". We never write "compliant" or "certified".

## Changes to earlier decisions

[Decision 0002](decisions/0002-gemini-live-stack.md) records these changes. Decisions [0003](decisions/0003-gemini-for-the-owner.md), [0004](decisions/0004-one-warm-instance.md) and [0005](decisions/0005-a-human-call-voice.md) record the changes of 6 Dec.

| Earlier decision | Now | Reason |
|---|---|---|
| The browser connects to Google with a one-use token (29 Nov) | The browser connects to our relay | Google gives such tokens for the Developer API only. The relay holds the tools and the cost meter. |
| Add a dependency only when the prompt needs it | Two direct packages: `@google/genai` and `ws` | Node has no WebSocket server. The SDK brings the sign-in and the message types. |
| No layer folders (28 Nov) | Four folders and two edges | The brief asks for visible clean architecture. Tests keep the rule. |
| No SDK (the first critic, 2 Dec) | The SDK inside one adapter | The idea form named the SDK. The docs disagree on wire details. A raw adapter stays as the fallback. |
| Vercel and `api/` | Dropped from this repository | One host serves the page and the relay. |

## What changes the decision

- The organisers state in an email that they require ADK or app registration. Then the front door becomes committed and moves to Thursday. Python is still not needed.
- The organisers state that the voice agent itself must use ADK. Then ADK becomes a second adapter, TypeScript first.
- Twilio cannot ring the developer's phone by 12:30 on Sat 5 Dec. Then the phone call moves to the roadmap, and the demo shows the browser call only.
- Spike 1 fails on the Agent Platform and passes on the Developer API. Then only the access path changes.
- The relay adds more than about 300 ms to the first audio, against a direct connection. Then we review browser-direct tokens. We give up the keyless identity story.
- Hindi or Tamil quality on `gemini-3.8-live` is poor. Then change the model constant before the architecture.

## Open decisions

| # | Question | Who | Needed by |
|---|---|---|---|
| 1 | Partly answered: the coupon is ₹9,244.13 (USD 100), valid from 1 Dec 2026 to 1 Jan 2027, at list prices. Its scope says "certain usage". The project is `kaasupesu-gemini`. On 3 Dec the cost summary showed ₹2.44 of Gemini 3.8 Live usage and ₹2.44 of savings, so a credit pays for it. Open: is that credit the coupon? `Billing > Credits` shows it. | Developer | Thu 3 Dec |
| 2 | Answered on 2 Dec by the organisers' email: a prototype that works on Gemini Enterprise, and a demo video of 1 to 2 minutes. The deadline is 23:59 IST on 6 Dec. | Organisers | Done |
| 3 | What counts as Gemini Enterprise usage for a voice agent? Does a key from AI Studio count? Is ADK or an app registration required? | Organisers | Fri 4 Dec, 12:00 |
| 4 | Which Google account signs in to the Gemini Enterprise app, and does it hold the Admin role on the project? | Developer | Wed 2 Dec, tonight |
| 5 | Decided on 2 Dec: the Saturday slot is one real phone call to the developer's own phone. Spike 2 and the front door move to the roadmap. | Developer | Done |
| 6 | Is there a personal Meta test app and number for the one real WhatsApp send? | Developer | Fri 4 Dec |
| 7 | Decided on 2 Dec: a private GitHub repository on the `Nithish7680` account. Each push needs the words "push it". | Developer | Done |
| 8 | Decided on 6 Dec: Wispr Flow is out of the build. The OpenAI and ElevenLabs path stays for local runs with keys. On the public link, Gemini does each model step. See [decision 0003](decisions/0003-gemini-for-the-owner.md). | Developer | Done |
| 9 | Done on 3 Dec: the public link is https://kaasupesu-jqslytrbgq-el.a.run.app. Each AI route has a limit of calls for each day. | Developer | Done |
| 10 | Who speaks Hindi for the tests and the video? | Developer | Fri 4 Dec |

## Sources

We read all pages on 2 Dec 2026. A second reader re-checked each decisive claim.

| Topic | Source |
|---|---|
| Live API reference | [ai.google.dev/api/live](https://ai.google.dev/api/live) |
| Live API capabilities | [capabilities page](https://ai.google.dev/gemini-api/docs/live-api/capabilities) |
| Live API best practices | [best practices page](https://ai.google.dev/gemini-api/docs/live-api/best-practices) |
| Model page, Developer API | [gemini-3.8-live](https://ai.google.dev/gemini-api/docs/models/gemini-3.8-live) |
| Model page, Agent Platform | [Gemini 3.8 Live on the Agent Platform](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/3-8-live) |
| Sessions on the Agent Platform | [Start and manage a session](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/start-manage-session) |
| Prices | [Gemini API price page](https://ai.google.dev/gemini-api/docs/pricing) |
| Credits and bills | [bills page](https://ai.google.dev/gemini-api/docs/billing) and [free features](https://docs.cloud.google.com/free/docs/free-cloud-features) |
| Cloud Run prices | [Cloud Run price page](https://cloud.google.com/run/pricing) |
| Register a text agent | [A2A agent](https://docs.cloud.google.com/gemini/enterprise/docs/register-and-manage-an-a2a-agent) and [ADK agent](https://docs.cloud.google.com/gemini/enterprise/docs/register-and-manage-an-adk-agent) |
| Prepaid credits | [Manage prepaid credits](https://docs.cloud.google.com/gemini/enterprise/docs/manage-prepaid-credits) |
| Agent Runtime, two-way audio | [Agent Runtime page](https://docs.cloud.google.com/gemini-enterprise-agent-platform/scale/runtime/bidirectional-streaming) |
| ADK for TypeScript | [Runners guide](https://github.com/google/adk-js/blob/main/docs/guides/runners/index.md) |
| Live examples from Google | [gemini-live-api-examples](https://github.com/google-gemini/gemini-live-api-examples) |
| WhatsApp prices | [Meta price page](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) |
| Event page | [hack2skill.com/event/buildwithgemini](https://hack2skill.com/event/buildwithgemini/) |
| ASD-STE100 | [FAQ](https://www.asd-ste100.org/STE_faq.html) and [downloads](https://www.asd-ste100.org/STE_downloads.html) |
| Karpathy | ["A Recipe for Training Neural Networks"](https://karpathy.github.io/2019/04/25/recipe/), [the post of 26 Jan 2026](https://x.com/karpathy/status/2015883857489522876) and [the post of 2 Oct 2026](https://x.com/karpathy/status/2105819303471976479) |
