# KaasuPesu

KaasuPesu ("kaasu pesu" is Tamil for "talk money") chases unpaid bills for small Indian suppliers. The owner
speaks a short note in Tanglish. KaasuPesu reads the bill back and phones the buyer in the buyer's own language on
**Gemini Live**. It records the date that the buyer promises. The owner then reads a short summary and does not
play the call again.

Built for Hack2skill's *Build with Google Gemini*, problem statement 04: real-world voice AI with Google Gemini.
The buyer call is live Gemini audio, in Hindi, Tamil or English. **WhatsApp is simulated and there is no real
phone line yet.** The buyer speaks into the browser's microphone, and the app sends nothing to a real person.

**Demo video: https://youtu.be/ekHvXwtNRYI** · Try it live: https://kaasupesu-jqslytrbgq-el.a.run.app

## The loop

The step names are the words of problem statement 04.

| Step | What happens | Where |
|---|---|---|
| "Voice" | The buyer speaks, in one language or a mix. Gemini hears the audio itself | `gemini-3.8-live`, native audio in and out |
| "Understanding" | Gemini transcribes the buyer's words, and the code reads that transcript | [src/application/live-call.js](src/application/live-call.js) |
| "Gemini Reasoning" | Gemini decides what each answer means and calls one of three tools: `record_promise` (a date), `send_whatsapp_bill` (the answer to the WhatsApp offer) or `record_outcome` (paid, refused, dispute, call later, wrong person, vague) | the Live session's tools |
| "Action Execution" | The rules gate checks the buyer's own words, then the bill becomes **Promised** | [src/parse.js](src/parse.js), [src/flows.js](src/flows.js) |
| "Measurable Outcome" | The screen shows the reply gap of every turn. After the call it shows the Gemini audio cost | [src/application/live-turns.js](src/application/live-turns.js) |

## How Gemini is used

- **The buyer's call: Gemini Live** (`gemini-3.8-live`) on the Gemini Enterprise Agent Platform (the Google Cloud
  service with the earlier name Vertex AI), in `asia-south1`. Gemini speaks the opening lines and listens, and the
  buyer can interrupt it. When the buyer cuts in, Gemini sends `interrupted` and the browser drops the voice still
  in the queue.
- **Every spoken line: Gemini TTS** (`gemini-3.8-flash-lite-tts`, with a tone for each line). The owner's laptop has the
  voice Kore, and the buyer's phone has the voice Charon, so the two devices do not sound alike. The text always shows.
  It is on only with `GEMINI_TTS=1`. Any failure falls to the next voice.
- **The owner's voice notes: Gemini hears them** (`gemini-3.5-flash-lite`, `thinkingBudget` 0). The page records while the
  owner holds the button, and Gemini writes the Tanglish in Roman letters for the rules to read. The page sends a clip
  only if it was loud enough, because Gemini made a sentence out of a silent clip. On only with `GEMINI_STT=1`.
- **The owner's note: Gemini reads it** (`gemini-3.5-flash-lite`, `GEMINI_READ=1`). Gemini returns the person, business,
  phone number, amount, bill date and call language. The code checks each field as it checks GPT's, and it never
  takes a pay-by date as the bill date. The read-back still needs the owner's yes before any call.
- **No Google credential reaches the browser.** A small Node relay ([server.js](server.js)) sits between the page and
  Gemini. It signs in to Google with the Google login (a service account on Cloud Run). It keeps the tools, the bill
  ledger and the spend caps. It gives the page only its own one-use ticket, valid for 60 seconds. The Google
  Gen AI SDK runs in one adapter, [src/adapters/server/gemini-live.js](src/adapters/server/gemini-live.js).

```text
browser: mic 16 kHz in, voice 24 kHz out  <-- /live WebSocket -->  Node relay  <-->  Gemini Live
         flushes the voice queue on "interrupted"                  ticket, tools, rules gate, spend caps
```

## The code decides, the model talks

On a call about money, a model can invent an amount, a date or a legal threat. Thus the model never has the last word.

- **The gates.** The arguments of every tool hold the model's paraphrase, so the code never trusts them. The rules
  decide a promise and the WhatsApp yes on the buyer's own transcribed words. The code stores an outcome with those
  words.
- **The promise gate.** The arguments of `record_promise` are the model's paraphrase, so the code never trusts them.
  The gate reads the buyer's own words, as Gemini transcribed them, and resolves the date itself. The gate does not
  record a hedge ("shayad 30 tak", "maybe by the 30th") or a negation ("not by the 30th"), whatever the model called.
