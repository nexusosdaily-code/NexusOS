# Private-data access review — 2026-10-29

## Conclusion

**The founder/operator or an AI with equivalent infrastructure access can still
access server-held plaintext. This privacy requirement remains unresolved.**
We have closed bounded cross-account/public-export paths; we have not implemented
participant-only encryption, a recovery scheme or independently trusted client
distribution. `threat_model.md` records the required approval decisions.
On 2026-10-30 the founder separately authorized building dependencies for the
existing WavelengthScript language now and returning to privacy later. This
changes work priority, not this review's unresolved privacy findings, and does
not authorize publication or real-user encryption/migration.

The consolidated [privacy implementation checklist](privacy-implementation-checklist.md)
separates existing evidence, remaining engineering and decisions required before
real-user activation. It is the work-order reference; the review below remains
the source trace rather than a claim that participant-only privacy is complete.

A subsequently founder-approved **synthetic-only** participant-key experiment
is documented in `private-file-encryption-pilot.md`. It tests the existing vault
boundary without changing real-user storage or introducing recovery/migration.
Its fixture evidence does not change the unresolved conclusion above.

## Source trace and changes

| Writer | Storage | Readers / correction |
|---|---|---|
| `server/spectral-ledger.ts`, transfer/sats/reconciliation callers in `server/routes.ts` | Shared spectral table, then audit mempool | Financial labels could include memos; unrestricted record/list/search/channel/scan returned content/data and Mirror returned labels/sender/chat metadata. Financial writer now forces internal classification. Public readers require explicit public classification; no new admin bypass. |
| `/api/spectral-db/store` and `/store-file` | Same spectral table; secondary audit/ordinal hooks | New records bind private ownership after untrusted metadata and again on audit updates. Owner reads remain available. Private labels no longer propagate through the store's ordinal label or inscription label. Side effects still retain proof/address/wave metadata; this is not encrypted storage. |
| `/api/passport/broadcast` | Same spectral table | Explicit public writer remains public. Unclassified historical records are excluded, not bulk migrated; later classification requires ownership/consent review. |
| Public profile, WNSP resolve and storage spectral-event projection | Spectral table queries | Require public classification rather than exporting arbitrary same-channel records. Known coordinates do not establish record ownership. |
| Legacy `/ws/signaling` call frames | Stored call row plus in-memory sockets | Previously a valid session could target another call/account without checking stored participants. Now each frame checks participants, counterpart and ringing/active status; offer/answer and accept/reject/busy roles are restricted. Late frames after end are rejected. |
| Private live `/ws/streaming` and `PrivateStreamCall` | Persistent room/guest/viewer records plus in-memory exact-socket call | Existing authenticated invitation/guest checks, both-party consent, session checks and revocation paths preserved. Media does not travel through the HTTP server or enter the public spectral writer. |
| `P2PFileConnection` / `/ws/p2p-files` | Browser payload; server in-memory offer/SDP/ICE metadata | Existing accepted-transfer/socket binding, broadcast mute, limits and integrity checks preserved. No private payload writer into spectral records found. |
| Wave Vault create/PUT/GET/grant/delete routes → `WaveVault` → `PrivateVaultBlobStore` | Separate catalogue/grant tables plus private generation-bound objects | Existing owner/grantee SQL, owner-only mutations, active owner/session checks, streamed size/hash verification, overwrite protection, no-public-URL rule and active-transfer revocation preserved. The server still reads original bytes. |
| API response logger / stream connection logs / ledger failure log | Process logs | Remove response-body capture globally, redact dynamic API paths and private room/account connection identifiers, avoid arbitrary DB/provider errors in ledger failure logs. Keep status/correlation/security detection. Old logs are not erased. |

## Evidence, not inference

`server/spectral-privacy.postgres.integration.test.ts` starts its own socket-only
PostgreSQL cluster without application connection settings or real storage.
It runs the actual `ledgerEvent`, actual account-store/broadcast writers and
extracted actual public route registrations, with actual Drizzle SQL.
Encoding, authentication identities and ordinal/inscription effects are synthetic.
The fixture import allowlist refuses application services not required for testing.

- A synthetic payment memo is written by the real financial writer. The test
  reads only its fixture row and reproduces the former Mirror projection
  (`label` → `messageText`, sender metadata → `senderHandle`).
- Anonymous/owner/outsider requests to Mirror transmissions/stats and spectral
  list/scan/text/wavelength/channel/detail cannot read the internal row.
