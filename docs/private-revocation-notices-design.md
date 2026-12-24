# Internal authenticated participant revocation candidate

## Scope and status

This is an **offline synthetic protocol prototype**, not a website feature or
an independently audited security guarantee. It connects signed revocation
notices to the existing encrypted device-history prototype through in-memory
test delivery only. No real participant, file, call, database, wallet, cloud
storage or production service is used or modified.

- Implementation: `scripts/private-revocation-notices.ts`.
- Adversarial tests: `scripts/private-revocation-notices.test.ts`.
- Persistence boundary: [encrypted device history](private-device-persistence-design.md).

## Authority and trust

For this candidate, participants independently compare a **separate Ed25519
revocation-only public-key pin**, distinct from the device pin being revoked.
All keys in the tests are disposable fixtures. This does not approve or
implement real authority provisioning, key custody, recovery, authority rotation,
installation or transport. Website directories and account sessions are not
independent verification.

A valid notice can only revoke its exact subject/device pin at its named
recipient. It cannot enrol a replacement device, restore a revoked pin, change
an authority, recover encrypted files, release funds or approve a software update.
A compromised revocation key can cause denial of access, but is not granted any
of those other powers. Loss of that key requires a separately authenticated,
human-directed trust procedure; there is no operator override in this prototype.

The trusted caller binds the processor to a local persistent registry belonging
to the named recipient and supplies the independently verified policy. The code
cannot establish that trust if the caller, installer, policy or persistence
adapter is controlled by an attacker.

## Exchange

1. Receiver generates a cryptographically random 256-bit challenge for one exact
   subject, recipient, target device and revocation-authority pin.
2. The challenge has a five-minute lifetime, schema and fixed revoke-only action.
3. The participant's fixture authority signs every field with a dedicated
   protocol domain. The helper refuses the device's own key and wrong key types.
4. Receiver validates bounded canonical wire bytes, independently pinned authority,
   signature, exact locally retained challenge, recipient/device binding and
   local time. Invalid signatures do not consume a legitimate challenge.
5. An authenticated challenge is consumed **before** revocation or any session
   cleanup callback. Reentrant operations and replay are refused.
6. The persistent registry invalidates all affected pending/verified sessions
   before calling any cleanup callback, then durably commits the revocation.
   Only successful checkpoint/anchor readback returns an acceptance result.

There are at most 16 outstanding and 256 lifetime issued challenges per processor,
with no eviction of unexpired challenges to make room. Expired slots are reclaimed;
used nonce memory is bounded. A fresh processor starts with no pending challenges,
so old wire notices are not accepted after restart. Durable pin tombstones remain
in the encrypted device history, not in this volatile challenge map.

Cleanup failures are reported as counts; local authorization remains revoked.
An acceptance result with cleanup failures must not be presented as proof that
every real media stream stopped. These callbacks are synthetic stand-ins: no
real browser media tracks or connections are stopped by this offline code.

## Failure and ordering

- Invalid, tampered, oversized, expired, cross-recipient, cross-device,
  cross-protocol and replayed notices do not change trust.
- A correctly authenticated notice for an old pin cannot revoke a locally
  verified replacement. A local pin mismatch closes the notice processor, not
  the replacement device's sessions. Recreate the processor with independently
  established current policy after a local replacement.
- A failed persistence operation never receives a success acknowledgement and
  closes the notice processor. The underlying persistence prototype locks its
  running registry on actual commit failures.
- If the trusted rollback-anchor reservation fails **before any durable write**,
  the running registry locks, but another process can still restore the last
  successfully saved active state. The notice was not durably accepted. The
  prototype cannot fix an unavailable independent trust store by claiming success.
- If anchor reservation succeeded but checkpoint writing fails, the mismatch
  makes restore fail closed. Rolling back both anchor and checkpoint remains
  outside the existing persistence guarantee.
- This base processor has no automatic retry, account reset, trust fallback or
  pin resurrection. The separate offline candidate below models explicit retries.

## Delivery and privacy limits

This original notice layer has **no network transport, outgoing queue, receipt
protocol, retry/reconnection service or multi-recipient fan-out**. A separate
[offline delivery and retry candidate](private-revocation-delivery-design.md)
now exercises an encrypted sender queue and signed receipts using synthetic
in-process frame passing only; it does not provide real transport. A withheld notice
does not revoke remote state. An offline recipient must obtain a fresh challenge
and receive a valid response after reconnecting. Revocation is not instantaneous
across participants and cannot erase already downloaded/decrypted copies.

Signatures authenticate notices; they do **not encrypt** them. The synthetic
wire contains subject/recipient identifiers, device/authority pins and timing.
An eventual delivery design must minimise and protect this metadata, and obtain
approval before touching real participants. No private key or file content is
included in a notice. The implementation has no logging, file I/O or networking.

Node crypto and synthetic tests do not establish iOS/browser key custody, trusted
client distribution, hardware anti-rollback, operator-inaccessible confidentiality
or security under an actively malicious delivered client. Privacy remains
unfinished; WavelengthScript expansion and real-user activation remain separate.

