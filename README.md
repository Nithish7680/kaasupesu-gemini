# KaasuPesu

KaasuPesu ("kaasu pesu" is Tamil for "talk money") chases unpaid bills for small Indian suppliers. The owner
speaks a short note in Tanglish. KaasuPesu reads the bill back, phones the buyer in the buyer's own language, and
reports back with a short summary the owner can read instead of replaying the call.

Calls and WhatsApp messages are simulated in this prototype; nothing real is sent.

**Demo video (2:39):** [youtu.be/us8WZ4UzxjA](https://youtu.be/us8WZ4UzxjA)

## Try it in two minutes

One command, with Docker and no keys:

```bash
docker compose up
```

Or, with Node 22 or later and no install step: `npm start`.

Open **http://localhost:8787** in desktop Chrome and allow the microphone. Chrome allows the microphone only on
`localhost` or HTTPS, so use that address rather than the machine's IP. The page shows two phones side by side: the
owner's (Owner chat and Bills) and the buyer's (KaasuPesu's call and the WhatsApp bill); on a narrow screen they stack.

1. **Owner chat.** Say: *"Delhi-la Sharma Garments kitta forty thousand baakki irukku. October 12 bill. Avanga
   accountant Ramesh-ku call pannu."* Hold **Hold to talk** and speak to Chrome, or type in the box. (Or
   tap **Say the script**.)
   Because forty thousand and fourteen thousand sound alike, KaasuPesu asks which one you said, then reads the
   bill back. Say **"Aamaa"** to confirm.
2. **Call.** KaasuPesu phones Ramesh in Hindi on the buyer's phone, and the cursor moves to the buyer's box. You play Ramesh: tap
   the mic and say *"30 tareekh tak kar denge"*
   (or tap the sample reply). It repeats the date and offers the bill; say *"haan, bhej do"*: a WhatsApp
   notification drops in on the buyer's phone, and the simulated WhatsApp bill with a UPI button appears.
3. **Summary.** In Owner chat, on the owner's phone, there is a Tanglish voice note and a summary card; "Promise at 0:xx" replays
   that moment of the call.
4. **Bills.** On the owner's Bills tab, "Call again" on Priya's missed promise rings the buyer's phone in Tamil. John's 66-day-old bill gets the line about
   the MSME law's 45-day limit.

Today is fixed at 20 November 2026, so the demo is the same on every run. A reload resets everything.

## Where the AI is

The AI hears and understands people. The code decides what happens next. KaasuPesu speaks only approved lines.

- **Understanding.** GPT (`gpt-6-luna`) reads the owner's Tanglish note: who to call, how much, the bill date and
  the calling language. It also labels each reply from the buyer: promised, vague, paid, dispute, call later, wrong
  person or unclear, with the date and the tone. The requests are built in [src/ai.js](src/ai.js).
- **Checking.** The code accepts only those seven labels and works out every date again itself. A "promise"
  without a date it can resolve counts as vague. If the AI fails or no key is set, the built-in rules in
  [src/parse.js](src/parse.js) take over.
- **Speaking.** Every line KaasuPesu says is a fixed string per language in [src/lines.js](src/lines.js), spoken
  by an ElevenLabs voice, with an Indian voice for each language. A model never writes these lines, for three reasons:
  - The Round 1 spec quotes KaasuPesu's lines word for word, and each quoted line is a test.
  - On a call to a customer about money, a model could invent an amount, a date or a legal threat, and one bad
    line could cost the owner that customer.
  - The line about the MSME law has to be exactly right every time.

What GPT adds, checked on 28 Nov by typing lines that aren't in the script into the app's own conversation code,
with a real OpenAI key (see the verification log in [CLAUDE.md](CLAUDE.md)):

| Line not in the script | Built-in rules only | With GPT |
|---|---|---|
| Owner: "Ramesh-ku oru call podu, Sharma Garments Delhi. Naarpadhu aayiram innum varala, October 12 bill." | Asks for the amount again: "Evvalavu baakki?" | Reads the bill back: "Sharma Garments, ₹40,000, October 12 bill." |
| Buyer: "Main accounts nahi dekhta, Suresh ji se baat kariye" | Hears no date and asks "Could you give me a date?" | Understands it's the wrong person: "Sorry to bother you. Who handles payments?" |
| Four more: "agle mahine 5 tareekh tak pakka kar denge", a complaint about defects, "kal hi NEFT kar diya tha" and an English note | Right | Right |

The rules already cover the scripted demo and close variants. GPT catches what they miss, such as numbers said
in Tamil or a buyer who isn't the right person.

## Two ways it runs

| | Without keys (default) | With keys in `.env` |
|---|---|---|
| Hearing speech | The mic button, with Chrome's speech recognition (en-IN); or type in the box | With the ElevenLabs and OpenAI keys both set: the mic records, and ElevenLabs Scribe (`scribe_v3`) transcribes it, detecting Hindi, Tamil or English itself. With either key missing: the same as the left |
| Reading the note and the replies | Built-in rules (`src/parse.js`) | OpenAI `gpt-6-luna` with strict JSON output, re-checked by the same rules |
| KaasuPesu's voice | The browser's voices | ElevenLabs Eleven v4 (`eleven_v4`), a voice made for calls in each language (Tarini for Hindi, Yazhini for Tamil, Harini for English), and a tone on each line: warm, gentle about a missed promise, calm for the MSME law, cheerful when the buyer commits. With `GEMINI_TTS=1` and a Google Cloud project, the owner's replies are spoken by Gemini TTS (`gemini-3.8-flash-lite-tts`) instead, as well as shown |

To turn on the keyed path, copy `.env.example` to `.env` and add `OPENAI_API_KEY` and `ELEVENLABS_API_KEY`,
then run `npm start`, and `npm run smoke` to check the keys. `docker compose up` never
uses keys. The line at the top of the app shows which path is
on, and ends "OpenAI key not set" without one. Keys stay on the server and never reach the browser.

The live link on Vercel runs the same voice and reading through one Vercel Function, [api/ai.js](api/ai.js), when
`OPENAI_API_KEY` and `ELEVENLABS_API_KEY` are set in the Vercel project's Settings → Environment Variables (then
redeploy). Anyone with the link spends those keys, so use keys with a spend limit. Without them the link is the
keyless demo.