- Forged public/source/owner metadata cannot publish or reassign a new private
  account-store record. The owner can read it; outsiders get 404. Soft deletion
  removes subsequent owner reads as well.
- Deliberate public broadcasts remain readable. A synthetic historical
  unclassified row remains excluded, and visible list/Mirror counts stay scoped.
- Existing `session-sockets.routes.test.ts` uses actual local WebSockets.
  New checks exercise forged legacy call offers/answers/ICE/status mutations,
  legitimate participant signaling and denial after ending the call.
- Existing vault PostgreSQL/Chromium tests exercise owner/grantee/outsider
  checks, owner-only grants and mutation, revoked grants, active transfer abort,
  deletion/session loss, exact bytes and already-open receiver freshness.
  Blob storage is an in-memory stand-in; cloud adapter tests separately check
  generation/IAM behavior without reading actual private files.
- API logging tests put synthetic file/memo/address data into response bodies,
  IDs, paths and malformed/error cases, then check all console levels while
  retaining correlated HTTP status diagnostics.

These tests are not a production-history scan, a cloud backup audit, a malicious
operator simulation, physical phone retesting or proof that all privacy defects
are absent. Legacy public video uploads, reports and receipts are separate public
features and must not be confused with private vault/direct-call paths.

## Checks

- Full database-free build: **4,863 passed, 49 skipped** across server/client
  checks; client/server bundles, bundle budgets, Wave Vault navigation,
  modulepreloads and startup-correction checks passed. An initial run exposed a
  source assertion expecting the removed response-capture implementation; that
  assertion was updated to require no capture at all, and the full rerun passed.
- New actual-writer PostgreSQL privacy suite: **4 passed**. Existing vault/P2P
  PostgreSQL suites: **43 passed, 2 skipped**. These are disposable synthetic
  clusters, with no application database or actual cloud file contents.
- Focused socket/logging/storage/restart suites passed, including the new legacy
  call checks. The old same-user socket-survival fixture now supplies a real
  synthetic call ID/participant row rather than relying on arbitrary signaling.
- Native Chromium live-video suite: **46 passed**, including already-waiting
  recipients, decoded frames, private two-party audio/video, isolation,
  participant consent and revocation. Existing user-confirmed physical-device
  evidence remains separate and unchanged.
- Vault Chromium lifecycle/receiver tests passed. Firefox and WebKit executables
  were unavailable: **skipped, not passed**. No physical device was retested.
- `npx tsc --noEmit --incremental` and `git diff --check` passed.
- Final scanners: dependency audit **zero findings**; SAST **two medium**
  candidates (founder-cookie dataflow and Git-compatible SHA-1 blob IDs in
  `scripts/check-disclosure-export.mjs`); dataflow **one low** physics-demo energy
  stdout finding. **No critical/high findings** were reported. SHA-1 in that
  script is the Git blob-ID calculation, not private-file encryption. These
  results are not a comprehensive privacy/security clearance.
- A 402px screenshot checked only the built static public frontend in a
  temporary, backend-disabled preview. Its expected 503 API responses are
  fixture boundaries, not a running-backend test. The preview was removed.
  **The main workflow was not started**, because its startup launches funded
  services. Real signed-in UI and the changed running main-server routes were
  not visually verified; route behavior was tested through isolated fixtures.

## Remaining exposure

### Additional routine-traffic minimisation

New visit rows now use `/api/*` rather than private API paths and retain only
the web origin of a referrer, excluding credentials, paths, query values and
fragments. All four insert branches (ordinary visits, blocked referrers,
forbidden-path probes and dynamically blocked user agents) use the same helpers.
Public page/probe labels, IP, UA engine-presence classification, bot
classification, status and country remain.
This reduces analytics path detail; it does not disable abuse detection.

Verification for this additional change: 436 focused checks passed, including
30 new minimisation checks and actual middleware insert checks for all four
branches. Four isolated PostgreSQL writer/reader privacy checks passed again.
TypeScript and whitespace checks passed. Dependency, static and privacy scans
reported no critical/high findings; the two medium static candidates (Git
object SHA-1 compatibility and the founder session-cookie dataflow) and one
low synthetic Python energy-budget print remain separate reviewed findings.
The public live guide was visually checked at phone width; this does not
verify signed-in interactions, independent key custody or encrypted delivery.

Blocking still uses original inputs. The subsequent abuse-identity change below
minimises new counter/alert/block values. The routine-UA change below also
removes header samples from new visit rows; neither change scrubs
non-API paths, action-specific logs, old rows or backups. This is
prospective minimisation, not zero tracking, historical erasure or
operator-inaccessible confidentiality.

