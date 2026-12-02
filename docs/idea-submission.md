# Idea submission, version 2: PS 04, Open Innovation: Real-World Voice AI with Google Gemini

Written 29 Nov 2026, after the full PS 04 text was read. Version 1 described a pipeline (speech to text, labelling,
rules, text to speech). PS 04 asks for a real-time voice agent on Gemini's native audio-to-audio (such as the Live API),
with interruptions, tool calls and unit economics, so this version puts the buyer call on Gemini Live. It is an idea:
the Gemini Live agent is not built, and every answer says so.

## Form answers (counted with a script: all four are under 1,024 characters)

Form: Challenges = "Open Innovation: Real-World Voice AI with Google Gemini"; the four fields below; the deck
(`deck/KaasuPesu-idea-deck-v2.pdf`); "Should this attempt of your submission taken forward for evaluation?" = Yes.

**What is your Idea about?** (938 characters)

KaasuPesu ("talk money" in Tamil) is a real-time voice agent that chases unpaid bills for micro-enterprises. The owner sends a 10-second Tanglish voice note from the shop floor; KaasuPesu reads the bill back and starts nothing until the owner says yes. A Gemini Live agent then phones the buyer in the buyer's own language (Hindi, Tamil or English), as the supplier's automated assistant, and asks for a payment date. It handles interruptions and mixed-language speech and acts through tools: record the promised date, send the bill and a UPI link on WhatsApp, log a dispute, book a call-back. Code checks every tool call before the ledger changes, so a vague date is never recorded as a promise. The owner gets a short Tanglish summary instead of replaying the call. Past 45 days, the buyer hears what the MSME law says about interest. A turn-based prototype exists, with calls and WhatsApp simulated; the Gemini Live agent is the build.

**What problem are you trying to solve?** (831 characters)

Small suppliers in India sell on credit, then wait. The Economic Survey 2025-26 puts ₹8.1 lakh crore stuck in delayed payments to MSMEs, and a 2026 Recordent report found invoices take 73 days on average to be paid, although most are issued on terms of 30 days or less. The owner must chase, but the buyer is a customer they cannot lose, so the call is put off. The buyer is often in another state and speaks another language: a Tamil-speaking owner in Tiruppur chasing a Hindi-speaking accountant in Delhi. The owner is on the shop floor, hands busy and noise around, and WhatsApp reminders get ignored. Each unpaid bill means less money for raw material and wages. Chasing a bill is a conversation (polite enough to keep the customer, firm enough to get a date), so forms, menus and reminder apps do not solve it. It needs voice.

**Technology stack being used** (778 characters)

Today (working prototype): Node.js 22 with no dependencies, a mobile-first web app in plain JavaScript, Docker Compose, 77 automated tests; calls and WhatsApp are simulated. Planned on Google Cloud: the Gemini Live API with gemini-3.8-live for native audio-to-audio calls (barge-in and tool calling; Hindi and Tamil are in its language list), through the Gen AI SDK over WebSocket. The agent's tools: record_promise, send_bill, log_dispute, schedule_callback, mark_paid. Our rules engine runs inside each tool and checks dates, amounts and the 45-day legal line before the ledger changes. Real calls through the Live API partner integrations (Twilio, LiveKit). The agent is built with Google's Agent Development Kit and registered in Gemini Enterprise (proposed, not built yet).

**Impact of your solution** (863 characters)

Who: owners of micro and small businesses that sell on credit. By June 2026, 8.7 crore enterprises had registered on Udyam and Udyam Assist; about 5 crore are manufacturers or service providers covered by the MSMED Act's 45-day rule. Start: 10,000 suppliers in Tiruppur and Coimbatore. What changes: a 10-second voice note replaces an awkward call, the buyer gets a same-day call in their own language, and the date is recorded. Unit economics (assumptions): about ₹11 to serve one chased bill (two 2-minute calls, Gemini Live audio at Google's listed price, telephony, one WhatsApp message). A ₹40,000 bill paid 28 days sooner saves about ₹550 of borrowing at 18% a year: roughly 50 times the cost. Pilot: 50 suppliers for three months, against their own previous three months. Targets, not results: paid in under 45 days (73 today); 6 in 10 promised dates kept.

## Facts behind the Gemini claims (Google's own pages, read 29 Nov 2026)

- Gemini Live API overview (Google Cloud docs): low-latency voice with barge-in ("users can interrupt the model at any
  time"), tool use including function calling, transcripts of both sides, audio in as 16-bit PCM at 16 kHz and out at
  24 kHz, over a WebSocket. Models: `gemini-3.8-live` (generally available, recommended) and
  `gemini-live-2.5-flash-native-audio`. Partner integrations over WebRTC: Daily, LiveKit, Twilio, Voximplant. An ADK
  Streaming tutorial is listed.
- Live API capabilities page (ai.google.dev): 99 languages listed, including Hindi (`hi`) and Tamil (`ta`); native audio
  models can switch languages during a conversation; audio-only sessions last up to 15 minutes unless extended.
- Pricing page (ai.google.dev): Gemini 3.8 Live audio in $3.00 per 1M tokens (about $0.005 a minute), audio out $12.00
  per 1M tokens (about $0.018 a minute).
- Gemini Enterprise "Agents overview" (Google Cloud docs): admins can register custom ADK agents hosted on Agent Runtime
  on Gemini Enterprise Agent Platform, A2A agents and Dialogflow agents; agents have an identity and states.

## Assumptions in the unit economics (replace with pilot data)

Two 2-minute buyer calls plus a half-minute owner note (4.5 audio minutes, both directions billed throughout, which is
an upper bound); 4 phone minutes at ₹0.40; one WhatsApp message at ₹0.115; ₹90 per US dollar; a ₹40,000 bill paid 28
days sooner (73 to 45 days) with borrowing at 18% a year; 100,000 chased bills a month (10,000 suppliers with 10 bills).
Result: about ₹11.03 per bill, about ₹552 saved, about 50 times; about ₹11 lakh a month at scale.

## Not checked

Whether Gemini Live handles Tanglish and Hinglish well, or noise; how silence is billed; real telephony; whether
registering an ADK agent is what the hackathon means by building on Gemini Enterprise; Gemini prices for any text
model.
