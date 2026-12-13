// The KaasuPesu screen: owner chat, call simulator, bills and numbers. Vanilla JS over the same pure modules the tests
// drive (src/flows.js). App data is never mutated: update() swaps in a new object and re-renders. Device handles
// (speech recognition), the dictation timer and the speech queue are the only mutable pieces, by necessity.
import {
  TODAY, OWNER, CONTACTS, BILLS, OWNER_SCRIPT, SAMPLE_REPLIES, SAMPLE_YES_NO, INTENT_LABELS,
  ownerLines, rupees, dayMonth, shortDate,
} from '/src/lines.js';
import { daysBetween } from '/src/parse.js';
import { setUpScreen } from '/src/adapters/browser/screen.js';
import { isRateFocused, renderNumbers } from '/src/adapters/browser/numbers.js';
import { openLiveCall } from '/src/adapters/browser/live-client.js';
import { applyLiveEvent, liveStats, liveStatus, startLiveCall } from '/src/application/live-turns.js';
import {
  initialOwnerState, ownerStep, startCall, callStep, summarizeCall, billStatus, applyCallOutcome, formatOffset,
} from '/src/flows.js';

const MIN_RECORDING_MS = 1000; // a recording under one second counts as a failed one
const MIC_GRANT_WAIT_MS = 3000; // how long a release waits for a microphone permission that nobody has answered
const SILENCE_SECONDS = 8; // what the "stay silent" button stands for
const SPEECH_TIMEOUT_MS = 20000;
const TOAST_MS = 4000;
const WA_NOTICE_MS = 6000; // how long the WhatsApp notification stays on the buyer's phone
const DICTATION_SEND_MS = 800; // a dictation app puts its transcript in the box in one go; send it once it has settled
// Typing adds one character per input event; a dictation app inserts the whole transcript at once.
const DICTATED_INPUTS = new Set(['insertFromPaste', 'insertFromDrop', 'insertReplacementText']);
const FREE_TEXT_STEPS = new Set(['idle', 'collecting', 'correcting', 'ready']);
const SAMPLES_BY_PHASE = { awaitDate: SAMPLE_REPLIES, awaitBillOffer: SAMPLE_YES_NO };
const LANGUAGE_LABEL = { hi: 'Hindi', ta: 'Tamil', en: 'English' };

