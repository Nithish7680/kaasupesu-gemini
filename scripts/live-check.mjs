// End-to-end check of a live call without a browser. It starts server.js with LIVE_CALLS=1, asks for a ticket, opens
// the /live socket as the page does, waits for the opening lines of KaasuPesu, plays the Hindi promise clip of Spike 1
// as the buyer, and waits for the reply. It talks to real Gemini, so each run costs a few paise.
// Needs: npm ci, `gcloud auth application-default login`, GOOGLE_CLOUD_PROJECT in .env, `sh spikes/spike1/make-clips.sh`.
// Run: node scripts/live-check.mjs
import { readFileSync } from 'node:fs';
import { RAMESH_BILL } from './live-eval-cases.mjs';
import { observe } from './live-eval-score.mjs';
import { requestTicket, runCall, startServer } from './live-lib.mjs';

const PORT = Number(process.env.LIVE_CHECK_PORT) || 8798;
const CLIP = new URL('../spikes/spike1/clips/promise.pcm', import.meta.url);

function report(seen) {
  console.log(`outcome: ${seen.outcome}`);
  console.log(`opening: ${seen.opening.slice(0, 200) || '(nothing)'}`);
  console.log(`heard: ${seen.heard || '(nothing)'}`);
  console.log(`tool: ${seen.toolResults.join(', ') || '(no tool call)'}; promise: ${seen.promiseDate ?? '(none)'}`);
  console.log(`first reply audio: ${seen.replyMs ?? '?'} ms after the speech ended`);
  console.log(`said: ${seen.reply.slice(0, 300) || '(nothing)'}`);
  console.log(`Gemini audio, all turns: USD ${seen.usd.toFixed(4)} at list price`);
  const pass = seen.promiseDate === '2026-11-30' && seen.toolResults.includes('recorded');
  console.log(pass ? 'PASS' : 'FAIL');
  return pass;
}

const server = await startServer(PORT);
try {
  const call = await runCall({ port: PORT, ticket: await requestTicket(PORT, RAMESH_BILL), clip: readFileSync(CLIP) });
  process.exitCode = report(observe(call)) ? 0 : 1;
} catch (error) {
  console.error(`live-check failed: ${error.message}`);
  process.exitCode = 2;
} finally {
  server.kill();
}
