# WLS-controlled file-sharing demonstration

## Status

This is an isolated non-financial implementation, not an integrated production
feature. On 18 November 2026, nine real disposable-PostgreSQL/VM groups and all
twelve native Firefox browser groups passed. The connected path genuinely
compiled and executed WLS, transferred exact file bytes through the existing
native worker/WebRTC implementation, required receiver acknowledgement, saved
receipts and checked synthetic block inclusion.

Do not merge it into the tested release or publish it without separate approval.
Synthetic database records are not historical evidence, external settlement or
independent consensus. Standard build and full release-suite results are reported
separately below; native demonstration success alone is not release clearance.

## What is implemented

- The existing `WLS-CORE/1` compiler produces actual instruction objects.
  The local VM runs those instructions with one explicitly supplied capability,
  `demo.request_file/1`. The callback stages an exact operation/recipient/file
  binding. It does not itself send anything.
- The host independently recompiles and executes the submitted source. No
  client-provided bytecode, printed log, supplied halt flag or fabricated effect
  is accepted as authority. There must be one capability invocation and a
  successful halt; a later program error discards the staged request.
- The standalone controller connects the existing `P2PFileConnection` and actual
  WLS integrity-worker implementation, without changing their production limits
  or adding a hash fallback. Files must be non-empty and no larger than 64 KiB.
- Alice/Bob/Mallory are disposable fixture identities, not application users.
  Random HTTP-only, SameSite cookies and expected-account headers bind private
  requests. Mutation requests require the exact local origin. No fixture auth
  is imported by ordinary application startup.
- Operation identity and program/profile/file bindings, receiver integrity
  assertion, explicit account-bound acknowledgement and receipt identity are
  persisted in a dedicated disposable PostgreSQL instance. Acknowledgement is
  not automatic transport completion. A participant assertion is not remote
  browser attestation or proof of human satisfaction.
- A domain-separated `NEXUS_FILE_DEMO_V1:` record can be stored in a disposable
  table with the actual `blockchain_blocks` column model. It uses salted private
  commitments and checks block hash, numbering, previous hash, transaction
  commitment, zero test reward and private receipt binding. This is **not**
  `NEXUS_MONETARY_V1`, monetary verification, mining, external settlement or
  independent consensus. Existing monetary verifiers and financial ledgers are
  unchanged.
- The synthetic explorer projection exposes only bounded identifiers, blinded
  commitments and linkage. File names, raw file hashes, content, participants,
  source and acknowledgement tokens remain private. Responses are no-store;
  browser account changes abort reads, close transfers, revoke downloads and
  clear previous source, file and participant state.

## Verified check groups

Run `bash scripts/run-wls-file-demo.sh --store-only`.

1. Actual supported compiler/VM execution, missing/duplicate capability,
   unsupported input and post-capability execution failure.
2. Denied actor, recipient, permission, digest and file-size admission.
3. Eight simultaneous identical operation IDs produce one operation;
   changed bindings and unauthorised reads/actions reject.
4. Exact receiver file binding; spoofed acknowledgements reject; repeated
   exact acknowledgement does not create another acceptance.
5. Injected receipt and inclusion-save failures retain the preceding durable
   phase; a new service instance and concurrent retries recover once, without
   any signalling or resend.
6. Public records omit private evidence and do not use the monetary envelope.
7. Cancellation prevents acceptance, transport and invented recovery.
8. Stored block linkage detects tampering and prevents appending over an
   invalid test history.
9. Signalling rejects non-loopback candidate destinations.

These database calls use synthetic assertions to test the evidence state
machine. **They do not establish native browser delivery.**

## Native verification and resolved blocker

Run `bash scripts/run-wls-file-demo.sh`.

The parent starts credential-free, unprivileged PostgreSQL with TCP disabled.
The Node fixture and native browsers run inside a new Linux user/network
namespace. Only loopback is active; Linux may additionally expose a **down**
`sit0` pseudo-interface. There is no physical interface or external route.
The script checks those facts and refuses a broader network. Playwright HTTP
interception supplements this boundary; it is not used to claim UDP or worker
network isolation. STUN/TURN lists are empty and non-loopback ICE is rejected.

The earlier unsuccessful attempts remain historical failures:

- Native Chromium: offer and answer persisted; no candidates, no worker and no
  verified receiver. No success inferred from signalling.
- Native Firefox with loopback enabled: same outcome; ICE failed.
- Native Firefox with explicit `lo` selection, host candidates enabled and
  default-address-only disabled: same outcome.

