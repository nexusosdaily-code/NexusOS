# Internal revocation delivery and retry candidate

## Scope

This is an **offline synthetic prototype**, not an enabled P2P service or a
privacy guarantee. Test code passes encrypted byte frames between two fixture
participants. There is no networking, background worker, database, cloud object,
real participant key, live call, financial operation or application integration.

Files:
- `scripts/private-revocation-outbox.ts`: encrypted persistent sender queue.
- `scripts/private-revocation-delivery.ts`: recipient challenges and receipts.
- `scripts/private-revocation-delivery-protocol.ts`: bounded formats and crypto.
- `scripts/private-revocation-delivery.test.ts`: adversarial delivery tests.
- `scripts/fixtures/private-revocation-outbox-child.ts`: isolated process fixture.

The underlying [revocation notices](private-revocation-notices-design.md) and
[device-history persistence](private-device-persistence-design.md) retain their
existing trust, identity, rollback and failure limits.

An additional [local-array retry model](private-revocation-notices-design.md#offline-local-array-deliveryretry-candidate)
lives in `scripts/private-revocation-delivery-local.ts` with its own adversarial
suite. It uses a volatile intent queue, distinct receipt format and read-only
historical tombstone evidence. This document describes only the encrypted-frame
and persistent-outbox model above; their APIs, cleanup evidence and retention
limits must not be mixed. Both remain offline synthetic candidates.

## Keys and metadata

All keys are disposable test fixtures. The candidate assumes independently
authenticated provisioning of:

1. A revocation-only Ed25519 authority, distinct from the target device.
2. A separate recipient receipt-signing key, independently pinned by the sender.
   All three public-key pins must differ.
3. A pairwise AES-256-GCM delivery key, provisioned outside the website/directory.
4. A separate participant-local AES-256-GCM outbox key and independently retained
   compare-and-set rollback anchor.

None of this implements or authorises real custody, provisioning, authority
rotation, participant recovery or secure installation. A compromised receipt
key can falsely attest acceptance; a signature alone cannot inspect a malicious
recipient's storage. The recipient implementation signs only after the trusted
local persistence boundary returns successfully. Trusted client distribution
and independently controlled keys remain unresolved real-world prerequisites.

Outbox metadata (peer IDs, pins, delivery IDs, retries, challenge digest and
receipt evidence) is encrypted at rest. Pairwise frames encrypt those fields
in transit in this simulated exchange. Request/notice and challenge/receipt use
different authenticated directions; receipt and notice signatures have separate
protocol domains. Frames expose only version, nonce, ciphertext and authentication
tag. Ciphertext length, timing, routing/connection metadata and existence of
traffic are **not hidden**. There is no real transport to validate here.

The fixture process and test harness can see all disposable secrets and plaintext.
This is not evidence of operator/AI-inaccessible browser storage. Buffer wiping
is best effort; JavaScript strings and crypto key objects are not securely erased.

## Delivery states and bounded retention

Each intent targets an exact subject, recipient, device, revocation-authority
pin and receipt-key pin. Queueing it does not revoke anything.

- At most **16 retained intents**; overflow refuses, rather than evicting a live
  intent. Identical policy enqueue calls return the existing unexpired intent.
- At most **8 attempts** per intent, with caller-driven exponential backoff:
  1, 2, 4, 8, 16, 32 and then at most 60 seconds. There is no automatic timer.
- A new attempt has a new opaque ID and obtains a fresh receiver-generated
  challenge. Superseded challenges/receipts cannot acknowledge the new attempt.
- Requests are short-lived, expiring after at most five minutes. Repeated pending
  requests reuse the same challenge. Consumed requests are refused, not issued
  another challenge. Volatile replay tracking is bounded by the underlying
  receiver's 256 lifetime challenge limit; restart starts a fresh processor.
- Prepared notices count conservatively as possibly transmitted, even if the
  caller subsequently drops them. They are never counted as acceptance.
- The queue and signed receipt evidence have a **seven-day logical retention**.
  Expiry prevents further attempts/acknowledgement and is not success.
  `expire()` explicitly removes expired rows, returning separate accepted and
  unconfirmed counts. No automatic removal hides unconfirmed delivery.
- A newly signed challenge must fit entirely within queue retention. Notices
  cannot be prepared in the final five-minute window if that condition fails.
- Retry-limit exhaustion is explicitly unconfirmed. A matching valid receipt
  for the final attempt can still be accepted before retention ends.
- Accepted is a statement about **this target pin**, not permanent revocation of
  an account or its independently verified replacement.

Deleting current queue rows does not securely erase captured old ciphertext,
filesystem blocks, backups or keys. No physical erasure or historical deletion
claim is made. A separate key-retention/rotation design is needed for real use.

## Commit and receipt order

Before releasing a request or signed notice frame to its caller, the sender
persists the corresponding attempt/digest. Its encrypted checkpoint is tied to
an exact revision/digest in the independently retained anchor, reserved before
checkpoint replacement and checked by readback.

The receiver then authenticates the notice through the existing one-use
challenge gate, invalidates local affected synthetic sessions, and commits the
revocation through encrypted device persistence. Only after that returns does
it sign a receipt binding:

- exact policy, intent and attempt;
- SHA-256 of the exact accepted canonical notice;
- acceptance time and fixed revoke-only action;
- invalidated-session and cleanup-failure counts;
- explicit **this-acceptance-only** cleanup scope.

Sender verifies the independently pinned receipt signature, complete binding,
time and exact pending notice, then durably stores the signed evidence **before**
returning accepted to its caller. Replayed receipts do not mutate the queue.
Stored signatures and binding are verified again on restore.

The recipient does not maintain a separate receipt journal. If it commits and
the receipt is lost (or signing/returning it fails), sender remains unconfirmed.
Reconnect uses a fresh attempt and challenge. Revoking an already revoked exact
pin is safe/idempotent for local authorization, although the current persistence
prototype records another event. A late receipt from a superseded attempt is
conservatively refused rather than applied to new state.

## Cleanup uncertainty and failures

A receipt with nonzero cleanup failures preserves that count in the encrypted
outbox. It does **not** claim every media stream stopped. These tests use synthetic
callbacks, not actual tracks/connections.

If an earlier prepared notice lacked a verified receipt, sender reports
`cleanupHistoryUncertain` after a later acceptance. A retry returning zero
cleanup failures cannot erase the possibility that an earlier accepted attempt
had cleanup failures. The signed counts cover only that receipt's acceptance;
they are not a cumulative stream-stop guarantee.

On recipient commit failure, no receipt is emitted. On sender commit failure,
no success is returned. Running state locks on actual persistence failures.
An anchor reservation failure **before any durable write** leaves the last
saved state restorable; the failed operation must not be described as durable.
If reservation succeeded but checkpoint writing failed, restore refuses the
mismatch. Rolling back **both** checkpoint and independent anchor defeats the
model. Store/key availability and independently trustworthy anchors are not
implemented by this candidate.

Concurrent stale outboxes fail their anchor checks. Storage and cleanup callback
reentrancy is refused. Invalid authentication does not discard a legitimate
pending delivery. A notice for an old target pin cannot revoke a locally
verified replacement.

## Validation boundaries

The [isolated browser check](private-revocation-browser-checks.md) separately
verifies native-WebCrypto interoperability, IndexedDB page reloads and full clean
browser-process restarts with disposable profiles.
It is not a browser port of the independent-anchor persistence guarantee or a
physical-device verification.

Tests simulate disconnected recipients, dropped messages/receipts, restarts,
duplicate and out-of-order delivery, forged/cross-domain receipts, altered
policies, wrong keys, reflected/enlarged frames, queue/retry/retention limits,
failed writes/anchor reservations, callback failures and rollback.

Two separate child processes demonstrate restoring a pending encrypted outbox,
committing an attempt in one process and restoring that attempt in the next.
Their disposable keys enter via standard input, not command-line arguments or
credentials; their environment includes only PATH and their output is PASS.
Temporary files are removed. This does not test power loss, fsync durability,
hardware counters or production keystores.

This candidate does not activate background delivery, multi-recipient fan-out,
real key enrollment, real browser/iOS storage, genuine network reconnection or
participant privacy claims. Local monotonic caller-supplied wall-clock checks
are fixture assumptions, not a secure clock or a clock-skew protocol.
Privacy engineering remains incomplete; WavelengthScript expansion stays gated.