- **The legal line.** The code decides before the session starts if the buyer hears the line about the 45-day limit
  of the MSME law. The line goes into the instructions only when it applies.
- **The bill facts.** The model's instructions are built from the bill and the fixed lines. A page cannot add to them.
- **Spend caps.** At most 2 calls at once, 50 new calls a day and 300 seconds a call, for everyone together. A call
  past a cap gets a 429, and the page runs the simulated call.

## What was measured

[scripts/live-eval.mjs](scripts/live-eval.mjs) made 39 calls through the relay to real Gemini on 3 Dec 2026.
Synthetic voices played the buyer: 13 calls each in Hindi, Tamil and English. The calls had the six sample replies, a
negated date, a hedged date, and the promise over background noise. The results are in
[eval/live-eval.jsonl](eval/live-eval.jsonl).

| | Result |
|---|---|
| Live outcome right | 39 of 39 |
| Promises recorded | 6 of 6 (3 of them with background noise) |
| False promises (a promise recorded in error) | 0 of 39: on the typed script, on Gemini's transcripts, and live |
| Hedged dates | Gemini called `record_promise` for all 9 and the gate refused all 9 |
| Reply gap, end of the buyer's speech to the first sound | median 1.15 s (0.83 to 1.58 s) |
| Gemini audio cost | about USD 0.008 a call at list price (USD 0.314 for all 39) |

**These are macOS voices, not a real person, and the run measures only promises.** The run does not show a lift in
the collection rate. That needs a real pilot, and nobody ran one. `node scripts/live-eval.mjs --report` prints the
table from the recorded file and does not call Gemini.

## Try it

### 1. The public link

**https://kaasupesu-jqslytrbgq-el.a.run.app** runs live calls on Cloud Run, in desktop Chrome with the microphone
allowed. Use headphones, or KaasuPesu hears itself. The service allows 2 calls at once and 30 a day for everyone
together. Past that, the page runs the simulated call.

### 2. On your machine, with no keys

One command, with Docker:

```bash
docker compose up
```

Or, with Node 22 or later and no install step: `npm start`. Open **http://localhost:8787** in desktop Chrome. Chrome
allows the microphone only on `localhost` or HTTPS, so use that address, not the machine's IP. With no keys, the
buyer's call is the scripted simulated call. You play the buyer: type, speak to Chrome's recognition, or tap a sample
reply.

### 3. On your machine, with a live Gemini call

You need a Google Cloud project with the Agent Platform (Vertex AI) API on, and no API key:

```bash
npm ci
gcloud auth application-default login
LIVE_CALLS=1 GOOGLE_CLOUD_PROJECT=<your-project> npm start
```

The top line of the page shows "Gemini Live calls" when live calls are on. A call costs about USD 0.01.

### The walk-through

The page shows two devices side by side: the owner's laptop (Owner chat, Bills and Numbers) and the buyer's phone. The app holds today at
20 November 2026, so every run is the same. A reload resets everything.

1. **Owner chat.** Say, or type: *"Delhi-la Sharma Garments kitta forty thousand baakki irukku. October 12 bill.
   Avanga accountant Ramesh-ku call pannu."* Forty thousand and fourteen thousand sound alike, so KaasuPesu asks
   which one you said. Then it reads the bill back. Say **"Aamaa"** to confirm.
2. **The call.** Gemini phones Ramesh in Hindi, and you play Ramesh into the microphone: *"30 tareekh tak kar
   denge"*. Cut in while KaasuPesu still speaks, and see it stop. The status line shows the reply gap of each
   turn. The tool line reads `record_promise → recorded (30 November)`, Gemini repeats the date in Hindi, and the call
   hangs up.
3. **The summary.** Owner chat holds a Tanglish voice note and a summary card. "Promise at 0:xx" plays that
   moment of the call again. Bills now shows the bill as **Promised**, and the call's Gemini audio cost is on the
   buyer's phone.
4. **More calls.** On Bills, "Call again" on Priya's missed promise calls her in Tamil. John's 66-day-old bill gets
   a call in English, with the line about the MSME law.
5. **Numbers.** The third tab adds up the promised bills and the bills that the buyer calls paid. It shows the days saved against the 73-day average. It also shows the interest saved, for a yearly rate that the owner types. The tab never guesses a rate. A promise is not a payment, so the tab never says "recovered". The tab labels the 73 days as Recordent's 2026 figure, a vendor claim.

## Without Gemini Live

The first prototype was turn-based, and it stays as the fallback when live calls are off. Chrome's speech
recognition hears the owner. Built-in rules ([src/parse.js](src/parse.js)) read the note and the replies. The
browser's voice speaks the fixed lines ([src/lines.js](src/lines.js)).

