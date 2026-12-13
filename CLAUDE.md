# KaasuPesu for Build with Google Gemini

Project memory for anyone, human or Claude, working in this folder. Read it before changing anything.
Update it in the same change whenever the goal, a decision, or what has been verified changes.

## What this is

A copy of the KaasuPesu prototype (a voice agent that chases unpaid bills for small Indian suppliers), made on
29 Nov 2026 to enter Hack2skill's **Build with Google Gemini**: https://hack2skill.com/event/buildwithgemini/

The original lives in `../hackathon` and is the entry for a different competition (the Wispr voice-first India
build, due 30 Nov 2026). **Do not change that folder from here, and do not push anything to its repo.**
Git started here on 2 Dec 2026. The remote is the private GitHub repo `Nithish7680/kaasupesu-gemini`, first pushed on
2 Dec at the owner's "push it". **Every push, of a branch or a tag, needs the owner's words "push it".** There is no
`.env`; keys are never copied or committed. The first commit is
the copied Wispr prototype, so the history shows what was built for this event.

**Read `docs/STACK.md` second: it holds the stack, the plan, the budget and the open decisions.** The vault index is
`docs/index.md`. Private notes are in `docs/private/`, which git ignores. Read `docs/private/terms-notes.md`
before any push or submission.

The copied docs (`docs/PRD.md`, `ARCHITECTURE.md`, `ENGINEERING.md`, `docs/round1.md`) describe the Wispr entry. They
are stale for this event until someone rewrites them. `README.md` and `llms.txt` were rewritten for the Gemini Live
build on 6 Dec (see the verification log).

## Prototype stage (shortlisted 2 Dec 2026; the build window ends 6 Dec, evaluation 7 to 13 Dec)

The idea was shortlisted. The team's feedback, word for word: "Practical MSME bill-chasing agent addressing
cross-language buyer calls with a deterministic rules engine. Upgrade the prototype by integrating Gemini Live native
audio for natural Tamil/Hindi phone conversations, automating live WhatsApp/telephony hooks, and proving
collection-rate lift." The email also carries a Google Cloud credits coupon, which the owner redeems; keys never go in
chat or in git.

On 2 Dec this folder was refreshed from `../hackathon` at `05ac3db` (the Wispr entry as submitted): `npm test` 94/94.
`../hackathon` is never changed from here.

### Done means (from PS 04's "Expected output", plus what we promise)

| # | Check | How to verify |
|---|---|---|
| 1 | A live voice call on Gemini Live with natural turn-taking and at least one interruption: when the buyer cuts in, the agent stops and the playback queue is flushed | a recorded run; a unit test that an `interrupted` server message flushes playback |
| 2 | Speech in more than one language or code-switched (Hinglish, Tanglish), once with background noise | a recorded run with its transcript |
| 3 | At least one backend action triggered by the spoken request through a tool call (a mocked ledger is fine): `record_promise` changes the bill's status | `npm test` for the tool handlers; the run |
| 4 | Response latency on screen for every turn, defined once as the end of the buyer's speech to the first audio chunk | a unit test of the calculation; the run |
| 5 | The promise check runs on the buyer's own transcribed words, not the model's paraphrase; the legal line is decided in code before the session | `npm test` |
| 6 | No Google credential reaches the browser; the browser gets only our own one-use ticket (60 s) | a test that no response and no tracked file carries a key-shaped string |
| 7 | The judges' path still works: `docker compose up` with no keys serves the page (image: `node:24-alpine` plus `npm ci --omit=dev --ignore-scripts`), and `npm test` passes | the Docker no-key test, the original Done-means row 8, and `npm test` |
| 8 | Value is measured, not claimed: tool-call accuracy and false-promise rate on the existing buyer-line fixtures (agent quality), plus cost and latency per call. "Collection-rate lift" is not claimed: it needs a real pilot | a script and its result in the log |