const $stage = document.getElementById('stage');
const $owner = document.getElementById('owner-screen');
const $buyer = document.getElementById('buyer-screen');
const $buyerPhone = document.getElementById('buyer-phone');
const $ownerLabel = document.getElementById('owner-label');
const $buyerLabel = document.getElementById('buyer-label');
const $ownerSub = document.getElementById('owner-sub');
const $steps = document.getElementById('steps');
// The five steps of the story, beside the phones, so a viewer always knows where the demo is.
const STORY = ['The owner speaks a note', 'KaasuPesu reads it back', 'KaasuPesu calls the buyer', 'The bill goes on WhatsApp', 'The owner gets the summary'];
const LOCK_DATE = new Date(`${TODAY}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
const STACKED = window.matchMedia('(max-width: 819px)'); // the two phones stack on a narrow screen
const $mode = document.getElementById('mode');
const $sound = document.getElementById('sound');
const $toast = document.getElementById('toast');
const $waNotice = document.getElementById('wa-notice');
const $tabs = document.querySelectorAll('[data-tab]');

let app = {
  tab: 'owner',
  config: { stt: false, tts: false, llm: false, live: false, geminiTts: false, geminiStt: false, geminiRead: false },
  sound: true,
  busy: false,
  listening: null,
  contacts: CONTACTS,
  bills: BILLS,
  chat: [{ who: 'bot', line: ownerLines.greeting() }],
  owner: initialOwnerState(),
  call: null,
  openBill: null,
};

function update(patch) {
  if (patch.call?.state.billSent && !app.call?.state.billSent) notifyWhatsApp(billById(patch.call.billId), patch.call.state); // simulated or live call
  app = { ...app, ...patch };
  render();
}

// --- Small helpers --------------------------------------------------------------------------------

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
const contactById = (id) => app.contacts.find((c) => c.id === id);
const billById = (id) => app.bills.find((b) => b.id === id);
const elapsed = (call) => Math.round((performance.now() - call.startedAt) / 1000);
const glossOf = (line) => (line.gloss && line.gloss !== line.text ? `<span class="gloss">${esc(line.gloss)}</span>` : '');
const chip = (action, value, label) => `<button type="button" class="chip" data-action="${action}" data-value="${esc(value)}">${esc(label)}</button>`;

function callClock() {
  const time = new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
  return `${shortDate(TODAY)}, ${time.toLowerCase()}`;
}

let toastTimer = null;
function notice(message) {
  $toast.textContent = message;
  $toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $toast.hidden = true; }, TOAST_MS);
}

// The notification the buyer's phone shows when KaasuPesu sends the bill on WhatsApp (simulated, like the bill).
// It sits outside the buyer's screen, which re-renders on every change, so it drops in once and leaves on its own.
let waNoticeTimer = null;
function notifyWhatsApp(bill, state) {
  $waNotice.innerHTML = `<div>
      <p class="wa-app">WhatsApp · now</p>
      <strong>${esc(OWNER.business)}</strong>
      <p class="wa-msg">Bill of ₹${rupees(bill.amount)} (${dayMonth(bill.billDate)}). Pay by ${dayMonth(state.promisedDate)} with the UPI link.</p>
    </div>
    <span class="avatar" aria-hidden="true">${esc(initials(OWNER.business))}</span>`;
  $waNotice.classList.add('show');
  clearTimeout(waNoticeTimer);
  waNoticeTimer = setTimeout(() => { $waNotice.classList.remove('show'); }, WA_NOTICE_MS);
}

async function postJson(url, body) {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

async function postAudio(url, blob) {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': blob.type || 'audio/webm' }, body: blob });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

// The AI path is optional: any failure here means "use the built-in rules".
async function tryPost(url, body) {
  try {
    return await postJson(url, body);
  } catch (err) {
    console.warn(err.message);
    notice('AI reading unavailable; used the built-in rules.');
    return null;
  }
}

// --- Speaking -------------------------------------------------------------------------------------

let speechQueue = Promise.resolve();
const ttsCache = new Map();

// The voices to try for a line, best first; the browser's voice always speaks last. The owner's replies may have a
// Gemini voice, and the buyer call's lines have ElevenLabs.
function voicesFor(who) {
  return [who === 'owner' && app.config.geminiTts && 'gemini', app.config.tts && 'elevenlabs'].filter(Boolean);
}

// Gemini and Eleven v4 take one to five seconds a line, so every line's audio is asked for at once (from its best voice
// only) and played in turn: the next line is ready while this one plays.
function speakAll(lines, who = 'call') {
  const [engine] = voicesFor(who);
  if (app.sound && engine) {
    for (const line of lines) {
      if (line?.speak) ttsUrl(line.speak, engine).catch((err) => console.warn(`${engine} voice not ready:`, err.message));
    }
  }
  for (const line of lines) speechQueue = speechQueue.then(() => speakLine(line, false, who));
  return speechQueue;
}

async function speakLine(line, force = false, who = 'call') {
  if ((!app.sound && !force) || !line?.speak) return;
  for (const engine of voicesFor(who)) {
    try {
      await playUrl(await ttsUrl(line.speak, engine));
      return;
    } catch (err) {
      console.warn(`${engine} voice unavailable, trying the next:`, err.message);
    }
  }
  await browserSpeak(line);
}

// ElevenLabs answers 429 (concurrent_limit_exceeded) past three requests at once on the owner's plan, so at most two
// are in flight, in the order the lines will play; a freed slot passes straight to the next line waiting.
const TTS_MAX_PARALLEL = 2;
let ttsInFlight = 0;
const ttsWaiting = [];

function takeTtsSlot() {
  if (ttsInFlight < TTS_MAX_PARALLEL) {
    ttsInFlight += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => ttsWaiting.push(resolve));
}

function freeTtsSlot() {
  const next = ttsWaiting.shift();
  if (next) next();
  else ttsInFlight -= 1;
}

const TTS_ROUTES = { elevenlabs: '/api/tts', gemini: '/api/gemini-tts' };

// One request per distinct line and voice, shared by everyone waiting for it; a failed one is asked again next time.
function ttsUrl(speak, engine = 'elevenlabs') {
  const key = `${engine}|${speak.lang}|${speak.tone ?? ''}|${speak.text}`;
  if (!ttsCache.has(key)) {
    const pending = takeTtsSlot()
      .then(() => postJson(TTS_ROUTES[engine], { text: speak.text, language: speak.lang, tone: speak.tone ?? null }).finally(freeTtsSlot))
      .then(({ audio, mime }) => `data:${mime};base64,${audio}`);
    pending.catch(() => ttsCache.delete(key));
    ttsCache.set(key, pending);
  }
  return ttsCache.get(key);
}

function playUrl(url) {
  return new Promise((resolve) => {
    const audio = new Audio(url);
    audio.onended = resolve;
    audio.onerror = resolve;
    audio.play().catch(resolve);
  });
}

// Without a voice for the line's language, speak the Roman line (Tanglish, or the English gloss) in en-IN.
function browserSpeak(line) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) {
      resolve();
      return;
    }
    const voices = speechSynthesis.getVoices();
    if (!voices.length) {
      resolve(); // no voices installed: show the text, don't wait on speech that will never end
      return;
    }
    const lang = line.speak.lang;
    const native = voices.find((v) => v.lang === lang) ?? voices.find((v) => v.lang?.startsWith(lang.slice(0, 2)));
    const english = voices.find((v) => v.lang === 'en-IN') ?? voices.find((v) => v.lang?.startsWith('en'));
    const utterance = new SpeechSynthesisUtterance(native ? line.speak.text : line.fallback);
    utterance.lang = native ? native.lang : 'en-IN';
    const voice = native ?? english;
    if (voice) utterance.voice = voice;
    const timer = setTimeout(resolve, SPEECH_TIMEOUT_MS);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    utterance.onend = done;
    utterance.onerror = done;
    speechSynthesis.speak(utterance);
  });
}

async function playTurns(turns, from) {
  for (const turn of turns.slice(from)) {
    if (turn.silent) continue;
    if (turn.line) await speakLine(turn.line, true);
    else await browserSpeak({ speak: { lang: 'en-IN', text: turn.text }, fallback: turn.text });
  }
}

// --- Listening ------------------------------------------------------------------------------------
// With Gemini or ElevenLabs listening on: record and send the recording to /api/stt. Without: the browser's en-IN recognition.

const mic = { target: null, stopping: false, startedAt: 0, ready: Promise.resolve(), stream: null, recorder: null, chunks: [], recognition: null, transcript: '', peak: 0, meter: null, error: '' };
const SPEECH_LEVEL = 0.01; // the loudest moment (RMS) a recording needs before it is sent: about -40 dBFS

function resetMic() {
  Object.assign(mic, { target: null, stopping: false, stream: null, recorder: null, chunks: [], recognition: null, transcript: '', peak: 0, meter: null, error: '' });
  update({ listening: null });
}

// The loudest moment of the recording, so a silent one is never sent: Gemini made a sentence out of silence (6 Dec).
function meterLevel(stream) {
  const context = new AudioContext(); context.resume().catch(() => {}); // Safari may start it suspended
  const analyser = context.createAnalyser();
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    if (context.state === 'running') analyser.getFloatTimeDomainData(samples); else mic.peak = Infinity; // unmeasurable: never refuse
    mic.peak = Math.max(mic.peak, Math.sqrt(samples.reduce((sum, s) => sum + s * s, 0) / samples.length));
  }, 50);
  return () => { clearInterval(timer); context.close(); };
}

function startListening(target) {
  if (mic.target || app.busy) return;
  // Chrome allows the microphone only on localhost or HTTPS; opened by IP, say why instead of failing silently.
  if (!window.isSecureContext) {
    notice(`The microphone works only on localhost or HTTPS: open http://localhost${location.port ? `:${location.port}` : ''}, or type.`);
    return;
  }
  Object.assign(mic, { target, startedAt: performance.now(), chunks: [], transcript: '' });
  update({ listening: target });
  mic.ready = app.config.stt ? openRecorder() : openRecognition();
}

