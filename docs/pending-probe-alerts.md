# Pending Telegram probe buttons

This policy bounds **process-local callback memory only**. It does not change
probe counters, their database retention, dynamic blocks, alert thresholds, or
restart persistence.

## Capacity and expiry

- Keep at most **1,000 pending buttons per server process**, shared between
  referer and User-Agent alerts. This fixed budget bounds distinct-identity
  floods independently of the probe counter cleanup policy.
- Each button expires **24 hours after creation**, preserving the previous
  lifetime. Access does not refresh it.
- Before insertion, discard expired entries. At capacity, evict the oldest
  pending entry (FIFO), not the most recently clicked or accessed identity.
  An evicted button cannot block anything.
- Store only a validated opaque block identity, its field and its deadline.
  There are no retained raw headers, processed-button tombstones, or per-button
  timeouts. There is at most **one unref'd expiry timer** for the entire cache;
  it is released when the cache empties.
- The timer targets the nearest expiry. If the event loop delays it, an
  authorised click still checks the deadline synchronously and rejects a
  button at or after expiry. New insertions also remove expired entries.
- Network failures and HTTP-rejected sends remove their pending entry.
  In-flight send attempts count against capacity.

## Authorisation and matching

The sender must match `TELEGRAM_ADMIN_ID` before consuming any pending entry.
The callback carries only `blk_` plus a cryptographically random 128-bit ID
(36 ASCII bytes total). New IDs are checked against current entries rather than
overwriting a matching ID.

An authorised callback synchronously takes its entry before asynchronous
database work. Concurrent clicks cannot save it twice, and overflow while that
save is in flight cannot replace the captured identity. Only the stored field
and opaque identity determine the versioned dynamic block; Telegram message
text is not matching evidence. Existing matching rules remain unchanged:
URL referers cover the hostname and subdomains; non-URL referers and User-Agents
match their complete identities.

Processed, expired, evicted, unknown and pre-restart IDs all return the existing
“Already processed or expired” feedback without database writes. Restart drops
the cache; it deliberately does **not** restore old buttons. Durable callback
recovery is separate work. Fresh random IDs prevent an old button from being
reassigned to a new identity.

As before, a failed database save consumes the button and returns a generic
failure without exposing database errors. This cache does not add retry or
delivery guarantees.

## Verification

`server/telegram-bot-probe-alert.test.ts` uses synthetic time, opaque fixtures,
mocked Telegram transport and mocked database/cache-invalidation boundaries.
It covers repeated capacity overflow, FIFO survivors, exact and staggered
expiry, delayed timers, authorised and unauthorised callbacks, replay,
in-flight persistence during overflow, transport failures and module restart.
No real Telegram requests, block-list writes or application startup are needed.

Run:

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server server/telegram-bot-probe-alert.test.ts server/probe-privacy.test.ts
npm run check:types
```