With keys in `.env`, the same path can use OpenAI (`gpt-6-luna`, checked by the same rules) to read. ElevenLabs
Eleven v4 speaks only when Gemini TTS is off or fails. ElevenLabs Scribe can listen to the owner, which needs both keys. Copy `.env.example` to `.env`
to turn it on, and run `npm run smoke` to check those keys. Keys stay on the server, and `docker compose up` never uses
keys.

## Environment variables

All are optional: the app starts and works with none, and `docker compose up` passes none in.

| Variable | What it does | Default |
|---|---|---|
| `LIVE_CALLS` | `1` makes the buyer's call a live Gemini call. It needs `GOOGLE_CLOUD_PROJECT` and `npm ci` | Empty: the simulated call |
| `GOOGLE_CLOUD_PROJECT` | The Google Cloud project for Gemini Live and Gemini TTS | Empty |
| `GOOGLE_CLOUD_LOCATION` | Where Gemini Live runs | `asia-south1` |
| `LIVE_MAX_CALLS` | Live calls at once, for everyone together | `2` |
| `LIVE_CALLS_PER_DAY` | New live calls a day (the day turns at midnight IST) | `50` |
| `LIVE_CALL_MAX_S` | The longest live call, in seconds | `300` |
| `GEMINI_TTS` | `1` speaks every line with Gemini TTS, in the `global` location. It needs `GOOGLE_CLOUD_PROJECT` | Empty: off |
| `GEMINI_TTS_PER_DAY` | Lines of Gemini TTS a day for everyone together. `0` stops them | `500` |
| `GEMINI_STT` | `1` turns the owner's hold-to-talk clips into text with `gemini-3.5-flash-lite`, in the `global` location. It needs `GOOGLE_CLOUD_PROJECT` | Empty: the browser's recognition |
| `GEMINI_STT_PER_DAY` | Clips that Gemini transcribes a day for everyone together. `0` stops them | `500` |
| `GEMINI_READ` | `1` has `gemini-3.5-flash-lite` read the owner's note (person, business, phone, amount, bill date, language) when no OpenAI key is set. It needs `GOOGLE_CLOUD_PROJECT` | Empty: the rules |
| `GEMINI_READ_PER_DAY` | Notes that Gemini reads a day for everyone together. `0` stops them | `500` |
| `PUBLIC_HOST` | On a public service only: its own host names, comma-separated, no `https://` | Empty |
| `REDIS_URL` | The `rediss://` URL of a Redis. The caps, the live-call tickets and the Gemini TTS cache are then shared and survive a restart. See "Redis (optional)" | Empty: the state stays in memory |
| `REDIS_PREFIX` | The start of every Redis key | `kp:` |
| `REDIS_TIMEOUT_MS` | The limit for one Redis command on a counter, a ticket or a slot. A command that is slower makes the server use memory for 5 seconds | `800` |
| `REDIS_BYTES_TIMEOUT_MS` | The same limit for a read or a write of a cached voice line | `3000` |
| `REDIS_MAX_VALUE_BYTES` | The largest voice line that goes to Redis. A larger line stays in the memory of the process | `900000` |
| `REDIS_DAILY_COMMANDS` | The most commands that one process sends to Redis in a day in India. Then memory answers until midnight. `0` stops the use of Redis | `15000` |
| `REDIS_FILLS_PER_DAY` | The most new voice lines that one process writes to Redis in a day in India. `0` keeps the lines in memory | `150` |
| `OPENAI_API_KEY` | Turns on the GPT reader | Empty: the built-in rules |
| `ELEVENLABS_API_KEY` | Turns on the ElevenLabs voice, used after Gemini TTS. With `OPENAI_API_KEY`, ElevenLabs also listens | Empty: the browser's voice and recognition |
| `HOST` | The address the server listens on | `127.0.0.1` with `npm start`, `0.0.0.0` in the Docker image |
| `PORT` | The port the server listens on | `8787` |
| `SMOKE_PORT` | The port that `npm run smoke` uses for its own server. Read from the shell | `8797` |

The script [scripts/deploy-cloud-run.sh](scripts/deploy-cloud-run.sh) puts the service on Cloud Run with a service
account that holds only the Vertex AI user role. It spends the project's credit, so it asks first.

### Redis (optional)

