# Threat Model

## Project Overview

NexusOS uses React/TypeScript, Express/WebSocket signaling, a Python encoding
service, PostgreSQL and private object storage. Its communications include
addressed WebRTC files, private live rooms, two-party calls, account-controlled
Wave Vault files and separate public media/ledger features.

**Operator/AI-inaccessible privacy is NOT established.** Account access checks
protect against other accounts and anonymous requests, not the database/storage
operator or someone able to replace the delivered client. Spectral coordinates,
CE encoding, checksums and private bucket IAM are not participant-only encryption.
Further language expansion remains paused; publication is not authorised here.

## Assets

- Original private files, names, folders, integrity digests and share grants.
- Camera, microphone, screen capture, optional recordings and downloaded copies.
- Invitations, call/session identifiers, relationships, room membership, timing,
  SDP/ICE candidates and peer network addresses.
- Private messages, financial memos, account identifiers and transaction history;
  public broadcasts must remain separate from these.
- Authentication sessions, infrastructure credentials, server encryption keys
  and backup copies. No real private records or secret values were read for this
  assessment.

## Trust Boundaries

1. **Participant device → delivered client.** The browser can see plaintext
   before encryption and after decryption. The operator currently distributes
   that code. CSP protects against some injection, not a malicious authorised
   release. A compromised device or participant can copy received material.
2. **Browser → HTTP/WebSocket server.** Cookie authentication, origin policy,
   active-session checks and per-resource permissions are required. A valid
   session alone is insufficient to choose another call, owner or recipient.
3. **Participant → participant WebRTC.** Data channels use DTLS; media uses
   DTLS-SRTP. Current signaling receives SDP/ICE (including fingerprints) and
   routes it on the server; participants do not independently verify peer keys.
   Transit encryption does not authenticate a peer independently of that server.
4. **API → PostgreSQL / object store.** Vault uploads/downloads pass original
   bytes through the server. Its service identity can read blobs; database
   credentials can read catalogue/relationship/financial data. No owner-only
   decryption key exists for the vault. Storage encryption managed by a provider
   does not remove that server permission.
5. **Private writers → public readers / secondary ledgers.** A shared spectral
   table is not a public classification. Public projection must be explicit,
   independent of channel, role or possession of an ID. Public readers may not
   infer ownership from a Ψ coordinate collision.
6. **Application → operator/AI, logs, external services and backups.** An AI with
   code/runtime/database access inherits that access; a policy not to inspect
   content is not a cryptographic restriction. Cloud custody, STUN traffic,
   financial providers, platform snapshots and operator exports are separate
   boundaries. Their backup deletion/retention was not independently verified.

## Scan Anchors

- Production entry: `server/index.ts`, `server/routes.ts`; it starts financial
  and other workers. Do not launch it for a privacy test.
- Private surfaces: `server/p2p-file-channel.ts`, stream/call socket blocks in
  `server/routes.ts`, `server/p2p-stream-access.ts`, `server/wave-vault-*.ts`.
- Shared-table/public boundary: `server/spectral-ledger.ts`,
  `server/spectral-record-privacy.ts`, Mirror/spectral/profile/resolve routes,
  spectral event projections in `server/storage.ts`.
- Logging: `server/api-response-logger.ts`, `server/http-diagnostics.ts`,
  `server/traffic-logger.ts`, security audit and provider/job-specific logs.
- Tests/fixtures are development-only; disposable PostgreSQL suites must remain
  excluded from publish-build tests. They must never load the application DB.

## Threat Categories

### Spoofing

Session checks must apply at connection and action time. Stored call
participants, intended counterpart and live status must authorise legacy
signaling; another authenticated account may not inject offers/answers/ICE or
accept/end someone else's call. Private live two-party calls additionally bind
to exact invited sockets and require both participants to join. A wave address
is a lookup key, not proof of identity or consent. These checks do not defeat
a server replacing signaling identities. Independent peer verification has only
been approved for the offline pinned-client demonstration described below, not
implemented or authorised for rollout in the live client.

### Tampering

