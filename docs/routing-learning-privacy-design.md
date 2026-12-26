# Routing that learns from traffic — privacy design (Phase 1)

**Status: proposal awaiting founder approval. Nothing in this document is
implemented.** It does not authorise collecting, storing or learning from real
traffic, or changing the Spectral Routing Engine, the Learning Lab, server routes,
the database, financial workflows, the WLS Verifier or the project licence.
It is a design for later phases to follow once the founder approves it and
separately approves each phase.

## Summary for the founder

The founder's rule (30 November 2026): *no identities or wave addresses may pass
through the safety net or workflow; wallet addresses only, and only in financial
records.* For routing, this design goes one step further: **wallet addresses
are also excluded**, because routing has no financial purpose.

In plain terms the proposal is:

1. The router learns only **how well each node delivered to each wide band**:
   counts of delivered and failed, retry counts and coarse delay groups.
2. It **counts, then discards**. Each delivery outcome increments an in-memory
   total for the current hour and is then forgotten. No per-delivery record is
   ever written.
3. A total is **used only when the crowd is large enough** (proposed: at least
   50 deliveries, from at least 3 relaying nodes, in one hour and one band).
   Smaller totals are dropped, never carried forward.
4. Every learned weight change becomes a **signed `.wlsproof` record** that lists
   only those totals, so anyone can check it offline in the WLS Verifier and see
   that it contains nothing personal.
5. **Automatic checks** in later phases must reject any record containing a
   forbidden field or a total below the minimum crowd size.

