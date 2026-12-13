// A stand-in for @google/genai in a child server of a test (see fake-genai-register.mjs). Each answer is a tiny WAV that
// holds the number of the call that made it, so a test can tell a cached answer from a new Gemini call.
let calls = 0;

// A WAV the cache accepts: a 44 byte header with the right sizes, then 5,000 bytes that start with the label.
function wavOf(label) {
  const payload = Buffer.alloc(5000);
  payload.write(label, 'latin1');
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(36 + payload.length, 4);
  header.write('WAVEfmt ', 8, 'latin1');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'latin1');
  header.writeUInt32LE(payload.length, 40);
  return Buffer.concat([header, payload]);
}

export class GoogleGenAI {
  // A live session that never answers: a call that opens stays open until the browser closes it.
  live = { connect: () => new Promise(() => {}) };

  models = {
    generateContent: async (request) => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 150));
      const text = request.contents[0].parts[0].text;
      const bytes = text === 'broken' ? Buffer.from('this is not audio') : wavOf(`call-${calls}-${text}`);
      return { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: bytes.toString('base64') } }] } }] };
    },
  };
}
