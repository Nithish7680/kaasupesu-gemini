// Which voice speaks a line, and what each request carries. Gemini speaks every line, the owner's and the buyer's.
// ElevenLabs is only a fallback, for someone who sets its key, and the browser's own voice always speaks last.
const ROUTES = Object.freeze({ elevenlabs: '/api/tts', gemini: '/api/gemini-tts' });

// The voices to try for a line, best first.
export const voiceEngines = (config) => [config.geminiTts && 'gemini', config.tts && 'elevenlabs'].filter(Boolean);

// The owner's phone and the buyer's phone have a voice each: only the owner's replies are "owner", and every line
// of the call is heard on the buyer's phone.
export const roleOf = (who) => (who === 'owner' ? 'owner' : 'buyer');

export function ttsRequestFor(engine, speak, who) {
  const body = { text: speak.text, language: speak.lang, tone: speak.tone ?? null };
  return { route: ROUTES[engine], body: engine === 'gemini' ? { ...body, role: roleOf(who) } : body };
}
