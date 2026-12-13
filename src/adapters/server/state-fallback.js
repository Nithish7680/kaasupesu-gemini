// A Redis store backed by a memory store. A failing Redis (an error reply such as "max requests limit exceeded", a timeout,
// a dead connection) never fails a request: the memory store answers that call, one line is logged, and a short breaker keeps
// a dead Redis from slowing the calls that follow. After the window, one call tries Redis again; a good answer closes the
// breaker, so the service recovers by itself. The composed store never rejects.
// The caps never fail open, but they can double: the memory store starts at zero, so for the day of an outage a cap can admit
// up to its size in Redis and up to its size again in memory.
// A process budget caps the commands sent to Redis in a day (it is metered on a free plan). When it is spent, memory answers
// until midnight in India.
import { STATE_METHODS, dayOf } from '../../application/state-port.js';

export const BREAKER_OPEN_MS = 5000;

export function withFallback(primary, fallback, { now = Date.now, openMs = BREAKER_OPEN_MS, dailyCommands = Infinity, log = console.error } = {}) {
  let openUntil = 0; // 0: closed. Otherwise Redis is not asked before this time.
  let failing = false; // true from the first failure until a good answer: one log line for each outage
  let budget = { day: '', sent: 0, announced: false };

  function withinBudget() {
    const day = dayOf(now());
    if (budget.day !== day) budget = { day, sent: 0, announced: false };
    if (budget.sent < dailyCommands) return true;
    if (!budget.announced) {
      budget = { ...budget, announced: true };
      log(`[state] The Redis budget for today (${dailyCommands} commands) is spent: using memory until midnight in India`);
    }
    return false;
  }

  function mayAsk() {
    if (openUntil === 0) return true;
    if (now() < openUntil) return false;
    openUntil = now() + openMs; // the window is over: this call is the probe, and the calls beside it stay on memory
    return true;
  }

  async function viaPrimary(method, args) {
    if (!withinBudget() || !mayAsk()) return fallback[method](...args);
    budget = { ...budget, sent: budget.sent + 1 };
    try {
      const result = await primary[method](...args);
      openUntil = 0;
      if (failing) {
        failing = false;
        log('[state] Redis recovered: using it again');
      }
      return result;
    } catch (err) {
      openUntil = now() + openMs;
      if (!failing) {
        failing = true;
        log(`[state] Redis failed (${err.message}): using memory, and trying Redis again in ${openMs / 1000} s`);
      }
      return fallback[method](...args);
    }
  }

  const methods = Object.fromEntries(STATE_METHODS.map((name) => [name, (...args) => viaPrimary(name, args)]));
  return Object.freeze({
    ...methods,
    // A ticket or a slot made in memory during an outage must still work after Redis is back. And a put that timed out can
    // have reached Redis as well as memory. So both stores are always asked, and the first answer wins.
    take: async (key) => {
      const fromRedis = await viaPrimary('take', [key]);
      const fromMemory = await fallback.take(key);
      return fromRedis ?? fromMemory;
    },
    release: async (key, token) => {
      await viaPrimary('release', [key, token]);
      await fallback.release(key, token);
    },
  });
}