## Offline local-array delivery/retry candidate

Implementation: `scripts/private-revocation-delivery-local.ts`; adversarial fixtures:
`scripts/private-revocation-delivery-local.test.ts`. This extends the synthetic model,
not the application. All delivery is explicit transfer of local byte arrays.
There are no network clients, timers, files, accounts, databases, wallets,
authority-provisioning paths or real media operations. Tests generate disposable
Ed25519 fixture keys and use an isolated in-memory checkpoint/anchor adapter.

This is a separate model from the
[encrypted-frame/persistent-outbox candidate](private-revocation-delivery-design.md).
That existing candidate retains its `private-revocation-delivery.ts` API and
tests. The local-array variant adds readback-attested historical tombstone
receipts without repeating a journal mutation, and explicit reconnect/duplicate
cache handling. It deliberately has a volatile queue and plaintext fixture
buffers, whereas the framed model encrypts its simulated frames and persisted
outbox. Their policy schemas, receipt domains, retention limits and cleanup
semantics are distinct and must not be interchanged. Neither model is activated
or a security endorsement of the other.

### State and reconnect

The sender queue holds **intent**, not an indefinitely replayable signed notice.
Each intent snapshots an exact subject, recipient, device pin, revocation-only
authority pin and a separate, independently compared **recipient receipt-key pin**.
The recipient receipt key must differ from both the target device key and the
revocation authority. It can attest local acceptance, but cannot sign a notice
under the revocation authority's protocol domain. No key is generated, enrolled,
rotated, recovered or provisioned by the delivery API. Sender signing keys are
used only during `prepare`; the queue does not retain them.

The local harness models this exchange:

1. Enqueue an exact intent. Disconnected/queued state leaves remote trust unchanged.
2. Recipient reconnects, closes its old processor, discards old challenges and
   duplicate cache, and generates a new random five-minute challenge.
3. Sender validates the exact policy and current challenge lifetime, then signs
   with the distinct pinned revocation authority. Old signed bytes cannot be
   refreshed by changing their expiry or reusing their nonce.
4. `transmitted` records only an attempted handoff. It is **not durable remote
   acceptance**. Prepared and disconnected states are also unconfirmed.
5. Recipient authenticates the notice using the original receiver. First
   acceptance invalidates sessions and commits the encrypted tombstone with
   independent anchor/checkpoint readback. A new read-only persistence query
   validates current checkpoint digest and retained anchor before returning exact
   subject/device tombstone evidence.
6. Only then does the recipient sign a domain-separated, canonical receipt.
   Sender verifies bounded bytes, exact schema, signature, independently pinned
   recipient key, exact policy, notice digest, challenge/acceptance timing,
   checkpoint evidence fields and cleanup result before marking durable acceptance.

The signed receipt contains a checkpoint revision/digest, not checkpoint
ciphertext or a local persistence key. Signature verification authenticates the
recipient's **attestation**; it does not let the sender independently inspect the
remote disk, keystore, media streams or hardware. The injected persistence
adapter and recipient implementation remain trusted boundaries. An attacker
controlling the pinned receipt key or delivered client can lie about acceptance.

### Duplicates, ordering and partial failure

- Exact duplicate notice bytes on the same connection return a copied cached
  receipt without another mutation or cleanup callback. Exact verified receipt
  duplicates are idempotent; changed receipts cannot overwrite a completed result.
- An old notice after reconnect cannot match the new retained challenge.
  Invalid delivery closes that connection; a new challenge is required.
- The queue retains only its latest attempt digest. A delayed valid receipt can
  complete that attempt even while disconnected. Once a newer attempt replaces
  it, receipts for earlier attempts are refused, even if genuinely signed. The
  latest attempt can obtain evidence of the same durable tombstone instead.
- Losing a receipt **after durable acceptance** leaves the sender unconfirmed.
  A fresh authenticated notice on reconnect can obtain a new receipt from a
  verified historical tombstone without repeating the journal mutation. The
  same applies after recipient restart or sender-queue loss followed by explicit
  re-enqueueing. Neither loss silently establishes acceptance.
- A historical tombstone is evidence only for its exact old device. It does not
  revoke a verified replacement or authorise enrolling/restoring any pin.
  Without an old tombstone, a mismatch against a current replacement refuses
  acceptance and leaves the replacement usable.
- Anchor reservation failure before writes, checkpoint write failure, or
  checkpoint/anchor readback failure never produces a receipt. The persistence
  layer locks its running registry. Reservation failure can leave old active
  state restorable; reservation followed by a failed write leaves a mismatched
  checkpoint that cannot restore. Neither case is called durable acceptance.
- Failure of the extra evidence read or receipt production **after** the commit
  also produces no receipt. Recipient status explicitly distinguishes this from
  notice/persistence refusal; sender remains unconfirmed. A fresh restored
  registry and challenge can verify retained evidence. No automatic reset is used.
