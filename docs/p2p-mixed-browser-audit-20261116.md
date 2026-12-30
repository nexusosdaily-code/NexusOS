# Independent mixed-browser maximum-file audit — 2026-11-16

## Scope and result

The local native-browser audit passed **Chromium → Firefox** and
**Firefox → Chromium** at **268,435,456 bytes** (256 MiB). Each endpoint ran in
its own native browser process, context and page. Chromium was
155.0.8059.79; Firefox was 157.0.

Both directions required:

- A plain native RTC message-and-ack baseline before the application transfer.
- A generated disk-backed file selected through the sender's file input.
- The real `P2PFileConnection`, emitted integrity worker and ordered DTLS channel.
- Exactly **4,096** source slices, with no receiver source reads.
- A receiver Blob of exactly 268,435,456 bytes, independently read in full.
- Equality with the independent Node SHA-256 oracle:
  `d4e0d5a6082e9536f1ff4fbc69855d8b3e458328f27af8d72cb104d8e81b5bc2`.
- The actual wire receipt containing exactly `type: "end"` and `sha256`, the
  sender's `SHA-256` mode, and no Merkle receipt at this file size.
- Both endpoints completing, the sender's native worker closing **before**
  context shutdown, and zero remaining workers or observed browser descendants
  after cleanup. Forced cleanup cannot qualify as a passing shutdown.

The existing Chromium and Firefox same-engine maximum-size suites also passed:
legacy negotiation, corrupt-root rejection, cancellation, recovery, concurrent
cancellation/independent transfer, and worker cleanup remain enabled.

## Isolation and bounds

This audit does not start the application, use accounts, read provider
credentials, or connect to the application database. Its HTTP server serves only
the built fixture and worker assets on loopback. Browser child environments use
the existing narrow allowlist. There are no external ICE servers; both peers
use `iceServers: []` and emit host candidates only. Unexpected page requests fail
the audit; the fixture's CSP denies network connections.

Independent engines can label the remote local socket `prflx` (peer-reflexive),
even though both sides signal only host candidates. The mixed audit accepts a
host local candidate with a host or peer-reflexive remote candidate, **not**
server-reflexive (`srflx`) or relay candidates. Initial diagnostic failures were
caused by an overly strict host/host assertion, not a failed native data exchange.
No engine setting, SDP, candidate address, or production transport was changed
to bypass a native blocker.

Signaling is relayed in memory by the local coordinator, limited to 128 messages
per side and 65,536 characters per message. Native baselines, size-aware file
transfers, no-progress waits, automation calls and cleanup all have deadlines.
Each direction records its result even if the other fails. A mixed failure does
not skip the existing same-engine controls, and cannot produce an overall PASS.

## Reproduce

```sh
# Both independent directions, full file limit:
node_modules/.bin/node --import tsx scripts/audit-p2p-integrity-operation.ts --mixed --max

# Existing same-engine maximum suites and negative controls:
node_modules/.bin/node --import tsx scripts/audit-p2p-integrity-operation.ts --engine=chromium --max
node_modules/.bin/node --import tsx scripts/audit-p2p-integrity-operation.ts --engine=firefox --max

# Assertion sensitivity and existing integrity tests:
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server \
  scripts/p2p-integrity-mixed-browser.test.ts scripts/p2p-integrity-budget.test.ts \
  server/p2p-file-integrity.test.ts server/p2p-integrity-operation.test.ts \
  server/p2p-batched-reads.test.ts
```

Without `--max`, the mixed smoke case uses a disk-backed 8,388,609-byte file,
above the Merkle threshold. Without a selection flag, the command requires both
mixed directions **and** all original same-engine suites. A scoped PASS does not
claim the full engine matrix. Reports and source files remain in unique ignored
`generated-artifacts/p2p-integrity/attempt-*` directories; failed attempts are
retained rather than replaced by earlier passing evidence.

The five focused test files passed 57 checks. A focused TypeScript check covering
the runner, coordinator, fixture and new tests also passed. These are headless
same-host results, not new physical mixed-device evidence, a WebKit pass,
universal memory bounds, or a throughput claim. The previously documented WebKit
native RTC baseline limitation is outside these two requested browser pairs;
its existing check remains unchanged and is not skipped by a full-matrix run.
