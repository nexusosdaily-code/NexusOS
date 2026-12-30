# Synthetic private-file encryption pilot

## Approval and exact scope

On 2026-10-29 the founder explicitly selected **“Approve as founder”** after
being presented with the following scope. This is approval for a synthetic
experiment, not approval to introduce a real-user encryption scheme:

- Isolated fixtures only, exercising encryption before Wave Vault upload and
  decryption after download. No production route, schema, UI or existing-file
  behavior changes.
- Device-generated participant private keys, never sent to the server.
  No server escrow or recovery material.
- Independently compared public-key fingerprints for both sender and recipient.
  The test controller supplies these pins outside vault HTTP/key discovery.
- One device per participant. No multi-device enrolment, synchronisation or
  account-login-based key replacement.
- No recovery: losing the sole device key permanently loses access to the
  fixture. Real-user recovery and device replacement remain separate decisions.
- Encrypt filename, folder, MIME type and contents together. The server may
  see opaque file identifiers, ciphertext size, timing and synthetic
  owner/recipient/grant relationships. No metadata-anonymity claim.
- No real private data, funded workers, publishing, key rotation, plaintext
  migration, bulk re-encryption or deletion. Temporary synthetic fixture
  state is cleaned up by the existing test suite.
- Operator-controlled delivered client code remains a separate unsolved threat.

Prerequisites: `../threat_model.md` and `private-data-access-review.md`.

### Subsequent recovery-policy decision

The founder subsequently selected participant-held backups for recovery design
and synthetic testing only. See `private-file-recovery-design.md`. This does not
retrofit recovery into this pilot, change its non-exportable keys or approve
real-user activation. The no-recovery assertions below still describe this
specific experiment.

## Isolation and how to run

`scripts/fixtures/vault-encryption-pilot.ts` is a **test-only browser-compatible
module**, not imported by the application. It accepts no arbitrary source file:
its encryption entry point only encrypts the fixed `SYNTHETIC_FILE` constant.
There is no user-facing route or feature flag enabling it in production.
It does not persist participant keys or implement a key directory.

Run only these bounded checks, **not `npm run dev`**:

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server scripts/vault-encryption-pilot.test.ts
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project database server/wave-vault.postgres.integration.test.ts
node_modules/.bin/node node_modules/typescript/bin/tsc --noEmit --incremental
```

The integration suite starts a disposable local PostgreSQL cluster, with
explicit Unix-socket connection parameters unrelated to application database
settings. Authentication and wave identities are synthetic; the existing
`VaultBlobStore` interface uses in-memory objects. The real cloud-storage
client is replaced with a fail-fast mock. The normal server entry point,
financial workers and application database are not loaded.

The fixture-only Express server registers the actual
`server/wave-vault-routes.ts`, input boundary, service, transfer checks and
stream integrity code. Its browser bundle uses the real client
`waveVaultRequest` helper for reservations and upload responses and the same
binary PUT/GET boundary as the current vault upload/download code. This does
**not** change the normal `client/src/pages/wave-vault.tsx` upload UI.
`server/wave-vault-storage.ts` remains unchanged: cloud IAM and generation
checks are a different boundary, not encryption evidence.

## Experimental cryptographic format

- WebCrypto generates RSA-OAEP-2048/SHA-256 encryption keys and ECDSA P-256/SHA-256
  signing keys on each simulated device. Private keys are non-exportable and
  remain in memory; public SPKI keys are exportable.
- A SHA-256 fingerprint binds both public keys in a fixed serialization. Pins
  must be independently authenticated, **not accepted from the same server
  supplying a replacement key**. The harness relays public pins between separate
  browser contexts to simulate that independent verification; it is not a real
  human-verification UI.
- Each file uses a fresh random AES-256 key and 96-bit random AES-GCM IV.
  The AES key is separately RSA-wrapped for sender and recipient. There is no
  operator envelope. Temporary raw-key buffers are overwritten best-effort;
  this does not promise runtime-memory erasure.
- Authenticated additional data binds version, random packet identifier,
  sender fingerprint and recipient fingerprints. The sender signs the fixed
  serialization of the complete unsigned packet, including wrapped keys,
  ciphertext and IV. Verification occurs before private-key decryption.
- Download requires an independently retained packet identifier as well as
  the sender pin. A server-provided replacement identifier is not trusted.
  Packet validation rejects unsupported versions, unknown fields, duplicate
  recipients, invalid IVs, malformed/truncated packets and packets over 64 KiB.
  This small in-memory profile is for fixtures, not large-file streaming.

This is an experimental composition of standard primitives, **not an
independently reviewed production protocol**. It has no forward-secrecy or
post-compromise-security claim. Non-exportable WebCrypto keys do not stop
malicious delivered JavaScript from using those keys or reading plaintext.

## Evidence and limits

The unit suite checks exact sender/recipient round trips, encrypted labels,
non-exportable private keys, no operator envelope, independent recipient and
sender pin checks, sender impersonation, modified ciphertext/IV/signature/
envelope/membership, downgrade, malformed packets, cross-file replay and
replacement-device/lost-key failure. It also exercises AES-GCM rejection with
a deliberately re-signed but corrupted ciphertext so signature rejection
alone does not account for every integrity test.

The native Chromium test creates keys in **two separate browser contexts**.
Only public keys, pins and a fixture file handle pass through the independent
test controller. Each participant uploads/downloads through actual local vault
routes and decrypts exact fixture contents. The controller inspects only
synthetic requests, catalogue rows and blob bytes. Original names, folders,
MIME and contents are absent; catalogue SHA-256 commits to ciphertext.
Unrelated server-held private keys cannot decrypt, even when relabelled with
the recipient fingerprint. Public encryption keys cannot be imported for
decryption.

The malicious-storage fixture changes ciphertext **and recomputes the catalogue
checksum**. Ordinary server stream-integrity checks therefore succeed, but the
recipient browser still rejects the sender signature. Restoring the original
fixture permits reading again. Outsiders and revoked grantees remain denied;
the owner's read still succeeds. Revocation cannot erase a previously decrypted
copy or remove an already delivered recipient envelope.

Verification on 2026-10-29:

- Synthetic cryptographic unit suite: **13 passed**.
- Actual vault PostgreSQL/browser suite: **20 passed, 2 skipped**.
  Native Chromium ran; Firefox/WebKit executables were unavailable, so their
  existing lifecycle tests were skipped, not passed.
- TypeScript and whitespace checks passed.
  A separate TypeScript program explicitly included the fixture module because
  the normal project configuration does not include standalone scripts.

These are synthetic demonstrations of inability to decrypt with the tested
server-visible material, not a mathematical proof, a production-storage audit,
an independent cryptographic review, physical-device testing or verification
of the signed-in production UI. No main application workflow was started.
The preview screenshot attempt returned connection refused: no service was
running on port 5000. Starting the main server would violate the worker
restriction, so no visual verification is claimed. The native Chromium fixture
tested behavior without that server.

## Still unresolved

The ordinary vault still stores original server-readable bytes.
**Operator/AI-inaccessible privacy remains unresolved.** An operator who
controls delivered client code can capture plaintext, invoke non-exportable
keys, replace pin-comparison logic or leak keys before upload/after download.
This pilot does not solve independent client distribution or trusted updates.

Do not enable real-user encryption before separately approving recovery versus
loss, authenticated device enrolment/replacement, key compromise handling,
migration and retained plaintext/backups, metadata policy and independent client
trust. Never silently fall back to plaintext or infer approval for migration
from this experiment. Existing public commitments, old exports and backups are
unchanged.
