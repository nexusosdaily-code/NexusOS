# Tiny Community Relay (`wls-community-relay`)

Run an independent, zero-database NexusOS mempool relay on a $5 VPS, Raspberry Pi, or home server alongside your static `wls-verifier` mirror.

## What this relay does (and does not do)

- **Self-custodial verification:** Every incoming transaction (`WLS_SELF_CUSTODIAL_TX/1`, or `/2` when it carries a `WLS_PQ_ENVELOPE/2` memo) is verified locally with **ML-DSA-65 (NIST FIPS 204)** directly against the sender's embedded public key and derived `wls1…` address.
- **Zero `wnsp.io` dependency:** The relay never calls `wnsp.io` to verify a signature and never needs an operator API key or account.
- **Wallet-address-only privacy:** The schema rejects extra fields (`username`, `email`, wave addresses, notes). Only `wls1…` / wallet addresses, amounts, nonces, timestamps, optional SHA-256 `payloadHash`, public key, and signature are admitted.
- **3-layer peer gossip without blind trust:**
  1. **Instant push-on-admit:** New verified transactions are pushed immediately to configured `RELAY_PEERS` (duplicates are ignored so gossip never loops).
  2. **Bandwidth-saving delta sync:** Relays compare `mempoolRoot` via `GET /mempool/ids` first; if roots already match, zero transactions are downloaded. Otherwise only missing `txId`s are fetched and independently re-verified with ML-DSA-65.
  3. **Automatic background sync:** When `RELAY_PEERS` is set, the relay runs a periodic delta sync every 30 seconds (`RELAY_SYNC_INTERVAL_MS`) to heal after restarts or network blips.
- **Honest boundary:** This relay verifies and propagates user-signed transaction intents. It does **not** hold custodial keys or automatically debit balances on `wnsp.io`.

## Quick start (Node.js 22+)

```bash
RELAY_PORT=8787 \
RELAY_LABEL="My Community Relay" \
RELAY_DATA_FILE="./relay-mempool.jsonl" \
RELAY_PEERS="https://relay-peer-1.example.org" \
RELAY_SYNC_INTERVAL_MS=30000 \
node scripts/wls-community-relay/relay.mjs
```

Put it behind Caddy, Nginx, or Cloudflare Tunnel for `https://` so phones can submit signed envelopes directly from the browser.

## Endpoints

- `GET /health` — relay status, peer count, auto-sync status, mempool count, and deterministic `mempoolRoot`
- `GET /mempool/ids` — lightweight sorted `txId` list + `mempoolRoot` for bandwidth-saving delta sync
- `GET /mempool` — sorted address-only signed envelopes + `mempoolRoot`
- `GET /mempool/tx/:txId` — single verified envelope lookup
- `POST /mempool/tx` — submit a `WLS_SELF_CUSTODIAL_TX/1` or `/2` JSON envelope (admits & pushes to peers)
- `POST /mempool/sync` — manually trigger delta sync from `RELAY_PEERS`
