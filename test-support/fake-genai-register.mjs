// Run a server with `node --import test-support/fake-genai-register.mjs server.js` and it talks to the fake, not Google.
import { register } from 'node:module';

register('./fake-genai-hooks.mjs', import.meta.url);
