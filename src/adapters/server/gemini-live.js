// The Gemini Live connection on the Gemini Enterprise Agent Platform. It signs in with the login of the machine:
// application-default credentials on a laptop, the service account on Cloud Run. No key exists.
// This is the only file that imports the Gen AI SDK, and it loads the SDK when the first call starts.
export function geminiConnect({ project, location }) {
  let client = null;
  return async (setup, callbacks) => {
    if (!client) {
      const { GoogleGenAI } = await import('@google/genai');
      client = new GoogleGenAI({ vertexai: true, project, location });
    }
    return client.live.connect({ model: setup.model, config: setup.config, callbacks });
  };
}
