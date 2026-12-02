// The Gemini Live adapter, with a fake SDK. The real SDK rewrites the tool declarations in place when it opens a
// session (found by scripts/live-check.mjs on 2 Dec), and the core keeps its data frozen. The adapter must hand the
// SDK a copy, so the frozen core data stays as it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { geminiConnect } from '../src/adapters/server/gemini-live.js';
import { sessionSetup } from '../src/application/live-call.js';
import { CONTACTS, OWNER, TODAY } from '../src/lines.js';

const RAMESH_BILL = { id: 'b-ramesh', contactId: 'ramesh', amount: 40000, billDate: '2026-10-12', promisedDate: null,
  paid: false, disputed: false, language: 'hi', calls: [] };

function fakeSdk(seen) {
  class GoogleGenAI {
    constructor(options) { seen.options = options; }

    get live() {
      return {
        connect: async ({ model, config }) => {
          const [declaration] = config.tools[0].functionDeclarations;
          declaration.parameters = { rewritten: true }; // what the real SDK does to its input
          seen.model = model;
          return { opened: true };
        },
      };
    }
  }
  return async () => ({ GoogleGenAI });
}

test('the adapter signs in to the Agent Platform and hands the SDK a copy of the frozen setup', async () => {
  const seen = {};
  const setup = sessionSetup({ bill: RAMESH_BILL, contact: CONTACTS.find((c) => c.id === 'ramesh'), owner: OWNER, today: TODAY });
  const connect = geminiConnect({ project: 'p', location: 'asia-south1', load: fakeSdk(seen) });
  assert.deepEqual(await connect(setup, {}), { opened: true });
  assert.deepEqual(seen.options, { vertexai: true, project: 'p', location: 'asia-south1' });
  assert.equal(seen.model, setup.model);
  assert.equal(setup.config.tools[0].functionDeclarations[0].parameters.type, 'OBJECT', 'the core data is unchanged');
});
