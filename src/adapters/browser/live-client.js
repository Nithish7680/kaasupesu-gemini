// The live call in the browser. The buyer's microphone goes up the /live socket as 16 kHz PCM16 in 40 ms frames, and
// KaasuPesu's voice comes back as 24 kHz PCM16 and plays at once. On "interrupted" the voice still queued is dropped,
// so the buyer can cut in. Nothing runs until a call starts, because the keyless page imports this file too.
// The order matters: the microphone first (the person may take time to allow it), then the one-use ticket (it lasts
// 60 s), then the socket, whose opening starts Gemini and its meter.
// Every event goes to onEvent except the audio. This file adds 'latency', and once the call is up it sends exactly one
// 'ended'. A failure before Gemini answers rejects instead, so the page can fall back to the simulated call.
// The device handles and the call's own clock are the only mutable state, by necessity.
const CAPTURE_RATE = 16000;
const VOICE_RATE = 24000; // Gemini Live speaks 24 kHz PCM16; a rate in the event's mimeType wins
const PLAY_LEAD_S = 0.05;
const SPEECH_RMS = 500; // a PCM16 level; the relay's idle check uses the same one
const HANGUP_GRACE_MS = 300; // after the last sound, before the end goes up
const END_TIMEOUT_MS = 2000; // if the server does not confirm the end, the page ends the call
const MIC = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true };
// A quiet phone line under KaasuPesu's voice, so the call feels live (the owner's ask, 6 Dec). It plays on the speaker
// side only: the microphone's echo cancellation keeps it out of what Gemini hears. Turn it down here if it is too much.
export const AMBIENCE_GAIN = 0.05;
const AMBIENCE_SECONDS = 4; // looped
const AMBIENCE_LOW_CUT_HZ = 120; // drops the deep rumble that sounds like wind

// Brown noise: a slow random walk, so its energy sits low, like a busy room heard down a phone line. Pure, for a test.
export function brownNoise(length, random = Math.random) {
  const noise = new Float32Array(length);
  let level = 0;
  for (let i = 0; i < length; i += 1) {
    level = (level + 0.02 * (random() * 2 - 1)) / 1.02;
    noise[i] = Math.max(-1, Math.min(1, level * 3.5));
  }
  return noise;
}

// Starts when Gemini answers and stops with the call, because the voice context closes then. It never breaks the call.
function startAmbience(context) {
  try {
    const buffer = context.createBuffer(1, Math.round(context.sampleRate * AMBIENCE_SECONDS), context.sampleRate);
    buffer.copyToChannel(brownNoise(buffer.length), 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const lowCut = context.createBiquadFilter();
    lowCut.type = 'highpass';
    lowCut.frequency.value = AMBIENCE_LOW_CUT_HZ;
    const gain = context.createGain();
    gain.gain.value = AMBIENCE_GAIN;
    source.connect(lowCut).connect(gain).connect(context.destination);
    source.start();
  } catch (error) {
    console.warn('The call ambience did not start:', error.message);
  }
}

const textOr = (value, fallback) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : fallback);
const rateOf = (mimeType) => Number(/rate=(\d+)/.exec(String(mimeType))?.[1]) || VOICE_RATE;

function parseEvent(data) {
  if (typeof data !== 'string') return null;
  try {
    const event = JSON.parse(data);
    return event && typeof event.type === 'string' ? event : null;
  } catch {
    return null;
  }
}

function samplesOf(base64) {
  const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(bytes.length >> 1);
  for (let i = 0; i < samples.length; i += 1) samples[i] = view.getInt16(i * 2, true) / 0x8000;
  return samples;
}

