# Legacy balance-writer inventory and disposition

Reviewed 29 November 2026. Founder rule: every financial transaction goes through the
designed workflow; nothing adjusts a balance directly. Each path below either posts
through the internal finance workflow (exact quote, public address-only record, Explorer
block, `.wlsproof` and block link) or is closed with a refusal that points to the matching
Wallet tab.

The regression guard `server/balance-writer-guard.test.ts` enumerates every balance writer
in server code and fails when one appears outside approved posting code, unless it is in
a route the monetary boundary closes (or a named, held helper whose callers are closed).

## How closed routes refuse

`monetaryRequestBoundary` answers **423** with `workflow: { label, url, notice }`. The
browser shows a notice with a link to the Wallet tab:

| Closed family | Wallet tab |
|---|---|
| Staking, WNUSD, wSATS (`/api/lightning/stake`, `unstake`, `extend`, `/api/staking/*`) | `/lightning?tab=stake` |
| Swaps and tokens (`/api/lightning/swap/*`, `/api/nxt-fb/*`, `/api/rune*`, `/api/swap/*`, pipeline, LP) | `/lightning?tab=swap` |
| Credits (`/api/airdrop/*`, `/api/btc/*` incl. deposit claim, invoice sync/process, community mint) | `/lightning?tab=receive` |
| External sends (`/api/lightning/pay`, `withdraw*`, `send-to-ln-address`) | `/lightning?tab=transmit` |
| Transfers, tips, donations, contracts, app runs, P2P, admin and developer writers | `/lightning?tab=send` (internal transfer) |

## Inventory

| Path | Purpose / counterparty | State before | Disposition |
|---|---|---|---|
| `POST /api/keys` | API-key fee, user → reserve (5,000 sats) | Legacy wrapper, direct sats debit, no public receipt | **Converted**: `chargeServiceFee` (`api_key`) |
| `POST /api/files/upload` (>5 MB, signed in) | Upload fee, user → treasury (NXT formula) | Paused | **Converted**: fee in sats (`file_upload`), free ≤5 MB |
| `POST /api/secure-documents` | Document-create fee (NXT formula) | Paused | **Converted**: fee in sats (`document_create`) |
| `GET /api/secure-documents/:id/download` (non-owner) | Reader → creator 90 % / protocol 10 % | Reachable direct NXT writes | **Converted** (founder-approved split, 29 Nov 2026): exact quote at `GET …/:id/read-quote`, then `POST …/:id/read` posts one `purchase` record in sats — reader → creator 90 % (rounded down), public reserve 10 % (remainder, never burned) — atomically with the access grant. The download needs the reader's own receipt for that document, re-derived from the ledgers and chain, for 24 hours. Price unchanged: 30 % of the reader's document-create fee at 1 NXT = 1,000 sats, rounded up. No free fallback; owner download unchanged |
| `POST /api/dev/message` | Message "fee" | Paused; wrote zero-value earning/burn rows | Free; fake rows removed; still paused |
| `/api/wallet/transfer`, `/api/lightning/send`, `/api/lightning/tip` | User → user | Paused | Closed → internal transfer (Send tab now embeds it) |
| `/api/lightning/stake`, `unstake`, `extend`, `/api/staking/*` | User ↔ stake pool | Paused | Closed → Stake tab (verified staking) |
| `/api/nxt-fb/*`, `/api/rune*`, `/api/rune-swap/*` | Swaps / Rune mint & claim | Paused | Closed → Swap tab |
| `/api/airdrop/claim/*`, `/api/campaign/donate`, `/api/btc/deposit/claim` | Credits / donations | Paused | Closed → Receive / Send tabs |
| `/api/contracts/*`, `/api/app/:slug/run` | Contract funding, app runs | Paused | Closed → Send tab |
| `/api/governance/proposals`, `/api/community/mint` | 10,000-sat proposal fee, community mint | Legacy wrapper | Kept closed (governance hold) |
| `/api/admin/founding-owner-gift` | Founding-owner service | Reachable admin writer | **Closed** at the boundary |
| P2P commerce writers (`p2p-commerce.ts`) | Buyer holds/releases | Held (`P2P_PAYMENTS_RELEASED=false`) | Held; recheck shared-wallet writers before any real-money release |
| `btc-wallet-sentinel` deposit auto-credit | On-chain deposit → NXT | Background job held | Alert-only; no credit |
| `wnsp-io-liquidity` watched-BTC credit | On-chain → first user's sats | Background job held | Observation-only; no credit |
| `kernel_agents` negative-balance reset | Silent reset to zero | Background agent | Report-only |
| Legacy helpers (`storage.updateWalletBalance`, `legacy-sats`, invoice settlement, Lightning queue, corrections, withdrawal reconciliation) | Various | Callers paused / pool guard | Unchanged; covered by guard |

