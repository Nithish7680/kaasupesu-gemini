// The state store on Redis (node-redis). One round trip for each port method, and only simple commands: INCR, EXPIRE, GET,
// SET with a time to live, GETDEL, ZCOUNT, ZREM, PING, and EVAL for the two steps that must be atomic. Every command has a
// timeout of its own (a short one for counters, tickets and slots, a long one for cache bytes), because a Redis far away
// answers in tens of milliseconds and a 1 MB line takes a few hundred. The Redis URL and its password never leave this file.
import { randomBytes } from 'node:crypto';

const CONNECT_TIMEOUT_MS = 3000;
const CHECK_TIMEOUT_MS = 3000;
const MAX_RECONNECT_DELAY_MS = 3000;
const DEFAULT_PORT = 6379;
const AUTH_ERROR = /^(WRONGPASS|NOAUTH|NOPERM)\b/;

// Count up to the cap, atomically. The first count sets the life of the key. Returns { 1 if counted, the count }.
const INCR_CAPPED = `
local count = tonumber(redis.call('GET', KEYS[1]) or '0')
if count >= tonumber(ARGV[1]) then return {0, count} end
count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[2]) end
return {1, count}`;

// A sorted set of slots, scored by the time each one expires: drop the expired, refuse at the maximum, add one.
const ACQUIRE = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
redis.call('ZADD', KEYS[1], tonumber(ARGV[1]) + tonumber(ARGV[3]), ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
return 1`;

// What the client is made with. TLS comes from the rediss: scheme: setting it too would put the URL in an error message.
export function redisClientOptions(url) {
  return { url, disableOfflineQueue: true, socket: { connectTimeout: CONNECT_TIMEOUT_MS, reconnectStrategy: reconnectDelay } };
}

// Wait longer after each failure, up to 3 s, and never stop: a Redis that comes back is used again. A wrong password stops
// the client, because asking again and again would only spend the commands of a metered plan.
export function reconnectDelay(retries, cause) {
  if (AUTH_ERROR.test(String(cause?.message ?? ''))) return cause;
  return Math.min(200 * (retries + 1), MAX_RECONNECT_DELAY_MS);
}

export function redisLabel(url) {
  const { hostname, port } = new URL(url);
  return `${hostname}:${port || DEFAULT_PORT}`;
}

// The reason for a failure, with the URL and the password taken out wherever they appear.
export function describeError(err, url) {
  const message = typeof err?.message === 'string' ? err.message : String(err);
  let text = err?.code && !message.includes(String(err.code)) ? `${err.code}: ${message}` : message;
  let password = '';
  try { password = new URL(url).password; } catch { /* a URL that does not parse has no password to hide */ }
  const secrets = [url, password, password && decodeURIComponent(password)].filter(Boolean);
  for (const secret of secrets) text = text.split(secret).join('***');
  return text;
}

function withTimeout(ms, command) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms); });
  return Promise.race([Promise.resolve().then(command), timeout]).finally(() => clearTimeout(timer));
}

function parseCapped(reply) {
  if (!Array.isArray(reply) || reply.length !== 2 || !Number.isInteger(reply[1]) || ![0, 1].includes(reply[0])) {
    throw new Error('unexpected reply from the counter script');
  }
  return { ok: reply[0] === 1, count: reply[1] };
}

// `client` runs the commands; `bytesClient` is the same connection set to return Buffers, so a WAV comes back whole.
export function createRedisState({ client, bytesClient, prefix, timeoutMs, bytesTimeoutMs, maxValueBytes, now = Date.now,
  newToken = () => randomBytes(8).toString('hex'), describe = (err) => err?.message ?? String(err) }) {
  const at = (key) => `${prefix}${key}`;
  const run = (label, ms, command) => withTimeout(ms, command).catch((err) => { throw new Error(`${label}: ${describe(err)}`); });

  return {
    async incrCapped(key, cap, ttlSeconds) {
      return parseCapped(await run('incrCapped', timeoutMs, () => client.eval(INCR_CAPPED, { keys: [at(key)], arguments: [String(cap), String(ttlSeconds)] })));
    },

    async active(key) {
      return run('active', timeoutMs, () => client.zCount(at(key), `(${now()}`, '+inf'));
    },

    async acquire(key, max, ttlMs) {
      const token = newToken();
      const reply = await run('acquire', timeoutMs, () => client.eval(ACQUIRE, { keys: [at(key)], arguments: [String(now()), String(max), String(ttlMs), token] }));
      return reply === 1 ? { ok: true, token } : { ok: false };
    },

    async release(key, token) {
      await run('release', timeoutMs, () => client.zRem(at(key), token));
    },

    async put(key, value, ttlMs) {
      await run('put', timeoutMs, () => client.set(at(key), JSON.stringify(value), { expiration: { type: 'PX', value: ttlMs } }));
    },

    // GETDEL reads and deletes in one step, so two servers cannot both take the same ticket.
    async take(key) {
      const json = await run('take', timeoutMs, () => client.getDel(at(key)));
      try { return typeof json === 'string' ? JSON.parse(json) : null; } catch { return null; }
    },

    async getBytes(key) {
      const bytes = await run('getBytes', bytesTimeoutMs, () => bytesClient.get(at(key)));
      return Buffer.isBuffer(bytes) ? bytes : null;
    },

    // A value over the limit of the plan stays out of Redis: no command is sent for it.
    async setBytes(key, bytes, ttlSeconds) {
      if (bytes.length > maxValueBytes) return;
      await run('setBytes', bytesTimeoutMs, () => client.set(at(key), bytes, { expiration: { type: 'EX', value: ttlSeconds } }));
    },
  };
}

// Makes the client and starts connecting, but never waits for Redis: the server must start, and serve from memory, even if
// Redis is slow or down. check() is the startup self-check (connect and one PING, with a timeout); it never throws.
export async function connectRedisState({ url, prefix, timeoutMs, bytesTimeoutMs, maxValueBytes, checkTimeoutMs = CHECK_TIMEOUT_MS,
  load = () => import('redis') }) {
  const { createClient, RESP_TYPES } = await load();
  let client;
  try {
    client = createClient(redisClientOptions(url));
  } catch {
    throw new Error('REDIS_URL cannot be used to make a Redis client'); // the real message can hold the URL
  }
  client.on('error', () => {}); // an unhandled 'error' would end the process; the fallback and the check report failures
  const connecting = client.connect();
  connecting.catch(() => {});
  const describe = (err) => describeError(err, url);
  const store = createRedisState({ client, bytesClient: client.withTypeMapping({ [RESP_TYPES.BLOB_STRING]: Buffer }), prefix,
    timeoutMs, bytesTimeoutMs, maxValueBytes, describe });
  const check = async () => {
    const started = Date.now();
    try {
      await withTimeout(checkTimeoutMs, async () => { await connecting; await client.ping(); });
      return { ok: true, ms: Date.now() - started };
    } catch (err) {
      return { ok: false, reason: describe(err) };
    }
  };
  return { store, check, close: () => client.destroy() };
}