const stopTracks = (stream) => stream?.getTracks().forEach((track) => track.stop());

async function openRecorder() {
  const { startedAt } = mic;
  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!mic.target || mic.startedAt !== startedAt) {
      stopTracks(stream); // the hold ended before the permission came: nobody is listening any more
      return;
    }
    const recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (event) => {
      if (event.data.size) mic.chunks = [...mic.chunks, event.data];
    };
    recorder.start();
    mic.stream = stream;
    mic.recorder = recorder;
    mic.meter = meterLevel(stream);
  } catch (err) {
    stopTracks(stream);
    console.warn('Microphone unavailable:', err.message);
    notice('Microphone unavailable. Type instead.');
  }
}

function stopRecorder() {
  return new Promise((resolve) => {
    const { recorder } = mic;
    recorder.onstop = () => {
      mic.meter?.();
      stopTracks(mic.stream);
      resolve(new Blob(mic.chunks, { type: recorder.mimeType || 'audio/webm' }));
    };
    recorder.stop();
  });
}

async function openRecognition() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    notice('This browser has no speech recognition. Type instead.');
    return;
  }
  const recognition = new Recognition();
  recognition.lang = 'en-IN';
  recognition.continuous = true;
  recognition.interimResults = false;
  recognition.onresult = (event) => {
    mic.transcript = Array.from(event.results).map((result) => result[0].transcript).join(' ');
  };
  recognition.onerror = (event) => { console.warn('Speech recognition error:', event.error); mic.error = event.error; };
  recognition.start();
  mic.recognition = recognition;
}

function stopRecognition() {
  return new Promise((resolve) => {
    const { recognition } = mic;
    const timer = setTimeout(resolve, 1500);
    recognition.onend = () => {
      clearTimeout(timer);
      resolve();
    };
    recognition.stop();
  });
}

