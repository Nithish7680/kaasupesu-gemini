// The Gemini Live connection on the Gemini Enterprise Agent Platform. It signs in with the login of the machine:
// application-default credentials on a laptop, the service account on Cloud Run. No key exists.
// This is the only file that imports the Gen AI SDK, and it loads the SDK when the first call starts.
// The SDK rewrites the tool declarations in place, so it gets a copy: the frozen core data stays as it is.
const loadSdk = () => import('@google/genai');

export function geminiConnect({ project, location, load = loadSdk }) {
  let client = null;
  return async (setup, callbacks) => {
    if (!client) {
      const { GoogleGenAI } = await load();
      client = new GoogleGenAI({ vertexai: true, project, location });
    }
    return client.live.connect({ model: setup.model, config: structuredClone(setup.config), callbacks });
  };
}
