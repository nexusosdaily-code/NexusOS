# Internal encrypted device-history persistence candidate

## Scope

This offline synthetic prototype extends the device-lifecycle experiment so a
verified-device history can be reloaded after a process restart. It does not
wire persistence into the website or enrol real devices. No application
database, cloud objects, participant keys or funded services are used.
It is not an independently reviewed protocol or an operator-inaccessible client.

Implementation: `scripts/private-device-persistence.ts`.
Tests: `scripts/private-device-persistence.test.ts`.
Subprocess fixture: `scripts/fixtures/private-device-state-child.ts`.

The next offline layer, [authenticated participant revocation notices](private-revocation-notices-design.md),
uses this persistence boundary. It does not introduce real-user delivery or activation.

## Trust boundary

The caller supplies a disposable local 256-bit encryption key and a synchronous
storage adapter. The adapter separates replaceable encrypted checkpoint bytes
from a **trusted, independently retained rollback anchor** containing the exact
revision and SHA-256 digest. Anchor updates must be compare-and-set operations
and must be durable before returning.

The prototype does not supply an OS keystore, secure installer, hardware counter,
independent signing custody, anti-rollback hardware or real key recovery. Merely
storing both files on the same computer does not establish that independence.
The test harness can see all disposable material and must not be mistaken for
participant-only custody.

If an attacker can roll back **both** the checkpoint and its trusted anchor,
this model cannot distinguish the old valid state from a legitimate restore.
An explicit test demonstrates that limitation. No hardware-backed rollback
claim is made.

## Format and reload

- AES-256-GCM with a fresh random 96-bit IV and 128-bit tag encrypts the bounded
  event history. Domain-separated authenticated data binds the exact format,
  local verifier ID and revision. No custom cipher or spectral substitution.
- The encrypted journal records explicit local peer-key comparisons and
  revocations. Replaying it through the existing lifecycle registry validates
  previous-pin checks, unique pins, generations, bounds and tombstones.
- Strict outer and inner fields, canonical base64, exact IV/tag sizes, a maximum
  128-KiB packet, and at most 256 events are enforced. No silent history eviction.
  Revision equals event count plus one.
- The outer header exposes format, local verifier ID, revision, ciphertext
  length and IV/tag. It does not expose peer identifiers or pins. File access
  timing remains observable; there is no metadata-anonymity claim.
- Restore requires the matching local key, verifier binding, authenticated
  history and exact retained anchor. Missing, malformed, stale or inconsistent
  state fails explicitly. Explicit initialization refuses any existing anchor
  or checkpoint; restore never falls back to initialization.
- If *all* trusted state is lost, explicit initialization is a new trust root,
  not recovery of prior revocations. A real client must not expose a reset
  bypass or infer independent verification from a login or directory.
- Sessions, consumed challenges, SDP, private content and signing keys are not
  serialized. Reloaded peers require new local challenges and fresh proofs.
  File-backup recovery does not restore this key, anchor, identity or authority.

## Commit ordering and failures

1. Validate the proposed event against a replayed copy before changing live state.
2. Block reentrant authorization while changing trust. Apply the change to the
   live registry, which invalidates affected sessions before cleanup callbacks.
3. Compare the retained anchor with the instance's last committed anchor.
4. Reserve the proposed exact new digest/revision in the trusted anchor **before**
   writing checkpoint bytes. Verify the reservation readback.
5. Write the encrypted checkpoint, then read back both exact bytes and anchor.
   Only after both match is the operation acknowledged.

A failed/torn checkpoint write after a successful anchor reservation leaves a
mismatch and blocks restore, rather than silently accepting the old trust
history. A thrown/no-op anchor write, stale writer or failed readback locks the
current instance and closes its local sessions. Cleanup failure cannot make
authorization usable again. Errors do not include underlying storage diagnostics
or secret material.

**Important limit:** If trusted anchor reservation fails *before making any
durable change*, no durable revocation can be recorded. The operation reports
failure and locks that running instance; another process can still restore the
last successfully acknowledged state. Tests distinguish that from a committed
revocation. A future real UI must never report a failed revocation as complete.
Recovery from a reserved-but-incomplete write needs an explicitly reviewed
procedure; this candidate neither resets nor automatically repairs it.

Instances compare the current anchor before new operations and private-use
checks. A newer revision invalidates a stale instance on its next check. This
is local polling at authorization boundaries, not proactive shutdown of remote
participants, background media transport, or authenticated distributed revocation.

## Process-restart evidence

The test creates only disposable synthetic state, writes ciphertext and a test
anchor to separate temporary files, and closes the first verifier. A fresh Node
child restores the trusted peer and revokes it. That child exits before a second
fresh Node child restores the persisted revocation and rejects both a session
and reuse of the old pin. Children emit only `PASS` on success or a fixed failure
message. Fixture material passes through local stdin, not command arguments,
environment secrets or logs; the harness temporarily retains it.

Both child processes use an explicit environment without application credentials.
Temporary files are removed in cleanup. This verifies ordinary process-restart
behavior, not a host restart, power-loss durability, secure filesystem storage,
physical-device custody or a browser's keystore/IndexedDB implementation.

## Internal review

The internal review changed write ordering to reserve the trusted anchor first,
so a failed subsequent checkpoint write cannot silently restore old state.
The test suite additionally exercises:

- exact replay with fresh sessions, revocation and replacement persistence;
- rollback against a newer anchor, and the limitation when both are rolled back;
- wrong/lost keys, cross-verifier substitution, modified packets and authenticated
  but invalid journal entries;
- missing, truncated, oversized and partially written state;
- thrown/no-op writes, reservation failures before and after durable change,
  readback mismatches and another writer changing the anchor during a write;
- stale instances, bounded history, session cleanup and suppressed diagnostics;
- real subprocess separation and restart using disposable local files.

This is an internal implementation review and synthetic testing, not external
security approval. The ordinary in-memory lifecycle experiment remains available
and the production application remains unchanged.

## Run

```sh
WNSP_PUBLISH_BUILD=1 \
DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/fixture \
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server \
  scripts/private-device-persistence.test.ts scripts/private-device-lifecycle.test.ts \
  scripts/private-client-trust.test.ts scripts/private-file-recovery.test.ts \
  scripts/vault-encryption-pilot.test.ts --maxWorkers=2
```

Standalone script files also need an explicit strict TypeScript check, since
the main project configuration excludes them. No application workflow should
be started for these tests.

Verification: **26 new persistence tests passed**, alongside **103 existing
privacy tests** (129 total across five files). The separate subprocess restart
case passed. Strict standalone TypeScript checks included the prototype, tests
and child fixture; the normal project TypeScript check and whitespace check
also passed. A reference search found only test/fixture imports, not imports
from client, server or shared application code. No application workflow was
started and no live UI, real browser keystore or physical device was verified.

## Remaining work

Actual trusted-key/anchor provisioning and persistence, repair after interrupted
writes, authenticated device-revocation propagation, stale/offline recipient
policy, trusted client distribution, live consent/enforcement, historical
plaintext/backups and independent final review remain unresolved. WavelengthScript
expansion stays paused. None of these fixtures authorizes real-file migration,
resetting trust anchors, real device enrolment or a confidentiality guarantee.
