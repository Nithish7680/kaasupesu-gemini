// The state port: what the server needs to keep outside one request. It is a plain object of async methods, so the
// memory adapter and the Redis adapter are interchangeable, and a test can pass a fake. No class, no base type.
//
//   incrCapped(key, cap, ttlSeconds) -> { ok, count }   Count up to `cap`, atomically. When the count is at the cap,
//                                       { ok: false, count: cap } and the count does not move. The first count sets the TTL.
//   active(key)                      -> number          Slots now held under `key`, expired ones not counted.
//   acquire(key, max, ttlMs)         -> { ok, token }   Take one of `max` slots, atomically. A slot that is not released
//                                       expires after `ttlMs`, so a crashed server frees it. No room: { ok: false }.
//   release(key, token)              -> void            Give a slot back. An unknown token does nothing.
//   put(key, value, ttlMs)           -> void            Keep a JSON value for `ttlMs`.
//   take(key)                        -> value | null    Read and delete in one step: a value is taken once. null if gone.
//   getBytes(key)                    -> Buffer | null   A cache read. The caller must not change the Buffer.
//   setBytes(key, bytes, ttlSeconds) -> void            A cache write. A store may refuse bytes it cannot hold.
//
// Keys here carry no prefix: an adapter that shares a database adds its own. The adapters live in src/adapters/server.
export const STATE_METHODS = Object.freeze(['incrCapped', 'active', 'acquire', 'release', 'put', 'take', 'getBytes', 'setBytes']);

export const isStatePort = (candidate) => STATE_METHODS.every((name) => typeof candidate?.[name] === 'function');

// A day counter lives 36 hours, so it is gone soon after its day has turned.
export const DAY_KEY_TTL_S = 36 * 60 * 60;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// The day turns at midnight in India, which is 18:30 UTC.
export const dayOf = (ms) => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);

export const capKey = (name, ms) => `cap:${name}:${dayOf(ms)}`;
export const slotsKey = (name) => `slots:${name}`;
export const ticketKey = (id) => `ticket:${id}`;
export const speechKey = (digest) => `tts:${digest}`;