### Routine User-Agent minimisation — 2026-10-29

**New-record contract:** all four `trafficLogs` writers in
`server/traffic-logger.ts` now store exactly one fixed value in `user_agent`:
`ua:v1:engine-present:Gecko/` or `ua:v1:engine-absent`. No caller-controlled
text, 500-unit prefix, digest, URL, credential, filename, browser version or
family is retained in this field. Blank/whitespace headers also store the
absence label; their useful `Blank-User-Agent` bot classification remains.
These two labels intentionally collapse many headers, reducing analytics
granularity without changing separate abuse identities.

The `Gecko/` literal is a compatibility sentinel, **not a Gecko-family claim**.
Both the current GeoIP SQL reader and older engine-regex readers recognise it
as engine-present without requiring a column addition or reprocessing history.
`server/traffic-user-agent.ts` supplies the shared token policy to the writer,
synchronous datacenter check and asynchronous GeoIP enrichment. The full
transient header, not its former first 500 units, determines new labels.
Thus an engine token beyond unit 500 remains present in both detection paths.
Legacy rows continue to use whatever prefix was originally retained; missing
historical suffixes are not reconstructed. Caller-supplied label-looking text
receives the same raw regex policy, not privileged marker interpretation.
Any engine token can be spoofed; it proves neither a real browser nor a person.

Known-bot regexes, full-input dynamic UA/referrer blocks, forbidden paths,
honeypots, cached datacenter detection, raw-input probe counting,
thresholds/cooldowns and asynchronous datacenter reclassification remain active.
Bot names, status, country and datacenter flags remain useful. GeoIP may update
those classification/country fields as before, but never rewrites `user_agent`.
Existing admin traffic readers return these fixed labels for new rows and may
still return historical raw text. No historical rows, Telegram history, process
logs or backups were inspected, erased, migrated or given a new TTL.

**Cutover and limits:** no schema migration is needed; old enrichment readers
understand the sentinel, while old writers will still retain raw prefixes.
Drain/replace old writers before claiming that all new routine rows are
minimised; rolling operation and rollback to old writers reopen that exposure.
This does not relax the stricter versioned counter/block cutover above/below.
IP, path labels, referrer origins, time and other logs still permit tracking
or disclosure. This is data minimisation, not encryption or operator/AI-
inaccessible secrecy. Participant-key custody and independent-client/peer
verification remain separate work, neither duplicated nor authorised here.
No funded service, production rollout or historical cleanup is part of this
change. Verification uses only synthetic headers and disposable database
fixtures; no real request headers or retained traffic are needed.

Verification for this UA change: **464 focused checks across seven suites**
passed with an unreachable project database, plus **one actual GeoIP UPDATE
check** against a newly initialised, socket-only disposable PostgreSQL cluster.
The latter checked new labels alongside synthetic legacy raw/null/empty rows,
known bot-name preservation and unchanged UA values after enrichment. All
outbound GeoIP HTTP and alert deliveries were mocked. TypeScript, whitespace,
the 44 isolated constitution checks and the existing built-artifact preload
check passed. The broad `test:all` command was not run because it includes
project-database integration suites outside this synthetic-only authorisation.
The full application was not started or visually verified,
because startup can activate funded services outside this authorisation.

### Abuse alert and counter minimisation — 2026-10-29

**Precise retained-data contract:** new counter map/DB keys are 64 lowercase
hex characters (field-separated SHA-256). Their source identity remains the
legacy first 500 UTF-16 units, lowercased for referrers only; longer inputs
sharing that prefix still share a counter, but distinct within-prefix URL
paths/queries/fragments are not collapsed to one origin. This is an explicit
compatibility limit, not a claim that the full headers or people are identified.
New block/alert values are 71 ASCII characters for full, case-sensitive UA
digests, or 76/141 for full lowercased referrer / optional hostname digests.
Hostname/subdomain block scope is retained; different full UAs beyond unit 500
are not broadened into a prefix block. No raw hostname sample, credentials,
private URL path, query value, fragment or UA sample is attached to those new
records or their pending callbacks.

Counters still retain hit timestamps, greatest cooldown timestamp and update
time. Window/threshold/cooldown defaults are 24 hours / >5 / 1 hour with existing
overrides. Hit arrays and identity cardinality have no new hard bound; idle DB
rows have no new TTL. In-memory pruning remains hourly and respects active hits
**or** cooldown. Pending Telegram block values are memory-only with a 24-hour
expiry; tokens still expire on process restart. Telegram receives opaque
identity, field/count, callback token and delivery time; historical messages are
not removed. New stored blocks retain field/version, opaque value, label and time.

