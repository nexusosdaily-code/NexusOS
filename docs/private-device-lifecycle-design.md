# Internal synthetic device replacement and revocation

## Scope and authority

This is the next isolated internal privacy-engineering experiment after
participant-held file recovery. It does not enrol real devices, change the
website, migrate files, modify consent or invitations, run financial services
or claim operator/AI-inaccessible confidentiality. Independent review remains
last, before real-user activation and any narrowly scoped privacy claim.

The founder's instruction to continue internal work is not an approval of a
real multi-device policy. This candidate deliberately models one currently
verified peer device per participant at each verifier, not account-wide
enrolment or an operator-authoritative identity directory.

## Implemented candidate

`scripts/private-device-lifecycle.ts` is an offline Node prototype built on the
existing signed peer-description verifier. It imports no application services.

1. A newly created local registry trusts nobody. The explicit local
   `confirmIndependentComparison` operation simulates participant verification
   of a complete public-key fingerprint through an independently authenticated
   channel. No account reset, directory entry, file recovery or admin flag calls
   it automatically. The prototype cannot itself prove a human comparison.
2. A replacement requires the exact previous pin and an explicitly compared,
   previously unused new pin. This check also applies after revocation.
   Previously used pins are retained as tombstones, including across participant
   labels, for the registry's lifetime. Capacity exhaustion fails rather than
   discarding this history.
3. Each session creates a fresh local 256-bit challenge. The existing
   Ed25519 proof binds the participant devices, purpose, session, role,
   challenge, exact SDP digest, DTLS fingerprint and expiry. Unknown devices,
   key substitution and cross-session/purpose/role/challenge replay fail.
4. Private-use checks require both a valid signed proof and the still-current
   locally verified device generation. New devices cannot reuse old sessions.
   The proof must be current under the existing five-minute maximum validity.
   An expired session becomes permanently closed when next checked, even if
   its cleanup fails; a clock rewind cannot reopen it. This prototype has no
   automatic expiry timer or media scheduler.
5. Replacement and revocation mark **all** affected sessions unusable before
   invoking any cleanup callback. Pending negotiations are also invalidated.
   Cleanup exceptions are reported as counts and cannot undo denial, prevent
   other cleanup callbacks or resurrect trust. Reentrant trust changes/session
   creation during those callbacks fail closed. Unrelated peers remain usable.
6. Session close is idempotent and frees capacity. Limits are 16 peer records,
   64 lifetime pins and 32 concurrent pending/verified sessions per registry.
   Caller request fields are snapshotted; secrets and proof bodies are not logged.

This prototype **does not** decrypt or store private media. Its cleanup callbacks
are synthetic test hooks, not evidence that real camera tracks, data channels,
recorders, file buffers or sockets have been terminated. A callback failure
leaves authorization denied, but cannot guarantee already-started external work
has stopped.

## Recovery is not identity or authorization

The acceptance suite runs the actual synthetic recovery candidate, successfully
recovers its fixed file and then verifies that:

- a fresh device registry remains untrusted;
- a revoked device remains denied in the existing registry;
- recovery does not produce a signing identity, accept a new pin or authorize a
  private session.

A participant can still decrypt retained ciphertext with a previously retained
backup and secret. Neither device revocation nor this experiment remotely erases
downloaded files, backups, recordings or another participant's copies.

## Internal review and verification

`scripts/private-device-lifecycle.test.ts` exercises positive authorization,
key substitution, pending/active-session invalidation, cleanup failure ordering,
reentrant callbacks, replacement after revocation, tombstone/alias refusal,
fresh challenges, replay boundaries, time/expiry, isolation between peers,
bounded allocation and the actual synthetic recovery boundary.

During internal review, expiry handling was made irreversible after the first
expired authorization check, and replacement callbacks were prohibited from
opening sessions during a trust transition. Separate regression cases cover
both conditions. This is internal review, not independent cryptographic review.

Run without a reachable application database:

```sh
WNSP_PUBLISH_BUILD=1 \
DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/fixture \
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server \
  scripts/private-device-lifecycle.test.ts scripts/private-client-trust.test.ts \
  scripts/private-file-recovery.test.ts scripts/vault-encryption-pilot.test.ts \
  --maxWorkers=2
```

The normal TypeScript project excludes standalone scripts; explicitly typecheck
the prototype and its tests as well as running the normal project check.

Verification: **16 lifecycle tests passed**, alongside **87 existing recovery,
encryption and trusted-client tests** (103 total). Strict standalone TypeScript,
the normal project TypeScript check and whitespace checks passed. A reference
search found no client/server/shared application imports of this prototype.
No main application workflow was started. No real devices, accounts, files,
storage objects or funds were used, and no live/signed-in UI verification is
claimed.

## Remaining gates before real use

- **Trusted client and human verification:** A website/operator able to replace
  code, pins or the comparison flow can defeat this model. Independent bootstrap,
  release-signing custody, verified build/distribution and participant consent
  still require implementation and approval.
- **Persistent state:** State is in memory only. Restart loses all pins,
  revocations and tombstones and starts untrusted. No automatic restoration is
  allowed by this original registry. The separate offline persistence candidate
  in `private-device-persistence-design.md` tests encrypted history reload and
  rollback checks under an independently retained anchor assumption. It does
  not supply a real trusted keystore or hardware-backed rollback floor.
  Replacement-device bootstrap and actual local persistence remain separate work.
- **Distributed revocation:** This is verifier-local revocation, not a global
  signed device directory. Disconnected participants do not learn of another
  participant's revocation. Authenticated propagation, offline/stale-state policy,
  identity compromise and device-loss procedures require explicit design.
- **Real enforcement:** Capture consent, renegotiation, device/camera changes,
  active media/data-channel shutdown and storage ACLs must remain separately
  enforced. No proof from a private call authorizes a broadcast or file transfer.
- **Clock and runtime:** Callers supply local verification time; trusted clock
  assumptions, clock rollback across restarts, endpoint compromise and runtime
  memory cannot be solved by this fixture.
- **Migration and review:** Existing server-readable files, retained plaintext
  and backups remain unresolved. No deletion, encryption rollout or real recovery
  is authorized. Independent review is still required before activation.

Related: `private-client-trust-design.md`, `private-file-recovery-design.md`,
`private-data-access-review.md` and `../threat_model.md`.
