# KaasuPesu

KaasuPesu ("kaasu pesu" is Tamil for "talk money") chases unpaid bills for small Indian suppliers. The owner
speaks a short note in Tanglish. KaasuPesu reads the bill back, phones the buyer in the buyer's own language on
**Gemini Live**, and records the date the buyer promises, so the owner reads a short summary instead of replaying
the call.

Built for Hack2skill's *Build with Google Gemini*, problem statement 04: real-world voice AI with Google Gemini.
The buyer call is live Gemini audio, in Hindi, Tamil or English. **WhatsApp is simulated and there is no real
phone line yet**: the buyer speaks into the browser's microphone, and nothing is sent to a real person.

**Demo video: https://youtu.be/ekHvXwtNRYI** · Try it live: https://kaasupesu-jqslytrbgq-el.a.run.app

## The loop

| Step | What happens | Where |
|---|---|---|
| Voice | The buyer speaks, in one language or a mix. Gemini hears the audio itself | `gemini-3.8-live`, native audio in and out |
| Understanding | Gemini transcribes the buyer's words; the code reads that transcript | [src/application/live-call.js](src/application/live-call.js) |
| Gemini reasoning | Gemini decides what each answer means and calls one of three tools: `record_promise` (a date), `send_whatsapp_bill` (the answer to the WhatsApp offer) or `record_outcome` (paid, refused, dispute, call later, wrong person, vague) | the Live session's tools |
| Action | The rules gate checks the buyer's own words, then the bill becomes **Promised** | [src/parse.js](src/parse.js), [src/flows.js](src/flows.js) |
| Measured outcome | The screen shows the reply gap of every turn; after the call it shows the Gemini audio cost | [src/application/live-turns.js](src/application/live-turns.js) |

## How Gemini is used

- **The buyer's call: Gemini Live** (`gemini-3.8-live`) on the Gemini Enterprise Agent Platform (the Google Cloud
  service that was called Vertex AI), in `asia-south1`. Gemini speaks the opening lines, listens, and can be
  interrupted: when the buyer cuts in, Gemini sends `interrupted` and the browser drops the voice still queued.
- **The owner's replies: Gemini TTS** (`gemini-3.8-flash-lite-tts`, voice Kore, with a tone for each line), as well as
  the text. It is on only with `GEMINI_TTS=1`, and any failure falls to the next voice.
- **The owner's voice notes: Gemini listening** (`gemini-3.8-flash`, thinking off). The page records while the owner
  holds the button, and Gemini writes the Tanglish in Roman letters for the rules to read. The page sends a recording
  only if it was loud enough, because Gemini made a sentence out of a silent clip. On only with `GEMINI_STT=1`.
- **The owner's note: Gemini reading** (`gemini-3.8-flash`, `GEMINI_READ=1`). Gemini returns the person, business, phone
  number, amount, bill date and calling language; the code checks each field as it checks GPT's, and a pay-by date is
  never taken as the bill date. The read-back still needs the owner's yes before any call.
- **No Google credential reaches the browser.** A small Node relay ([server.js](server.js)) sits between the page and
  Gemini. It signs in to Google with the Google login (a service account on Cloud Run), keeps the tools, the bill
  ledger and the spend caps, and gives the page only its own one-use ticket, valid for 60 seconds. The Google
  Gen AI SDK runs in one adapter, [src/adapters/server/gemini-live.js](src/adapters/server/gemini-live.js).

```text
browser: mic 16 kHz in, voice 24 kHz out  <-- /live WebSocket -->  Node relay  <-->  Gemini Live
         flushes the voice queue on "interrupted"                  ticket, tools, rules gate, spend caps
```

## The code decides, the model talks

A model could invent an amount, a date or a legal threat on a call about money, so the model never has the last word.

- **The gates.** The arguments of every tool hold the model's paraphrase, so they are never trusted: a promise and the
  WhatsApp yes are decided by the rules on the buyer's own transcribed words, and an outcome is stored with those words.
- **The promise gate.** The arguments of `record_promise` are the model's paraphrase, so they are never trusted.
  The gate reads the buyer's own words, as Gemini transcribed them, and resolves the date itself. A hedge ("shayad
  30 tak", "maybe by the 30th") or a negation ("not by the 30th") is not recorded, whatever the model called.
- **The legal line.** Whether the buyer hears the line about the MSME law's 45-day limit is decided in code before
  the session starts, and it goes into the instructions only when it applies.
- **The bill facts.** The model's instructions are built from the bill and the fixed lines. A page cannot add to them.
- **Spend caps.** At most 2 calls at once, 50 new calls a day and 300 seconds a call, for everyone together. A call
  past a cap gets a 429, and the page runs the simulated call.

## What was measured

