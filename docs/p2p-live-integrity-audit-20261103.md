# P2P integrity integration audit — 3 November 2026

## Qualification

**Not cleared for release.** Chromium and Firefox pass the new full transfer
checks, but the Linux WebKit native RTC baseline cannot open a data channel.
This failure remains a failure; worker-only passes and older media-call
recordings do not replace this missing transport evidence.

The fresh managed full-project regression passed **315 files / 12,620 tests**,
with five conditional files / 59 tests skipped, plus all 13 chained guards.
This run includes the five recent streaming-report safeguards. The conditional
P2P interface fixture was separately enabled and passed, rather than counted
as covered by its skip in the broad command.

The fresh locked-binary package gate passed Chromium, Firefox and WebKit.
Its actual-native corrupt-lock and missing-engine rejection controls passed.
The fresh streaming benchmark's digest, scheduling, cancellation, disposal
and native rejection controls also passed all three engines. These are worker
and package results, not a substitute for WebKit's failed RTC baseline.

The fresh release build passed **301 files / 12,283 tests**, with four
conditional files / 54 tests skipped. Canonical WLS artifacts, client/server
bundles, bundle budgets, Wave Vault navigation, critical preloads and startup
safety checks passed. The production worker bundle was emitted successfully.
No executable source changed between these runs and the final source
fingerprint check. Earlier completion counts remain historical.

The public application landing page renders. The authenticated P2P interface
was verified only through the isolated synthetic-participant fixture described
below, not by signing into the running main application.

## What is operational in this workspace

- The normal P2P sender executes the source-locked
  `@wls/streaming-hashing` program through a real dedicated worker. It executes
  `SHA256_STREAM` and `RETURN` under `WLS-BINARY-STREAM/1`.
- The program uses the established host SHA-256 primitive. This is actual WLS
  VM execution, not a newly invented hash or a claim that all cryptographic
  implementation code has been rewritten in WLS.
- Each source file is read once, in the originating page, in at most 64 KiB
  batches. Ownership travels to the worker and back; the returned bytes supply
  the existing 16 KiB wire chunks. There is no additional whole-file prehash.
- The existing full-file SHA-256 completion check remains mandatory.
- New clients explicitly negotiate Merkle verification in SDP. The receiver
  advertises support only in response to an advertised offer. An unadvertised
  receipt, missing negotiated receipt or changed checksum/root is rejected
  before releasing a download.
- Modern transfers through 8 MiB can additionally verify Merkle roots and
  leaves. The existing profile hashes `0x00 || chunk` for leaves and
  `0x01 || left || right` for branches, duplicating an odd last node.
- The normal receive interface displays the integrity mode actually verified.
  A verified Merkle download exposes a labelled, zero-based **Verify chunk**
  action. It rereads only the selected local chunk and verifies its proof.
- Older wire-mode clients and files above the Merkle bound retain the
  compatible SHA-256 completion message. They are not labelled Merkle-verified.
- Cancellation terminates the worker and clears owned VM state. Completed
  receivers retain connection accounting until actual closure or the bounded
  acknowledgement timeout, rather than allowing unlimited unacknowledged peers.

The file limit remains 256 MiB, with four active connections and the existing
256 KiB send backpressure threshold. The hash VM's bounded working memory does
**not** mean an entire receiving application uses only 64 KiB: receiving and
retaining a downloadable file still requires payload storage. The hook's
combined receive reservation is 256 MiB, including retained downloads.

## Privacy and trust boundaries

Roots and leaves travel only to the selected peer over the existing DTLS data
channel and remain ephemeral participant state. This adds no public hash
index, deduplication query, server receipt storage or hash analytics.

A selected-chunk check performs no new file or hash upload. This does not mean
the original transfer did not send a file to its intended recipient.

A checksum/Merkle root detects inconsistent bytes; a root sent by the same peer
does not independently authenticate that peer or establish that a file is safe
to open. Existing authentication/signaling trust and client-distribution trust
remain necessary. This work is not an operator-inaccessible encryption or
historical-data-erasure claim.

## Verification obtained

- TypeScript check passed on this source.
- Focused operational suite: **42 tests / five files passed**, including the
  enabled real-browser interface test rather than a skipped browser fixture.
- Component tests exercise labels, actual callback binding, failure feedback
  and absence of unsupported proof controls.
