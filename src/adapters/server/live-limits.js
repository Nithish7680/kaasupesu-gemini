// Spend caps for live calls on a public service: calls at once and new calls a day, for everyone together. Behind
// Cloud Run the server sees Google's addresses, not the caller's, so there is no cap per caller. The day turns at
// midnight in India. The counters live in memory, so the service runs as one instance.
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const dayOf = (ms) => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);

export function createCallLimits({ maxConcurrent, maxPerDay, now }) {
  const count = { day: dayOf(now()), admitted: 0, active: 0 };
  const turnDay = () => {
    const today = dayOf(now());
    if (today !== count.day) Object.assign(count, { day: today, admitted: 0 });
  };
  return {
    // Before a ticket is issued: null if the call may go ahead, or the reason it may not.
    admit() {
      turnDay();
      if (count.active >= maxConcurrent) return 'busy';
      if (count.admitted >= maxPerDay) return 'daily_limit';
      count.admitted += 1;
      return null;
    },
    hasRoom: () => count.active < maxConcurrent,
    opened() { count.active += 1; },
    closed() { count.active = Math.max(0, count.active - 1); },
  };
}