[scripts/live-eval.mjs](scripts/live-eval.mjs) made 39 calls through the relay to real Gemini on 3 Dec 2026, with
synthetic voices as the buyer: 13 each in Hindi, Tamil and English, with the six sample replies, a negated date, a
hedged date, and the promise over background noise. The results are in [eval/live-eval.jsonl](eval/live-eval.jsonl).

| | Result |
|---|---|
| Live outcome right | 39 of 39 |
| Promises recorded | 6 of 6 (3 of them with background noise) |
| False promises (recorded when it should not be) | 0 of 39: on the typed script, on Gemini's transcripts, and live |
| Hedged dates | Gemini called `record_promise` for all 9 and the gate refused all 9 |
| Reply gap, end of the buyer's speech to the first sound | median 1.15 s (0.83 to 1.58 s) |
| Gemini audio cost | about USD 0.008 a call at list price (USD 0.314 for all 39) |

**These are macOS voices, not a real person, and only promises are measured.** The run does not show a lift in the
collection rate: that needs a real pilot, and nobody has run one. `node scripts/live-eval.mjs --report` prints the
table from the recorded file without calling Gemini.

## Try it

### 1. The public link

**https://kaasupesu-jqslytrbgq-el.a.run.app** runs live calls on Cloud Run, in desktop Chrome with the microphone
allowed. Use headphones, or KaasuPesu hears itself. The service allows 2 calls at once and 30 a day for everyone
together; past that, the page runs the simulated call.

### 2. On your machine, with no keys

One command, with Docker:

```bash
docker compose up
```

Or, with Node 22 or later and no install step: `npm start`. Open **http://localhost:8787** in desktop Chrome. Chrome
allows the microphone only on `localhost` or HTTPS, so use that address, not the machine's IP. With no keys the buyer's
call is the scripted simulated call: you play the buyer by typing, speaking to Chrome's recognition, or tapping a sample reply.

### 3. On your machine, with a live Gemini call

You need a Google Cloud project with the Agent Platform (Vertex AI) API on, and no API key:

```bash
npm ci
gcloud auth application-default login
LIVE_CALLS=1 GOOGLE_CLOUD_PROJECT=<your-project> npm start
```

The top line of the page shows "Gemini Live calls" when live calls are on. A call costs about USD 0.01.

### The walk-through

The page shows two phones side by side: the owner's (Owner chat and Bills) and the buyer's. Today is fixed at
20 November 2026, so every run is the same, and a reload resets everything.

1. **Owner chat.** Say, or type: *"Delhi-la Sharma Garments kitta forty thousand baakki irukku. October 12 bill.
   Avanga accountant Ramesh-ku call pannu."* Because forty thousand and fourteen thousand sound alike, KaasuPesu
   asks which one you said, then reads the bill back. Say **"Aamaa"** to confirm.
2. **The call.** Gemini phones Ramesh in Hindi, and you play Ramesh into the microphone: *"30 tareekh tak kar
   denge"*. Cut in while KaasuPesu is still speaking to see it stop. The status line shows the reply gap of each
   turn. The tool line reads `record_promise → recorded (30 November)`, Gemini repeats the date in Hindi, and the call
   hangs up.
3. **The summary.** Owner chat holds a Tanglish voice note and a summary card; "Promise at 0:xx" replays that
   moment of the call. Bills now shows the bill as **Promised**, and the call's Gemini audio cost is on the buyer's phone.
4. **More calls.** On Bills, "Call again" on Priya's missed promise calls her in Tamil. John's 66-day-old bill gets
   a call in English, with the line about the MSME law.

## Without Gemini Live

The first prototype was turn-based, and it stays as the fallback when live calls are off. Chrome's speech
recognition hears the owner; built-in rules ([src/parse.js](src/parse.js)) read the note and the replies; fixed lines
([src/lines.js](src/lines.js)) are spoken by the browser's voice. With keys in `.env` the same path can use OpenAI
(`gpt-6-luna`, checked by the same rules) to read, ElevenLabs Eleven v4 to speak, and ElevenLabs Scribe to listen to
the owner, which needs both keys. Copy `.env.example` to `.env` to turn it on, and run `npm run smoke` to check those
keys. Keys stay on the server. `docker compose up` never uses keys.

## Environment variables

All are optional: the app starts and works with none, and `docker compose up` passes none in.

