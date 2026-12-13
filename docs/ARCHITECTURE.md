# KaasuPesu: architecture

**Job of this file:** explain the parts of KaasuPesu and why it has this shape. The file [PRD.md](PRD.md) gives
what it must do. The log in [CLAUDE.md](../CLAUDE.md) gives the decisions behind each choice.

## Principles

1. **A pure core, a thin shell.** Every decision lives in pure functions (`src/`), tested in Node without a
   browser or a network. The screen and the server only move data in and out.
2. **A model never writes what KaasuPesu says.** Every line is a fixed string per language in `src/lines.js`.
   Models only read and label what people say.
3. **Code has the last word.** Code checks a model's label against the seven intents and resolves its dates
   again. Thus a model cannot record a promise that the buyer did not make.
4. **Every AI part is optional.** With no keys, the app runs on browser speech and built-in rules. When a
   provider fails, the rules read the text, the browser's voice speaks, or the app asks for typed text.
5. **Nothing to install.** No framework, build step, database or npm dependencies. Only Node built-ins and vanilla JS.

## Components

```mermaid
flowchart LR
  subgraph Browser
    APP["public/app.js<br/>screen, mic, playback"]
    subgraph CORE["Pure modules, shared with the tests"]
      LINES["lines.js<br/>every line KaasuPesu says"]
      PARSE["parse.js<br/>amounts, dates, yes/no, intents"]
      FLOWS["flows.js<br/>ownerStep, callStep"]
      AUDIO["audio.js<br/>16 kHz WAV encoder"]
    end
    APP --> CORE
  end
  APP -- "/api/*" --> SERVER["server.js<br/>holds the keys"]
  SERVER --> AI["src/ai.js<br/>request builders, readers"]
  SERVER -- "speech to text" --> WISPR["Wispr Flow API"]
  SERVER -- "reading" --> OPENAI["OpenAI API"]
  SERVER -- "voice" --> ELEVEN["ElevenLabs API"]
```

| File | Responsibility | Tested by |
|---|---|---|
| `src/lines.js` | Seed contacts and bills, and every sentence KaasuPesu says, per language | `test/logic.test.js` |
| `src/parse.js` | Reads Roman-script text: amounts, dates, contacts, yes/no (also Tamil script and Devanagari), intents | `test/logic.test.js` |
| `src/flows.js` | The two conversations: `ownerStep` and `callStep` take a state and one input and return a new state and the lines to say | `test/logic.test.js` |
| `src/ai.js` | Builds OpenAI, Wispr and ElevenLabs requests, reads and validates their answers | `test/ai.test.js` |
| `src/audio.js` | Encodes 16 kHz mono PCM16 WAV for Wispr | `test/audio.test.js` |
| `server.js` | Serves six allowlisted files, holds the keys, forwards the four AI routes | curl checks in the verification log |
| `public/app.js` | Renders the three screens, records the mic, plays speech, keeps app state | headless browser runs in the verification log |

## The two paths

| | Without keys (default) | With `OPENAI_API_KEY`, `ELEVENLABS_API_KEY` and `WISPR_API_KEY` |
|---|---|---|
| Listen | Chrome's speech recognition, en-IN | Wispr Flow: 16 kHz WAV. It listens for Tamil and English from the owner, or the buyer's language and English. Contact names and the last question go as context |
| Read | Rules in `parse.js` | OpenAI `gpt-6-luna`, Chat Completions, `reasoning_effort` `none`, strict JSON schema. The rules check the answer again |
| Speak | The browser's voices | ElevenLabs `eleven_v4`, MP3, with a tone tag on each line (`[warmly]`, `[gently]`, `[calmly]`, `[cheerfully]`, added by the server): Tarini for Hindi, Yazhini for Tamil, Harini for English |

`GET /api/config` tells the browser which parts are on. The app offers Wispr only when GPT reads the text, because
Wispr can write Tamil or Devanagari. The rules cannot read those scripts.

## One voice note, end to end (keyed path)

```mermaid
sequenceDiagram
  actor Owner
  participant App as Browser
  participant Server as server.js
  participant Wispr as Wispr Flow
  participant OpenAI
  participant ElevenLabs
  Owner->>App: holds the mic and speaks a Tanglish note
  App->>App: MediaRecorder, then toWav: 16 kHz mono PCM16
  App->>Server: POST /api/stt?lang=owner&asked=(last question)
  Server->>Wispr: base64 audio, languages [ta, en], names as context
  Wispr-->>Server: text
  Server-->>App: transcript
  App->>Server: POST /api/extract (transcript, contacts)
  Server->>OpenAI: Chat Completions, strict JSON schema
  OpenAI-->>Server: contact, amount, bill date, language
  Server-->>App: validated fields
  App->>App: ownerStep re-resolves the date and picks the next fixed line
  App->>Server: POST /api/tts (that line, ta-IN)
  Server->>ElevenLabs: text-to-speech with the Tamil voice
  App-->>Owner: read-back, spoken and shown
```

