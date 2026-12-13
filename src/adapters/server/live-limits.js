// Spend caps on a public service: calls at once and new calls a day, for everyone together. Behind Cloud Run the server
// sees Google's addresses, not the caller's, so there is no cap per caller. The day turns at midnight in India. The
// counters live in a state store: memory, or Redis when a service runs with REDIS_URL. Once a cap is reached for the day,
// the limit refuses at once, with no command to the store, until midnight in India.
import { DAY_KEY_TTL_S, capKey, dayOf, slotsKey } from '../../application/state-port.js';

// A slot is held from the socket's open to its close, so it must outlive the longest call: a crashed server frees it.
const NO_SLOT_NEEDED = 'no-slot-needed';
export const DEFAULT_SLOT_TTL_MS = 6 * 60 * 1000;

// `name` keeps one limit apart from another in a shared store. maxConcurrent: Infinity needs no slots, and a cap of 0
// refuses at once, so neither asks the store anything.
export function createCallLimits({ name, maxConcurrent, maxPerDay, now, store, slotTtlMs = DEFAULT_SLOT_TTL_MS, log = console.error }) {
  const slots = slotsKey(name);
  const hasRoom = async () => !Number.isFinite(maxConcurrent) || (await store.active(slots)) < maxConcurrent;
  let spentDay = ''; // the day on which the store said the cap is reached: a day count never goes down, so it is not asked again
  return {
    // Before a ticket is issued: null if the call may go ahead, or the reason it may not.
    async admit() {
      const at = now();
      if (spentDay === dayOf(at)) return 'daily_limit';
      if (!(await hasRoom())) return 'busy';
      if (maxPerDay <= 0) return 'daily_limit';
      const { ok } = await store.incrCapped(capKey(name, at), maxPerDay, DAY_KEY_TTL_S);
      if (!ok) spentDay = dayOf(at);
      return ok ? null : 'daily_limit';
    },
    hasRoom,
    // When the socket opens: a slot token, or null if the calls at once are at the cap. One atomic step.
    async open() {
      if (!Number.isFinite(maxConcurrent)) return NO_SLOT_NEEDED;
      const { ok, token } = await store.acquire(slots, maxConcurrent, slotTtlMs);
      return ok ? token : null;
    },
    // When the socket closes. It never throws, because it runs inside a socket event.
    async closed(token) {
      if (token === NO_SLOT_NEEDED) return;
      try {
        await store.release(slots, token);
      } catch (err) {
        log(`[limits] could not release a slot of "${name}": ${err.message}`);
      }
    },
  };
}
