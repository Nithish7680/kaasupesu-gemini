// A tiny fake of the Gemini Live server. It tests spike1.mjs with no network and no key.
// Run: node fake-live-server.mjs (port 8799). Then: LIVE_BASE_URL=http://localhost:8799 GEMINI_API_KEY=test node spike1.mjs developer
import { WebSocketServer } from 'ws';

const PORT = 8799;
const audio = { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: Buffer.alloc(4800).toString('base64') } }] } } };
const toolCall = { toolCall: { functionCalls: [{ id: 'fake-1', name: 'record_promise', args: { buyer_quote: 'tees tareekh tak kar denge' } }] } };
const usage = { usageMetadata: { promptTokensDetails: [{ modality: 'AUDIO', tokenCount: 400 }], responseTokensDetails: [{ modality: 'AUDIO', tokenCount: 600 }] } };

new WebSocketServer({ port: PORT }).on('connection', (socket) => {
  let timer;
  let answered = false;
  let interrupted = false;
  const send = (message) => socket.send(JSON.stringify(message));
  // 400 ms after the last input frame the fake model reacts: first a tool call, later a spoken reply.
  const react = () => (answered ? [audio, { serverContent: { turnComplete: true } }].forEach(send) : send(toolCall));
  socket.on('message', (data) => {
    const message = JSON.parse(data.toString());
    if (message.setup) return send({ setupComplete: {} });
    if (message.toolResponse) {
      answered = true;
      return [1, 2, 3].forEach(() => send(audio));
    }
    if (!message.realtimeInput) return undefined;
    if (answered && !interrupted) {
      interrupted = true;
      [{ serverContent: { interrupted: true } }, usage].forEach(send);
    }
    clearTimeout(timer);
    timer = setTimeout(react, 400);
    return undefined;
  });
});
console.log(`Fake Live server on ws://localhost:${PORT}`);