The buyer's side is the same loop: `/api/stt` with the call language, `/api/classify` for the intent, `callStep`
for the next line.

## The call as a state machine

```mermaid
stateDiagram-v2
  [*] --> awaitDate: opening, plus a missed promise or the legal line when they apply
  awaitDate --> awaitBillOffer: promised, with a date code can resolve
  awaitDate --> awaitPaidReference: paid
  awaitDate --> awaitCallbackTime: call later
  awaitDate --> awaitPaymentContact: wrong person
  awaitDate --> ended: dispute, or vague / unclear / silent twice
  awaitBillOffer --> ended: clear yes sends the bill, anything else sends nothing
  awaitPaidReference --> ended
  awaitCallbackTime --> ended
  awaitPaymentContact --> ended
  ended --> [*]
```

The owner's side moves through these states:

- `idle`
- `collecting`: asks only for what is missing
- `askNumber` and `confirmNumber`: an unknown contact
- `choosingAmount`: a heard sound-alike amount
- `confirming`: the read-back
- `correcting`: after "Illa"
- `ready`: the call starts

## Data

| Thing | Fields |
|---|---|
| Contact | `id`, `name`, `business`, `city`, `language` (hi, ta, en), `phone`, `callName`, `ownerRef`, `pronoun`, `aliases` |
| Bill | `id`, `contactId`, `amount`, `billDate`, `promisedDate`, `paid`, `disputed`, `language`, `calls` |
| Call record | `time`, `turns` (each with `who`, the line or text, and `at`, seconds into the call), `summary` (`intent`, `detail`, `tone`, `nextStep`, `keyMoment`, `voiceNote`) |

The code never changes app state in place. Each step returns a new object, and the screen swaps it in and renders
again. Only the microphone handles and the speech queue are mutable. The app saves nothing: a reload resets to the
seed data, and today stays at 20 November 2026.

## Security

- The server listens on `HOST`, 127.0.0.1 by default. When a key is set, it answers only `Host: 127.0.0.1:PORT`
  or `localhost:PORT`. Thus a "DNS rebinding" page cannot spend the key. Without keys there is nothing to spend, so
  the server answers on any address. A judge can open the port by IP. The Docker image listens on 0.0.0.0 and never
  has a key: `docker-compose.yml` passes none, and `.dockerignore` keeps `.env` out of the image.
- Keys live in `.env` on the server. `/api/config` returns three booleans, and the browser never sees a key.
- The server serves only six files. The paths `.env`, `server.js` and `src/ai.js` answer 404.
- The server checks every input. JSON is 16 KB or less. Audio is 5 MB or less and must be WAV. Text is 2,000
  characters or less. `lang` must be in an allowlist (`Object.hasOwn`). The server cuts the context question to 300
  characters.
- Responses carry a Content-Security-Policy, `nosniff`, `no-referrer` and `no-store`. Provider calls time out
  after 20 seconds.
- The live link on Vercel gets only `public/`, `src/`, `api/`, `package.json` and `vercel.json` (`.vercelignore`).
  The files `server.js` and `.env` never go there. Its one function, `api/ai.js`, reads `OPENAI_API_KEY` and
  `ELEVENLABS_API_KEY` from the Vercel project's Environment Variables. The function applies the same input checks
  as the server and offers no Wispr route. It allows 300 AI calls an hour for each visitor address in each instance.
  A public link spends its keys for anyone who opens it, so the keys must have a spend limit.

## When things fail

| Failure | What happens |
|---|---|
| No keys | Browser speech recognition, the rules and the browser's voices. The line at the top says so and ends "OpenAI key not set", and the server's startup log says "OpenAI key not set" and "ElevenLabs key not set" |
| The page is opened by IP, not `localhost` or HTTPS, so Chrome blocks the microphone | A press on the mic says "The microphone works only on localhost or HTTPS: open http://localhost:8787, or type." Typed text still works |
| GPT cannot read: a provider error, refusal, cut-off or off-schema answer | The rules read the text instead, and a short notice says so |
| The voice fails | The browser's voice speaks the same line |
| The transcript fails, or the audio does not decode | "Could not transcribe that. Type instead." It counts as one of the two failed recordings |
| Audio under one second, or an empty transcript | "Sariya kekkala, innoru thadava sollunga." After two, a text box |
| Two unclear replies or two silences on a call | "I'll call back later", logged as unclear |
| A model labels a reply "promised" without a date code can resolve | Treated as vague. The app records no promise |

## Known limits

- The rules read Roman script only, plus Tamil-script and Devanagari yes/no. Free speech in native script needs
  GPT to read it.
- One request makes the voice of each line, so KaasuPesu speaks about a second after the line appears (0.7 to
  1.1 seconds on 28 Nov). ElevenLabs' Flash v2.5 is faster and costs half as much, but reads numbers less well.
- The Hindi and Tamil lines need a native speaker's review before anyone hears them for real.