Redis is off by default. With no `REDIS_URL`, the server keeps its state in memory, and `docker compose up` works with
no key. With a Redis, the spend caps and the call tickets survive a restart, and the server caches the Gemini TTS lines. A line
that one demo spoke costs no Gemini call and no cap in the next demo. The reasons and the numbers are in
[decision 0006](docs/decisions/0006-optional-redis-shared-state.md).

If Redis fails or is slow, the server uses memory for that call, logs one line and tries Redis again after 5 seconds.
The caps never go off. The log never shows the URL. The server refuses a plain `redis://` URL for a host outside a private network, so use `rediss://`.

To prepare the free plan of Upstash:

1. Sign up at Upstash with a personal login. Do not add a payment card.
2. Create one free Redis database in the region nearest India.
3. Copy its `rediss://` URL into the file `.env` as `REDIS_URL=...`. Git ignores this file.
4. Run `sh scripts/deploy-cloud-run.sh`. It reads only the `REDIS_URL` line of `.env`, sends it to Cloud Run and never prints it.

We do not use Google Memorystore, because it costs money. To run on a private network, set `VPC_NETWORK` and `VPC_SUBNET`
before you run the script. The service then gets Direct VPC egress for private ranges only, so Gemini keeps the internet.
The free plan gives 500,000 commands a month. A demo costs about 25 of them (decision 0006 has the table).

## Checks

| Command | What it checks |
|---|---|
| `npm test` | 430 tests with no network: the rules, the gate, the relay with a scripted Gemini session, the adapters, the state store, the speech cache, and the rule that no key-shaped string is tracked. 16 of them need a Redis and skip without `REDIS_TEST_URL` |
| `REDIS_TEST_URL=redis://127.0.0.1:6392 npm test` | The same tests, with the 16 Redis tests on a real Redis. Start one with `docker run --rm -d --name kp-redis-test -p 6392:6379 redis:7-alpine` |
| `npm run check:arch` | The layer rule: domain, application and each adapter side import only what the rule allows, and the pure layers import no `node:` module or package |
| `npm run check:secrets` | No key-shaped string in a tracked file |
| `npm run check:vault` | The notes: every link resolves, each note follows its type, and a note with `ste: true` has no STE error |
| `node scripts/live-eval.mjs` | The live evaluation on real Gemini (costs money, needs `gcloud` login) |
| `node scripts/live-check.mjs` | One live call through the relay, without a browser |
| `node scripts/browser-check.mjs keyless` | The page in headless Chromium, no keys. Other modes run live calls. Needs `playwright-core` (see the script's header) |

## Not built, or not proven

- **No real phone call and no real WhatsApp message.** The buyer speaks into the browser's microphone, and the WhatsApp
  bill is simulated. Telephony (Twilio into the relay) is planned in [docs/STACK.md](docs/STACK.md), not built.
- **No measure of a real person.** The evaluation used synthetic voices. Nobody ran a pilot, so there is no claim
  about collection rate.
- **Desktop Chrome only.** The 16 kHz audio capture is a Chrome path, and nobody tested Safari or Firefox. Nobody
  checked echo through laptop speakers: use headphones.
- **The Hindi and Tamil words need a native speaker.** Nobody listened to the Gemini TTS Tamil voice, and
  ElevenLabs Scribe did not run with a real key.
- **No agent in the Gemini Enterprise app.** That app takes text agents only, and a live voice agent cannot register
  there. The note [docs/STACK.md](docs/STACK.md) gives the reasons and the plan for an optional text agent.

## Docs

| Doc | What it answers |
|---|---|
| [docs/STACK.md](docs/STACK.md) | The stack of the Gemini Live build, the costs, the plan and the open decisions |
| [docs/decisions/0002-gemini-live-stack.md](docs/decisions/0002-gemini-live-stack.md) | Why a Node relay, and which earlier decisions it reverses |
| [docs/decisions/0006-optional-redis-shared-state.md](docs/decisions/0006-optional-redis-shared-state.md) | Why Redis is optional, how it falls back to memory, the cache and the command budget |
| [docs/index.md](docs/index.md) | The home note of the Obsidian vault: a list of every note |
| [CLAUDE.md](CLAUDE.md) | The project memory of the code agent: rules, done-means, decisions, the verification log |
| [llms.txt](llms.txt) | The same map, for LLM agents |

The notes [docs/PRD.md](docs/PRD.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and
[docs/ENGINEERING.md](docs/ENGINEERING.md) describe the first prototype, not the Gemini Live build.

## Credits

The live call's background sound: "Indian street market - crowd voices & traffic" by Charlie Atanasyan, cut to a 98-second
loop and levelled to sit under the voice (`public/sounds/street-market-ambience.mp3`).