function levelOf(frame) {
  const samples = new Int16Array(frame);
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

// KaasuPesu's voice: each chunk starts where the one before ends, so the chunks play as one stream.
function createPlayer(context) {
  const sources = new Set();
  let endsAt = 0;
  return {
    play(samples, rate) {
      if (!samples.length) return;
      const buffer = context.createBuffer(1, samples.length, rate);
      buffer.copyToChannel(samples, 0);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      const startAt = Math.max(endsAt, context.currentTime + PLAY_LEAD_S);
      source.start(startAt);
      endsAt = startAt + buffer.duration;
      sources.add(source);
      source.onended = () => sources.delete(source);
    },
    flush() {
      sources.forEach((source) => source.stop());
      sources.clear();
      endsAt = 0;
    },
    isPlaying: () => context.currentTime < endsAt,
    msLeft: () => Math.max(0, (endsAt - context.currentTime) * 1000),
  };
}

// The AudioContext runs at 16 kHz, so the browser resamples the microphone; the worklet cuts it into frames.
async function startCapture(stream, onFrame) {
  const context = new AudioContext({ sampleRate: CAPTURE_RATE });
  try {
    await context.audioWorklet.addModule('/src/adapters/browser/capture-worklet.js');
    const node = new AudioWorkletNode(context, 'kaasupesu-capture');
    node.port.onmessage = ({ data }) => onFrame(data);
    context.createMediaStreamSource(stream).connect(node);
    await context.resume();
    return context;
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function postTicket(bill) {
  const response = await fetch('/api/live/ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ billId: bill.id, contactId: bill.contactId, amount: bill.amount, billDate: bill.billDate,
      promisedDate: bill.promisedDate ?? null, language: bill.language ?? null }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || typeof body.ticket !== 'string') throw new Error(`the server refused the call: ${body.error ?? response.status}`);
  return body.ticket;
}

function release(line) {
  if (line.released) return;
  line.released = true;
  clearTimeout(line.endTimer);
  line.stream.getTracks().forEach((track) => track.stop());
  [line.capture, line.voice].filter(Boolean).forEach((context) => {
    context.close().catch((error) => console.warn('Audio context did not close:', error.message));
  });
  if (line.socket && line.socket.readyState <= WebSocket.OPEN) line.socket.close(1000, 'done');
}

function finish(line, reason) {
  if (line.done) return;
  line.done = true;
  release(line);
  if (line.ready) line.onEvent({ type: 'ended', reason: textOr(reason, 'closed') });
  else line.started?.reject(new Error(`the call closed before Gemini answered (${textOr(reason, 'closed')})`));
}

// Latency: from the last loud microphone frame while nothing plays, to the first sound of the next reply. Frames are
// 40 ms long and the voice starts 50 ms after it arrives, so the number is an upper bound.
function onFrame(line, frame) {
  if (!line.ready || line.done) return;
  if (!line.player.isPlaying() && levelOf(frame) > SPEECH_RMS) line.lastSpeechAt = performance.now();
  if (line.socket.readyState === WebSocket.OPEN) line.socket.send(frame);
}

function playAudio(line, event) {
  if (!line.ready || typeof event.data !== 'string') return;
  let samples;
  try {
    samples = samplesOf(event.data);
  } catch (error) {
    console.warn('A voice chunk could not be read:', error.message);
    return;
  }
  if (!line.replyOpen) {
    line.replyOpen = true;
    if (line.lastSpeechAt > line.replyEndAt) line.onEvent({ type: 'latency', ms: performance.now() - line.lastSpeechAt });
  }
  line.player.play(samples, rateOf(event.mimeType));
}

function endReply(line) {
  line.replyOpen = false;
  line.replyEndAt = performance.now();
}

function onMessage(line, data) {
  const event = parseEvent(data);
  if (!event || line.done) return;
  if (event.type === 'audio') return void playAudio(line, event);
  if (event.type === 'ended') return void finish(line, event.reason);
  if (event.type === 'error' && !line.ready) {
    return void line.started.reject(new Error(textOr(event.message, 'Gemini Live is not reachable')));
  }
  if (event.type === 'ready') {
    line.ready = true;
    startAmbience(line.voice);
    line.started.resolve();
  }
  if (event.type === 'interrupted') line.player.flush();
  if (event.type === 'interrupted' || event.type === 'turnComplete') endReply(line);
  if (line.ready) line.onEvent(event);
}

function openSocket(line, ticket) {
  return new Promise((resolve, reject) => {
    line.started = { resolve, reject };
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
    line.socket = new WebSocket(`${scheme}//${location.host}/live?ticket=${encodeURIComponent(ticket)}`);
    line.socket.onmessage = ({ data }) => onMessage(line, data);
    line.socket.onerror = () => console.warn('The live call socket reported an error; it closes next.');
    line.socket.onclose = (event) => finish(line, event.reason || 'closed');
  });
}

// After a promise the page hangs up once the confirmation has played; the Hang up button does it at once.
function hangUp(line, { afterPlayback = false } = {}) {
  if (line.done || line.hanging) return;
  line.hanging = true;
  setTimeout(() => {
    if (line.done) return;
    if (line.socket.readyState === WebSocket.OPEN) line.socket.send(JSON.stringify({ type: 'end' }));
    line.endTimer = setTimeout(() => finish(line, 'hangup'), END_TIMEOUT_MS);
  }, afterPlayback ? line.player.msLeft() + HANGUP_GRACE_MS : 0);
}

// bill: { id, contactId, amount, billDate, promisedDate, language }. Resolves with { hangUp } once Gemini answers.
export async function openLiveCall({ bill, onEvent }) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('the microphone works only on localhost or HTTPS');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: MIC });
  const line = { stream, onEvent, ready: false, done: false, released: false, hanging: false, started: null,
    socket: null, capture: null, voice: null, player: null, lastSpeechAt: 0, replyOpen: false, replyEndAt: 0, endTimer: null };
  try {
    line.capture = await startCapture(stream, (frame) => onFrame(line, frame));
    line.voice = new AudioContext();
    await line.voice.resume();
    line.player = createPlayer(line.voice);
    await openSocket(line, await postTicket(bill));
    return { hangUp: (options) => hangUp(line, options) };
  } catch (error) {
    line.done = true;
    release(line);
    throw error;
  }
}
