# Participant-held recovery: approved policy and design boundary

## Approval

On 2026-10-29 the founder selected **Participant-held backup only** after being
told that recovery secrets would stay solely with participants and that loss of
every device and the backup would mean permanent loss. Approval covers design
and synthetic testing only. It does not authorise real-file encryption, migration,
key escrow, recovery activation or publication.

## Required behaviour

- Backup creation, encryption and recovery must run in the independently
  approved participant client, not an operator-controlled recovery service.
- Participants alone retain the recovery secret. Never send it to an API,
  analytics, logs, crash reports, directory, operator or AI.
- An account password, wave coordinate, directory entry, founder/admin role or
  support intervention must not recover private file keys.
- Loss of all usable devices and recovery material means loss of access unless
  an independently authorised participant still has a copy and explicitly shares
  it again. No automatic account-reset or directory-based recovery.
- Explain that downloaded copies and backups cannot be remotely erased. Revoking
  a grant prevents future service access; it cannot make a past copy unreadable.
- Recovery must not silently clone a signing identity, enrol a new device,
  restore a revoked grant, grant new recipients access or approve client updates.

## Synthetic experiment and implementation status

Following the founder's instruction to begin internal privacy engineering and
put outside review last, the separate offline candidate below is implemented
for synthetic tests only. Independent format/implementation review remains
required before real use. This does not activate recovery for the website:

1. Keep the existing no-recovery pilot intact. Its non-exportable device keys
   cannot simply be exported later as a backup.
2. In a separate fixture, test a participant-held recovery envelope for that
   participant's authorised **file decryption material**, not the device signing
   key. Use only fixed synthetic content and freshly generated disposable keys.
3. Prefer a high-entropy, locally generated recovery secret rather than a human
   password. Select and independently review the versioned authenticated-encryption
   format, key lifecycle and backup contents before real-user activation. Do not invent
   a password derivation or spectral-encoding substitute for encryption.
4. Authenticate version, participant binding and file context. Protect private
   names, folders and other confidential backup metadata as well as file keys.
   Make clear whether recovery requires separately retained file ciphertext;
   a key backup alone does not preserve deleted or unavailable file contents.
5. Demonstrate recovery to a fresh fixture device without assuming its new
   identity is trusted. Peer verification and device revocation remain separate
   gates before communicating or sharing again.
6. Keep backup and recovery secrets exclusively in the test participant context.
   No real accounts, cloud objects, private records, funded workers or key
   provisioning. Never print disposable recovery secrets either.

## Acceptance and adversarial checks

- The right backup and secret recover exactly the intended synthetic file;
  a fresh device or operator with only server-visible state cannot.
- Wrong secret, modified ciphertext/header, truncated or oversized input,
  unsupported version and substituted participant/file context fail closed.
- A restored backup cannot automatically resurrect revoked service access,
  impersonate a participant or approve a replacement peer/client.
- Without the required recovery material, loss remains explicit and irreversible.
- Old backups and copies remain an acknowledged disclosure risk; no rollback-
  prevention or deletion claim without separate evidence.
- Document unavoidable metadata, runtime-memory limits and the operator-controlled
  client threat. Synthetic success is not independent cryptographic verification.

## Still required before real use

Independent format/implementation review; participant-confirmed backup usability;
trusted-client bootstrap and update custody; device/peer verification and
revocation; real-file migration and historical plaintext/backup decisions.
WavelengthScript expansion remains paused pending the privacy work.

The next isolated device-trust experiment is described in
`private-device-lifecycle-design.md`. It keeps file recovery separate from
peer identity and private-session authority; it does not approve real enrolment.

## Offline recovery candidate

`scripts/fixtures/private-file-recovery.ts` has no imports, network, storage,
account, signing-key or application-service capabilities. Creation accepts only
a synthetic participant fingerprint and always encrypts the fixed synthetic
file constant, never arbitrary user content. The original non-exportable-key,
no-recovery pilot remains unchanged.

- Each creation generates a random 256-bit file key, separate random 256-bit
  participant recovery secret and fresh 96-bit IVs. Standard WebCrypto AES-256-GCM
  with 128-bit authentication tags protects both file and backup.
- Authenticated data binds a domain, exact version, file-decryption-only scope,
  participant fingerprint and opaque file ID. Backup and file use distinct
  version domains and keys.
- The encrypted backup manifest contains only file-decryption material,
  participant/file bindings and a SHA-256 digest of the exact retained encrypted
  file. Names, folders, MIME and contents are encrypted in the retained file.
  No signing identity, grant, login credential or executable code is backed up.
- Recovery requires the backup, the 32-byte secret, separately retained file
  ciphertext and independently trusted participant/file context. This fixture
  generates and returns the secret locally; it does not implement a backup
  export/import interface or secure persistent device storage.
- Both envelopes use strict fields/versions, bounded 16-KiB serialized packets,
  fixed-length IVs, validated hex and explicit rejection. Mutable inputs are
  copied before asynchronous decryption; caller buffers are not erased or
  modified. Sensitive temporary byte buffers are cleared best-effort.
- Successful recovery returns only the fixed file contents/metadata. It does
  not enrol a replacement device, substitute peer pins, restore service access,
  undo revocation or authorise sharing. Access checks remain separate.