async function stopListening() {
  const { target } = mic;
  if (!target || mic.stopping) return; // a second Stop tap or release must not run this twice
  mic.stopping = true;
  await Promise.race([mic.ready, new Promise((resolve) => setTimeout(resolve, MIC_GRANT_WAIT_MS))]);
  const heldMs = performance.now() - mic.startedAt;
  let text = '';
  // Every empty result says why on screen: too short, nothing loud enough, or the recognition's own error.
  const tooShort = heldMs < MIN_RECORDING_MS ? 'Keep holding the button while you speak, then let go.' : '';
  if (mic.recorder) {
    const blob = await stopRecorder();
    const why = tooShort || (mic.peak < SPEECH_LEVEL || !blob.size ? 'No sound reached the microphone. Check it, or type.' : '');
    if (why) notice(why);
    else {
      notice(app.config.geminiStt ? 'Gemini is listening to that…' : 'Transcribing…');
      try {
        text = (await postAudio('/api/stt', blob)).transcript ?? '';
      } catch (err) {
        console.warn(err.message);
        notice('Could not transcribe that. Type instead.');
      }
    }
  } else if (mic.recognition) {
    await stopRecognition();
    text = tooShort ? '' : mic.transcript;
    if (!text) notice(tooShort || (mic.error && mic.error !== 'no-speech' ? `Speech recognition failed (${mic.error}). Use Chrome, or type.` : 'Nothing heard. Try again, or type.'));
  }
  resetMic();
  if (target === 'owner') await ownerSays(text, 'speech');
  else await buyerSays(text, 'speech');
}

// --- The owner's side -----------------------------------------------------------------------------

async function ownerSays(raw, source) {
  if (app.busy) return;
  const text = String(raw ?? '').trim();
  if (!text) {
    applyOwner({ kind: 'silence' });
    return;
  }
  update({ chat: [...app.chat, { who: 'owner', text, source }], busy: true });
  const extracted = (app.config.llm || app.config.geminiRead) && FREE_TEXT_STEPS.has(app.owner.step)
    ? await tryPost('/api/extract', { text, contacts: app.contacts.map((c) => ({ name: c.name, business: c.business })) })
    : null;
  update({ busy: false });
  applyOwner({ kind: 'utterance', text, source, extracted });
}

function applyOwner(input) {
  const { state, replies, events } = ownerStep(app.owner, input, { contacts: app.contacts, owner: OWNER, today: TODAY });
  const created = events.filter((e) => e.type === 'contactCreated').map((e) => e.contact);
  const fresh = events.find((e) => e.type === 'billReady')?.bill ?? null;
  // Chasing the same bill again keeps its calls and promise; only the amount and call language update.
  const existing = fresh ? billById(fresh.id) : null;
  const ready = existing ? { ...existing, amount: fresh.amount, language: fresh.language } : fresh;
  update({
    owner: state,
    contacts: [...app.contacts, ...created],
    bills: ready ? [...app.bills.filter((b) => b.id !== ready.id), ready] : app.bills,
    chat: [
      ...app.chat,
      ...created.map((c) => ({ who: 'note', text: `Saved ${c.name} (${c.phone}).` })),
      ...replies.map((line) => ({ who: 'bot', line })),
    ],
  });
  speakAll(replies, 'owner');
  // The call screen opens at once; its lines queue behind "Seri, ... call pannren" instead of waiting on it.
  if (ready) beginCall(ready.id);
}

// --- The call -------------------------------------------------------------------------------------

function beginCall(billId) {
  if (app.call && !app.call.state.ended) {
    notice('Finish the current call first.');
    return;
  }
  if (app.config.live) beginLiveCall(billId);
  else beginScriptedCall(billId);
}

function beginScriptedCall(billId) {
  const bill = billById(billId);
  const contact = contactById(bill.contactId);
  const { state, replies } = startCall({ bill, contact, owner: OWNER, today: TODAY });
  const call = {
    billId, contactId: contact.id, state, startedAt: performance.now(), callTime: callClock(),
    turns: replies.map((line) => ({ who: 'agent', line, at: 0 })), summary: null, callIndex: null,
  };
  update({ call, chat: [...app.chat, { who: 'note', text: `Calling ${contact.name} (${contact.business})…` }] });
  moveCursor('buyer');
  if (STACKED.matches) $buyerPhone.scrollIntoView({ block: 'start' });
  speakAll(replies);
}

// A live call on Gemini. Gemini speaks the opening itself, so the live path never queues its lines, and the owner's
// last line plays out first, or Gemini would hear it through the microphone. If the call cannot start before Gemini
// answers (no microphone, a contact the server does not know, no network), the simulated call runs instead.
let liveLine = null; // the open live call: { hangUp }

async function beginLiveCall(billId) {
  const bill = billById(billId);
  const contact = contactById(bill.contactId);
  const call = startLiveCall({ bill, contact, owner: OWNER, today: TODAY }, { now: performance.now(), callTime: callClock() });
  update({ call, chat: [...app.chat, { who: 'note', text: `Calling ${contact.name} (${contact.business}) on Gemini Live…` }] });
  if (STACKED.matches) $buyerPhone.scrollIntoView({ block: 'start' });
  try {
    await speechQueue;
    liveLine = await openLiveCall({ bill, onEvent: onLiveEvent });
  } catch (err) {
    console.warn('Live call unavailable:', err.message);
    update({ call: null, chat: [...app.chat, { who: 'note', text: `Live call unavailable (${err.message}). Simulated call instead.` }] });
    beginScriptedCall(billId);
  }
}