- Cleanup failures remain counts in the signed outcome, not private callback
  exception messages. Within a recipient instance the known outcome survives
  reconnect. The existing durable journal does **not** save cleanup outcomes:
  after restart a historical receipt says `unknown-prior-acceptance` with null
  counts, never fabricated zeroes. This is a permanent tombstone attestation,
  **not evidence that all previous cleanup succeeded**. A real implementation
  must decide whether/how to durably retain minimal cleanup evidence separately
  before making stronger claims.
- Reentrant receive/reconnect/disconnect during cleanup is refused. No pending
  notice can gain replacement, recovery, enrolment or general signing authority.

### Bounds and retention

The volatile queue accepts at most 16 entries, refuses overflow without evicting
unconfirmed intent, and coalesces exact pending intent only with the same receipt
pin. Each entry has a fixed 24-hour deadline from its original enqueue time,
at most eight signed attempts, a one-second minimum retry interval and at most one
retained attempt digest/challenge. Retry does not extend retention. Exhaustion
is explicit `exhausted-unconfirmed`, not acceptance. The recipient retains one
challenge/receipt cache per connection and refuses more than 256 reconnects per
instance. Receipt bytes are bounded to 4096; base notice limits still apply.

Every time-bearing queue operation sweeps expiry at **now >= deadline**:
policy/pins, attempt/challenge, receipt and receipt digest are dropped. Terminal
non-identifying status (phase, attempt count, deadline) remains in the bounded
map until explicit `forget`. Expired unconfirmed intent is explicitly
`expired-unconfirmed`; completed intent retains a historical accepted flag but
has `evidenceExpired: true` and a null outcome, so callers must not present it as
still-retained receipt/cleanup evidence. Only terminal entries can be forgotten.
No automatic re-enqueue occurs. Wall-clock rollback, invalid and unsafe times
are refused.

This is a caller-driven logical retention model, **not secure timed erasure**.
Idle process memory is not swept until a clock-bearing operation; JavaScript,
heap snapshots and copies outside the queue cannot be reliably zeroised.
The model has no durable outgoing queue or guaranteed background scheduling.
Recipient duplicate-cache retention ends on disconnect/reconnect, and its one
fixed-policy fixture instance retains that policy until discarded. Bounds on
entries and challenge state are not claims of physical-memory erasure.

### Metadata protection requirements BEFORE any eventual transport

These are design constraints, not implemented transport protections:

| Boundary | Synthetic exposure | Required future protection/minimisation |
| --- | --- | --- |
| Local pending intent | Exact participant/device/authority and receipt pins; deadlines | Participant-controlled authenticated encryption at rest, separate custody and rollback protection; fixed retention; no operator-readable outgoing queue or backups by default |
| Challenge and notice | Subject/recipient identifiers, two pins, nonce, timing; signatures are public | Independently authenticated recipient channel for **fresh challenges**; end-to-end authenticated encryption of the entire notice; fresh per-attempt keys/nonces and replay binding |
| Receipt | Same target policy, recipient key, checkpoint fingerprint/revision, cleanup counts, acceptance time | Encrypt/authenticate receipt to intended participant, bind it to the notice; never expose the receipt/evidence fingerprint to the relay or routine telemetry |
| Relay/routing | No relay in this candidate | Per-recipient opaque, short-lived mailbox capabilities, no account names, device pins or stable correlation IDs; bounded padded envelopes, strict quotas/TTL and deletion after acknowledged handoff |
| Status and errors | Only local non-identifying phases/counts/deadline and enum failures | No raw notices, receipts, signatures, keys, participant identifiers, callback errors or tracing of them in logs/analytics; coarse aggregate counters only after separate privacy approval |

Signed plaintext is not confidentiality. TLS alone would not conceal these
identities and fingerprints from an operator-controlled relay. Padding alone
would not conceal IP addresses, connection timing, volume or delivery correlation;
batching, bounded polling/backoff and the residual traffic-analysis threat need
explicit review. One local queue entry ID is random and **never sent on wire**.
Notice digests are stored locally for receipt binding, not offered as public
tracking identifiers. Sender status intentionally omits policy/pins/wire bytes.
No unapproved metadata collector, network transport, queue storage, fan-out,
push notification or acknowledgements service is activated.

Before any real transport, separately approve metadata exposure/retention,
recipient challenge authentication, channel encryption and trusted client
distribution, anti-rollback and cleanup-evidence persistence, bounded offline
expiry handling, authority provisioning, and participant-key custody/loss rules.
Real activation remains gated; this experiment is not permission to use real
participants, files, calls, wallets, production services or publication.

### Reproduce the isolated checks

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server \
  scripts/private-revocation-delivery-local.test.ts \
  scripts/private-revocation-delivery.test.ts \
  scripts/private-revocation-notices.test.ts \
  scripts/private-device-persistence.test.ts \
  scripts/private-device-lifecycle.test.ts \
  scripts/private-client-trust.test.ts
```

The local-array delivery suite uses disposable fixture keys and in-memory state.
The encrypted-frame delivery and persistence suites also exercise disposable
temporary synthetic checkpoints in local child processes, not participant files. These suites do
not start the application, open a browser or deliver network traffic.