| Variable | What it does | Default |
|---|---|---|
| `LIVE_CALLS` | `1` makes the buyer's call a live Gemini call; needs `GOOGLE_CLOUD_PROJECT` and `npm ci` | Empty: the simulated call |
| `GOOGLE_CLOUD_PROJECT` | The Google Cloud project for Gemini Live and Gemini TTS | Empty |
| `GOOGLE_CLOUD_LOCATION` | Where Gemini Live runs | `asia-south1` |
| `LIVE_MAX_CALLS` | Live calls at once, for everyone together | `2` |
| `LIVE_CALLS_PER_DAY` | New live calls a day (the day turns at midnight IST) | `50` |
| `LIVE_CALL_MAX_S` | The longest live call, in seconds | `300` |
| `GEMINI_TTS` | `1` speaks the owner's replies with Gemini TTS, in the `global` location; needs `GOOGLE_CLOUD_PROJECT` | Empty: off |
| `GEMINI_TTS_PER_DAY` | Lines of Gemini TTS a day for everyone together; `0` stops them | `500` |
| `GEMINI_STT` | `1` turns the owner's hold-to-talk recordings into text with `gemini-3.8-flash`, in the `global` location; needs `GOOGLE_CLOUD_PROJECT` | Empty: the browser's recognition |
| `GEMINI_STT_PER_DAY` | Recordings Gemini transcribes a day for everyone together; `0` stops them | `500` |
| `GEMINI_READ` | `1` has `gemini-3.8-flash` read the owner's note (person, business, phone, amount, bill date, language) when no OpenAI key is set; needs `GOOGLE_CLOUD_PROJECT` | Empty: the rules |
| `GEMINI_READ_PER_DAY` | Notes Gemini reads a day for everyone together; `0` stops them | `500` |
| `PUBLIC_HOST` | On a public service only: its own host names, comma-separated, no `https://` | Empty |
| `OPENAI_API_KEY` | Turns on GPT reading | Empty: the built-in rules |
| `ELEVENLABS_API_KEY` | Turns on the ElevenLabs voice, and with `OPENAI_API_KEY` ElevenLabs listening | Empty: the browser's voice and recognition |
| `HOST` | The address the server listens on | `127.0.0.1` with `npm start`; `0.0.0.0` in the Docker image |
| `PORT` | The port the server listens on | `8787` |
| `SMOKE_PORT` | The port `npm run smoke` uses for its own server; read from the shell | `8797` |

[scripts/deploy-cloud-run.sh](scripts/deploy-cloud-run.sh) puts the service on Cloud Run with a service account that
holds only the Vertex AI user role. It spends the project's credit, so it asks first.

## Checks

| Command | What it checks |
|---|---|
| `npm test` | 232 tests with no network: the rules, the gate, the relay with a scripted Gemini session, the adapters, and the rule that no key-shaped string is tracked |
| `npm run check:arch` | The layer rule: domain, application and each adapter side import only what the rule allows, and the pure layers import no `node:` module or package |
| `npm run check:secrets` | No key-shaped string in a tracked file |
| `npm run check:vault` | Every link in the notes resolves |
| `node scripts/live-eval.mjs` | The live evaluation on real Gemini (costs money; needs `gcloud` login) |
| `node scripts/live-check.mjs` | One live call through the relay, without a browser |
| `node scripts/browser-check.mjs keyless` | The page in headless Chromium, no keys; other modes run live calls. Needs `playwright-core` (see the script's header) |

## Not built, or not proven

- **No real phone call and no real WhatsApp message.** The buyer speaks into the browser's microphone, and the WhatsApp
  bill is simulated. Telephony (Twilio into the relay) is planned in [docs/STACK.md](docs/STACK.md), not built.
- **A real person has not been measured.** The evaluation used synthetic voices. No pilot has run, so there is no
  claim about collection rate.
- **Desktop Chrome only.** The 16 kHz audio capture is a Chrome path; Safari and Firefox are untested. Echo through
  laptop speakers is unchecked: use headphones.
- **Hindi and Tamil wording needs a native speaker.** Nobody has listened to the Gemini TTS Tamil voice, and
  ElevenLabs Scribe has not run with a real key.
- **No agent in the Gemini Enterprise app.** That app takes text agents only, and a live voice agent cannot register
  there. [docs/STACK.md](docs/STACK.md) gives the reasons and the plan for an optional text agent.

## Docs

| Doc | What it answers |
|---|---|
| [docs/STACK.md](docs/STACK.md) | The stack of the Gemini Live build, the costs, the plan and the open decisions |
| [docs/decisions/0002-gemini-live-stack.md](docs/decisions/0002-gemini-live-stack.md) | Why a Node relay, and which earlier decisions it reverses |
| [docs/index.md](docs/index.md) | The home note of the Obsidian vault: a list of every note |
| [CLAUDE.md](CLAUDE.md) | The coding agent's project memory: rules, done-means, decisions, the verification log |
| [llms.txt](llms.txt) | The same map, for LLM agents |

[docs/PRD.md](docs/PRD.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/ENGINEERING.md](docs/ENGINEERING.md)
describe the first prototype, not the Gemini Live build.

## Credits

The live call's background sound: "Indian street market - crowd voices & traffic" by Charlie Atanasyan, cut to a 98-second
loop and levelled to sit under the voice (`public/sounds/street-market-ambience.mp3`).
