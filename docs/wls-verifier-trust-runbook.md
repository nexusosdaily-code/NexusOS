# WLS verifier trust updates and recovery

**Status:** implemented and rehearsed with disposable, synthetic keys. Not an
authorisation to sign production proofs, appoint custodians, or publish an
independent verifier. Workspace Preview and the standalone synthetic release
candidate have no managed roots or checkpoint. The shared-origin production
build emits only a notice; the signed-update import is available in the isolated
rehearsal build.

## Who authenticates what

1. The proof issuer signs records, not trust policy. The verifier pins exactly
   three separate trust-update public keys in an authenticated application
   release. Two distinct custodians must approve the same checkpoint. Do not
   share credentials, custody, or signing infrastructure with the issuer or
   give the distribution operator a quorum. A proof, server response, or trust
   update cannot set the roots. Rehearsal uses a separate channel and can only
   label its issuers synthetic.
2. Before approval, both custodians compare the proposed complete issuer ledger
   against the last approved checkpoint and independently confirm key
   fingerprints, cutoff or incident decision, sequence, and dates. Serialize
   approvals through one append-only public checkpoint log (no forks or sequence
   reuse). Verify the exact bytes and two signatures after publishing each copy.
   The client checks the restrictions it already knows; a fresh client does not
   reconstruct the entire log and relies on the approved baseline and quorum.
3. Authenticate the application release separately from the issuer and its
   website. Before first install, operators and recipients need a release
   verification method trusted beforehand, outside the distribution origin.
   Use detached signatures from separately controlled release/recovery
   authorities over a release record containing the app/version, release or
   package digest, trusted origin, trust channel, root fingerprints, checkpoint
   sequence and digest. Compare these with an independently obtained baseline.
   HTTPS protects transport, not against the host replacing app code. A browser
   cannot establish initial trust in a compromised verifier by asking it to
   validate itself. Release custody, approvals, and the external verification
   procedure must be established and independently tested before production.

## Checkpoint v1 and installation

- A `.wlstrust` is canonical UTF-8 JSON in the same encoding as a `.wlsproof`,
  but with a distinct schema and signature domain. It has only `snapshot` and
  `approvals`. The signed bytes encode
  `["NEXUS-WLS-VERIFIER-TRUST", snapshot]`. The snapshot contains `version: 1`,
  `channel`, an increasing positive integer `sequence`, UTC `issuedAt` and
  `expiresAt`, and `issuers` sorted by `keyId`. Dates have millisecond precision.
  Each issuer has `keyId`, `spki`, `notBefore`, and optionally `retiredAt` and
  `revokedAt`. Each approval is `{keyId, signature}`, sorted by unique signing
  key ID. Signatures are ECDSA P-256/SHA-256 as lowercase 64-byte `r || s` hex;
  IDs are SHA-256 over the ASCII lowercase hex of DER SPKI. The limit is 128 KiB
  and 256 issuer entries. Do not prune retirement or revocation history to
  stay under the cap; review a new version well before reaching it.
- The file is a complete checkpoint, not a delta. Release shells embed a signed
  minimum checkpoint. Users can skip intervening updates. The verifier checks
  the signature quorum, exact schema, channel and dates. It retains the newest
  authenticated checkpoint in browser storage (an atomic conditional write),
  rechecks it on use, and rejects decreasing sequences, conflicts at the same
  sequence, or newer checkpoints that erase known issuer history. A new app
  shell must embed the current approved minimum, including all known
  restrictions. Storage errors fail closed for the managed channel. Replay and
  audit export require still-current trust; a change also clears old results in
  open tabs. An audit previously exported is not rewritten or recalled.
- A checkpoint is usable from `issuedAt` up to but not including `expiresAt`.
  It can last at most 30 days; refresh before expiry (operational target: every
  14 days, and immediately on compromise). An expired checkpoint still blocks
  rollback but cannot validate a managed proof. An offline copy does not know
  whether there is a newer file and can continue to accept a now-compromised
  key until it imports a revocation or hits expiry. This bound assumes a
  reasonably correct and advancing device clock. A reset clock, cleared site
  data, restored backup, or never-updated old installer is not a trusted
  monotonic clock or revocation floor. Recover from the currently authenticated
  shell and checkpoint before using such a copy. “Current” means the installed
  file is within its dates, not that a live revocation service was consulted.
  This is separate from the proof's own historical/stale label.

## Deliver without proof activity

Distribute the same public checkpoint to everyone as a static file on approved
independent mirrors or by offline transfer (for example, USB). A user obtains
the checkpoint outside the verifier and selects **Import signed trust file**.
The app neither fetches it nor needs to be online to import it. Keep the
verifier's `connect-src 'none'`; no login, query tokens, proof lookups, automatic
polling, analytics, or callbacks. The local database stores only the public
checkpoint and the service worker caches only shell assets. A mirror may see an
ordinary download (IP and time), not when a proof was opened or what it
contained. Require no cookies, tracking, or proof-dependent URLs, and disable
analytics and minimise access-log retention on approved mirrors. Offline
transfer avoids even the download request. A mirror can withhold a file but
cannot produce a new valid checkpoint.

## Routine retirement

1. Independently confirm the successor's fingerprint, approved start time and
   predecessor's retirement cutoff. Create a new sequence; retain the
   predecessor's entry and add `retiredAt`; include the successor entry with its
   approved `notBefore`. Pre-stage the checkpoint before switching issuer keys
   and distributing successor proofs. Keep signer authority scoped to proof
   issuance, never update approval.
2. Stop the predecessor signer at the cutoff. Proofs issued strictly before
   `retiredAt` remain verifiable under a current checkpoint. A proof issued
   exactly at or after the cutoff fails. Old offline copies do not recognise
   the successor until they receive authenticated trust for it. Do not re-sign
   historical files just to pass a cutoff.

## Compromise and loss

- **Proof key compromised:** Stop use immediately. An intact trust quorum
  issues an emergency higher-sequence checkpoint retaining the key with
  `revokedAt`, and adds a replacement only after independent authorisation.
  Reject every proof from the compromised key, even one dated before the
  incident or retirement; a stolen key can backdate signatures. Do not edit old
  proofs or treat re-signing as recovery. If separately verified records support
  a new proof, normal issuance would need distinct evidence and a truthful new
  issuance time. Distribute the emergency file and fresh release baseline
  through the approved channels, request manual import before reliance, and
  give offline users the file. No forced refresh or claim of immediate recall.
- **Trust custodian unavailable:** If two uncompromised original custodians
  remain, they can deliver renewal or issuer recovery; investigate and replace
  affected anchors with an independently authenticated new release. If a quorum
  cannot safely sign, stop managed issuance and let trust expire rather than
  weakening the threshold. No trust-file instruction can replace the roots.
- **Suspected loss of trust quorum control or distribution origin:** Halt
  production issuance, publish a stop-use notice through pre-established
  independent channels, and do not rely on the old shell, its service worker or
  its trust updates. Use the separate pre-established recovery authorities to
  authenticate a clean app installation, new trust channel, new roots, and a
  current baseline containing known retirements and compromises. If the old
  origin is not trustworthy, use a new one. Review issuers individually and
  carry over only independently confirmed authority; do not take issuer keys or
  policy from the suspect channel as evidence. Keep saved proofs in device
  storage and reverify them on the clean copy. If the independent recovery
  authority cannot be authenticated, do not continue or trust a replacement key
  distributed only by the suspect service. V1 deliberately has no in-band root
  replacement or reset.

See [the audit](wls-portable-verifier-audit.md) for the rehearsal matrix and
remaining release gates. No live keys were provisioned.