Fees are expressed in sats (1 NXT = 1,000 sats, rounded up to a whole sat); no amount
was re-priced. Fees go to the public reserve (`NXT-PUBLIC-RESERVE`) and are never burned.

## Historical direct writes — founder review decisions

Reviewed by the founder on 6 December 2026 (read-only production snapshot re-verified on
6 December 2026; counts, totals, and date ranges are unchanged from 29 November 2026, with
no legacy direct writes after 10 October 2026).

No repair, refund, backfill, or public receipt posting was performed. The founder decided
**Keep as historical record** for every legacy row type below: leave all rows untouched in
the database as pre-workflow history, do not fabricate public Explorer receipts or
`.wlsproof` records, and do not run any repair or re-posting without separate explicit
founder approval.

`server/balance-writer-guard.test.ts` also enforces this decision statically: it scans
server code for `UPDATE`, `DELETE`, `TRUNCATE`, `MERGE`, `ON CONFLICT ... DO UPDATE`,
Drizzle `.update()` / `.delete()` / `.insert(...).onConflictDoUpdate()`, and
`updateTransactionStatus()` calls targeting `transactions` or `lightning_transactions`.
`DELETE` and `TRUNCATE` are rejected unconditionally everywhere in `server/`, and
`UPDATE` / upsert paths are rejected outside explicitly reviewed allowlisted files or
paused monetary routes.

| Ledger | Type | Rows | Total | First | Last | Founder decision (6 Dec 2026) |
|---|---|---:|---:|---|---|---|
| NXT | treasury_deposit | 13 | 814 | 2026-06-09 | 2026-06-13 | **Keep as historical record** (untouched; no fabricated receipt) |
| NXT | staking_reward | 4 | 83,320,000 | 2026-10-10 | 2026-10-10 | **Keep as historical record** (untouched; no fabricated receipt) |
| NXT | transfer | 4 | 200,000,000 | 2026-06-27 | 2026-07-03 | **Keep as historical record** (untouched; no fabricated receipt) |
| NXT | message_earning | 3 | 0 | 2026-06-14 | 2026-06-18 | **Keep as historical record** (untouched; no fabricated receipt) |
| NXT | protocol_burn | 3 | 0 | 2026-06-14 | 2026-06-18 | **Keep as historical record** (untouched; no fabricated receipt) |
| NXT | airdrop_claim | 1 | 1,000 | 2026-06-08 | 2026-06-08 | **Keep as historical record** (untouched; no fabricated receipt) |
| NXT | stream_fee | 1 | 4.12955466 | 2026-06-14 | 2026-06-14 | **Keep as historical record** (untouched; no fabricated receipt) |
| NXT | owner_reassignment | 1 | 500,000,000 | 2026-10-05 | 2026-10-05 | **Keep as historical record** (untouched; no fabricated receipt) |
| sats | swap_to_sats | 48 | 1,106,992,700,000 | 2026-06-03 | 2026-10-05 | **Keep as historical record** (untouched; no fabricated receipt) |
| sats | withdrawal | 39 | 498,502,688,114 | 2026-06-03 | 2026-07-11 | **Keep as historical record** (untouched; no fabricated receipt) |
| sats | swap_to_nxt | 32 | 576,992,978,727 | 2026-06-09 | 2026-06-26 | **Keep as historical record** (untouched; no fabricated receipt) |
| sats | deposit | 26 | 1,129,905 | 2026-06-11 | 2026-07-03 | **Keep as historical record** (untouched; no fabricated receipt) |
| sats | send_p2p / receive_p2p | 5 / 5 | 6,004,000,000 each | 2026-06-14 | 2026-06-26 | **Keep as historical record** (untouched; no fabricated receipt) |
| sats | unstake | 4 | 133,000,000,000 | 2026-10-10 | 2026-10-10 | **Keep as historical record** (untouched; no fabricated receipt) |

Re-run (read only):

```sql
SELECT 'sats', type, count(*), sum(amount_sats) FROM lightning_transactions
  WHERE type NOT LIKE 'internal\_%' GROUP BY type
UNION ALL
SELECT 'nxt', type, count(*), sum(amount) FROM transactions
  WHERE type NOT LIKE 'internal\_%' GROUP BY type;
```