**Migration/cutover:** legacy counter rows, including duplicate keys, remain
read-only. Startup combines hashed legacy groups with new-only hits and maximum
cooldown; it never copies the old hits into the new namespace, deletes a legacy
row or overwrites an atomic writer with a startup snapshot. A partial unique
index applies only to the new `referer:v1` / `ua:v1` counter namespace. Legacy
dynamic blocks retain their existing exact/hostname behavior. Stored version
fields, not guessed token prefixes in raw headers, decide how values are read.
Drain old instances before routing to this reader; do not directly roll back
to an old reader unable to enforce versioned blocks or restore versioned hits.
No mixed-version or cross-process exactly-once alert guarantee is claimed.
The existing async five-minute dynamic-block cache and failure-open behavior
remain; this is matching preservation, not an outage-time/fresh-start guarantee.

**Evidence:** synthetic URL/header fixtures exercise credentials, private paths,
query/fragment secrets, malformed values, token-shaped input, very long/HTML UA
values, independent fields and own-origin suppression. Transport and callback
tests mock all Telegram/DB access and verify minimised pending state, authorised
block inserts, cache invalidation, expiry and non-reflection of callback/error
text. A disposable socket-only PostgreSQL cluster verifies simultaneous atomic
appends, maximum cooldown, read-only duplicate legacy history across repeated
hydration, no copied-hit inflation, and exact window-boundary eviction. The
extensive existing probe and eviction-guard regression suites are included.
Final verification passed **675 checks across 13 suites**, including the three
disposable PostgreSQL checks and the isolated constitution suite. TypeScript,
the six executable probe guards, whitespace and the existing preload check
were checked separately. The configured broad `test:all` command was not run:
it includes project-database integration suites outside the synthetic-only
authorisation; the focused commands used an unreachable project DATABASE_URL
and a separately provisioned temporary socket database.
No actual private counters/headers were inspected; no real alert, funded worker,
historical log deletion, data migration or publication was performed. No main
workflow or signed-in UI was started or visually verified.

**Remaining exposure:** original headers are transiently server-readable for
decisions; legacy counters/blocks and old alerts still contain original values.
Historical routine visit rows can retain a hostile UA prefix up to 500 UTF-16
units. New rows retain only the fixed engine-presence labels described above,
plus IP, referrer origin, public/probe path, classification, status and country. Other
financial/action logs and backups are unchanged. These unkeyed digests permit
dictionary testing/equality correlation: no zero-tracking, historical-erasure
or operator-inaccessible-confidentiality claim is made. Participant encryption
and independent-client/peer verification continue under the separate approved
synthetic designs linked below; this work does not duplicate or enact them.

- Vault original bytes and private financial/message/catalogue records are
  server-readable. Private trust evidence uses server-held encryption custody,
  not participant-only keys. Infrastructure access is not restricted by the
  account owner/grant policy.
- A malicious operator can replace browser code or substitute signaling/key
  discovery, so adding browser encryption alone is insufficient.
- Existing unsalted public hashes/wave-derived metadata, old logs/caches/public
  exports and backups may reveal information. No claim of historical erasure,
  zero tracking or revoke-after-download is justified.
- Traffic/security logs, provider-specific financial logs, account audit trails,
  invitations, grants and timing remain. Their exact visibility/retention
  boundaries are listed in `threat_model.md`; retention and restore-time erasure
  are not independently verified.
- No financial restrictions were relaxed, funds moved, keys rotated, objects
  bulk rewritten/deleted, workers started or application published.

## Independently verified client updates — synthetic design follow-on

On 2026-10-29 the founder approved **pinned releases with independent review**
for a synthetic demonstration only, including founder plus independent-reviewer
update approval, explicit installation and peer-key comparison through a known
separate channel. No actual distribution change was authorised or introduced.

See [the client-trust design](private-client-trust-design.md) for the comparison
with an independent trust anchor, update/recovery approval boundaries, future
gate locations and executable offline checks. The demonstration refuses changed
client bytes, forged update approvals, server-substituted peer identities,
altered SDP and replay under explicit independently trusted verifier/pin
assumptions. It neither proves independent custody nor modifies current clients.

The current operator-readable plaintext and replaceable website remain
unresolved. No production publication, real credentials, worker startup, live
funds, financial-restriction changes or language expansion are part of this work.
Prior physical broadcasting evidence is preserved, not extended to this design.
