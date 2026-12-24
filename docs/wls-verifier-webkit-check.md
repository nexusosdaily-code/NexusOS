# Desktop WebKit whole-proof verification check

Date: 2026-11-29. Scope: disposable Linux desktop WebKit, synthetic proofs only.
This is not physical Safari/Android evidence, a memory benchmark, Bluetooth
testing, publication or independent-distribution certification.

## Environment recovery

Used the installed Playwright Core 1.64.1 WebKit revision 2370 and the existing
`scripts/wls-verifier-browser-engine.ts` launcher. The downloaded MiniBrowser
wrapper already preserved the pinned Nix library closure. The library path,
software EGL vendor and renderer paths existed. No browser download,
application change, launcher patch or dependency change was required.

The first native launch completed close to the existing 20-second launch limit.
After that launch and real page creation, a traced follow-up launch reached
automation in approximately one second and created a page successfully. The
local GStreamer registry was populated during this session. This establishes
recovery of this disposable environment, **not** the root cause of the earlier
timeout or a guarantee for a fresh cache or different host.

The 20-second launch timeout, ten-second whole-proof verification deadline,
three-second replay deadline, application CSP, worker sandbox and resource
limits were unchanged. No unavailable engine was skipped or counted as passing.
The existing Nix-specific host-validator override remained unchanged; native
page execution and full suite assertions, not that override, supply the evidence.

## Reproduce

From the workspace root, run serially with the existing dependencies:

```sh
node_modules/.bin/node --import tsx scripts/check-wls-verifier-verification-browser.ts webkit
node_modules/.bin/node --import tsx scripts/check-wls-verifier-trust-browser.ts webkit
```

Both scripts serve disposable static candidates over loopback and use synthetic
signing authority, not production keys or participant files. They remove their
candidate directories on completion. Browser profiles are disposable; ordinary
browser host caches are not evidence of stored participant proofs.

## Whole-proof results

The verification command exited 0:

- 10 expected verifications and 8 expected rejections through the actual UI,
  including the exact program limit and 1,000-block file chain.
- Late-chain tampering, noncanonical bytes, hostile deep nesting and over-limit
  inputs were rejected.
- All 22 created native workers were terminated.
- Page heartbeat advanced during each actual large-chain verification.
- A held native successful result could not approve a cancelled attempt.
- A replaced selection retained its independently verified result and replay
  match after delivery of the old native result.
- The unchanged verification deadline rejected a pending attempt; delivering its
  held native success afterward did not approve it.
- No unexpected requests were observed by the suite's guards.

Held results came from native computation and were delivered to their original
callbacks; they were not fabricated verification events.

## Managed-trust results

The trust command exited 0 on WebKit **27.2**:

- Cached-shell proof verification worked offline; expired trust failed closed
  and recovered only through authenticated signed import.
- Rotation preserved before-cutoff history, rejected the cutoff and accepted
  the replacement key; replay matched.
- Revocation rejected old-key proofs, cleared an already-open tab's result and
  persisted across offline reload. Older checkpoints could not roll back trust.
- Both concurrent IndexedDB commit orders retained revocation, including in
  the second tab and after reload.
- A fresh profile used the newer embedded baseline and rejected rollback.
- A native successful put followed by transaction abort reported import failure;
  exact previous checkpoint readback survived reload. The peer saw only the
  committed retry.
- Held native verification success was approved only with unchanged trust.
  Expiry, checkpoint replacement and unreadable storage blocked approval/audit.
- Held native replay match was published/exported only with readable unchanged
  trust, not after storage became unreadable.
- Open/version errors, aborted reads, non-string rows, truncated rows and
  invalid signatures failed closed without bundled fallback for managed proofs.
  Independent synthetic verification/replay/audit continued to work.
- The suite's proof and trust-import no-traffic assertions passed.

## Input fingerprints

SHA-256 identifies these checked inputs, not an independently authenticated
release or the full transitive dependency closure:

| Input | SHA-256 |
| --- | --- |
| `scripts/wls-verifier-browser-engine.ts` | `5ee919f01c9a93f9c49579a71e0d2a4619af87ef5de55e69b433065073af405f` |
| `scripts/check-wls-verifier-verification-browser.ts` | `ba4c45a642d31ecefa56f0b4bc864ebdb58c105d3bdac6b34bebd754d9c90af0` |
| `scripts/check-wls-verifier-trust-browser.ts` | `bdf6b8c684b1f8af6f80cb757bf97104a48396f0d856b87bca29783f08224e3a` |
| `artifacts/wls-verifier/src/verification-job.ts` | `f2f608bc32e9a6e66cc86d7f724f477b6fc11625ca65adc7a90292ac10558609` |
