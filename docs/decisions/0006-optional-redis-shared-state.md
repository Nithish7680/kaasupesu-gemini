---
type: decision
status: proposed
date: 2026-12-13
ste: true
---

# 0006 Optional Redis shared state

Job of this note: record why the server can keep its state in Redis, how it falls back to memory, and what it costs.

## Context

The Cloud Run service keeps three things in memory: the spend caps, the one-use call tickets and the slots of the calls at once. So it must run as one instance. A restart or a deploy sets the caps to zero again.

Nothing caches the speech of Gemini TTS. The text of each line is always the same, and every demo asks for the same lines. Each repeat costs 1 to 3 seconds, one cap slot and some money.

The owner chose the free plan of Upstash for Redis. It gives 500,000 commands a month and 256 MB. One request can hold 1 MB or more. The owner measured a TLS round trip of 41 to 81 ms from India, and 300 to 580 ms for a value of 600,000 to 1,200,000 bytes.

## Decision

The server uses Redis only when the variable `REDIS_URL` has a value. With no URL, the server keeps its state in memory, as before. The keyless `docker compose up` path does not change, and the server does not load the `redis` package.

A small port in `src/application/state-port.js` names the eight methods that the server needs. Two adapters meet it: `state-memory.js` and `state-redis.js`. The function `withFallback` joins them.

- A Redis error, a timeout or a dead connection never fails a request. The memory store answers that call.
- The server logs one line for each outage and opens a breaker for 5 seconds. One call then tries Redis again, and a good answer closes the breaker.
- The caps never fail open. The memory counters cap the calls while Redis is down.
- A ticket or a slot made in memory still works after Redis returns, because `take` and `release` look in memory too.
- Start-up waits at most 3 seconds for one PING. A failed check writes one log line, and the server runs on memory until Redis answers.
- The log never shows the URL or the password.
- The server refuses a plain `redis://` URL, unless its host is a loopback name or an address in a private range. It then runs on memory.
- When a cap reaches its size for the day, the limit refuses at once with no command to Redis, until midnight in India. A day count never goes down.
- The server sends at most `REDIS_DAILY_COMMANDS` commands to Redis in a day. When the budget ends, memory answers until midnight in India, and the log says so once.
- The server asks both stores for a ticket, and the first answer wins. A put that timed out can reach both stores, and a ticket must work once.

The speech cache has two tiers. The first tier is a bounded LRU in the process (256 lines, 48 MB). The second tier is Redis. The server asks the first tier, then the second tier, then Gemini.

A hit in the second tier fills the first tier. A miss answers the browser at once and writes to Redis in the background.

- The key is `sha256` of a version number, the model, the voice, the style and the text. A change of the version makes every old line miss. The time to live is 1 day.
- A hit spends no cap slot and makes no Gemini call.
- Identical requests that run together share one Gemini call and one cap slot.
- The server writes a line only if it is a sane WAV. It needs more than 4 KB, a RIFF size equal to the length minus 8, and a data chunk that is not empty. It checks the same on each read.
- A line over 1 MB is never cached. A line over `REDIS_MAX_VALUE_BYTES` (900,000 by default) stays in the first tier only.
- The writes to Redis have a budget of `REDIS_FILLS_PER_DAY` for each day in India. Over it, a new line goes to the first tier only.

## Settings

| Variable | Default | Job |
|---|---|---|
| `REDIS_URL` | empty | The `rediss://` URL. Empty means memory only |
| `REDIS_PREFIX` | `kp:` | The start of every key |
| `REDIS_TIMEOUT_MS` | `800` | The limit for a counter, a ticket or a slot |
| `REDIS_BYTES_TIMEOUT_MS` | `3000` | The limit for a cache read or write |
| `REDIS_MAX_VALUE_BYTES` | `900000` | The largest cache entry that goes to Redis |
| `REDIS_DAILY_COMMANDS` | `15000` | The commands that one process sends to Redis in a day in India. `0` stops the use of Redis |
| `REDIS_FILLS_PER_DAY` | `150` | The speech lines that one process writes to Redis in a day in India. `0` keeps the lines in memory |