The host still runs TypeScript and WebCrypto. Runtime strings/copies, endpoint
compromise and operator-controlled delivered code remain limitations. A party
holding all backup material can decrypt; old backups cannot be remotely revoked.
Loss of the secret or retained ciphertext remains a loss of access, without
operator/support/AI recovery. This candidate does not establish forward secrecy,
metadata anonymity, rollback protection or an independently reviewed protocol.
Server-visible headers expose the fingerprint/file ID and ciphertext size.
This offline fixture adds no timing/traffic concealment.

### Verification

Run with unreachable application database settings:

```sh
WNSP_PUBLISH_BUILD=1 \
DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/fixture \
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server \
  scripts/private-file-recovery.test.ts scripts/private-client-trust.test.ts \
  scripts/vault-encryption-pilot.test.ts --maxWorkers=2
```

The recovery tests cover exact recovery, encrypted labels, fresh randomness,
missing/wrong secrets, unavailable/truncated ciphertext, unsupported or modified
envelopes, independent context mismatches, cross-file substitution, input
snapshotting and absence of logging/network calls. Re-authenticated deliberately
invalid backup manifests additionally exercise inner scope, key, digest and
binding checks rather than relying on outer authentication failure alone.
Tests demonstrate the fixture's behavior, not real browser recovery usability,
secure client distribution, physical key custody or a cryptographic clearance.

Verification for this internal implementation: **30 recovery tests passed**,
plus **57 existing encryption/trusted-client tests passed** (87 total).
Strict standalone TypeScript checks include both new script files; the normal
project TypeScript check and whitespace check also passed. An import-reference
check found the recovery fixture referenced only by its offline test, not by
application code. No main application workflow, real account, cloud storage or
financial service was started. No website UI or physical-device recovery was
verified in this stage.

Related: `private-file-encryption-pilot.md`, `private-client-trust-design.md`,
`private-data-access-review.md`, and `../threat_model.md`.

### Separate native-browser evidence — 2026-10-30

The local harness now exercises the same candidate in native browser WebCrypto:
it retains only disposable synthetic material in local automation memory, closes
the creating context, then recovers in a fresh browser context. It compares exact
fixed metadata/content, rejects missing ciphertext and lost/wrong secrets (plus
other binding/tamper cases), asserts no console/network output during recovery,
and checks that storage/identity/service state is not restored. Separate
non-secret negative controls verify the console, HTTP and WebSocket guards.
The combined runner also performs an independent full-process restart check:
BrowserServer confirms creator child-process exit and automation disconnect
before launching a distinct fresh browser process. Only disposable retained
material crosses that boundary through local harness memory. BrowserServer's
local automation WebSocket is not a fixture HTTP listener or application service.
Process exit and automation disconnect are awaited independently: WebKit can
deliver disconnect after the child exit, so neither signal substitutes for the
other and event ordering is not assumed.

Headless Linux Chromium 152.0.7977.64 passed in the initial run. Firefox and
WebKit were initially skipped because matching executables were unavailable.
Follow-up runs on 2026-10-30 completed with **headless Linux Firefox 157.0**
(Playwright revision **1555**) and **headless Linux WebKit 27.2** (revision
**2370**), both matching installed **playwright-core 1.64.1** and both exiting
**0** without `--allow-missing`. Each passed native WebCrypto creation/recovery,
creator-context destruction before fresh-context recovery, exact file fields
and content, **14** rejection checks in each of the separate-context and
full-process restart runs, valid retained-copy recovery, empty fresh
storage/cookies, unchanged synthetic denied gates, quiet recovery, and all
**three console/HTTP/WebSocket isolation negative controls**.
Earlier separate-context-only runs passed 12 rejections; both engines were
rerun after syncing the separate restart work and two extra missing-backup cases.

The follow-up used an empty disposable HOME, cleared process environment, and
temporary browser builds/library links on an Ubuntu 24.04.4 x86-64 host with
Node 22.23.4. Existing compatible Nix libraries and Mesa software EGL supplied
the browser runtime; no project dependencies, system installation or browser
engine executable were changed. WebKit's `ldconfig` catalogue preflight was
bypassed because it cannot see the temporary library links, not because any
recovery or isolation check was skipped. Only the non-secret guard context
re-enables transport to test the fail-closed interceptors: Firefox otherwise
rejects offline fetches before they reach routing. No request is forwarded;
creation/recovery contexts stay offline.

The separate-context check isolates profiles in one process; the additional
restart check destroys that process and uses a fresh process. Neither establishes
physical-device recovery, host/harness restart or durable backup usability.
**Linux WebKit is not Safari.app or physical iOS verification.**
The local harness temporarily sees the disposable secret;
this is not proof of independent custody, secure erasure or operator-inaccessible
privacy. No application workflow or financial worker was started, and no real
account/file/storage, signing custody or production recovery was introduced.

Run `npm run test:browser-private-file-recovery -- firefox webkit` on a compatible
host with matching builds; an unavailable requested engine fails the command.
Full setup, successful isolated commands, per-engine results, original skips
and material-handling limitations are recorded in
[`../scripts/test-browser-private-file-recovery.md`](../scripts/test-browser-private-file-recovery.md).
