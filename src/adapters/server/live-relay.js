// The live relay: one browser socket in, one Gemini Live session out. The socket, the connect function and the timers
// are injected, so a test can drive the relay with fakes that replay recorded Gemini messages.
import { sessionSetup, initialLiveState, onGeminiMessage, resolvePending } from '../../application/live-call.js';

export const CALL_CAP_MS = 5 * 60 * 1000;
export const IDLE_HANGUP_MS = 20 * 1000;
export const TOOL_WAIT_MS = 2000;
const SPEECH_RMS = 500; // the PCM16 level above which a frame counts as speech
const KICKOFF = 'The buyer has picked up the phone. Start the call now.';
const INPUT_MIME = 'audio/pcm;rate=16000';
// The idle hang-up counts silence on both sides: the buyer speaking, or Gemini speaking or ending its turn.
const ACTIVITY = new Set(['heard', 'audio', 'turnComplete']);

export function frameHasSpeech(bytes) {
  const samples = Math.floor(bytes.length / 2);
  if (samples === 0) return false;
  let sum = 0;
  for (let i = 0; i < samples; i += 1) {
    const sample = bytes.readInt16LE(i * 2);
    sum += sample * sample;
  }
  return Math.sqrt(sum / samples) > SPEECH_RMS;
}

const parseEvent = (data) => {
  try { return JSON.parse(String(data)); } catch { return null; }
};

// Timers and the end of the call. `end` is safe to call more than once.
function callControl(socket, timers, capMs, onEnd) {
  const live = { ended: false, idle: null, tool: null, cap: null };
  const send = (event) => { if (!live.ended) socket.send(JSON.stringify(event)); };
  const end = (reason, closeSocket = true) => {
    if (live.ended) return;
    send({ type: 'ended', reason });
    live.ended = true;
    [live.cap, live.idle, live.tool].filter(Boolean).forEach((timer) => timers.clear(timer));
    onEnd();
    if (closeSocket) socket.close(1000, reason);
  };
  const resetIdle = () => {
    if (live.idle) timers.clear(live.idle);
    live.idle = timers.set(() => end('idle'), IDLE_HANGUP_MS);
  };
  live.cap = timers.set(() => end('cap'), capMs);
  resetIdle();
  return { live, send, end, resetIdle };
}

// capMs: the longest call; a public service may set it shorter than the 5 minutes.
export function createRelay({ connect, today, timers, log = () => {}, capMs = CALL_CAP_MS }) {
  return function handleCall(socket, ctx) {
    const setup = sessionSetup(ctx);
    let state = initialLiveState({ billId: ctx.bill.id });
    let session = null;
    const control = callControl(socket, timers, capMs, () => session?.close());
    const { live, send, end, resetIdle } = control;

    const apply = (effects) => effects.forEach((effect) => {
      if (effect.type === 'toolResponse') {
        session?.sendToolResponse({ functionResponses: [{ id: effect.id, name: effect.name, response: effect.response }] });
        send({ type: 'tool', name: effect.name, response: effect.response });
      } else send(effect);
      if (ACTIVITY.has(effect.type)) resetIdle();
    });
    const step = (next) => {
      state = next.state;
      apply(next.effects);
      if (state.pending && !live.tool) {
        live.tool = timers.set(() => { live.tool = null; step(resolvePending(state, today)); }, TOOL_WAIT_MS);
      }
      if (!state.pending && live.tool) { timers.clear(live.tool); live.tool = null; }
    };

    socket.on('message', (data, isBinary) => {
      if (live.ended) return;
      if (!isBinary) return void (parseEvent(data)?.type === 'end' && end('hangup'));
      const bytes = Buffer.from(data);
      session?.sendRealtimeInput({ audio: { data: bytes.toString('base64'), mimeType: INPUT_MIME } });
      if (frameHasSpeech(bytes)) resetIdle();
    });
    socket.on('close', () => end('closed', false));

    connect(setup, {
      onmessage: (message) => { if (!live.ended) step(onGeminiMessage(state, message, today)); },
      onerror: (error) => { log('gemini live error', error?.message); send({ type: 'error', message: 'Gemini Live reported an error' }); end('upstream-error'); },
      onclose: () => end('upstream-closed'),
    }).then((opened) => {
      if (live.ended) return void opened.close();
      session = opened;
      send({ type: 'ready', language: setup.language, opening: setup.opening.map(({ key, text, gloss }) => ({ key, text, gloss })) });
      return session.sendClientContent({ turns: [{ role: 'user', parts: [{ text: KICKOFF }] }], turnComplete: true });
    }).catch((error) => {
      log('gemini live connect failed', error?.message);
      send({ type: 'error', message: 'Gemini Live is not reachable' });
      end('connect-failed');
    });
  };
}