Stretch, only after 1 to 8: real telephony (the Live API's partner integrations, such as Twilio) and a real WhatsApp
send. Both need accounts and numbers: personal accounts only, and no business connector or account is used without
the owner's explicit OK (see the private note). The optional Gemini Enterprise text agent (the "front door") is in
`docs/STACK.md`; Spike 2 decides if it is built.

### Decisions
- **A Node relay between the browser and Gemini Live (2 Dec; reverses "browser direct", 29 Nov).** Google gives
  one-use browser tokens for the Developer API only; the Agent Platform Live API is server to server. The relay holds
  the service-account login, the tools, the ledger and the cost meter. The SDK `@google/genai` runs in one adapter,
  `ws` serves the browser socket, and a raw WebSocket adapter is the fallback. No Python and no ADK in the voice
  path. Reasons: `docs/decisions/0002-gemini-live-stack.md` and `docs/STACK.md`.
- **Four folders and two edges** (`src/domain`, `application`, `adapters/browser`, `adapters/server`; `public/app.js`
  and `server.js`), enforced by an architecture test and a static-file test. This reverses "no layer folders" (28 Nov).
- **The Obsidian vault** (`docs/index.md`, relative Markdown links, `npm run check:vault`) and **ASD-STE100 notes**
  (`scripts/ste-check.mjs`; a note with `ste: true` must pass) are how we write. See decision 0001.
- **Tool arguments are the model's paraphrase**, so the hedge and negation checks run on the buyer's own transcribed
  words; the tool takes the raw date phrase and code resolves it against the pinned 20 Nov 2026.
- **The legal line is decided by `legalLineApplies` before the session** and goes into the instructions only when true.
- **On an interruption the browser flushes its playback queue**, or the agent seems to keep talking.
- **Wispr Flow is out of the build (6 Dec, the owner's request).** It was the Wispr entry's listening vendor. Gemini
  Live hears the buyer; the owner is heard by the next decision. Removed: `/api/stt`, the Wispr request helpers in
  `src/ai.js`, `src/audio.js`, the page's recorder path, `WISPR_API_KEY` and every Wispr label. `docs/` keeps the history.
- **Listening is ElevenLabs Scribe (6 Dec, the owner's "use elevan labs as stt").** The owner's mic, and the simulated
  buyer's, record in the browser (`MediaRecorder`) and `POST /api/stt` sends the recording as it is to ElevenLabs
  `scribe_v3` (`buildSttForm` and `readSttResult` in `src/ai.js`). No language is named: Scribe detects it, and numbers
  come back as digits. It is on only with both `ELEVENLABS_API_KEY` and `OPENAI_API_KEY` (`/api/config` `stt`), because
  Scribe may write Tamil or Devanagari, which only the GPT reading can use; with either key missing, the browser's own
  recognition listens, as before. The live buyer call is unchanged: Gemini Live transcribes it (`inputAudioTranscription`).
  Not served on Vercel (`api/ai.js` has no `/stt`). A release waits at most 3 s for a microphone permission nobody has
  answered, so the button cannot stick on "Listening…".
- **The owner's replies are spoken by Gemini TTS (6 Dec, the owner's "we want to use Gemini TTS for to reply to owner as
  well as text as usual").** `POST /api/gemini-tts` (`buildGeminiTtsRequest` and `readGeminiTtsResult` in `src/ai.js`;
  `src/adapters/server/gemini-tts.js` is the one place that calls `models.generateContent`) asks `gemini-3.8-flash-lite-tts`
  with the voice Kore on the Agent Platform, signed in with the Google login: no key. The tone of each line goes in as
  a style. Location is `global`: the 3.8 TTS models do not run in asia-south1, where Live runs. It has its own switch
  (`GEMINI_TTS=1`, plus `GOOGLE_CLOUD_PROJECT`) and its own daily cap (`GEMINI_TTS_PER_DAY`, 500; 0 stops it), counted
  for everyone together with `createCallLimits`. Since 13 Dec (the owner's "that we have to replace as gemini tts") it speaks
  every line: the owner's phone with the voice Kore and the buyer's phone with the voice Charon (`role` in the request,
  checked by the server). ElevenLabs is only a fallback after it, and the browser's voice speaks last. Any failure or a spent cap falls to the
  next voice, and the text always shows. The Cloud Run service does not get `GEMINI_TTS` until the deploy script says so.

- **The page uses Plus Jakarta Sans (13 Dec, the owner's "use this font Plus Jakarta Sans from google").** It replaces Bricolage Grotesque. The files come from Google Fonts (latin and latin-ext, SIL OFL). The server serves them itself, because the page's CSP allows no font host. The rupee sign is in latin-ext. Tamil and Hindi use the system fonts, as before.
- **The Numbers tab (13 Dec, from the owner's list).** `roiSummary` in `src/flows.js` adds up the paid bills and the promises due today or later. Promised and paid stay apart, and the tab never says "recovered". Interest saved shows only for the yearly rate that the owner types. The tab never guesses a rate. The tab labels the 73 days as Recordent's figure, a vendor claim. The view is `src/adapters/browser/numbers.js`, so `public/app.js` stays at 855 lines.
- **Redis is optional, and the speech cache has two tiers (13 Dec, decision 0006). The owner chose the free Upstash plan.** With `REDIS_URL`, the caps, the call tickets, the call slots and the Gemini TTS cache use Redis. With no URL they use memory as before, and the keyless `docker compose up` path does not change. `withFallback` sends a call to memory when Redis fails or is slow. It logs one line and opens a breaker for 5 seconds. The caps never fail open. The speech cache asks the process first, then Redis, then Gemini. A hit spends no cap slot, and identical requests that run together share one Gemini call. A miss answers at once and writes to Redis in the background. The port is `src/application/state-port.js`. It has one method more than the brief named: `active`. `admit` needs it to answer `busy` at ticket time without a slot. **New dependency: `redis` 6.4.0, exact.** The reason: a Redis client with TLS, reconnects and the wire format is more code to trust than the package from the vendor. The server loads it only when `REDIS_URL` has a value. It brings five `@redis/*` packages. If the owner prefers one package, `@redis/client` alone is enough. Two reviews added more limits. A daily budget caps the Redis commands, and another caps the Redis writes. A day cap that is spent refuses at once. The cache keeps a sane WAV for 1 day, up to 1 MB. The server refuses a plain `redis://` URL outside a private network.

### Open (needed from the owner; the full list is "Open decisions" in `docs/STACK.md`)
1. The coupon (read 2 Dec in `Billing > Credits` on the owner's billing account): ₹9,244.13 (USD 100), one-time,
   1 Dec 2026 to 1 Jan 2027, at list prices, usage scope "Certain usage; see the terms of the promotion". On 3 Dec
   the billing overview (1 to 3 Dec) showed the Live calls billed and offset in full: Gemini 3.8 Live on the project
   KaasuPesu Gemini, cost ₹2.44, savings ₹2.44, total ₹0.00. Still open: which credit gave the savings; the coupon's
   remaining value in `Billing > Credits` shows whether it was the coupon. The project is
   `kaasupesu-gemini` (under the owner's organization, billing linked, Vertex AI enabled). `gcloud` uses the profile
   `kaasupesu`, and the application-default login is the same account. Budgets: alerts on the project (₹9,244), a
   Vertex AI spend cap (₹7,400; alerts fixed at 50/80/100%), and alerts on the whole billing account (₹10,000).
2. Answered 2 Dec (organisers' email): submit a working prototype built with Gemini Enterprise and a 1 to 2 minute
   demo video, by 6 Dec 11:59 PM IST. Check that every submission link opens for someone signed out: the GitHub repo
   is private today.
3. Decided 2 Dec: the Saturday slot is one real phone call to the owner's own phone (Twilio Media Streams into the
   relay). Spike 2 and the Gemini Enterprise text agent are roadmap. Before 18:00 on Friday the owner needs a Twilio
   account (the free trial first; upgrade, about USD 20 of own money, only if a test shows the trial blocks the audio
   stream), India on in its voice geo permissions, their own mobile verified, and the trial's free voice number. See "Phone call" in `docs/STACK.md`.
4. Done 2 Dec: the private repo `Nithish7680/kaasupesu-gemini`. Each later push still needs "push it".

## What the event page says (read 29 Nov 2026)

- Theme: "Four Problems. Gemini Enterprise at the Centre." The four problem statements: PS 01 Voice-Powered
  Enterprise Knowledge & Decision Agent; PS 02 Voice-Driven Agentic Workflow Automation; PS 03 Customer & Frontline
  Voice Agents; PS 04 Open Innovation: Real-World Voice AI with Google Gemini. The page truncates each statement.
- Two stages. Idea submission (pick one statement and say how you'd solve it) closes **3 Dec 2026, 11:59 pm IST**.
  If shortlisted: a working prototype and a 1 to 2 minute demo video, built "on Gemini Enterprise"; $100 in Google
  Cloud credits. Prototype evaluation 7 to 13 Dec; top teams 15 Dec; finale 18 to 19 Dec.
- Judging: use case and business impact 20%+, **Gemini Enterprise capability 25%+** ("depth and correctness of
  Gemini Enterprise usage"), product quality and execution 25%+, innovation and presentation 20%+, user-generated
  content 10%+ (posts about the build, tagging Google Cloud, YourStory and Hack2skill, #BuildwithGemini).
- Teams of 1 to 4. **Working professionals only; students are not eligible. India only.** Free.

## Open questions (check before building anything)

1. Eligibility under the Terms is not resolved. The details are in `docs/private/terms-notes.md` (not in
   git). If shortlisted: a 7 minute demo and 3 minutes of questions, and every member present at each checkpoint.
2. "Gemini Enterprise" is the product named in the judging, not only the Gemini API. What it means for a voice
   agent (its agent tools, Google Cloud services, or only the Gemini models) is not known. The code has no Gemini
   today: it reads with OpenAI, speaks with ElevenLabs and listens with Wispr.
3. Which problem statement KaasuPesu fits (resolved: PS 04 was chosen and shortlisted on 2 Dec). PS 04 (Open Innovation; its visible text names micro-enterprises) looks
   closest, PS 02 (its text mentions updating a ledger) second, PS 03 weaker. The page cuts every statement off at
   "Read more"; read the full text after logging in. A draft idea for PS 04 is in `docs/idea-submission.md`.
4. **The full PS 04 text (pasted by the owner, 29 Nov) does not match the design in the draft form answers and
   deck.** It asks for a real-time voice agent built on Gemini's native audio-to-audio (for example the Gemini Live
   API on Google Cloud), with natural turn-taking, mid-sentence interruptions, code-switched speech, noise
   resilience, "meaningful Gemini usage" beyond transcribing, at least one real backend action (a mock is fine) and
   visible latency. The loop to show is Voice, Understanding, Gemini Reasoning, Action Execution, Measurable Outcome.
   The submission must define the target user and setting, the operational friction, the action execution path, and
   commercial viability (ROI and unit economics). KaasuPesu today is a turn-based, tap-to-talk pipeline (speech to
   text, labelling, rules, text to speech) whose model never writes what is said. Resolved the same day: the owner
   asked for the submission to be updated, so version 2 of the form answers and the deck (`docs/idea-submission.md`,
   `deck/KaasuPesu-idea-deck-v2.pdf`) put the buyer call on Gemini Live with tool calls and the rules engine kept as
   tool-side checks. The Live agent itself is not built.

## Rules carried over from the original

- Simplicity first: no build step, no framework, no database. Three direct dependencies: `@google/genai` and `ws`
  (decision 0002), and `redis` (decision 0006; the reason is in the Decisions list). Add no other without a reason written here.
- Surgical changes; tests first with the red run shown; every claim gets a check, and the result goes in a
  verification log here. One change for each commit. A person reads every diff.
- `npm test` must pass (Node 24; `export PATH="$HOME/.local/node/bin:$PATH"` on this Mac). `npm start` serves
  http://localhost:8787. `npm run check:vault` checks the notes. `node scripts/ste-check.mjs <file>` checks the style.
- Notes follow the ASD-STE100 Issue 9 rules, self-checked. Never write "compliant" or "certified".

## Verification log

- 2026-12-13 (Redis merged and deployed, at the owner's "push it and deploy when the agent finishes"): we rebased the branch `redis` on `main`, and `main` is `76e23d6` on GitHub. Then `npm test` **430**, with 414 pass, 16 skip without `REDIS_TEST_URL` and 0 fail. `check:arch` 0 violations, `check:secrets` 0 findings, `check:vault` 6/6.
  Before the merge, the final code ran against the owner's Upstash database with a test prefix. A miss took 4.1 s, a hit in the process 35 ms, and a hit from Redis in a new process 0.8 s. The voice entry had a life of 1 day. We deleted the test keys.
  Revision `kaasupesu-00025-vw6` serves 100% of traffic. It has `PUBLIC_HOST` and `REDIS_URL`, and its log shows "Redis answered a PING in 52 ms" and no error. A public voice line took 3.8 s as a miss and 0.55 s as a hit. A real Gemini Live call through the public link passed 9 of 10. The one failure is the old hang-up assertion: the call now waits for the answer to the WhatsApp offer.
  The first deploy of the day (revision `kaasupesu-00024-dgb`) had a gap. The Mac slept between the two steps of the script, and revision `00023` had no `PUBLIC_HOST` for 2.5 hours. The log shows no request in that time. The script now sends `PUBLIC_HOST` with the deploy, and this deploy ran no second step.
  Local runs: `.env` now has `REDIS_PREFIX=kp-dev:`, so a local server never uses the production keys. The deploy script never reads that line.
  Open: the Redis URL is a plain Cloud Run variable, and Secret Manager is the safer way. Reset the Upstash password after the evaluation. Rollback: send all traffic to `kaasupesu-00024-dgb`, which has no Redis.

- 2026-12-13 (the language test, faster speech-to-text and the laptop frame, at the owner's "do all the indian language test", "Speeding SST TTS" and "laptop phone frame"): the test sent 15 synthetic lines to the public link: 13 languages, plus Tanglish and Hinglish. The lines are our own drafts, and no native speaker checked them.
  TTS gave valid audio for all 15, with a median of 3.6 s for about 10 s of speech. Eight requests at once took 4.7 s. One Tamil repeat took 97 s, because the SDK tries a call 5 times by default. The public speech-to-text route worked for 8 of 15, with a median of 10 s. The log showed Vertex deadline errors and unusable answers.
  Changes, tests first and red first: a Gemini call is now tried twice at most (`retryOptions` in `geminiSpeak`). Speech-to-text now uses `gemini-3.5-flash-lite`. Decision 0003 has the numbers and the Tanglish drift. The owner's device is now a laptop frame, and the buyer keeps a phone (`test/layout.test.js`). Then `npm test` **313/313**, `check:arch` 0 violations, `check:secrets` 0 findings, `check:vault` 6/6.
  Browser checks (headless Chromium): the frames at five window sizes had no sideways scroll and no console error. With the real Flash-Lite transcripts of the owner's clips, the owner flow reached the Hindi call and the Tamil call (7 of 7). `docker compose up` served the keyless page, and the Numbers tab passed 16 of 16.
  Redis (decision 0006) is on the branch `redis`. Two review agents found a crash on a reset during the WebSocket upgrade. The fix has a test that fails without it. This push does not include Redis, and we did not deploy it.
  Not checked: how any voice sounds, the native accuracy of any language, and a real microphone.

- 2026-12-13 (fixes after two reviews of the Redis branch): the files are in the checkout `buildwithgemini-redis`, not committed. Nothing ran against a real Upstash database.
  The fixes: (1) A reset while the upgrade handler waited for Redis ended the process. Node takes its own socket `error` listener away, and ws adds one only later. The handler now adds a listener first. (2) A limit that reaches its day cap refuses at once, with no command to Redis, until midnight in India. (3) A process budget of `REDIS_DAILY_COMMANDS` (15,000) commands a day, with one log line when it ends. (4) `take` asks both stores, so a put that timed out cannot give two redeems. (5) The speech cache writes only a sane WAV (over 4 KB, RIFF size equal to length minus 8, a data chunk that is not empty). The WAV is at most 1 MB and lives for 1 day. The key has a version. A budget of `REDIS_FILLS_PER_DAY` (150) limits the writes to Redis. (6) The server refuses a plain `redis://` URL unless its host is loopback or private. (7) The deploy script accepts spaces around `=`, drops a Windows line end, and refuses a `;` in the URL. The message does not show the URL. (8) The header comment of `state-fallback.js` now says that a cap can double in an outage. The slot test now proves that the call opened. (9) Decision 0006 has a "Known limits" section.
  Tests came first and failed first. The reset test failed: the server ended with ECONNRESET. `live-limits` failed 1 of 9, `state-fallback` 2 of 13, and `deploy-script` 2 of 8. The files `speech-cache.test.js` and `state-select.test.js` failed to load. The slot test had no red run, because it only makes an assertion stronger. Then all of them passed.
  Final run: `npm test` 421 tests, with 404 pass, 16 skip without `REDIS_TEST_URL` and 1 fail. With the Docker Redis, 420 pass and the same 1 fail. The fail is `an ElevenLabs key alone` in `test/server.test.js`. A process of the main tree held its fixed port 8794 (pid 68828, not started here). The 11 tests of that file pass on shifted ports. `check:arch` 24 files and 0 violations, `check:vault` 6/6, `check:secrets` 0, and 0 across the 44 changed and new files.
  Real Gemini, one call: the real WAV has a RIFF size equal to its length minus 8, and the chunks `fmt`, `data` and `C2PA` (a last chunk of 7,708 bytes). It passes the sane check, so the check does not turn the cache off.
  Changes to old tests: the fake Gemini of `test-support` now answers with a sane WAV, because the new rule refused its old answer. The outage test in `state-fallback.test.js` takes the busy check before the day cap, because a spent day now answers first. `speech-cache.test.js` uses a sane WAV and the 1 MB limit.
  Not checked: a real Upstash database, Cloud Run with Redis, and two instances at once.

- 2026-12-13 (optional Redis shared state and a Gemini TTS cache, on the branch `redis`. The owner's brief had two design updates for the free Upstash plan): the files exist in the checkout `buildwithgemini-redis`. No commit, no push and no deploy exist for this work. Nothing ran against a real Upstash database.
  Tests came first and failed first, by phase. R1 (port, memory adapter, limits and tickets): 4 test files failed to load. Then 5 server tests failed on the old sync calls. Then `npm test` **331/331**. R2 (speech cache): the new test file failed to load, and 1 of 2 server tests failed. Then **344/344**. R3 (Redis adapter, fallback, breaker, selection): 4 test files failed to load, and the no-slot test failed. Then **392/392** with 15 skipped. The deploy-script tests were red too (4 of 6). The start-up test passed at its first run, with no red run. After a review, a slot leak showed red (a refused handshake kept its slot) and was fixed: the slot now goes back when the socket closes. A guard test now makes sure that each test that starts `server.js` sets `REDIS_URL`, so `npm test` never reaches a Redis from the owner's `.env`.
  Final run: `npm test` **404**, with 387 pass, 16 skip without `REDIS_TEST_URL`, and 1 fail. The fail is `past the daily cap` in `test/server.test.js`: another process held the fixed port 8788 (a `node server.js` of the main tree, not started here). The same test passes on a free port. With `REDIS_TEST_URL` set to the Docker Redis: 403 pass and the same 1 fail. `check:arch` 24 files and 0 violations. `check:vault` 6/6. `check:secrets` 0 findings. That scan reads tracked files only, so a second scan of the 34 changed and new files also found 0.
  Real Redis (`redis:7-alpine` in Docker): the shared contract passes. 50 concurrent increments give exactly the cap. Two clients cannot both take one ticket. A crashed slot expires. A 300 KB block with every byte value comes back whole. A day key has the day in India in its name and a 36 hour life. A 1.2 MB entry fits when the limit allows it.
  Failure injection through the server: with Redis stopped, 10 of 10 tickets still answered in 1 to 4 ms. With Redis paused, the first request waited 805 ms for the timeout. The next ones took 1 to 2 ms. After each 5 second window, one request paid 805 ms again. After the container started again, the server logged "Redis recovered" and used Redis again.
  Real Gemini through a local server (3 calls: the start-up warm-up and 2 lines): a miss took 1,791 ms. The identical request took 6 ms and spent no cap. Two requests at once for one line made one Gemini call and one cap slot. A third line got 429 at the cap of 2. Redis held both WAV entries (153,680 and 121,040 bytes, 7 day life).
  Commands: a speech hit in the process costs 0. A miss costs 3 round trips (6 commands on the server). One live call costs 6 round trips (13 commands). An idle server costs 0.
  Not checked: a real Upstash database (the TLS handshake, its quota error and its latency), Cloud Run with Redis, two instances at once, the Docker image build, and a real browser. The deploy script ran only against a fake `gcloud`.

- 2026-12-13 (Gemini TTS speaks every line, at the owner's "that we have to replace as gemini tts"): ElevenLabs or the browser's voice spoke the buyer's lines. The live link has no ElevenLabs key, so it used the browser's voice. Now Gemini TTS speaks every line. The owner's phone keeps the voice Kore. The buyer's phone has the voice Charon, so the two phones do not sound alike. ElevenLabs is only a fallback after Gemini, and the browser's voice speaks last. The Cloud Run cap `GEMINI_TTS_PER_DAY` goes from 300 to 1000 in `scripts/deploy-cloud-run.sh`, because the buyer's lines count too. It is deployed. Revisions `kaasupesu-00021-h54` and `kaasupesu-00022-vft` serve 100% of traffic, and the second sets `PUBLIC_HOST`. `GEMINI_TTS_PER_DAY` is 1000 there.
  Tests came first and failed first. They cover the role in the Gemini request and the refusal of a bad role in the server. They also cover the new module `src/adapters/browser/voices.js`, which holds the voice choice. Then `npm test` **306/306** and `check:arch` 18 files and 0 violations. `public/app.js` shrank to 849 lines, because the voice choice moved out.
  Browser check (headless Chromium, the Gemini route stubbed): in the scripted call, the page asked Gemini for 3 owner lines and 6 buyer lines. A Hindi buyer line was one of them. It sent no ElevenLabs request and logged no console error. Real Gemini, six lines through a local server: the owner voice spoke Tamil and English, and the buyer voice spoke Hindi, Tamil and English. Each answer was a valid WAV file in 1.1 to 2.2 s.
  On the public link after the deploy: `/api/config` says `live` and `geminiTts` are true. The font files, `voices.js` and `numbers.js` answer 200, and the Bricolage file answers 404. A real Gemini TTS request for the buyer's phone returned audio, and a bad role got a 400. The service log held no error.
  The repo's `scripts/browser-check.mjs demo` (real Gemini Live, a fake microphone) passed 9 of 10 checks. The promise was recorded for 30 November. Its one failure is an old assertion. It expects a hang-up right after the promise, but since 6 Dec the call waits for the answer to the WhatsApp offer. The clip holds no answer, so the call ended on the idle timer.
  Not checked: how the voices sound (nobody listened, above all to the Tamil), a call with the WhatsApp answer through the public link, and Vercel, which does not serve `/api/gemini-tts`.

- 2026-12-13 (the owner's list: the font, and the ROI meter on a new Numbers tab): the font change and the Numbers tab are in two commits on `main`. The owner said "push it", and the push followed. They went live in the Gemini TTS deploy of the same day (revision `kaasupesu-00021-h54`). Revision `kaasupesu-00020-fxl` stays as the rollback point.
  Tests came first and failed first. The font test failed on the old font. The ROI tests failed on a missing export. The view tests failed on a missing module. The crawl test failed with a 404 for `numbers.js`. Then `npm test` **301/301**, `check:arch` 17 files and 0 violations, `check:secrets` 0 findings, `check:vault` 6/6.
  Real browser (headless Chromium, no keys, a local port): both font files answer 200, the page has no console error, and the rupee sign uses Plus Jakarta Sans. The Numbers tab passed 16 of 16 checks. It is empty before a call. After the scripted Hindi call it shows ₹40,000 promised, ₹0 paid and 24 days saved. The interest is ₹316 at 12% and ₹329 at 12.5%. The rate box keeps its cursor and its text when the owner changes tab.
  An independent review (the `ecc:code-reviewer` agent) found no critical or high defect. It found that the rate box lost focus when a live call updated the page. It also found a wrong prompt for a rate outside 0 to 100, and a rate shown as "5.%". Each fix has a test first, or a browser step first, and then the code.
  Not done: the invoice number and the bill page, the complaint draft, the pay-on-recovery fee, the slide, and the agent that switches the tab. The list names a ₹499 fee, a TReDS figure and a complaint draft. None of them exists in this folder, so the owner must say where they are.

- 2026-12-12 (the Hack2skill email that opens a resubmit window): the email says the owner can update and resubmit
  until Sunday 13 Dec. It gives no hour. The update is optional, and the first submission stays valid. This entry
  records a read-only check, and no file of code changed.
  Passed: the GitHub repository is public, and a signed-out request gets 200 for the page and the raw README. `main` is
  `b2652c0` and equals `origin/main`. The demo video answers the oEmbed request, so it is public. The Cloud Run link
  answers 200, and `/api/config` says `live` is true. The served `index.html` and `app.js` match the local files.
  Revision `kaasupesu-00020-fxl` is from 6 Dec 20:24 IST, one minute after the last code commit `5270390`.
  Also: `npm test` **281/281**, `check:vault` 0 failures, `check:secrets` 0 findings, `check:arch` 16 files and 0
  violations. The Cloud Run log for 7 days shows two 502 on 6 Dec before the last revision. It shows no 429 and no
  error after 22:52 IST on 6 Dec.
  Found: the public README says 232 tests and `gemini-3.8-flash` for the note. The code has 281 tests and
  `gemini-3.5-flash-lite`. The local files hold the fix, and nobody committed it.
  Not done: no commit, no push, no deploy, and no call through the public link. Open: the eligibility points in
  `docs/private/terms-notes.md` have no answer. The form fields and the uploaded deck are not visible from here. The
  credit that remains is unread.

- 2026-12-08 (the prototype submission, recorded late, and the vault in STE form): the owner said on 6 Dec at 22:49
  that the prototype form is submitted. GitHub's `main` is `b2652c0`, pushed on 6 Dec at 21:41 (the git reflog). The
  session record of 6 Dec says that the repository is public. On 8 Dec: `npm test` **281/281** and
  `npm run check:vault` **6/6**. The README, the three legacy notes, the index and the four daily notes have 0 errors
  in `scripts/ste-check.mjs` (self-checked, and some warnings stay). The README now says 281 tests and names
  `gemini-3.5-flash-lite` for the owner's note, as `src/ai.js` does. **Not done:** this file has 248 STE errors. No
  commit and no push exist for the work of 8 Dec. The checker does not fail on `may` or `should`, because
  `unapprovedWords` returns no severity.
- 2026-12-06 (the demo video, and the street sound too loud): the owner's 3:00 recording was cut to 1:51
  (`~/Movies/KaasuPesu-demo.mp4`, not in git): the waits removed, the Ramesh and Priya calls kept with the owner's voice, and
  four ElevenLabs narration lines (Darshan, eleven_v4, audio tags) placed only in the gaps (checked against the speech
  map: no overlap), -16.4 LUFS. The street sound was taken out of the recording by subtracting the known loop, aligned per
  call by cross-correlation, plus a gentle gate: pauses in the calls went from -34.2/-37.5 dB to -54.4/-60.1 dB with the
  voices unchanged (the ElevenLabs key has no audio-isolation or speech-to-text permission). The app's ambience gain went
  from 0.9 to 0.3. Tests first and red, then `npm test` 281/281.

- 2026-12-06 (the first message was slow; the owner's "go ahead with 1, 2 and 3"): Cloud Run logs showed the first note
  of a session waiting 17.9 and 18.4 s, then DEADLINE_EXCEEDED and a fall back to the rules. Now each Gemini client is
  warmed at start (local: ready in 2.4 to 2.7 s), note reading has a 10 s limit, Cloud Run keeps one instance (min 1),
  and note reading moved to `gemini-3.5-flash-lite`: on the owner's two notes, 6 of 6 right in 1.0 to 1.5 s, against
  1.8 to 3.6 s for 3.8 Flash, which also hit DEADLINE_EXCEEDED at 7.7 s after a warm-up. Tests first and red, then
  `npm test` 281/281, arch 0, secrets 0.

- 2026-12-06 (the owner's Hindi call: "मैं कल तारीख तक ले सकते हैं" got "not recorded (unclear)", and Gemini answered
  "Can you speak in English?" with "I can only speak in Hindi"): the rules read "kal … tak" with words between ("kal
  tareekh tak", "kal ki tareekh tak") as tomorrow; the call instruction now starts in the buyer's language and switches
  when the buyer asks or keeps answering in another one, and Google's "RESPOND UNMISTAKABLY IN …" line is gone. Tests first
  and red (3), then `npm test` 280/280, arch 0, secrets 0. Real Gemini, Ramesh in Hindi: asked for English, Gemini
  answered in English and recorded 30 November; "मैं कल तक दे सकता हूँ" recorded 21 November at the first call; both
  then sent the WhatsApp bill and hung up by themselves.

- 2026-12-06 (the owner's Tamil call looped: "டிசம்பர் எட்டு தான்" got "not recorded (unclear)" six times, and Gemini
  called record_promise five times with no new words): the rules now read a number word after a month ("டிசம்பர் எட்டு",
  "नवंबर तीस"), Tamil "நாளான்னைக்கு" (day after tomorrow) and "இன்னைக்கு"/"inniki" (today), and Hindi "kal" with a future
  verb ("kal de dunga"; "kal hi kar diya" is still paid). Gemini is told the demo's today (Friday, 20 November 2026; it had
  said 8 December for "day after tomorrow") and to call record_promise once per answer; a call with no new words is told
  to wait. Tests first and red (3), then `npm test` 278/278, arch 0, secrets 0. Real Gemini, Priya in Tamil: "டிசம்பர் எட்டு
  தான்" recorded 8 December and "நாளான்னைக்கு…" 22 November, each at the first record_promise, then the WhatsApp bill
  and the hang-up.

- 2026-12-06 (the call's background is a street market, the owner's file): "Indian street market - crowd voices &
  traffic" (Charlie Atanasyan, from the owner's Downloads) became `public/sounds/street-market-ambience.mp3` (mono, 48 kbps,
  -30 LUFS, 1.5 s fades, 590 KB), served by `server.js` and looped by the live client from a random point, in place of
  the brown noise. Tests first and red (2), then `npm test` 275/275, arch 0, secrets 0. One real Gemini call: the sound
  loaded (200, audio/mpeg) and the WhatsApp path passed 8/8. The licence of the recording is the owner's to confirm.

- 2026-12-06 (a more human Gemini Live voice and a live-call ambience; the owner chose sample 10 by ear): ten real
  openings recorded in Tamil and Hindi (`docs/private/voice-samples/`, not in git). Google's docs (read today) list
  `gemini-3.8-live` as the current recommended GA Live model with native audio; `gemini-live-2.5-flash-native-audio` retires
  13 Dec 2026 and is not open to this project in global; affective dialog was refused in asia-south1 and us-central1 ("not
  yet supported"). The call now sets the language code (hi-IN, ta-IN, en-IN), asks for a local accent and a warm phone
  manner, and has Gemini say the opening in its own words with every fact kept; the page plays a quiet brown-noise phone
  line under the voice. Tests first and red (2), then `npm test` 275/275, arch 0, secrets 0. Real Gemini: the Hindi
  WhatsApp call 8/8 and the Tamil refusal call 6/6, each hung up by itself. Not checked by ear: the ambience level.

- 2026-12-06 (the call did not always hang up by itself; the owner's "fix the hang-up issue, call termination is not
  happening"): on the public link one WhatsApp call in three ended by the 20 s idle timer, because the page closed the call
  only when the goodbye's transcript arrived before the turn ended, and any cut-in cancelled it. Now the server decides:
  after the final answer (the WhatsApp answer, or a firm outcome), the first Gemini turn with audio sends one `close` event,
  and the page hangs up once that audio has played. Tests first and red (4), then `npm test` 273/273, arch 0. Real Gemini,
  local code: two WhatsApp calls and one Tamil refusal call, each hung up by itself.

- 2026-12-06 (fix 2, every buyer answer gets an intent; the owner's "go ahead with fix 2", built by the ecc:tdd-guide
  agent test-first and reviewed by the ecc:code-reviewer agent): a third Live tool, `record_outcome` (paid, refused, dispute,
  call_later, wrong_person, vague), stored with the buyer's own transcribed words; the intent "refused" end to end (summary,
  voice note, next step, Bills "Refused"); the last firm answer wins, vague never overrides. From the review: the loudness
  meter resumes its context and never refuses a recording it cannot measure (Safari), `/api/stt` takes recording formats
  only, and a promise after a firm answer still waits for the WhatsApp answer (tests first). `npm test` 269/269, arch 0,
  secrets 0, keyless browser check 4/4. One real Gemini Live call in Tamil to Priya, the buyer saying "அதெல்லாம் கட்ட
  முடியாதுங்க": 6/6 (record_outcome refused, Gemini's goodbye and hang-up, no promise or bill, summary and Bills Refused).

- 2026-12-06 (fix 1, Gemini reads the owner's note; the owner's "yes go ahead with fix 1"): the owner's rehearsal
  ("nithish call பண்ணனும் … number … டிசம்பர் 7 குள்ள 15 லாக்", "Nithish from Santhanayagi Rice Mill") got "Yaarukku call
  pannanum?" three times. Tests first and red each time (including Gemini refusing an empty string in a schema enum, 400,
  found by the live run); then `npm test` 244/244, arch 0, secrets 0. Real Gemini through `/api/extract` and `ownerStep`,
  with a made-up phone number: the Tamil note, name-first, the English line and the scripted note all reach the call
  (the pay-by date is never the bill date; 2.4 to 8.4 s a note). Not checked: the Cloud Run deploy of these commits.

- 2026-12-06 (the WhatsApp bill on live calls, the owner's "yes wire it in now"; Gemini listening; the "tamila" fix):
  the owner's rehearsals showed hold-to-talk taking nothing, "tamila call pannu" calling in Hindi, and no WhatsApp
  offer on any live call. Tests first and red each time; then `npm test` 238/238, arch 0, secrets 0, keyless browser
  check 4/4. Gemini listening (gemini-3.8-flash, global, thinking off), headless Chrome with a fake mic and real
  Gemini: 7/7 (a silent hold sends nothing; the note, "forty thousand", "Tamil-la call pannu" and "Aamaa" reach the
  Tamil call; 2.3 to 7.5 s a recording). Live WhatsApp, one real Gemini Live call through the page: 8/8 (promise
  recorded; Gemini asked the offer line before hanging up; "हाँ, भेज दो" gave send_whatsapp_bill sent; the
  notification and the bill showed; Gemini said the sent line and hung up; the summary says WhatsApp-la anuppitten).
  Not checked: a real microphone with Gemini listening, and the Cloud Run deploy of these commits.

- 2026-12-06 (README and `llms.txt` rewritten for the Gemini Live build, at the owner's "Yes, rewrite them" after a
  readiness review): the old text said calls were simulated, never named Gemini Live, linked a 2:39 demo video of the
  Wispr entry, and `llms.txt` said "Node with no dependencies". The new README leads with the loop (voice,
  understanding, Gemini reasoning, action, measured outcome), how Gemini Live and Gemini TTS are used, why the code
  decides (the promise gate, the legal line, the spend caps), the measured results, three ways to try it, every
  environment variable, the checks, and a "Not built, or not proven" list. Every figure was read from the repo, not
  recalled: `node scripts/live-eval.mjs --report` (39 calls, 39/39 right, 6/6 promises, 0/0/0 false promises, median
  1,151 ms, USD 0.3141), `.env.example`, `server.js` (routes, caps), `npm test` **232/232**. Checks after the change:
  `check:vault` 6/6, `check:secrets` 0 findings, `check:arch` 0 violations, every relative link in both files exists,
  no key-shaped string in either file. The same review, on a clean `git archive HEAD` copy with no `.env`: `npm ci
  --omit=dev` ok, the page 200, `/api/config` all false, `/.env` and `/server.js` 404, the log "live calls: off"; the
  upload list of the deploy script holds 23 files including `gemini-tts.js`; a scan of the 31 unpushed commits found no
  key-shaped string. **Not done, and the README says so where it matters:** the demo video link was removed, not
  replaced (the owner records a new 1 to 2 minute video); the public Cloud Run link is named in the README but the
  service still runs the image of `b3321e0`, without the last three commits, and no call was placed through it on
  6 Dec; the README's "Not built" list names the missing telephony, the synthetic-voice limit and the Gemini
  Enterprise app gap. Not committed, not pushed.

- 2026-12-06 (Gemini TTS for the owner's replies, at the owner's "we want to use Gemini TTS for to reply to owner as well
  as text as usual"): read in Google's page "Generate speech with Gemini TTS": `gemini-3.8-flash-tts` and
  `gemini-3.8-flash-lite-tts` (the second is the one it recommends for voice-agent replies), locations `global`, `us` and
  `eu` only, a normal request returns a complete WAV (24 kHz, 16-bit, mono), the voice goes in `speechConfig.voiceConfig.voice`
  and the tone in `speechMetadata.style`. A spike on the owner's project, real Gemini (SDK 3.6.1, global): a Tamil line with
  a style took 5.7 s (the first call, so it includes sign-in), an English line 1.8 s; both came back `audio/wav` with a RIFF
  header at 24 kHz. Tests first and red (7 failed), then `npm test` **232/232**, arch-scan 16 files 0 violations, secret scan
  0 findings. A scratch browser check, kept outside the repo: **16/16**. Stubbed Gemini: the owner's lines ask Gemini with
  their tone, the WAV plays, the buyer call's Hindi lines do not ask. Gemini refused (502): the text still shows, no WAV
  plays, zero console errors. Switch off: no label, no request. Real Gemini through the page: 2 owner lines came back as
  363 KB and 259 KB WAV files and played, zero console errors. Also fixed a missing space in the header label
  ("listening ·browser voice") from the Scribe change. About 450 audio tokens were spent in all (4 lines). **Not checked:**
  how the Tamil voice sounds (nobody listened; the spike's Tamil line is in the session scratchpad), what a line costs
  in Billing, Flash-Lite against the more expressive Flash TTS for Tamil, a real tap on a phone, and the Cloud Run
  service, which runs the old image; its deploy script is unchanged, because `GEMINI_TTS=1` there would spend the public
  service's credit and that is the owner's call. Not committed.

- 2026-12-06 (ElevenLabs Scribe for listening, at the owner's "use elevan labs as stt"): API read in ElevenLabs'
  docs through Context7 (`POST /v1/speech-to-text`, multipart `file` and `model_id`, `scribe_v3` the current model,
  `numbers_format` only on `scribe_v3`, single-channel answer with `text` and `language_code` at the top). Tests first and
  red (`ai.test.js` could not load the new exports; 4 server tests failed on `stt` in the config and on `/api/stt`), then
  `npm test` **226/226**, arch-scan 15 files 0 violations, secret scan 0 findings, keyless browser check **4/4**.
  A scratch check in headless Chromium (placeholder keys, a fake microphone, `/api/stt` stubbed in the browser, kept
  outside the repo): **10/10**; a 28 KB `audio/webm;codecs=opus` recording is posted to `/api/stt` and the transcript lands
  in the owner chat with the "voice" tag. It also found a real bug in the first version: a microphone permission nobody
  answers left the button on "Listening…" for good; red first, then fixed (a release waits at most 3 s, and a permission
  that arrives late lets go of the stream). `public/app.js` is now 823 lines (cap 855). **Not checked:** a real call to
  ElevenLabs (there is no key here), so the request shape, `numbers_format` and the accuracy on Tamil, Hindi and Tanglish
  are untested; a real microphone; Safari, where `MediaRecorder` gives `audio/mp4`; the Cloud Run service, which has no
  ElevenLabs key and so keeps the browser's recognition; and Vercel, which does not serve `/api/stt`. Not committed.

- 2026-12-06 (Wispr Flow removed, at the owner's "remove the wispr flow from the build"): tests changed first and
  red (5 failed: `/api/stt` answered 503, not 404, and `/api/config` still carried `stt`), then `npm test` **223/223**
  (the Wispr and WAV tests went with their code). arch-scan 15 files, 0 violations; secret scan 0 findings;
  `git grep -i wispr` finds nothing outside `docs/` and `CLAUDE.md`. Keyless browser check in headless Chromium: **4/4**,
  zero console errors. `public/app.js` is now 770 lines; its ratchet stays 855, because the architecture test pins it.
  Not checked: a live call (no live code changed), the keyed path with real keys (`npm run smoke`), and the Cloud Run
  service, which runs the old image (with the Wispr labels) until it is deployed again.

- 2026-12-03 (deployed to Cloud Run, at the owner's "go ahead with the deploy"): live at
  https://kaasupesu-jqslytrbgq-el.a.run.app (also https://kaasupesu-231316941695.asia-south1.run.app), from `b3321e0`
  by `scripts/deploy-cloud-run.sh`. The first run stopped at the build: on this new project the default compute account
  (the build account) had no roles, so it got `roles/run.builder` and `roles/serviceusage.serviceUsageConsumer`, and the
  second run deployed. The service runs as `kaasupesu-live` (only `roles/aiplatform.user`), one instance, request
  timeout 600 s, caps 2 at once, 30 a day, 180 s a call, `PUBLIC_HOST` set to both names; public access was allowed (no
  organization rule blocked it). Checks: both names answer 200 with `/api/config` live true, `/.env` and `/server.js`
  404, the security headers set. A headless Chromium call through the public URL, demo path, real Gemini: **10/10**
  (the opening with its gloss, the Hindi promise, `record_promise → recorded (30 November)`, the call hung up by
  itself, Promise at, Bills Promised, zero console errors), so the service-account sign-in, `wss` under
  `connect-src 'self'` and the audio worklet over HTTPS work. No errors in the service log. Not checked yet: a person's
  real call through the URL in Chrome.

- 2026-12-03 (deploy prep for Cloud Run, nothing deployed): `PUBLIC_HOST` (the service's own names, no port) is
  answered besides localhost, and any other host gets 403. The spend caps apply to everyone together, since behind
  Cloud Run every caller has Google's address: `LIVE_MAX_CALLS` (2 at once), `LIVE_CALLS_PER_DAY` (50; the day turns at
  midnight IST) and `LIVE_CALL_MAX_S` (300). A valid ticket past a cap gets 429 and the page runs the simulated call.
  Tests first (4 failed), then `npm test` **227/227**, arch-scan 0 violations, secret scan 0. The image is now Node 24
  with `npm ci --omit=dev --ignore-scripts` (a live container needs `ws` and the SDK); `npm ci --dry-run` accepts the
  lockfile. `.gcloudignore` names the upload one file at a time: `gcloud meta list-files-for-upload` lists 23 files
  (Dockerfile, package files, server.js, public/, src/), with no `.env`, docs, eval or spikes. `scripts/deploy-cloud-run.sh`
  (syntax checked, not run) enables the APIs, creates `kaasupesu-live` with only the Vertex AI user role, shows the
  upload and asks first, deploys one instance (caps 2 at once, 30 a day, 3-minute calls, 10-minute request timeout) and
  sets `PUBLIC_HOST` to both service names. Then the judges' path on a clean copy of `34fcbca` (git archive, no `.env`):
  `docker compose up -d --build` builds on Node 24.23 with the packages installed and no `.env` in the image; 200 at
  `localhost:8787` and with `Host: 192.168.1.20:8787`; `/api/config` all false; a ticket answers 503 (live off); the
  log says "live calls: off". The same image with `LIVE_CALLS=1` boots to "live calls: Gemini Live", as Cloud Run will
  run it. Not checked: the deploy itself (it needs the owner's OK).

- 2026-12-03 (the live evaluation, real Gemini, synthetic voices): `node scripts/live-eval.mjs`, 39 calls through
  server.js, results in `eval/live-eval.jsonl`. Per language (Hindi to Ramesh, Tamil to Priya, English to John): the
  six sample replies, a negated date, a hedged date and the promise with background noise, then each trap twice more.
  Live right **39/39**; promises recorded **6/6** (3 noisy); false promises **0** typed, **0** on Gemini's transcripts,
  **0** live. Gemini called `record_promise` for **every** hedged date (9 of 9: "shayad 30 tak", "ஒருவேளை…",
  "Maybe by the 30th") and the gate refused all 9; it never called the tool for a negated date or a non-promise reply.
  Reply gap from the end of speech: median 1.15 s (0.83 to 1.58). Gemini audio: USD 0.314 at list price, about USD
  0.008 a call (Hindi 0.006, Tamil 0.008, English 0.010; the openings differ). A smoke of one promise per language
  passed first (3/3), and browser calls passed for Priya in Tamil (13/13) and John in English (the MSME line played;
  12/13, the miss is the check: English lines have no separate gloss). Found: in 2 of 3 runs Gemini wrote the Tamil
  "thirtieth" as a word (முப்பதாம்), which the rules could not read; harmless here (a trap), fixed next. These are
  macOS voices on clean audio: Done-means row 2 still needs the owner's real voice. Only promises are measured.

- 2026-12-03 (billing, read by the owner in the console): 1 to 3 Dec, cost ₹2.44, savings ₹2.44, total ₹0.00; the
  largest charge is Gemini 3.8 Live on the project KaasuPesu Gemini. That is about USD 0.026, in line with the calls so
  far (Spike 1, the Node check, four browser calls), though billing data can lag, so the last calls may not be in yet.
  Not shown: which credit gave the savings. The billing account's verification is under review with Google.

- 2026-12-02 (live call in the browser, real Gemini): with LIVE_CALLS=1 the buyer's phone calls on Gemini Live.
  New: `src/application/live-turns.js` (socket events to the call's turns; 16 tests, red first, the main one on Spike 1
  run 1 replayed through the relay); `src/adapters/browser/live-client.js` (mic, then ticket, then socket; 16 kHz PCM16
  frames up from `capture-worklet.js`; the 24 kHz voice plays at once and is dropped on "interrupted"; exactly one
  'ended'); the hook in `public/app.js` (a failure before Gemini answers falls back to the simulated call; after a
  promise the call hangs up once the confirmation has played). The layout fit and the Theme menu moved to
  `src/adapters/browser/screen.js`; app.js is 855 lines and the ratchet went from 867 to 855. Checks: `npm test`
  **208/208**; arch-scan 15 files, 0 violations; headless Chromium, no keys: **10/10** (theme, fit, the scripted call,
  zero console errors). Headless Chromium with a fake mic against real Gemini (asia-south1), on the demo path (note,
  read-back, "Aamaa"): **13/13**: the opening with its gloss, "30 तारीख तक कर देंगे।", "record_promise → recorded
  (30 November)", Gemini's Hindi confirmation, the call hung up by itself, "Promise at 0:xx" in Owner chat, Bills shows
  Promised, reply gap 1.6 s (an upper bound; the clip ends with 1.2 s of silence), zero console errors, so
  `connect-src 'self'` allows the ws socket. Barge-in pass (the clip starts 1.5 s into the opening): **6/6**,
  "interrupted" arrived and the promise was still recorded. Found: Gemini sends one usage report per turn, so the page
  adds them up. Measured on a third call (13/13 again): turn 1 had 9.96 s of audio and 255 output tokens (25.6 a
  second), turn 2 had 3.94 s and 105 (26.6 a second), and the 600 audio input tokens of turn 2 include the context so
  far, which each turn bills again. That call cost USD 0.0061 of audio at list price; the "last usage message USD
  0.0031" below covers one turn only. The keyless scripted demo, extended to the WhatsApp bill, "Promise at" and Bills
  Promised, passes 12/12.
  Not checked: echo through laptop speakers (one real run by the owner before the video), a real microphone, Safari
  and Firefox (the 16 kHz AudioContext is a Chrome path). No independent review ran. Not pushed.

- 2026-12-02 (live call through our server, real Gemini): `node scripts/live-check.mjs` starts server.js with
  LIVE_CALLS=1, gets a ticket for Ramesh (hi), opens /live as the page does, waits for the opening, then plays the
  Spike 1 Hindi promise clip. **PASS:** 88 audio chunks of the opening; heard "30 तारीख तक कर देंगे।"; the gate recorded
  2026-11-30 on the buyer's own words; Gemini then said "ठीक है, हमने 30 November को नोट कर लिया है। धन्यवाद!"; first
  reply audio 665 ms after the clip's 1.2 s silence pad; last usage message USD 0.0031. The first run found a real bug:
  the SDK rewrites the tool declarations in place, and the frozen core data threw ("Cannot assign to read only
  property 'parameters'"); the adapter now hands the SDK a structuredClone (a fake-SDK test, red first). Build steps
  1 to 4, each red first: the gate reads Devanagari and Tamil (5 tests), the live-call core (8), the relay (9), the
  server wiring (5), the adapter (1); `npm test` **192/192**. Not done yet: the browser client and the app hook. No
  reviewer has looked at this code: the session cost hook stops subagents.
- 2026-12-02 (the two guards): `scripts/arch-scan.mjs` with `test/architecture.test.js` (18 tests), and
  `test/static-serving.test.js` (5 tests); `npm run check:arch` added. Red first: the architecture tests ran against
  an empty skeleton (17 of 18 failed on rule assertions); the static guard failed with `/src/audio.js` removed from
  `STATIC` (`/src/audio.js -> 404`), and server.js was restored exactly (`git diff --exit-code`). The architecture
  tests also caught a scanner bug (the name in `import WebSocket from 'ws'` counted as the browser global); fixed.
  Mutation check: a forbidden import in a copy of `src/lines.js` gives a layer and a cycle violation. Real repo:
  7 files, 0 violations. `npm test` **167/167**, `check:vault` 6/6. **Not done:** the planned `tdd-guide` agents and
  the reviewers did not run. Both agents stopped at the session cost hook before writing anything, so the guards were
  written in the main session and have had no independent review yet. The file moves are a work order:
  `docs/work-orders/2026-12-02-move-src-into-layers.md`.
- 2026-12-02 (Spike 1 on Google, 3 runs): with Vertex AI enabled on `kaasupesu-gemini` and the application-default
  login on the project's account, `node spike1.mjs agent-platform` in `asia-south1` passed all four measured checks
  three runs in a row (exit 0 each). The model called `record_promise` with `BLOCKING`, sent 0 audio chunks until our
  tool response, then confirmed in Hindi; `serverContent.interrupted` arrived on the cut-in; `voiceActivity` messages
  arrive on this path (no `toolCallCancellation`: nothing was cancelled). Input transcripts were exact; the script was
  Devanagari in runs 1 and 2 and Roman Hindi in run 3, so the gate must read both. **Caveats:** the latency figure
  (20 to 105 ms) is measured from the end of the 1.2 s silence pad, not from the end of speech, so only an upper bound
  of about 1.3 s is known. Each session sent one `usageMetadata` (audio in 92, out 30 to 34, total 560 to 629 tokens)
  that covers only part of the call, so cost per call comes from the Billing cost table (check 3 Dec, with the credit
  coverage). The three recordings (audio bytes replaced by length markers) are in `spikes/spike1/recorded/`.
- 2026-12-02 (coupon): `Billing > Credits` lists the hackathon credit at ₹9,244.13 (100% remaining), one-time, from
  1 Dec 2026 to 1 Jan 2027, at list prices. Its usage scope reads "Certain usage; see the terms of the promotion for
  details", so the console does not say whether the Agent Platform Live API is covered. The credit ID is not
  recorded anywhere in this repo.
- 2026-12-02 (first push): at the owner's "push it", the private repo `Nithish7680/kaasupesu-gemini` was made and
  `main` pushed. GitHub shows PRIVATE with default branch `main`, and the remote `main` equals the local `9129658`.
  Before the push: `npm test` **144/144**, `npm run check:vault` **6/6**, STACK.md 0 STE errors; no key-shaped string
  in tracked files; `docs/private/`, `deck/`, `.env` and the spike clips and output are not tracked; the word
  "employer" appears nowhere in the history.
- 2026-12-02 (Spike 1 script, tested offline): `spikes/spike1/` holds `spike1.mjs` (115 lines), `make-clips.sh` and
  `fake-live-server.mjs`. Its own `package.json` pins `@google/genai` 3.6.1 and `ws` 8.23.1 exactly, so the root stays
  install-free. The calls match the SDK's type definitions (`Behavior.BLOCKING`, `sendRealtimeInput`,
  `sendToolResponse`, and the `interrupted`, `toolCallCancellation`, `voiceActivity` and `usageMetadata` fields). With
  no credentials it stops with a clear message and exit 2. Against the fake Live server, which tests the script and not
  Google, all four measurable checks pass (exit 0; first reply 362 ms after the cut-in clip). **Not run against
  Google:** that needs `GOOGLE_CLOUD_PROJECT` and `gcloud auth application-default login`, which only the owner can do.
- 2026-12-02 (stack, decision 0002, git): `docs/STACK.md` and `docs/decisions/0002-gemini-live-stack.md` pass the STE
  check with 0 errors and 0 warnings (STACK.md: 315 sentences). The checker took one new test, written first and red,
  for the month "May" read as the modal verb "may"; then green. `npm test` **144/144**; `npm run check:vault` **6/6**.
  Private text moved to `docs/private/` (ignored by git) before the first commit. A scan of the files to be committed
  finds no key-shaped string (only the `xi-api-key` header name and a `sk-test` test value) and no `.env`. Packages,
  read on the npm registry: `@google/genai` 3.6.1 (the `latest` tag, published 18 Nov 2026; needs Node 22 or later;
  depends on `ws` and `google-auth-library`) and `ws` 8.23.1 (published 27 Nov). Not checked yet: a Live session, the
  coupon scope, Spike 2, any push.

- 2026-11-29 (later): version 2 of the form answers and the deck, rewritten for the full PS 04 text. The owner had
  already submitted version 1 and said they will upload again (the form has an option). The buyer call is now on Gemini
  Live (`gemini-3.8-live`) with five tools and the rules engine as tool-side checks; the Live agent is not built. Read in
  Google's pages today: the Live API has barge-in, function calling, 16 kHz in and 24 kHz out, partner integrations
  (Twilio, LiveKit, Daily, Voximplant), 99 languages including Hindi and Tamil, and audio sessions of up to 15 minutes;
  Gemini 3.8 Live audio costs $3.00 in and $12.00 out per 1M tokens. Unit economics, from sourced prices and stated
  assumptions: about ₹11 per chased bill, about ₹550 saved, about 50 times. `deck/KaasuPesu-idea-deck-v2.pdf`: 12 pages,
  16:9, 1.44 MB; the render checks pass; pypdf finds all 23 required headings and figures, and the draft note is gone.
  The old DRAFT PDF was deleted. Not checked: Tanglish and Hinglish quality and noise on Gemini Live, how silence is
  billed, real telephony, whether an ADK agent registered in Gemini Enterprise is what the hackathon means, and the team
  name and leader on slide 1.
- 2026-11-29: the idea deck, rebuilt from the official template's 12 slides in HTML: `deck/deck.html`, printed by
  `deck/render.mjs` (headless Chromium) to `deck/KaasuPesu-idea-deck-DRAFT.pdf`. It uses the template's own
  background images, recompressed, and Google Sans from Google Fonts, because the template's embedded fonts are
  MTX-compressed and could not be converted. Result: 12 pages, 16:9, 1.45 MB; the render checks pass (12 slides, font
  loaded, no overflow, under 5 MB); pypdf finds text on pages 1 to 11 (page 12 is the template's image-only Thank
  you); PDFKit draws pages 2, 5, 9 and 10 correctly, with the rupee sign. Facts used, from Google's own pages read
  today: Gemini 3.5 Transcribe lists Hindi and English (India) but not Tamil, at about $0.005 a minute; Gemini TTS
  lists Hindi and Tamil; Gemini Enterprise registers ADK and A2A agents. Not done: the team name and leader on slide 1
  came from the owner's roadmap page and need confirming (edit `FIELDS` in `render.mjs`); slide 9 holds a draft note to
  remove, and its Gemini Enterprise design is only proposed; Gemini prices for reading and speech are not checked. The
  PDF stays named DRAFT until those are settled. The form's stack answer was revised to match the deck. Checked after
  review: the full Gemini 3.5 Transcribe page lists 81 languages and no Tamil (it also says it detects "85+", so Tamil
  may still work; untested). The code has no per-buyer pause or first-call approval (they came from the Round 1 text),
  so the deck calls them planned; the code only asks for the owner's yes before each call. The owner is heard in Tamil
  and English (`LISTEN_LANGUAGES.owner`), not Hindi; the deck now says so.
- 2026-11-29: the idea form (pasted by the owner) has a Challenges dropdown; four text fields of 1,024 characters
  (idea, problem, technology stack, impact); a deck upload (PDF, up to 5 MB, "must use the official template", whose
  link was not in the paste and is not on the public event page); and "Should this attempt be taken forward for
  evaluation?" (Yes / Not this one). The four answers are in `docs/idea-submission.md`, each counted under 1,024.
  Still open: the Gemini Enterprise sentence in the stack answer, and the deck.
- 2026-11-29: Gemini facts checked against Google's speech-generation page: Hindi and Tamil are listed for Gemini
  text-to-speech (`gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`). Not checked: Hindi and Tamil speech *input*,
  the Live API and the models page (the fetch was denied), and what Gemini Enterprise offers (its page returned only
  a title). The idea draft's "Where Gemini sits" assumes Gemini can read a Tanglish voice note; confirm that.
- 2026-11-29: read the Terms and Conditions (the Google Doc published at the link on the event page, about 2,100
  words); what it says is under "Open questions" above.
- 2026-11-29: folder created by copying `../hackathon` without `.git`, `.env`, `deck/`, `node_modules` and
  `docs/submission.md`. `npm test` in this folder: **77/77 pass** (Node 24.22.0), so the copy runs as the original does.