Native Firefox diagnostics then established that candidate gathering was
forcing default-route-only address lookup. Firefox does that when the document
has no active media or persistent media permission, regardless of the
default-address-only preference. The namespace deliberately has no external
default route.

The successful fixture uses Firefox's native fake audio source, counting fake
capture for its test-only permission policy. No real microphone/camera is
opened, the audio track is not attached to any connection, and no audio is
transferred. This setup permits real enumeration of the sole loopback address;
it is not a mocked peer or fake file transport. Application media permissions,
CSP and network routes remain unchanged.

A new bounded native ICE/DTLS byte baseline must pass before application checks.
The runner never rewrites candidates, adds a relay, extends the assertion
deadline or calls a timeout a pass.
The Firefox library closure is test-only and uses the existing pinned Nix GTK,
ALSA and compiler-library paths. An unavailable host dependency is a setup
failure, not a skipped engine pass.

All twelve native groups passed:

1. Genuine loopback ICE/DTLS baseline delivers bytes.
2. Independent identities, exact-owner rejection and unsupported-source rejection.
3. Actual 64 KiB delivery, byte-exact download, explicit acknowledgement and
   receipt-save failure recovery after page reload without resend.
4. The equivalent inclusion-save failure and recovery with no new signals;
   the private receipt links to its exact public block commitment.
5. Already-open phone-width receiver receives without navigation; emitted
   native integrity worker and loopback candidates are observed.
6. Corrupting a real transmitted binary chunk prevents verified delivery,
   acknowledgement and receipts.
7. A clean new operation succeeds after the corruption.
8. Closing a native channel mid-file cannot fabricate verified receipt.
9. Sender disconnect/cancellation and a clean successful new-operation retry.
10. Account switching hides private evidence and rejects old-owner recovery.
11. Phone/desktop layout checks and screenshots without horizontal overflow.
12. Native worker cross-origin fetch/socket rejection with zero sentinel
    arrivals and a successful same-origin fetch sensitivity control.

Concurrent automatic polling and explicit refresh actions are serialized in
the demonstration controller so session descriptions cannot be applied twice.
Corruption instrumentation handles the actual transmitted typed-array views,
and explicitly proves it modified a chunk rather than passing silently.

The existing application's cancellable, no-store explorer reader is reused
with a distinct, strict non-financial validator; private fields and monetary
envelopes are rejected by that validator. It does not weaken the monetary
explorer schema. Native Chromium portability and physical-device execution of
this WLS demonstration remain unestablished. Ordinary participant-confirmed
PC/iPad file sharing is separate evidence, not a substitute for these checks.

## Safe visual review

`bash scripts/run-wls-file-demo.sh --visual` serves the separate interface on
port 8000 with another disposable database. It permits synthetic session
selection but rejects all other mutations. It cannot admit requests or create
receipts and is not native-transfer evidence. Stop the process to remove its
database. The normal application workflow need not restart.
In Replit Preview select port 8000 and open `/`. This is not the normal app on
port 5000 and not a production-authentication bypass.

## Release validation boundary

The ordered release validation completed successfully on 18 November 2026:

| Check | Result |
| --- | --- |
| `npm run build` database-free test phase | 342 files passed, 4 skipped; 12,934 tests passed, 54 skipped |
| Production client/server artifacts | Built successfully |
| Entry/vendor size budgets, Wave Vault navigation and critical preloads | Passed |
| Startup artifact safety | No historical balance repairs or development startup migrations |
| Subsequent `npm run test:all` | 360 files passed, 5 skipped; 13,422 tests passed, 59 skipped |
| Post-suite consistency, handler wiring and type checks | Passed |
| New native demonstration groups | 12 passed, none skipped |

The standard build exited zero before the full suite began, and the complete
suite command exited zero after its additional checks. Existing configured
skips are reported rather than counted as passes. A non-blocking large-chunk
warning remains; the enforced entry and React-vendor budgets passed.

Review found and fixed duplicate signalling under overlapping refreshes,
silent corruption-test instrumentation that had not handled typed-array views,
and the native loopback setup limitation described above. The final privacy
checks reject public private-field leakage and changed-owner recovery; no new
known privacy or recovery blocker remains within this bounded fixture.

The prototype is still isolated rather than integrated into normal application
contract execution. These passing gates do not authorize a merge, publication,
live financial actions or a broader ecosystem-completion claim.
Existing application, wallet balances, staking positions, production schema and
blockchain history were not changed by these fixtures.
