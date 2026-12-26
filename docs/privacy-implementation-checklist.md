# Privacy implementation checklist

Status reviewed: 2026-10-30. This is an internal engineering checklist, **not**
approval to activate encryption, change client distribution, migrate/delete
real data, access participant secrets, publish a release or resume WavelengthScript
expansion.

**Priority update, 2026-10-30:** The founder subsequently explicitly directed
building dependencies for the existing WavelengthScript language now and
returning to privacy engineering later. That separate authorization changes
work sequencing, not the privacy completion status or real-user activation gates.

## Goal and honest current status

The goal is a precisely scoped participant-only confidentiality guarantee for
private features, including resistance to an operator changing delivered code.
It is not anonymity, protection from a compromised participant/OS, protection
from a recipient making copies, or absence of all retained metadata.

Existing invitation, consent, account and owner/grantee protections are useful
and must stay. They do not prevent infrastructure access to server-held plaintext.
The current Wave Vault upload/download service handles original bytes; its
private bucket and authenticated routes are access controls, not participant-only
encryption.

The recent key, recovery, trust and revocation components are isolated synthetic
candidates. Do not describe their passing checks as completed website integration.

### Evidence already available

- [x] Bounded public/cross-account export and logging corrections are documented
  in the [access review](private-data-access-review.md). They do not establish
  operator-inaccessible confidentiality or historical erasure.
- [x] Separate synthetic encryption, participant-held recovery, release/peer trust,
  durable device state and authenticated revocation candidates exist.
- [x] Native Chromium page reload and **clean full-process restart** checks passed:
  original non-exportable keys, pending/revoked/accepted state, lost receipts,
  replay refusals, aborted transactions and cleanup uncertainty.
- [x] The latest focused regression run recorded 276 passing tests across ten
  files, plus passing TypeScript checks. This is not a whole-project security
  clearance.
- [ ] Abrupt-crash evidence is outstanding. Work is in progress separately;
  no crash result is claimed here before its changes and results are available.

See [browser evidence and limits](private-revocation-browser-checks.md).
The founder-confirmed physical audio/video successes remain valid for their
documented device/network cases; they are not evidence for these new key/privacy
controls.

## 1. Resolve crash and rollback findings

**Internal engineering; next evidence checkpoint.**

- [ ] Review the abrupt-termination test results when available. Distinguish an
  unacknowledged operation restoring its last committed state from losing a
  revocation for which a signed receipt was already issued.
- [ ] Treat acknowledged-state loss as an unsafe finding, not an acceptable
  alternative state. A missing key must deny restore, not silently enroll a
  replacement or restore access.
- [ ] Preserve known cleanup failures and uncertainty about lost earlier
  outcomes. A later receipt reporting zero new failures is not proof that every
  old stream stopped.
- [ ] Document/fix any observed failure before using that persistence candidate
  for real private sessions.
- [ ] Specify the independent rollback/clock trust boundary. A revision and its
  encrypted checkpoint in the same browser store cannot detect whole-store
  rollback by themselves. Clean restart or crash tests cannot establish
  power-loss/fsync durability or hardware anti-rollback.

**Exit:** reproducible scoped outcomes, explicit unresolved storage assumptions,
and no false success or automatic restoration of revoked authority.

## 2. Build the trusted-client delivery candidate

**Next substantial internal build after the crash findings.**

The selected direction is pinned releases with founder **and** independent
reviewer approval. Independent review comes last after internal engineering;
disposable signing roles can exercise refusal logic in the meantime. They must
not be presented as independent real signing custody.

- [ ] Package one bounded private-client vertical slice as a closed artifact:
  every executable dependency, worker/WASM module, template and security-relevant
  configuration must be covered, not just one example JS file.
- [ ] Build a verifier/launcher that checks exact artifact bytes **before**
  execution. Test tampered/missing/extra assets, remote executable imports,
  unapproved updates, missing signatures, expired releases and downgrade attempts.
- [ ] Preserve explicit participant acceptance and a defined rollback floor
  across restarts. Never fall back to website-delivered code or accept roots
  supplied by signaling, an account-recovery response or the downloaded package.
- [ ] Produce pinned dependency and source-to-artifact build evidence; a source
  commit/hash alone is not proof of the executed bytes.
- [ ] Document how participants independently obtain the initial verifier/pins,
  how signer compromise/loss is handled and how stale clients refuse unsafe use.

**Decision/release gate:** actual distribution, bootstrap anchors, real signing
custody and rotation/recovery require explicit approval and independent custody
evidence. An operator-owned GitHub repository or another hostname does not
create that independence.

**Exit:** a complete bounded artifact and externally anchored verification
candidate with adversarial evidence, not a hash checked by replaceable website JS.

## 3. Integrate participant keys and private feature boundaries

**Internal synthetic integration first; real-user enrollment is a separate gate.**

- [ ] Specify authenticated recipient/device discovery and comparison through a
  known separate channel. Account login or directory lookup cannot silently
  substitute a participant's key.
- [ ] Define single/multi-device enrollment, replacement, compromised-device
  handling and loss without an operator override.
- [ ] Choose and document one canonical versioned revocation-delivery candidate.
  The encrypted-frame outbox and local-array receipt model are not interchangeable;
  do not silently translate their different receipt/evidence meanings.
- [ ] Wire identity, consent, freshness and revocation checks before private
  payloads, media capture/remote tracks, remote descriptions or file keys are used,
  including reconnect, renegotiation and already-open receiver sessions.