// Each socket event gives a new call (src/application/live-turns.js). Gemini's words in pieces need no redraw: they
// show when the turn ends, so a press on Hang up is never lost to a redraw.
function onLiveEvent(event) {
  const { call } = app;
  const next = applyLiveEvent(call, event, performance.now());
  if (next === call) return;
  if (next.live.closing && !call.live.closing) liveLine?.hangUp({ afterPlayback: true });
  if (event.type === 'error') notice(next.live.error);
  if (next.state.ended) {
    liveLine = null;
    finishCall(next, { bill: billById(next.billId), contact: contactById(next.contactId), owner: OWNER, today: TODAY }, []);
  } else if (event.type === 'said') {
    app = { ...app, call: next };
  } else {
    update({ call: next });
  }
}

// A dictation app types where the cursor is, so when the conversation moves to the other phone, the cursor goes with it.
function moveCursor(form) {
  if (!document.activeElement?.closest?.('form[data-form]')) return;
  document.querySelector(`form[data-form="${form}"] input`)?.focus();
}

async function buyerSays(raw, source) {
  const { call } = app;
  if (!call || call.live || call.state.ended || app.busy) return; // a live call hears the microphone, not the text box
  const at = elapsed(call);
  const text = String(raw ?? '').trim();
  if (!text) {
    applyCall({ kind: 'silence', at });
    return;
  }
  const asked = [...call.turns].reverse().find((turn) => turn.who === 'agent')?.line.gloss ?? '';
  update({ call: { ...call, turns: [...call.turns, { who: 'buyer', text, at, source }] }, busy: true });
  const classified = app.config.llm && call.state.phase === 'awaitDate' ? await tryPost('/api/classify', { text, asked }) : null;
  update({ busy: false });
  applyCall({ kind: 'reply', text, at, classified });
}

function applyCall(input) {
  const { call } = app;
  const ctx = { bill: billById(call.billId), contact: contactById(call.contactId), owner: OWNER, today: TODAY };
  const { state, replies } = callStep(call.state, input, ctx);
  const at = elapsed(call);
  const silent = input.kind === 'silence' ? [{ who: 'buyer', text: '(no answer)', at: input.at, silent: true }] : [];
  const next = { ...call, state, turns: [...call.turns, ...silent, ...replies.map((line) => ({ who: 'agent', line, at }))] };
  if (!state.ended) {
    update({ call: next });
    speakAll(replies);
    return;
  }
  finishCall(next, ctx, replies);
}

function finishCall(call, ctx, replies) {
  const summary = summarizeCall(call.state, ctx);
  const record = { time: call.callTime, turns: call.turns, summary };
  const bills = app.bills.map((b) => (b.id === call.billId ? applyCallOutcome(b, call.state, record) : b));
  const callIndex = bills.find((b) => b.id === call.billId).calls.length - 1;
  update({
    call: { ...call, summary, callIndex },
    bills,
    chat: [...app.chat, { who: 'summary', billId: call.billId, callIndex }, { who: 'bot', line: summary.voiceNote }],
  });
  moveCursor('owner');
  speakAll(replies).then(() => speakAll([summary.voiceNote], 'owner'));
}

function turnsFor(scope, billId, callIndex) {
  if (scope === 'live') return app.call?.turns ?? [];
  return billById(billId)?.calls[Number(callIndex)]?.turns ?? [];
}

function playMoment(billId, callIndex) {
  const record = billById(billId)?.calls[callIndex];
  if (!record?.summary.keyMoment) return;
  const { at } = record.summary.keyMoment;
  const index = record.turns.findIndex((turn) => turn.who === 'buyer' && turn.at >= at);
  playTurns(record.turns, Math.max(0, index));
}

// --- Rendering ------------------------------------------------------------------------------------

function render() {
  const focusedForm = document.activeElement?.closest?.('form')?.dataset.form;
  $tabs.forEach((tab) => tab.setAttribute('aria-selected', String(tab.dataset.tab === app.tab)));
  const { stt, tts, llm, live, geminiTts, geminiStt, geminiRead } = app.config;
  const keyNote = llm || geminiRead ? '' : ' · OpenAI key not set'; // so a judge running without keys sees why it's the rules
  $mode.textContent = `${geminiStt ? 'Gemini' : stt ? 'ElevenLabs' : 'browser'} listening · ${tts ? 'ElevenLabs' : 'browser'} voice · ${geminiRead ? 'Gemini' : llm ? 'GPT' : 'rules'} reading${live ? ' · Gemini Live calls' : ''}${geminiTts ? ' · Gemini owner voice' : ''}${keyNote}`;
  $sound.textContent = app.sound ? 'Sound on' : 'Sound off';
  $sound.setAttribute('aria-pressed', String(app.sound));
  $ownerLabel.textContent = `Owner · ${OWNER.business}, ${OWNER.city}`;
  $ownerSub.textContent = `${OWNER.business} · owner`;
  document.querySelectorAll('[data-clock]').forEach((clock) => { clock.textContent = clockNow(); });
  $steps.innerHTML = renderSteps(storyStep());
  $buyerLabel.textContent = buyerLabel();
  if (!(app.tab === 'numbers' && isRateFocused())) $owner.innerHTML = app.tab === 'bills' ? renderBills() : app.tab === 'numbers' ? renderNumbers(app.bills, TODAY) : renderOwner();
  $buyer.innerHTML = renderBuyer();
  document.querySelectorAll('.chat, .call-scroll').forEach((list) => { list.scrollTop = list.scrollHeight; });
  if (focusedForm) document.querySelector(`form[data-form="${focusedForm}"] input`)?.focus();
}