Reserved spectral ownership/classification fields must be set by the server
after caller metadata, including subsequent audit updates. Internal financial
writers must not opt into a public projection through caller metadata.
Store/deletion side effects must not copy private labels into secondary public
records. File uploads must preserve declared size, integrity and object
generation, refuse overwrite and use bounded streaming. Neither a checksum nor
CE encoding provides confidentiality. Existing unsalted content commitments
and content-derived wavelengths may reveal information and are not secret.

Post-quantum ratchet sessions (`WLS_PQ_ENVELOPE/1`) must not advance an epoch
while the two ends disagree about its frames. Each `−k` receipt carries a
signed HKDF transcript confirmation over the ordered envelope IDs the receiver
accepted; the sender recomputes it and refuses the rotation, without changing
state, on any missing, extra or reordered frame. Older receipts without the
value are accepted only from older peers, are shown as unconfirmed, and are
refused once that peer has sent a confirmed receipt in the session. One-shot
receipts carry no confirmation. See `docs/wls-pq-envelope-v1-spec.md` §7.6.

### Repudiation

Keep authentication, payment/account restrictions, abuse detection and minimal
correlated status/error audit records. Do not log response bodies or arbitrary
error messages as an audit substitute. Account acknowledgement proves neither
unique human identity nor that a recipient read a file. Revocation closes
future platform access; it cannot retract downloads, recordings, existing
network buffers or externally retained copies.

### Information Disclosure

The demonstrated financial path is:
`ledgerEvent` callers (transfer/sats/reconciliation) → plaintext
`spectral_records.label/content/data` → former unrestricted spectral readers;
former Mirror projected label as `messageText`, plus sender/chat metadata.
Synthetic actual-writer tests reproduce the old projection from the inserted
row, then exercise the corrected actual routes. This establishes the path
without inspecting real records. Mirror's mere existence alone would not.

Public spectral readers now admit only explicit `passport-broadcast` public
records. Account-store records require their server-bound owner; financial
records are internal. Missing legacy classification fails closed rather than
guessing public consent or ownership. No legacy rows were rewritten or deleted.
Owners can still read newly stored records. Owner-only deletion replaces the
former any-authenticated-user deletion check. Public profile/resolve/event
projections also require public classification. Mirror has no private content
exception for founder/admin roles. Public broadcasts remain deliberately public.

Private file bytes do **not** enter `spectral_records` in the traced vault path:
the separate vault catalogue indexes private object generations. Direct P2P
file payloads travel through `RTCDataChannel`, not the signaling socket; live
media travels through peer connections. Signaling still exposes transfer
metadata, participants and SDP/ICE to the server. No writer from these private
payloads to Mirror was found. That is bounded source/synthetic evidence, not
a claim that production history contains no accidental disclosures.

Routine API logging now records coarse path/status/duration rather than response
bodies or dynamic path segments. Stream connection logs omit account/room IDs;
ledger failure logs omit arbitrary provider/database messages. Existing logs,
traffic rows, financial/security audit trails and backups are not erased.
Legacy public media upload/video/report routes remain **public surfaces**, not
private vault storage; users must not put private content there. Hiding a
spectral index entry does not revoke a separately published media URL.

### Denial of Service

Keep signaling/offer/session limits, private upload quotas, byte limits,
timeouts, bounded queues, abuse blocking and checks during active transfers.
Privacy remediation may not disable those controls or start funded workers.
Revocation polling and session loss must abort platform-managed transfers and
close invited live peers. Network partitions can delay notification; already
delivered copies are outside that guarantee.

### Elevation of Privilege

Vault reads require owner or current grant; grant/rename/upload/delete require
owner. An admin role, guessed ID, public registration or matching coordinate
does not grant private-file access. Grant deletion and owner deletion abort
active managed transfers; session revocation/deactivation is rechecked. Legacy
call frames now check participants/counterpart/lifecycle before forwarding or
mutating status. Database/storage/server administrators remain outside these
application-enforced restrictions.

## Retained Data and Recording/Backup Limits

