// Gemini text-to-speech on the Gemini Enterprise Agent Platform. It signs in with the login of the machine, as the Live
// adapter does: application-default credentials on a laptop, the service account on Cloud Run. No key exists.
// The Gen AI SDK loads when the first line is spoken, and one client serves every line. Each request gets a timeout, so
// one slow line cannot hold the page's speech queue; the request it is given is never changed.
const loadSdk = () => import('@google/genai');

export function geminiSpeak({ project, location, timeoutMs, load = loadSdk }) {
  let client = null;
  return async (request) => {
    if (!client) {
      const { GoogleGenAI } = await load();
      client = new GoogleGenAI({ vertexai: true, project, location });
    }
    // A request may ask for a longer timeout (the warm-up when the server starts); otherwise the client's own applies.
    const timeout = request.config?.httpOptions?.timeout ?? timeoutMs;
    return client.models.generateContent({ ...request, config: { ...request.config, httpOptions: { timeout } } });
  };
}