The decisions the founder still needs to make are listed in
[Founder decisions needed](#8-founder-decisions-needed).

## 1. Today's routing data (inventory)

Reviewed source, 30 November 2026. No live data was read.

### 1.1 Spectral Routing Engine page (`artifacts/nexusos/src/pages/spectral-router.tsx`)

The page is a **browser-only simulation**. Its only server request is
`GET /api/network/nodes`. Learned weights, winner history, entropy and packet logs
live in React state for the session and are lost on reload or reset. Nothing
learned is sent to the server today.

| Data held in the browser | Identifies a person or wave address? |
|---|---|
| Destination text typed by the user (e.g. "Alice") | **Yes** — may be a name; encoded into an exact Ψ address. |
| `destPsi` / `destPsiDir` (exact `Ψ(wdm,oam,pol[,k̂])`) | **Yes — exact wave address.** |
| `destNm` (wavelength to 0.01 nm) | **Yes** — near-unique per name; reversible to a small set of names. |
| Payload text | **Yes** — message content. |
| Packet log `id`, timestamp to the millisecond | Linkable per delivery. |
| Hops (node names, node `psiChannel`, Δλ) | Node `psiChannel` is an exact Ψ address of the node name. |
| Learned weight per node `id`, entropy, attractor | No by themselves; becomes linkable if keyed to per-delivery data. |
| Direction (+k̂ / −k̂) | No by itself. |

The current learning rule (hysteresis on Shannon entropy) is a per-packet
update. It is a demonstration, not a privacy-reviewed learner.

### 1.2 Learning Lab (`artifacts/nexusos/src/pages/learning-lab.tsx`)

Synthetic data only, runs locally in a bounded worker, no upload. It is **not**
a source of traffic data and must stay that way. It is useful later as a place
to replay published aggregate updates with synthetic totals.

### 1.3 Node list and node routes (`artifacts/api-server/server/routes.ts`, `network_nodes` table)

| Route / store | Reads / sends / stores | Identifying fields |
|---|---|---|
| `GET /api/network/nodes` (no sign-in) | Returns every node row in full, plus totals. | `nodeKey` = `<user id>-<node name>` (**exposes the owner's user ID publicly**); `name`, `purpose` (free text); `psiChannel` (**exact Ψ address**); `endpoint` (may be a host/IP); `capabilities`; `lastBeaconAt` (activity timing). |
| `POST /api/network/nodes/register` (signed in) | Stores node with the CE→SE encoding of its name. Queues a BTC-bridge `NODE_REGISTER` event. | Stores the above. The queued event carries `node_id` (the nodeKey with user ID), `psi_channel`, band, wavelength, **the owner's wallet address** and **the owner's username** (`triggeredBy`). |
| `POST /api/network/nodes/:nodeKey/beacon` (signed in) | Updates `lastBeaconAt`, sets active. | Beacon timing per node. **Pre-existing finding:** no ownership check — any signed-in account can beacon any node key. |
| `network_nodes` columns | `id`, `node_key`, `name`, `purpose`, `wavelength_nm`, `frequency_thz`, `psi_channel`, `emission_band`, `status`, `endpoint`, `capabilities`, `last_beacon_at`, `created_at`. | As above. |

Other tables that look like delivery outcomes **must not be used as learning
sources**: `p2p_receipts` (peer ID, peer name, peer and source Ψ channels,
filename, timestamps) and `transmission_reports` (document name, Ψ channel,
video/record IDs). They hold identities and exact wave addresses per delivery.

**Encoding note.** The browser and server encode the same seven wavelength
ranges (< 450, < 495, < 520, < 565, < 590, < 625, ≥ 625 nm) under different
labels (`SYSTEM…STORAGE` in the page, `VIOLET…RED` on the server) and compute
OAM modulo 50 vs 100. A learner must use one canonical band list (§2.3), not
either label set or any OAM value.

The pre-existing findings above (public user ID in `nodeKey`, unowned beacon,
wallet/username in the node-registration bridge event) are recorded here, not
fixed: changing routes is outside this phase.

## 2. Allowed and forbidden data

### 2.1 What the router may learn from

Only one kind of record ever exists outside the moment of delivery: an
**aggregate cell**.

| Field | Meaning | Allowed values |
|---|---|---|
| `window` | UTC hour the outcomes fell in | ISO hour start, e.g. `2026-12-01T13:00:00.000Z` |
| `nodeRef` | Learning reference of the relaying node | Opaque random ID issued only to nodes whose operator opted in (§3.4). **Never** `nodeKey`, node `name`, node `psiChannel` or the database `id`. |
| `band` | Coarse destination band | `B1`…`B7` (§2.3) |
| `delivered` | Number of deliveries that succeeded | integer ≥ 0 |
| `failed` | Number that failed after all retries | integer ≥ 0 |
| `retries` | Total retry attempts | integer ≥ 0 |
| `delay` | Count of deliveries per delay group | four fixed groups: `<100ms`, `100ms–1s`, `1–10s`, `>10s` |
| `contributors` | Number of distinct relaying nodes behind the band total for the window | integer (used for the crowd rule only) |

Optional, founder decision: direction (+k̂ / −k̂). Default **excluded**, because
it halves every cell and makes small totals more likely.

### 2.2 Forbidden fields (never collected, computed into a key, logged or signed)

- Account names, usernames, display names, user IDs, session or device IDs.
- Sender and recipient, in any form, including "who talked to whom".
- **Wave addresses**: exact `Ψ(…)` coordinates, `wnsp://` URIs, exact
  wavelength or frequency values, WDM index, OAM value, polarisation.
- Destination text typed by the user and the node's own name/`psiChannel`.
- IP addresses, hostnames, endpoints, user agents, ports, network fingerprints.
- Device identifiers, browser storage IDs, push tokens, hardware IDs.
- Message or file content, filenames, lengths beyond the delay group, hashes of
  content.
- **Wallet addresses, Lightning invoices, payment hashes and amounts.** These
  belong only in financial records; routing never joins with them.
- Exact timestamps finer than the window, and per-delivery identifiers.

Hashing, salting or encoding a forbidden value does not make it allowed: a
digest of a name or Ψ address is still a stable identifier.

### 2.3 Coordinate coarsening

The destination is reduced to one of seven bands **inside the delivering
process, before anything is counted**:

| Band | Wavelength range | Page label | Server label |
|---|---|---|---|
| B1 | < 450 nm | SYSTEM | VIOLET |
| B2 | 450–495 nm | AUTH | BLUE |
| B3 | 495–520 nm | STREAM | CYAN |
| B4 | 520–565 nm | LOGIC | GREEN |
| B5 | 565–590 nm | INTERFACE | YELLOW |
| B6 | 590–625 nm | EVENT | ORANGE |
| B7 | ≥ 625 nm | STORAGE | RED |

OAM, polarisation, WDM channel and exact wavelength are discarded. No finer
grouping (e.g. 10 nm channel groups) is proposed for Phase 2. If a band is
regularly below the crowd rule, merge it with its neighbour rather than
releasing it (e.g. B2+B3), never split further.

### 2.4 Minimum crowd size

A cell for one window, node and band may be used, stored or published only if:

- **`delivered + failed ≥ 50`** (proposed `k = 50`), and
- the band total for that window comes from **at least 3 distinct opted-in
  relaying nodes** (so one operator's own traffic cannot form a released band).

Cells below the threshold are **dropped at window close**, not carried over to
the next window (carrying over would let small totals accumulate into a
timeline).

**Why not "distinct people"?** Counting distinct senders would require
processing a sender identity, which the founder's rule forbids. Instead the
design limits how much one source can contribute: each client may contribute
at most **5 outcomes per band per window** (a cap enforced in the client and at
the counting point without recording who the client is — the counter only
refuses increments beyond a per-connection in-memory tally that is discarded
when the connection closes). With `k = 50` and that cap, a released cell needs
traffic from at least 10 connections.

### 2.5 Time windows and "count then discard"

- Windows are UTC hours. A delivery outcome is turned into band + node +
  outcome + delay group, added to the in-memory counter for the current hour,
  and the original outcome is discarded **in the same step**.
- There is **no per-delivery row, queue, log line, analytics event or
  error message** carrying the outcome. Errors in the counter fail closed
  (the outcome is not counted), never fall back to logging it.
- At window close (plus a 5-minute grace for late outcomes), the counter applies
  the crowd rule, writes only the qualifying cells, and clears memory.
- A process restart loses the current hour's counter. That is accepted; it must
  not be "fixed" by persisting partial counters.

### 2.6 Retention

| Data | Proposed retention |
|---|---|
| In-memory counters | Until window close + 5 min; never written. |
| Below-threshold cells | Never stored. |
| Qualifying hourly cells (workspace only) | **30 days**, then deleted by a scheduled job. Daily totals derived from them may be kept 1 year. |
| Signed model-update records (§5) | Permanent — they are public evidence and contain only released totals. |
| Current model weights | Until replaced; history is the chain of update records. |

Backups follow the platform's backup behaviour; this design does not claim
backup erasure (consistent with `threat_model.md`).

## 3. Threat model for routing totals

This extends the project [threat model](../threat_model.md). It does not change
its conclusions: application controls do not protect against the database or
server operator. The aim here is that **the data itself is not personal**, so
there is little for anyone, including the operator, to misuse.

| # | Attack | How it would work | Countermeasure |
|---|---|---|---|
| 1 | **Rare band** | A band used by very few people (e.g. one person's name falls in B7) reveals that person is active whenever that band has traffic. | Seven wide bands only; crowd rule `k = 50` and ≥ 3 nodes; merge persistently small bands with a neighbour; drop rather than carry over small cells. |
| 2 | **Small time window** | Narrow windows line up with one person's known activity. | Hourly windows only; no finer timestamps anywhere; signed records published in **daily batches** with the issue time rounded to the day. |
| 3 | **Differencing** | Comparing two overlapping totals (e.g. with/without one node, or hour vs. sum of sub-hours) isolates one delivery. | Only one fixed grid of cells (hour × node × band); no ad-hoc queries; no sub-hour or alternative groupings are ever computed or released. Optional noise (decision D6). |
| 4 | **Linking with payment timing** | Matching a routing burst to a public wallet payment at the same minute links a wallet to routing activity. | Wallet data never enters routing; routing never joins with financial tables; hourly cells and daily publication remove minute-level timing. Financial records remain wallet-address-only per the transparency policy; routing adds no link to them. |
| 5 | **Node operators** | An operator sees their own node's traffic and could compare it with published totals to learn about others. | Released band totals need ≥ 3 nodes; per-node cells reveal to an operator only what their own node already saw; operators get no other node's raw outcomes. Node references are opaque and not the public `nodeKey` (which currently contains the owner's user ID). |
| 6 | **Single heavy user / flooding** | One client sends many deliveries to one band to fill the crowd, so the "crowd" is really one person. | Per-connection contribution cap (5 per band per window) plus ≥ 3 node rule. |
| 7 | **Poisoning the model** | Fake failures or successes steer traffic toward a hostile node. | Outcomes counted only at opted-in relaying nodes with authenticated node credentials; weight changes bounded per update (e.g. ±20 %); every update is a signed, replayable record so a bad change is visible and reversible. |
| 8 | **Identifier smuggling** | A later feature adds "just a debug field" (user ID, Ψ address, IP) to a cell or log. | Exact field allow-list enforced by schema and by the automatic checks in §6; the Verifier rejects any unknown field. |
| 9 | **Re-using existing identity-rich tables** | Training from `p2p_receipts`, `transmission_reports`, traffic logs or the node registry. | Explicitly forbidden as sources (§1.3). Only the counting point described in §2.5 may produce cells. |
| 10 | **Operator/AI access** | Someone with database access reads stored routing data. | Stored data is aggregate-only by construction; there are no per-delivery rows to read. This is a data-minimisation guarantee, not operator-inaccessible encryption. |

Residual risks, stated honestly: totals still reveal how busy bands and nodes
are; a node operator still sees traffic through their own node; nothing here
hides network-level metadata (IPs, timing) that the transport itself exposes to
operators and providers outside this feature.

## 4. Learning method (for context)

Phase 1 does not change the router. For later phases, the proposed learner is a
**bandit** over (node, band): each node's score for a band is its smoothed
delivery rate and delay from released cells, combined with today's geometric
term `1 / (Δλ + 1)` computed against the band centre (not the exact
destination). Two properties matter for privacy and verification:

- The **weight update is deterministic** from the previous weights and the
  released totals, in fixed-point thousandths, so anyone can replay it.
- Exploration (trying a less-favoured node) is a local random choice at routing
  time and is never recorded.

## 5. Verifiable model-update record (format proposal — not implemented)

Each weight change becomes a signed portable proof, checked offline in the WLS
Verifier like existing `.wlsproof` files.

### 5.1 Envelope

It reuses the existing envelope in `shared/wls-portable-proof.ts`:
`{version, kind, keyId, issuedAt, claim, payload, signature}`, canonical UTF-8
JSON, ECDSA P-256 signature over
`["NEXUS-WLS-PORTABLE-PROOF", version, kind, keyId, issuedAt, claim]`.
A new kind is proposed: **`kind: "routing-update"`, `version: 1`**. Because the
kind is inside the signed bytes, a routing update cannot be mistaken for a
build, file, finance or receipt proof. The existing signing bytes cover the
claim but not the payload, so the claim carries digests of the payload's
aggregates and weights; the Verifier must recompute them.

```json
{
  "version": 1,
  "kind": "routing-update",
  "keyId": "<issuer key id>",
  "issuedAt": "2026-12-02T00:00:00.000Z",
  "claim": {
    "policy": "routing-privacy/1",
    "minCrowd": 50,
    "minNodes": 3,
    "bands": ["B1","B2","B3","B4","B5","B6","B7"],
    "windowStart": "2026-12-01T00:00:00.000Z",
    "windowEnd": "2026-12-02T00:00:00.000Z",
    "rule": "bandit-fixed-thousandths/1",
    "previousUpdateDigest": "<sha-256 hex of the previous update, or 64 zeros>",
    "previousWeightsDigest": "<sha-256 hex>",
    "aggregatesDigest": "<sha-256 hex of payload.aggregates>",
    "weightsDigest": "<sha-256 hex of payload.weights>"
  },
  "payload": {
    "aggregates": [
      { "window": "2026-12-01T13:00:00.000Z", "nodeRef": "<opaque hex>", "band": "B4",
        "delivered": 61, "failed": 3, "retries": 9,
        "delay": [40, 20, 4, 0], "contributors": 4 }
    ],
    "previousWeights": { "<opaque hex>:B4": "1.000" },
    "weights": { "<opaque hex>:B4": "1.120" }
  },
  "signature": "<128 hex>"
}
```

### 5.2 What the Verifier would check

1. Envelope, signature and issuer pin, exactly as for existing proofs.
2. **Exact field allow-list** at every level: any extra or missing key fails
   (the existing parser already rejects unknown fields this way).
3. `band` is one of the listed bands; `nodeRef` is opaque hex of fixed length;
   windows are whole UTC hours within `[windowStart, windowEnd)`; `issuedAt` is
   rounded to the day.
4. Every cell has `delivered + failed ≥ minCrowd`, the per-band window total has
   `contributors ≥ minNodes`, and `delay` sums to `delivered`.
5. A forbidden-pattern scan over all string values (no `Ψ(`, `wnsp://`, IP
   addresses, Bitcoin/Lightning address or invoice patterns, e-mail addresses).
6. The digests match, and **replay** of `rule` from `previousWeights` and
   `aggregates` reproduces `weights` exactly.
7. Chain continuity with the previous update when it is supplied.

### 5.3 Compatibility

- Existing proof kinds and versions (`build` v1/v2, `file` v1, `finance` v1,
  `receipt` v1) are unchanged and stay accepted.
- Older Verifier releases will report "This portable proof type is
  unsupported" for `routing-update` — a safe refusal, not a false pass.
- The proof size limit stays as it is; daily records are split if needed rather
  than raising the limit.

## 6. Automatic checks later phases must pass

No later phase (workspace-only totals, shadow mode, signed updates, limited
live use) may start until these exist and pass with **synthetic fixtures only**:

1. **Schema allow-list test** — any cell or update containing a field outside
   §2.1 is rejected, at storage write time and in the Verifier.
2. **Forbidden-field test** — fixtures carrying each forbidden item in §2.2
   (as a key, as a value, nested, hashed, or inside a string) are rejected.
3. **Crowd test** — cells at `k − 1` are rejected; `k` is accepted; a band
   total from 2 nodes is rejected; band merging never splits below the band list.
4. **Contribution-cap test** — the sixth outcome from one connection in one
   band/window is not counted.
5. **Count-then-discard test** — after a burst of synthetic deliveries, the only
   persistent writes are qualifying cells at window close; no per-delivery rows,
   logs, queue messages or error text contain outcome details.
6. **Coarsening test** — no exact wavelength, OAM, polarisation or Ψ string
   reaches the counter; B1–B7 boundaries match both existing label sets.
7. **Retention test** — cells older than the retention period are deleted;
   below-threshold cells never appear in storage.
8. **No-join test** — routing code paths have no access to user, wallet,
   financial, traffic-log, `p2p_receipts` or `transmission_reports` tables.
9. **Replay test** — the Verifier reproduces `weights` from a signed update;
   altering one count or weight fails.
10. **Old-proof regression test** — existing `.wlsproof` fixtures still verify.

These checks should be registered as project validation steps when the code is
written, so they run with the existing test suites.

## 7. Building on this (for future public builders)

The project intends to be continued by the public after ownership is renounced.
The parts designed to be reusable are:

- **Coordinate-addressed path choice** — choosing a next hop by distance in a
  wavelength-style address space (`score = weight / (Δλ + 1)`), independent of
  DNS. Any address space with a distance measure can plug in.
- **Bandit-style learning over coarse cells** — learning delivery quality per
  (node, coarse destination group) from released totals only.
- **The privacy rules** — allow-list, coarsening, crowd rule, contribution cap,
  count-then-discard, retention — as a policy file (`routing-privacy/1`) that
  other systems can adopt and the Verifier can check against.
- **Verifiable updates** — signed, replayable weight changes that contain only
  aggregate totals.

Where industry routing systems could plug in:

- **Outcome source:** a router, mesh node or message broker reports outcomes to
  a local counter that applies §2.5 before anything leaves the device.
- **Address mapping:** map IP prefixes, regions or service classes onto coarse
  groups the same way Ψ coordinates map onto B1–B7 (the group, never the exact
  address, is counted).
- **Learner:** replace the bandit rule with another deterministic rule, given a
  new `rule` identifier and a replay implementation.
- **Audit:** publish `routing-update` records so customers or regulators can
  verify that learning used only aggregates.

**What is not claimed.** This is software addressing and software routing on
conventional networks. It is not proof of photonic hardware, optical
transmission or any physical spectral channel; the coordinates are an encoding
scheme. Hardware milestones remain as described in the hardware evidence
record. Aggregation reduces re-identification risk; it is not anonymity,
encryption or operator-inaccessible secrecy.

**Licensing note.** The project's first code was released under MIT and later
declarations refer to AGPL. Which licence applies to this design and any
routing code for public reuse needs a founder decision (D5) before it is
presented as a reusable foundation. This document does not choose or change
the licence.

## 8. Founder decisions needed

| # | Decision | Proposed default |
|---|---|---|
| D1 | **Minimum crowd size** (`k`) and minimum distinct nodes | `k = 50` deliveries, ≥ 3 relaying nodes, per-connection cap 5 per band per hour |
| D2 | **Retention period** for hourly cells and daily totals | 30 days hourly; 1 year daily; signed updates permanent |
| D3 | **Band granularity** | 7 bands (B1–B7), merge if persistently small; never finer |
| D4 | Whether wave direction (+k̂/−k̂) is a learning dimension | Excluded |
| D5 | **Licensing** for public reuse of this design and future routing code (MIT history vs. AGPL) | No default — founder decision required |
| D6 | Whether to add statistical noise to released totals | Not in Phase 2; revisit before limited live use |
| D7 | Approval to start Phase 2 (workspace-only totals with synthetic traffic) | Not requested by this document |

Approval of this document does not approve any later phase; each phase is a
separate go-ahead.