| Path | Server/third-party visibility and retention boundary |
|---|---|
| Direct P2P files | In-memory offers include filename, MIME, size, addresses, request/transfer IDs, acceptance and SDP/ICE. Cleanup on completion/cancel/disconnect/expiry is not guaranteed memory erasure. Browser holds source/received bytes; recipient may download. Google STUN observes network traffic. |
| Private live/calls | Account sessions, room/invitation/guest/viewer/call records and times remain server-readable; socket maps hold SDP/ICE transiently. Room titles/settings and financial/audit records can persist. Peer IPs may be visible. No promise of zero metadata. |
| Wave Vault | Server-readable original bytes in private App Storage; DB filenames/folders, owner/wave URI, size/MIME/SHA-256/generation/status/time/grants. Download/removal use authenticated routes; generation/IAM checks prevent a public-object bypass, not operator reads. |
| Optional recording | `VideoStreaming` defaults recording off; `MediaRecorder` buffers combined broadcast tracks into a browser Blob and explicit local download. `PrivateStreamCall` uses separate tracks/connection, not the broadcast recorder. Recording APIs separately retain owner-scoped metadata; they do not receive that Blob in this code path. Participants/OS can record independently. |
| Spectral/financial | Financial hook content and metadata remain readable to DB operators; new owner records are private by access control only. Public blockchain proofs retain IDs, times, addresses, hashes and wave metadata; no historical proof/cache erasure was attempted. |
| Traffic/security | New routine traffic rows retain public-page/probe path labels, coarse `/api/*` labels for API visits, referrer web origin only, method/status, IP, one of two fixed UA engine-presence labels, country and bot/DC classification. No raw UA sample or digest, referrer credentials, paths, queries or fragments are retained in these new visit fields. Raw headers still drive access decisions transiently. New abuse counters retain opaque 64-hex identities and hit/cooldown timestamps; new alert/block values retain only versioned exact/hostname digests, as detailed below. Legacy traffic rows/counters/blocks/alerts are not erased. Non-API paths, referrer hostnames, historical raw UAs and action-specific logs may still contain sensitive values. Structured HTTP diagnostics retain random request ID, coarse path, status, duration/outcome. No verified global TTL or backup-erasure guarantee. |
| Backups/caches | DB/object/platform backups, historical logs, previous public responses and participant copies may outlive access revocation/deletion. This assessment did not read live backup contents, alter retention, rotate keys or assert restore-time erasure. |

### Routine UA minimisation and compatibility boundary

The four routine traffic insert branches store only the fixed classifications
`ua:v1:engine-present:Gecko/` and `ua:v1:engine-absent`, never a header sample
or digest. The fixed `Gecko/` sentinel means engine presence, **not browser
family or authenticity**; it preserves existing GeoIP regex-reader behavior.
The shared engine regex evaluates the full transient input for new rows,
including tokens after UTF-16 unit 500. Existing bot patterns, honeypots,
datacenter checks, full-input blocks and independent probe identities still
operate on original inputs. A forged engine token remains spoofable as before.

GeoIP enrichment still reclassifies datacenter rows lacking a token/sentinel,
preserves prior bot names and reads legacy raw/prefix rows without altering UA
fields. Historical prefixes cannot recover omitted suffixes. No new UA column,
schema migration or historical backfill is required. Both old and new enrichment
readers understand the fixed sentinel; however, old writers/rollback still
retain raw prefixes. Replace/drain old writers before claiming universal new-
record minimisation, and preserve the separate counter/block cutover below.
Admin readers may continue exposing historical UA text; older data, backups
and other log streams remain outside this prospective guarantee.

Synthetic middleware/GeoIP fixtures and an opt-in disposable socket-only
PostgreSQL test cover both generations, all four writers, long/Unicode hostile
headers, blank UAs and bot/DC classifications without live headers, app startup,
external provider requests or funded services. This is not historical erasure,
zero tracking, encryption or operator-inaccessible secrecy. See
`docs/private-data-access-review.md` for retained-data and rollout limits.

### Abuse-identity minimisation and compatibility boundary

`server/probe-privacy.ts`, `traffic-logger.ts` and `telegram-bot.ts` minimise
**new** abuse records, not the original request needed for constitutional and
dynamic access decisions. No raw URL or UA sample, including a hostname label,
is kept in new probe-map keys, new counter keys, new block values, Telegram
alert text or pending callback state.