function renderOwner() {
  const required = app.owner.textBoxRequired;
  const listening = app.listening === 'owner';
  return `
    <section class="chat" aria-label="Owner chat">${app.chat.map(renderChatItem).join('')}</section>
    <div class="chips" aria-label="Quick inputs">
      ${chip('owner-say', OWNER_SCRIPT, 'Say the script')}
      ${['Aamaa', 'Illa', 'hmm'].map((word) => chip('owner-say', word, word)).join('')}
      ${chip('owner-silence', '', 'Failed recording')}
    </div>
    ${required ? '<p class="hint">Couldn\'t hear you twice. Type below.</p>' : ''}
    <form class="composer" data-form="owner">
      <input name="text" autocomplete="off" aria-label="Type a message" placeholder="Speak or type here"${required ? ' class="attention"' : ''}>
      <button type="submit"${app.busy ? ' disabled' : ''}>Send</button>
      <button type="button" class="mic${listening ? ' live' : ''}" data-hold="owner">${listening ? 'Listening…' : 'Hold to talk'}</button>
    </form>`;
}

function renderChatItem(item) {
  if (item.who === 'owner') {
    return `<div class="bubble owner">${item.source === 'speech' ? '<span class="tag">voice</span> ' : ''}${esc(item.text)}</div>`;
  }
  if (item.who === 'note') return `<p class="note">${esc(item.text)}</p>`;
  if (item.who === 'summary') {
    const bill = billById(item.billId);
    const record = bill?.calls[item.callIndex];
    return record ? renderSummary(bill, record, item.callIndex) : '';
  }
  return `<div class="bubble bot">${esc(item.line.text)}${glossOf(item.line)}</div>`;
}

function renderSummary(bill, record, index) {
  const s = record.summary;
  const contact = contactById(bill.contactId);
  const moment = s.keyMoment
    ? `<button type="button" class="link" data-action="play-moment" data-bill="${esc(bill.id)}" data-call="${index}">${esc(s.keyMoment.label)} at ${formatOffset(s.keyMoment.at)}</button>`
    : '';
  return `<article class="card summary" aria-label="Call summary">
    <header><strong>${esc(contact.name)} · call summary</strong><span class="muted small">${esc(record.time)}</span></header>
    <dl>
      <dt>Intent</dt><dd>${esc(INTENT_LABELS[s.intent])}</dd>
      <dt>${s.intent === 'promised' ? 'Promised' : 'Details'}</dt><dd>${esc(s.detail || 'None')}</dd>
      <dt>Tone</dt><dd>${esc(s.tone)}</dd>
      <dt>Next step</dt><dd>${esc(s.nextStep)}</dd>
    </dl>
    ${moment}
  </article>`;
}

function renderTurn(turn, index, scope, billId = '', callIndex = '') {
  const who = { agent: 'KaasuPesu', tool: 'Tool call' }[turn.who] ?? 'Buyer';
  const cut = turn.cut ? ' <span class="tag">cut off</span>' : '';
  const body = turn.line ? `${esc(turn.line.text)}${glossOf(turn.line)}` : `${esc(turn.text)}${cut}`;
  return `<li class="turn ${turn.who}">
    <button type="button" class="time" data-action="play-from" data-scope="${scope}" data-bill="${esc(billId)}" data-call="${esc(callIndex)}" data-turn="${index}" aria-label="Play from ${formatOffset(turn.at)}">▶ ${formatOffset(turn.at)}</button>
    <div><span class="who">${who}</span>${body}</div>
  </li>`;
}

const clockNow = () => new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s?[ap]m$/i, '');
const initials = (name) => name.split(/\s+/).map((word) => word[0]).join('').slice(0, 2).toUpperCase();

// 1 the owner's note, 2 the read-back, 3 the call, 4 the WhatsApp bill, 5 the summary. A new note starts again at 1.
function storyStep() {
  const { call, owner } = app;
  if (!['idle', 'ready'].includes(owner.step)) return owner.step === 'confirming' ? 2 : 1;
  if (!call) return 1;
  if (call.summary) return 5;
  return call.state.billSent ? 4 : 3;
}

function renderSteps(step) {
  return STORY.map((label, i) => {
    const n = i + 1;
    if (n === step) return `<li class="now" aria-current="step">${label}</li>`;
    return `<li${n < step ? ' class="done"' : ''}>${label}</li>`;
  }).join('');
}