The keys are `kp:cap:<name>:<day in India>` with a life of 36 hours, `kp:slots:<name>`, `kp:ticket:<id>` and `kp:tts:<sha256>`.

## Commands

Each method of the port is one round trip. The server never sends a PING after start-up and never polls. The numbers below come from a real Redis and its `INFO commandstats` output.

| Operation | Round trips | Commands on the Redis server |
|---|---|---|
| Speech line, hit in the process | 0 | 0 |
| Speech line, hit in Redis only | 1 | 1 |
| Speech line, miss | 3 | 6 |
| One request to `GEMINI_STT` or `GEMINI_READ` | 1 | 3 |
| One live call, all steps | 6 | 13 |
| Start-up | 1 PING | about 5 with the handshake |

The count on the server is the cautious figure, because a Lua script counts its inner commands there. Upstash can count a script as one command.

## Budget

The free plan gives 500,000 commands a month. The caps in the deploy script limit the worst day to 30 live calls, 1,000 speech misses, 300 transcriptions and 300 note reads. That is about 8,200 commands a day, or 246,000 a month. Half of the plan stays free.

A typical demo has one live call, two notes and a dozen speech lines, which hit the process after the first. It costs about 25 commands. The plan allows about 20,000 such demos.

A person who sends many requests for lines that nobody cached can try to spend the plan. Three limits stop this. A limit at its size for the day refuses at once with no command. Each process sends at most 15,000 commands a day, which is 465,000 in 31 days. The server writes at most 150 new lines a day to Redis.

When Upstash refuses a command, the breaker opens and memory answers. The service stays up, and each instance keeps its caps.

## Setup

1. Sign up at Upstash with a personal login. Do not add a payment card.
2. Create one free Redis database in the region nearest India.
3. Copy the `rediss://` URL.
4. Write it in the file `.env` in the root of the checkout as `REDIS_URL=...`. Git ignores this file.
5. Run `sh scripts/deploy-cloud-run.sh`. The script sends the URL to Cloud Run and never prints it.

We do not use Google Memorystore. It costs money every hour, also with no visitors.

## Reasons

Redis makes the caps survive a restart and a deploy. It lets a second instance share the tickets, the slots and the caps. It also keeps the speech cache after a restart.

A cache hit in the process costs no network call. So most hits cost no Redis command, and the budget stays small.

The `redis` package (node-redis, version 6.4.0, pinned) is the one new dependency. Redis publishes it. It brings five `@redis/*` packages. The server loads it only when `REDIS_URL` has a value. A hand-written client for the Redis wire format, with TLS and reconnects, is more code to read and to trust.

## Results

The service can run on more than one instance. The deploy script still sets `--max-instances 1`, because nobody tested two instances.

A live call gives its slot back when its socket closes, however the call ends. A slot that a crash leaves behind expires after the longest call plus 60 seconds. A restart no longer resets the caps when Redis works. A ticket that the server made during an outage in memory does not work on another instance.

While Redis is down, each instance counts its own caps in memory. During an outage the total can reach the Redis count plus the memory count of each instance.

The service stores a secret (the URL) in a Cloud Run variable. A person with access to the project can read it. Use Secret Manager if more people get access.

## Known limits

- The cache and the tickets share one connection and one breaker. A slow cache transfer can send a ticket to memory for 5 seconds.
- A command that times out can still reach Redis. A timed-out `acquire` can leave a slot in Redis until its time to live. That is 240 seconds at the deploy values.
- The caps can double for one day. During an outage the memory counters start at zero, and Redis keeps its own count.
- The URL is a plain Cloud Run environment variable. Secret Manager is the safer way, and we did not do it.
- Nobody tested how Upstash evicts keys, or what the plan does when the monthly quota ends.