- Counter identity: a field-separated SHA-256 digest, exactly 64 lowercase hex
  characters. Input equivalence deliberately remains the existing first **500
  UTF-16 code units**, lowercased only for referrers, case-sensitive for UAs.
  Distinct paths/query values/fragments within that prefix remain distinct,
  rather than being merged by origin. Full values sharing a 500-unit prefix
  still share the legacy counter bucket; this pre-existing ambiguity is not
  presented as identification of a person or as a new full-header identity.
- Block identity: `pb1:ua:<64-hex full-value digest>` (71 ASCII characters), or
  `pb1:referer:<64-hex full-value digest>[:<64-hex hostname digest>]`
  (76 or 141 characters). UA matching remains full-value, case-sensitive,
  including beyond unit 500. Referrers retain lowercased full-value matching
  and the original parsed-hostname/subdomain scope, stripping `www.` as before.
  Malformed/non-host referrers use exact lowercased full-value matching.
  Constitutional URL/raw-pattern checks still see the original header.
- Trusted DB field namespaces `referer:v1` / `ua:v1` distinguish new stored
  digests from legacy literal headers. Token-looking incoming headers are
  hashed as input, never accepted as another header's stored identity.
- Counter rows retain all in-window epoch-ms hit timestamps, the greatest
  last-alert timestamp and `updated_at`; threshold/window/cooldown defaults
  remain >5 hits / 24 hours / 1 hour, with the existing environment overrides.
  Atomic single-hit append, strict boundary eviction, duplicate-millisecond
  multiplicity, independent field maps and synchronous per-process cooldown
  setting remain. Arrays and the number of identities have no new hard cap.
  Cooldown is not a cross-process exactly-once alert-delivery guarantee.
- Startup hashes legacy keys into temporary groups, merges both generations'
  hits and maximum cooldown, and hydrates before request probe recording.
  New rows contain **new hits only**, never copied legacy hits. Old duplicates
  are read-only and do not obstruct the new namespace's partial unique index.
  This avoids destructive snapshot dedup/migration and double counting on
  later restarts. Index failure retains hydrated state; DB failure retains
  only the existing best-effort in-memory behavior, not restart durability.
- Pending Telegram callbacks hold a random identifier, field and opaque block
  value for up to 24 hours in process memory, not across restarts. Telegram
  receives field/count, opaque block value, message time and callback ID.
  Authorised callbacks save only versioned block values; confirmation/error
  replies do not echo incoming message text or database exception details.
  Stored blocks also retain label and added time; legacy block text remains
  supported. The existing asynchronous five-minute cache refresh/failure-open
  boundary is not strengthened into a fresh-start or outage-time deny guarantee.

Cutover requires draining older application instances before accepting traffic
on the new reader; the old reader does not understand versioned counters/blocks.
Do not roll back directly to that old reader after new rows exist. Mixed-version
rolling operation cannot promise shared in-memory thresholds/cooldowns or new
block enforcement. This change performs no production rollout or legacy cleanup.
Legacy raw counters/blocks, old Telegram messages, routine traffic rows, process
logs and backups remain subject to separate retention/erasure review.

Unkeyed digests are **pseudonymous**, guessable for known/low-entropy inputs and
correlatable by an operator. Hostname digests also reveal equality/scope. Timing,
IP and historical UA data remain elsewhere. This is not zero tracking, historical
erasure, encrypted evidence custody or operator-inaccessible confidentiality.
Participant-key encryption and pinned, independently reviewed clients/peer
verification remain separate work in `docs/private-file-encryption-pilot.md`
and `docs/private-client-trust-design.md`; neither is implemented by hashing
abuse headers. Do not weaken abuse checks to obtain a confidentiality claim.

### Routing learned from traffic (proposed, not implemented)

Re-identification risks from routing totals (rare bands, small windows,
payment-timing linkage, node operators, differencing, flooding, poisoning) and
their countermeasures are in `docs/routing-learning-privacy-design.md`. No
routing outcomes are collected today; existing identity-rich delivery tables
(`p2p_receipts`, `transmission_reports`) must not become learning sources.