### Environment variables

All of them are optional: the app starts and works with none, and `docker compose up` passes none in.

| Variable | What it does | Default |
|---|---|---|
| `OPENAI_API_KEY` | Turns on GPT reading | Empty: the built-in rules |
| `ELEVENLABS_API_KEY` | Turns on the ElevenLabs voice, and with `OPENAI_API_KEY` also ElevenLabs listening (speech to text) | Empty: the browser's voices and speech recognition |
| `GEMINI_TTS` | `1` speaks the owner's replies with Gemini TTS, signed in with the Google login (no key); needs `GOOGLE_CLOUD_PROJECT` | Empty: off |
| `GEMINI_TTS_PER_DAY` | Lines of Gemini TTS a day for everyone together; `0` stops them | `500` |
| `HOST` | The address the server listens on | `127.0.0.1` with `npm start`; `0.0.0.0` in the Docker image |
| `PORT` | The port the server listens on | `8787` |
| `SMOKE_PORT` | The port `npm run smoke` uses for its own server; read from the shell | `8797` |

## Docs

Each doc has one job, and none repeats another. They follow the Karpathy guidelines: assumptions are written
down, nothing is added that isn't needed, and every claim names the check that proves it.

| Doc | What it answers |
|---|---|
| [docs/index.md](docs/index.md) | The home note of the Obsidian vault: a list of every note. `npm run check:vault` checks the notes |
| [docs/PRD.md](docs/PRD.md) | What KaasuPesu must do and why; each requirement names the test that checks it |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How it is built: components, the two paths, sequence and state diagrams, data, security, failures |
| [docs/ENGINEERING.md](docs/ENGINEERING.md) | How it was built with a coding agent, and how to check every claim |
| [CLAUDE.md](CLAUDE.md) | The coding agent's project memory: rules, done-means, decisions, assumptions, verification log |
| [llms.txt](llms.txt) | The same map, for LLM agents |
| [docs/round1.md](docs/round1.md) | The source spec: the Round 1 texts |

`npm test` runs the tests; every line quoted in the spec is a test fixture.

## Status

- Verified: the keyless path end to end in headless Chromium with zero console errors; with real keys, GPT's reading and the ElevenLabs voice in Hindi and Tamil
  (`npm run smoke`, 28 Nov); and `docker compose up` with no keys, opened at `localhost` and by IP (28 Nov).
- Not verified yet: the whole flow with keys in a browser, and the Hindi and Tamil wording, which needs a native speaker.