function buyerLabel() {
  const contact = app.call ? contactById(app.call.contactId) : null;
  return contact ? `Buyer · ${contact.name}, ${contact.business}` : 'Buyer\'s phone';
}

// The buyer's phone: KaasuPesu's call, the buyer's replies and the WhatsApp bill the buyer receives.
function renderBuyer() {
  const { call } = app;
  if (!call) {
    return `<div class="lock">
      <p class="lock-time">${esc(clockNow())}</p>
      <p class="lock-date">${esc(LOCK_DATE)}</p>
      <p class="lock-note"><strong>No call yet.</strong> KaasuPesu rings the buyer here when the owner confirms a bill in Owner chat, or presses Call on Bills.</p>
    </div>`;
  }
  const contact = contactById(call.contactId);
  const bill = billById(call.billId);
  const { language } = call.state;
  const ringing = call.live && !call.live.ready;
  const status = call.state.ended ? 'Call ended' : `<span class="live-dot"></span>${ringing ? 'Ringing…' : 'On call'}`;
  const intro = call.live
    ? `Live call on Gemini to ${contact.name}, ${contact.business}, at ${call.callTime}. You are ${contact.name}: speak into the microphone. Headphones keep KaasuPesu from hearing itself.`
    : `Simulated call to ${contact.name}, ${contact.business}, at ${call.callTime}. You are ${contact.name}: reply by voice or type.`;
  return `
    <header class="caller">
      <span class="avatar" aria-hidden="true">${esc(initials(OWNER.business))}</span>
      <strong>${esc(OWNER.business)}</strong>
      <span class="small">${status} · KaasuPesu assistant · ${esc(LANGUAGE_LABEL[language])}</span>
    </header>
    <div class="call-scroll">
      <p class="muted small">${esc(intro)}</p>
      <ol class="turns">${call.turns.map((turn, i) => renderTurn(turn, i, 'live')).join('')}</ol>
      ${call.state.billSent ? renderWhatsAppBill(bill, contact, call.state) : ''}
      ${call.state.ended ? `<p class="note">Call ended. The summary is in Owner chat. ${call.live ? esc(liveStats(call.live)) : ''}</p>` : ''}
    </div>
    ${call.state.ended ? '' : (call.live ? renderLiveControls(call.live) : renderCallControls(call, language))}`;
}

function renderCallControls(call, language) {
  const samples = SAMPLES_BY_PHASE[call.state.phase]?.[language] ?? [];
  const listening = app.listening === 'buyer';
  return `
    <div class="chips" aria-label="Sample replies">
      ${samples.map((sample) => chip('buyer-say', sample, sample)).join('')}
      ${chip('buyer-silence', '', `Stay silent (${SILENCE_SECONDS} s)`)}
    </div>
    <form class="composer" data-form="buyer">
      <input name="text" autocomplete="off" aria-label="Type the buyer's reply" placeholder="Reply as the buyer">
      <button type="submit"${app.busy ? ' disabled' : ''}>Send</button>
      <button type="button" class="mic${listening ? ' live' : ''}" data-action="buyer-mic">${listening ? 'Stop' : 'Tap to talk'}</button>
    </form>`;
}

// The live call: the buyer speaks into the microphone, so there are no sample replies and no text box.
const renderLiveControls = (live) => `<div class="row live-bar">
    <span class="muted small" role="status">${esc(liveStatus(live))}</span>
    ${live.ready ? '<button type="button" class="hang-up" data-action="hang-up">Hang up</button>' : ''}
  </div>`;

function renderWhatsAppBill(bill, contact, state) {
  return `<article class="card wa" aria-label="Simulated WhatsApp bill">
    <p class="muted small">Simulated WhatsApp message to ${esc(contact.name)}. Nothing is sent.</p>
    <strong>${esc(OWNER.business)} · Bill</strong>
    <p><span class="amt">₹${rupees(bill.amount)}</span> · billed ${dayMonth(bill.billDate)} · promised ${dayMonth(state.promisedDate)}</p>
    <button type="button" disabled title="Simulated in the prototype">Pay now (UPI)</button>
  </article>`;
}

function renderBills() {
  return `<div class="list">${app.bills.length ? app.bills.map(renderBill).join('') : '<p class="empty">No bills yet.</p>'}</div>`;
}

function renderBill(bill) {
  const contact = contactById(bill.contactId);
  const status = billStatus(bill, TODAY);
  const open = app.openBill === bill.id;
  const promised = bill.promisedDate ? ` · promised ${dayMonth(bill.promisedDate)}` : '';
  const calledBefore = bill.calls.length > 0 || Boolean(bill.promisedDate);
  const records = open ? bill.calls.map((record, i) => renderCallRecord(bill, record, i)).join('') : '';
  const toggle = bill.calls.length
    ? `<button type="button" class="ghost" data-action="toggle-bill" data-bill="${esc(bill.id)}">${open ? 'Hide calls' : `Calls (${bill.calls.length})`}</button>`
    : '';
  return `<article class="card bill">
    <header>
      <div><strong>${esc(contact.name)}</strong> · ${esc(contact.business)}</div>
      <span class="status s-${status.toLowerCase().replace(/\s+/g, '-')}">${esc(status)}</span>
    </header>
    <p><span class="amt">₹${rupees(bill.amount)}</span> <span class="meta">billed ${dayMonth(bill.billDate)} · ${daysBetween(bill.billDate, TODAY)} days${promised}</span></p>
    <div class="row">
      <button type="button" data-action="call-bill" data-bill="${esc(bill.id)}">${calledBefore ? 'Call again' : 'Call'}</button>
      ${toggle}
    </div>
    ${records}
  </article>`;
}