### External key input to the PQ envelope (future, inactive)

`docs/wls-pq-external-key-input-spec.md` reserves one insertion point where a
future external key source (for example a key-distribution or optical link)
could mix a fixed 32-byte value into the envelope key schedule. It is
specification only: no source, code path, hardware or configuration exists,
and version 1 envelopes never carry it. The value is only ever mixed in next to
the ML-KEM-768 (or X-Wing) secret, never in place of it, so a hostile, weak or
missing source leaves security at today's level under the stated HKDF
assumption. The source's ML-DSA-65 signature shows who supplied the bytes, not
their quality; its entropy claim cannot be verified and is never trusted.
Every failure (missing, late, malformed, low claimed entropy, repeated value,
signature failure) records "absent" without blocking or retrying. Activation is
blocked until both-ends availability, independent review and founder approval
exist. This is not a hardware capability or security claim.

## Architecture Decisions Requiring Founder Approval

No real-user participant-only encryption or irreversible migration was introduced.
The founder approved a single-device, synthetic-only encryption experiment on
2026-10-29, with independent sender/recipient key pins, encrypted names/content,
visible opaque identifiers/size/timing/relationships and permanent fixture loss
if keys are lost. See `docs/private-file-encryption-pilot.md` for the precise
approval, isolated evidence and limits. This does not approve real-user recovery,
device enrolment, migration or publication. The normal vault remains plaintext
to the server; operator-controlled delivered clients remain an unsolved threat.
Before claiming operator-inaccessible content, approve all of:

1. **Scope:** files, names, messages, recordings and calls; decide which metadata
   can remain visible. Distinguish protection against an honest server, a
   compromised server, a malicious operator and a compromised participant.
2. **Participant key custody and identity:** device-generated keys unavailable
   to the server, authenticated recipient key discovery, independent verification
   (fingerprints/safety numbers or an audited transparency mechanism), multi-device
   enrolment and protection against server key substitution.
3. **Recovery:** participant-held recovery material versus permanent loss;
   any operator/AI recovery or escrow key contradicts an operator-inaccessible
   guarantee. Define loss, device replacement, account recovery and compromised
   device handling before storing real encrypted content.
4. **Sharing/revocation/migration:** authenticated versioned ciphertext, per-file
   keys and recipient envelopes; future-access revocation versus irretrievable
   recipient copies; explicit treatment of old plaintext and retained backups.
   Do not bulk reencrypt/delete until separately authorised.
5. **Client distribution:** independently verifiable/pinned client releases or
   another approved trust anchor outside operator control, a reviewed update
   policy and an independent key-verification path. Browser E2EE alone does not
   stop the operator serving code that steals keys/plaintext on the next visit.

A bounded prototype and independent cryptographic review must precede a scoped
guarantee. Availability, traffic anonymity, malicious recipients and compromised
endpoints remain distinct risks even then.

### Approved synthetic client-trust direction

On 2026-10-29 the founder selected pinned releases with independent review for
an isolated demonstration, including founder plus independent-reviewer update
approval, explicit participant installation and peer-key verification through
a known separate channel. This does not authorise actual distribution changes,
participant-only encryption/recovery or publication. No independent reviewer or
real trust anchor has yet been appointed/provisioned.

See `docs/private-client-trust-design.md` for the alternative comparison, approval
policy, independent peer-binding protocol and synthetic evidence.
`scripts/private-client-trust.ts` is offline-only: the exact manifest/artifact,
two release signatures and an independently pinned peer's signed SDP/session
binding are checked before a synthetic acceptance. The verifier and local pins
are assumed independently trusted, not supplied by the operator website. An
operator able to replace those still defeats the demonstration's model.
The existing delivered-client/signaling boundary and confidentiality conclusion
remain unchanged; no real client distribution or peer-negotiation gate exists yet.

## Verification and Limits

See `docs/private-data-access-review.md` for the synthetic checks and check results.
No production data, actual private files, funded workers, key rotations, bulk
migrations or publication are part of this assessment. Preserve the documented
user-confirmed iPhone/Samsung file sharing and physical live-call/broadcast
evidence; these fixes do not invalidate it or extend it to every device/network.
