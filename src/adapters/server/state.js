// Chooses the state store from the environment. With no REDIS_URL it is the memory store (the keyless path of the judges
// is unchanged, and the redis package is not even loaded). With one, it is Redis with the memory store behind it.
import { withFallback } from './state-fallback.js';
import { connectRedisState, redisLabel } from './state-redis.js';

const DEFAULTS = Object.freeze({ prefix: 'kp:', timeoutMs: 800, bytesTimeoutMs: 3000, maxValueBytes: 900_000, dailyCommands: 15_000, fillsPerDay: 150 });
const wholeNumber = (value, fallback) => (Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : fallback);
// A budget may be 0, which stops the use of Redis for that job.
const budget = (value, fallback) => (value === '0' ? 0 : wholeNumber(value, fallback));

export function readRedisConfig(env) {
  return {
    url: env.REDIS_URL ?? '',
    prefix: env.REDIS_PREFIX || DEFAULTS.prefix,
    timeoutMs: wholeNumber(env.REDIS_TIMEOUT_MS, DEFAULTS.timeoutMs),
    bytesTimeoutMs: wholeNumber(env.REDIS_BYTES_TIMEOUT_MS, DEFAULTS.bytesTimeoutMs),
    maxValueBytes: wholeNumber(env.REDIS_MAX_VALUE_BYTES, DEFAULTS.maxValueBytes),
    dailyCommands: budget(env.REDIS_DAILY_COMMANDS, DEFAULTS.dailyCommands),
    fillsPerDay: budget(env.REDIS_FILLS_PER_DAY, DEFAULTS.fillsPerDay),
  };
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

// A loopback name or address, or an address in a private range (10/8, 172.16/12, 192.168/16, link-local, and the IPv6 forms).
// Other names are not private: a name can lead anywhere.
export function isPrivateHost(host) {
  const name = String(host).replace(/^\[|\]$/g, '').toLowerCase();
  if (name === 'localhost' || name === '::1') return true;
  const v4 = IPV4.exec(name);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    if ([a, b, c, d].some((part) => part > 255)) return false;
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  return /^f[cd][0-9a-f]{2}:/.test(name) || /^fe80:/.test(name);
}

// Returns { store, shared, label, check, close, fillsPerDay }. `store` is what the limits and tickets use. `shared` is the
// second tier of the speech cache: null when there is no Redis. A problem with Redis never stops the server: it logs once
// and runs on memory.
export async function selectState({ env, memory, log = console.error, load, checkTimeoutMs }) {
  const onMemory = { store: memory, shared: null, label: 'memory', check: async () => null, close: () => {} };
  const config = readRedisConfig(env);
  if (!config.url) return onMemory;
  let label;
  let url;
  try {
    url = new URL(config.url);
    label = `Redis (${redisLabel(config.url)})`;
  } catch {
    log('[state] REDIS_URL is not a valid URL (it is not shown here): using memory');
    return onMemory;
  }
  if (url.protocol === 'redis:' && !isPrivateHost(url.hostname)) {
    log('[state] REDIS_URL uses redis:// with no TLS for a host that is not on a private network: use rediss://. The URL is not shown here. Using memory');
    return onMemory;
  }
  try {
    const redis = await connectRedisState({ ...config, ...(load ? { load } : {}), ...(checkTimeoutMs ? { checkTimeoutMs } : {}) });
    const store = withFallback(redis.store, memory, { log, dailyCommands: config.dailyCommands });
    return { store, shared: store, label, check: redis.check, close: redis.close, fillsPerDay: config.fillsPerDay };
  } catch (err) {
    log(`[state] ${err.message}: using memory`);
    return onMemory;
  }
}
