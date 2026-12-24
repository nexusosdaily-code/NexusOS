# Stage 0 device and resource baseline

**Revision 1.0 — founder approved on 28 November 2026.**

The founder explicitly approved this documentation/testing baseline in the
project conversation. This records that decision; it is not a cryptographic
signature, independent security certification or a physical-device test.
The machine-readable record is `shared/wls-device-resource-baseline.json`.

## Approved policy

1. **Affordable-device access:** assess required browser capabilities, not
   phone price or brand. Older devices remain intended users and eligible
   for testing; untested models are not advertised as compatible.
2. **No weakened verification:** a missing required security or cryptographic
   capability must produce an unavailable/error result, never a pass.
   Existing security checks must not be weakened to claim wider support.
3. **Retain the pinned source-launch limits:**

   | Profile | Source UTF-8 bytes and code units | Instructions | Shared cycles | Call depth |
   | --- | ---: | ---: | ---: | ---: |
   | WLS-PY/1 | 65,536 | 2,048 | 2,048 | 32 |
   | WLS-CORE/1 | 65,536 | 2,048 | 2,048 | 32 |
   | WLS-CORE-LAUNCH/2 | 131,072 | 2,048 | 2,048 | 32 |

   These are bounds, not a device speed, wall-clock deadline or memory
   guarantee. Existing reader-specific proof, program, data, parsing and
   deadline limits remain unchanged. This approval neither tightens retained
   readers nor selects the new prospective strict import path automatically.
4. **Keep evidence qualified:** desktop-engine checks and dated Samsung
   recordings remain distinct. No new Android, iPhone or iPad physical-device
   support, 2 GB / 4 GB RAM tier, cache retention or latency is certified.
   Bluetooth and legacy native expansion remain stopped.

## Scope of approval

This decision changes documentation and the acceptance record, not runtime
authority. It does not alter access restrictions or authentication, release
funds, expose private data, permit publication, authorise new transport work
or close the remaining Stage 0–1 requirements.

The earlier [affordable-device investigation](wls-verifier-affordable-device-baseline.md)
remains a synthetic-only study. Its proposed physical-device tiers and tests
were **not** approved by this policy decision.

## Progression check

The Stage 0–1 readiness check identifies this approved revision separately
from the remaining semantic, capability and language-coverage blockers.
An absent, altered or unknown approval record must not be treated as approval.
Stage 2 remains blocked until all other required acceptance work is complete.