- The isolated real interface test uses the actual component, hook, session
  socket registry, signaling channel, sender, receiver and emitted WLS worker.
  Only synthetic fixture authentication replaces the normal identity provider.
  It downloads an 8 MiB synthetic file and checks its bytes independently with
  Node SHA-256, verifies selected chunk 64, checks sender acknowledgement and
  exercises broadcast mute/decline behavior.
- The final native transfer attempt completed **nine cases each in Chromium
  and Firefox**, including 0 bytes, partial chunks, 8 MiB, 8 MiB + 1 byte,
  legacy sender/receiver wire modes and **256 MiB**. It also rejects an actually
  altered Merkle root, cancels an active transfer, recovers, and cancels one
  concurrent job without preventing the other from completing.
- Both completed engines report zero remaining worker targets before context
  closure. Source reads match `ceil(fileSize / 65536)`.
- The three-engine attempt is **FAIL**, not a two-engine PASS: WebKit stalls at
  **“Native RTC baseline: opening data channel.”** That control uses plain
  `RTCPeerConnection`, without the WLS worker, Merkle code or P2P transfer class.
  Discovering GTK/GStreamer plugins did not resolve this native baseline.
  The configured test ICE servers are empty, keeping this fixture off external
  STUN/TURN services; this is distinct from production's existing STUN setup.
- No new physical-phone file-transfer verification is claimed.

No throughput improvement is claimed. Additional Merkle verification does
additional work; moving hashing off the interface thread is not by itself
proof of reduced transfer time.

The separately audited browser-native whole-buffer hash interface remains
available, but it is not this incremental sender's backend. Do not describe
this as every performance backend being enabled for every live transfer, or
add a second full-file read merely to route a transfer through that interface.

## Security scan disposition

Fresh dependency and privacy/dataflow scans report **zero findings**. Static
analysis completed and retains **four MEDIUM flags**, without suppression:

1. Three SHA-1 flags concern Git blob object-ID compatibility in the disclosure
   and import-export tooling, including its isolation fixture. These compute
   Git-format object IDs, not participant-file security hashes, MACs or
   passwords. Substituting SHA-256 would not produce the repository's Git
   object IDs. WLS source-lock and transfer checks independently use SHA-256;
   neither an object ID nor a source lock establishes author identity.
2. The founder-session cookie flow flags request-to-cookie dataflow. Its
   handler first verifies the BTC secret and active founder identity, creates a
   fresh server-issued session, and validates that session's identity and
   founder provenance before setting the cookie. It does not adopt a
   request-supplied session token. Existing founder-session regression tests
   remain required.

These are documented contextual findings, not a claim that scanners proved
the whole project invulnerable. No new static findings were introduced.

## Reproduce

```sh
npm run check:types
WNSP_P2P_BROWSER_TEST=1 node_modules/.bin/node node_modules/vitest/vitest.mjs run \
  --project server server/p2p-files.browser.test.ts \
  server/p2p-integrity-operation.test.ts server/p2p-integrity-worker.test.ts \
  server/p2p-batched-reads.test.ts server/p2p-file-integrity.test.ts
node_modules/.bin/node node_modules/vitest/vitest.mjs run \
  --project client client/src/components/p2p-integrity-controls.test.tsx

# Requires every engine, includes the real 256 MiB transfer:
node_modules/.bin/node --import tsx scripts/audit-p2p-integrity-operation.ts --max

# Independent Chromium→Firefox and Firefox→Chromium only (added 2026-11-16):
node_modules/.bin/node --import tsx scripts/audit-p2p-integrity-operation.ts --mixed --max

# Scoped diagnostics are explicitly reported as scoped, not full-matrix success:
node_modules/.bin/node --import tsx scripts/audit-p2p-integrity-operation.ts --engine=webkit

npm run test:all
npm run test:browser-locked-binary
npm run test:browser-locked-binary-controls
npm run benchmark:browser-wls-streaming
npm run build
```

Per-attempt evidence is written to an ignored, unique directory under
`generated-artifacts/p2p-integrity`. Failure reports retain completed-engine
evidence but remain FAIL. No previous PASS file is substituted for a failed
engine or a failed attempt. The optional `--engine` selection must not qualify
the full matrix.

See `p2p-mixed-browser-audit-20261116.md` for the separate-process maximum-size
evidence, local peer-reflexive candidate handling and bounded cleanup contract.

Source baseline: `77254edd482926277a12f6fd049f35c9bc259c50`, plus the 16 changed
code files identified by SHA-256
`ac2ad7cf21699b789e906a54cb6d4edbcd404f8d0027ffed5af23a37f4db8ed5`.
This local content identifier is not a signed release or independent review.