function renderCallRecord(bill, record, index) {
  const turns = record.turns.map((turn, i) => renderTurn(turn, i, 'record', bill.id, index)).join('');
  return `${renderSummary(bill, record, index)}<ol class="turns">${turns}</ol>`;
}

// --- Events ---------------------------------------------------------------------------------------

$stage.addEventListener('click', (event) => {
  const el = event.target.closest('[data-action]');
  if (!el) return;
  const { action, value, bill, call, turn, scope } = el.dataset;
  const handlers = {
    'owner-say': () => ownerSays(value, 'text'),
    'owner-silence': () => applyOwner({ kind: 'silence' }),
    'buyer-say': () => buyerSays(value, 'text'),
    'buyer-silence': () => buyerSays('', 'speech'),
    'buyer-mic': () => (mic.target === 'buyer' ? stopListening() : startListening('buyer')),
    'call-bill': () => beginCall(bill),
    'hang-up': () => liveLine?.hangUp(),
    'toggle-bill': () => update({ openBill: app.openBill === bill ? null : bill }),
    'play-from': () => playTurns(turnsFor(scope, bill, call), Number(turn)),
    'play-moment': () => playMoment(bill, Number(call)),
  };
  handlers[action]?.();
});

// Text a dictation app put in the box counts as heard, so a heard amount still gets the sound-alike question, and it
// is sent once it has settled, as a recording is. Typed text still waits for Enter.
const dictation = { form: null, timer: null };
const isDictated = (event) => DICTATED_INPUTS.has(event.inputType)
  || (event.inputType === 'insertText' && (event.data?.length ?? 0) > 1);

$stage.addEventListener('input', (event) => {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  clearTimeout(dictation.timer);
  if (!isDictated(event)) return; // typing after dictation keeps it marked as heard; Enter sends it
  dictation.form = form.dataset.form;
  dictation.timer = setTimeout(sendDictation, DICTATION_SEND_MS);
});

function sendDictation() {
  if (app.busy) {
    dictation.timer = setTimeout(sendDictation, DICTATION_SEND_MS);
    return;
  }
  document.querySelector(`form[data-form="${dictation.form}"]`)?.requestSubmit();
}

$stage.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target;
  const input = form.elements.text;
  const text = input.value.trim();
  const source = dictation.form === form.dataset.form ? 'speech' : 'text';
  clearTimeout(dictation.timer);
  dictation.form = null;
  if (!text) return; // an empty typed message is not a failed recording
  input.value = '';
  if (form.dataset.form === 'owner') ownerSays(text, source);
  else buyerSays(text, source);
});

// Hold to talk: pointer or keyboard (Space / Enter) on the owner's mic button.
$stage.addEventListener('pointerdown', (event) => {
  const el = event.target.closest('[data-hold]');
  if (!el) return;
  event.preventDefault();
  startListening(el.dataset.hold);
});
$stage.addEventListener('keydown', (event) => {
  const el = event.target.closest?.('[data-hold]');
  if (el && (event.key === ' ' || event.key === 'Enter') && !event.repeat) {
    event.preventDefault();
    startListening(el.dataset.hold);
  }
});
const releaseHold = () => {
  if (mic.target === 'owner') stopListening();
};
document.addEventListener('pointerup', releaseHold);
document.addEventListener('pointercancel', releaseHold);
document.addEventListener('keyup', (event) => {
  if (event.key === ' ' || event.key === 'Enter') releaseHold();
});

$tabs.forEach((tab) => tab.addEventListener('click', () => update({ tab: tab.dataset.tab })));
$sound.addEventListener('click', () => {
  if (app.sound && 'speechSynthesis' in window) speechSynthesis.cancel();
  update({ sound: !app.sound });
});

setUpScreen(); // the layout fit and the Theme menu

async function init() {
  try {
    const response = await fetch('/api/config');
    if (response.ok) app = { ...app, config: await response.json() };
    // The first voice request of a session is slow; asking for the greeting now warms the owner's voice up before the demo.
    const [warmEngine] = voicesFor('owner');
    if (warmEngine) ttsUrl(app.chat[0].line.speak, warmEngine).catch((err) => console.warn('Voice warm-up failed:', err.message));
  } catch (err) {
    console.warn('Config unavailable; running the demo path.', err.message);
  }
  if ('speechSynthesis' in window) speechSynthesis.getVoices();
  render();
}

init();