- [ ] Encrypt private file content, names/folders/MIME and per-recipient key
  envelopes on the participant side. Verify that server-facing requests contain
  only the approved ciphertext/metadata, and no keys or plaintext via errors,
  progress events or logs.
- [ ] Give users usable verification, sharing, backup, revoke, failure and
  retry controls. Distinguish watch-only access from permission to send camera
  or microphone data; private-call authority must not authorize a broadcast.
- [ ] Preserve existing invitation/session/grant checks, transfer aborts,
  receiver freshness, byte/size limits, private-call/broadcast separation and
  financial holds. Encryption must not bypass those protections.

**Exit:** one complete synthetic owner-to-recipient feature path, with its UI and
failure behavior, followed by the remaining explicitly scoped private features.
An unconnected crypto module or API-only implementation is not completion.

Source boundaries: `server/wave-vault-service.ts`,
`client/src/hooks/use-wave-vault.ts`, `client/src/pages/wave-vault.tsx`,
`client/src/lib/p2p-file-transfer.ts`, `client/src/components/PrivateStreamCall.tsx`,
`client/src/components/VideoStreaming.tsx` and signaling routes in
`server/routes.ts`. See the [client-trust design](private-client-trust-design.md).

## 4. Complete participant-held recovery and loss behavior

- [ ] Integrate explicit backup creation/import in the trusted client, protecting
  confidential backup metadata as well as file decryption material.
- [ ] Keep the recovery secret solely with participants. No server, support,
  operator, AI, analytics or logging recovery copy is permitted.
- [ ] Explain permanent loss when all required device/backup material is lost.
  Account access cannot bypass this.
- [ ] Recovery must not clone a signing identity, enroll a replacement device,
  change peer pins, undo revocation or restore service authority automatically.
- [ ] Verify usable recovery/loss behavior in the scoped real-device matrix,
  including denial and interrupted operations.

The participant-held-backup policy is already selected; do not ask to select it
again. Real enrollment, recovery activation and format rollout remain gated.
See the [recovery design](private-file-recovery-design.md).

## 5. Set metadata and historical-data policy

**Inventory/design now; no unauthorized live reads, migration or deletion.**

- [ ] Make a per-feature list of unavoidable server/peer/provider visibility:
  relationships, opaque IDs, ciphertext sizes, timestamps, network addresses,
  invitations/signaling, traffic/security diagnostics and financial records.
  Do not claim “no data is tracked.”
  Wave Vault locked files now have a user-facing
  [what each party can see](wave-vault.md#what-each-party-can-see-locked-files)
  table; other features still need their lists.
- [ ] Check Mirror, spectral exports, profile/resolve projections, recording,
  reports, caches and error paths against the same boundary. Keep explicit public
  broadcasts separate; never auto-classify old/unclassified rows as public.
- [ ] Define what future replicas may contain. Replication, wave encoding or a
  private bucket is not encryption and must not introduce private-key/plaintext
  export paths.
- [ ] Propose treatment of existing original bytes, filenames/catalogues,
  historical logs, public proofs/responses and retained backups. Record what
  cannot be recalled, including recipient copies.
- [ ] Obtain explicit decisions before bulk re-encryption, irreversible deletion
  or real-file migration. Verify retention/restore behavior using documented
  provider capabilities before making an erasure claim.

**Exit:** approved visibility/retention matrix and migration policy. Protecting
new uploads must not be described as retroactively protecting historical copies.

**Routing that learns from traffic:** proposed privacy rules (aggregate-only
outcomes, no identities, wave addresses or wallet addresses, crowd minimum,
hourly count-then-discard, retention and signed aggregate updates) are in the
[routing learning privacy design](routing-learning-privacy-design.md). It is a
proposal awaiting founder approval; no routing data collection is authorised.

## 6. Verify the integrated system; review and authorize last

- [ ] Test the integrated controls on the agreed physical device/browser/network
  matrix. Linux Chromium or WebKit is not physical iOS/Safari verification.
- [ ] Exercise independent sender/receiver sessions, unexpected-key changes,
  consent denial, active revoke, offline/restart/crash, failed cleanup, device
  loss and recovery, and accurate user-visible outcomes.
- [ ] Check every route/export/worker/cache against the approved data matrix,
  preserving existing non-privacy functional and financial safeguards.
- [ ] Prepare source, dependency/build artifacts, verifier specification, threat
  model, test evidence and residual risks for final independent review.
- [ ] Keep third-party review source/synthetic-only unless separately authorized.
  Reviewing code does not grant real data access or appoint a signing custodian.
- [ ] Obtain real rollout/migration approval only after findings are resolved and
  required trust/custody decisions are evidenced.
- [ ] Use narrow, evidenced privacy wording. Do not claim absolute secrecy,
  remote erasure of copies, zero metadata or protection from a compromised OS.

**Completion gate:** no critical unresolved issue for the approved threat scope;
actual controls and UI integrated and verified; historical/metadata policy and
trusted distribution settled; final review and explicit rollout approval.
The founder has separately authorized dependency development before returning
to this work. Passing another isolated test does not satisfy this privacy
completion gate.

## Work order

1. Incorporate the crash findings; remediate any unsafe acknowledged-state loss.
2. Build the bounded complete-artifact/verifier candidate in isolation.
3. Complete one end-to-end synthetic private-file path, then the remaining scope.
4. Finish recovery UI, metadata/history decisions and physical-device validation.
5. Independent review and separately approved activation/migration.

Do not start another unrelated isolated test solely to replace an unresolved
architecture/integration decision. Tests should answer the acceptance criteria
above, and this checklist should be updated instead of multiplying competing
readiness claims.
