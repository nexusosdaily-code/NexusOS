# Synthetic local verifier measurement record

Measured 2026-11-27 at 04:21 UTC. **No Android hardware was attached or measured.**
See [protocol, candidate devices, constraints and recovery](wls-verifier-affordable-device-baseline.md).
The proposed physical-device baseline remains unapproved and untested.

## Environment and method

- Linux x64; Intel Xeon Platinum 8581C at advertised 2.30 GHz; host reports
  16,016.273 MiB total memory (not reserved exclusively for these checks).
- Node v22.23.4 / V8 12.4.254.21-node.57. Sequential isolated children with
  64/128 MiB `--max-old-space-size`, each completing within a 20-second deadline.
- Disposable in-memory synthetic P-256 authority, fixed clock, no proof upload,
  application keys, database, real receipts or device identifiers.
- Two warmups, ten measured runs per case per ceiling. p95 uses nearest rank,
  so with ten measured runs it is the observed maximum, not a population bound.
  GC before each iteration; no CPU throttling or simulated Android model.
- Heap is sampled after verification/replay, **not peak allocation**. RSS is the
  process high-water mark including imports, crypto, loader and fixture generation.
  Retained synthetic fixtures inflate the baseline. Timings below exclude
  fixture generation, signing, GC, worker startup, UI/File reads and trust storage.
- Process wall times (including imports/fixtures/warmups/GC): 2,130.266 ms at
  64 MiB and 2,111.597 ms at 128 MiB. Both children exited successfully.
  They ran on a shared host; these are observations, not mobile speed estimates.

## Engine outcomes and timings

Times are milliseconds. Pairs are **64 MiB / 128 MiB old-space ceilings**.
“Rejected” here means the expected boundary or signature rejection; unsupported
instructions and a false result are distinguished from authenticity failure.

| Synthetic case | Proof bytes | Verify p50 | Verify p95 | Replay p95 | Expected outcome observed |
| --- | ---: | ---: | ---: | ---: | --- |
| Small WLS-PY/1 | 955 | 1.021 / 0.840 | 1.680 / 1.340 | 0.519 / 0.612 | Verified, match |
| Small WLS-CORE/1 | 811 | 0.946 / 0.770 | 1.187 / 1.016 | 0.578 / 0.450 | Verified, match |
| Small WLS-CORE-LAUNCH/2 | 825 | 0.831 / 0.791 | 0.999 / 0.901 | 0.313 / 0.307 | Verified, match |
| Exactly 262,144-byte native program | 262,807 | 2.825 / 2.746 | 3.130 / 3.742 | 2.208 / 2.191 | Verified, match; 11 cycles |
| Exactly 2,048-cycle native replay | 76,427 | 1.664 / 1.607 | 1.861 / 1.731 | 4.080 / 3.256 | Verified, match; 61,506-byte program |
| Signed false result digest | 76,427 | 1.570 / 1.668 | 1.816 / 1.866 | 3.385 / 2.706 | Authentic, replay mismatch |
| Program 256 KiB + 1 byte | 262,808 | 0.481 / 0.481 | 0.538 / 0.614 | — | Rejected before replay |
| Claimed 2,049 cycles | 76,427 | 0.236 / 0.260 | 0.258 / 0.313 | — | Rejected before replay |
| Signed forbidden instruction | 650 | 0.860 / 0.788 | 1.086 / 0.899 | 0.237 / 0.140 | Authentic, replay refused |
| File chain: 1 block | 842 | 0.991 / 0.809 | 1.114 / 1.011 | — | Verified |
| File chain: 100 blocks | 31,821 | 7.657 / 7.275 | 8.501 / 7.994 | — | Verified |
| File chain: 1,000 blocks | 314,422 | 62.721 / 68.068 | 76.406 / 74.156 | — | Verified |
| File chain: 1,001 blocks | 314,738 | 0.570 / 0.600 | 0.607 / 0.812 | — | Rejected |
| Altered signed claim | 955 | 0.779 / 0.690 | 0.884 / 0.873 | — | Signature mismatch |
| Proof 768 KiB + 1 byte | 786,433 | 0.076 / 0.062 | 0.079 / 0.067 | — | Size rejection |

Across all sampled case endpoints, maximum heap was **11.525 / 11.590 MiB**.
Process maximum RSS was **106.863 / 107.574 MiB**. In particular, the 64 MiB
old-space run used more than 64 MiB RSS: it is not a “works with 64 MB RAM” claim.
No browser-worker or full-phone memory ceiling was measured, and no minimum
working heap was sought. Passing a 1,000-block synthetic chain is not proof
that every allowed proof shape fits any proposed phone tier.

## Browser functional evidence, separately scoped

The isolated synthetic-only `verifier-release` build passed the existing
`scripts/check-wls-verifier-browser.ts` check using **desktop Chromium
155.0.8059.79**, Linux, viewport 390×844:

- Actual UI authenticated the bundled synthetic build/file proofs, replayed the
  build to MATCH, refused altered program data and disabled file replay.
- Restrictive page and worker network checks passed; zero proof-operation
  requests. No backend was required.
- Prepared the scoped offline cache, stopped the loopback host, set the browser
  offline and reloaded; build/file verification and build replay still passed.
- Frozen worker termination and minimized audit output controls passed.
- The candidate used only the bundled synthetic issuer, not pilot trust.

Build output: 1.39 kB HTML, 19.20 kB CSS, 246.65 kB JS as reported by Vite
(decimal sizes, uncompressed; these omit favicon/service worker and are **not**
measured installed cache usage or browser RAM). The raw output and full JSON
report were kept in ignored `generated-artifacts/wls-verifier-resources/`.

This is not an Android emulator/device test, process cold restart, physical
radio-disconnection evidence, large-fixture browser memory benchmark, production
deployment, independent operator or independent runtime implementation.

## Source fingerprints for this run

SHA-256 of the exact input source files; fingerprints identify this measurement,
not an independently authenticated release or its complete transitive closure.
The rerun command emits a new dated report instead of updating this observation.

| Source | SHA-256 |
| --- | --- |
| `shared/wls-portable-proof.ts` | `7f81e39fc49c044051a07a4b673ada79dff2db83f291c29f65011b0d506c59eb` |
| `shared/wls-portable-replay.ts` | `cb0d920bfc4f744577fb1d4de8cf20c3313ed55f02b0bd30dc9f0e1408d07d6c` |
| `shared/wls-build-contract.ts` | `fb604eee7b746e745d6c27dfbb24fc3d14bcfa3f9e6178c3a7fa0261385c6fda` |
| `shared/wavelength-python-vm.ts` | `49ed3eeec681929806cb90763ed772b1021478d6d0ff2cf604378a1c2d24f21b` |
| `shared/wls-core-runtime.ts` | `21950ea8404013c1beb7eb7cdc4731e96d8fa76c1186224cf696cd4c23cac735` |
| `shared/vm-security.ts` | `46fdfbcc62f081409d667caff180c97b83d7d6dcc028c835d576e2c84d062b30` |
| `artifacts/wls-verifier/src/verifier-client.ts` | `76e771ed88917a6d034b9888b6cbcc83277cc30b5d5747f8fe3b54723a8a4a25` |
| `artifacts/wls-verifier/src/replay.worker.ts` | `05244c96c841eb3884cf6c92567c109a993a65c3b06336fc0cdbed15c2d65f40` |
| `scripts/fixtures/wls-verifier-resource-fixtures.ts` | `f5ba4dea9731e1aa59d2b981cdd44b07fe4a8cb823f48bb8946ea731b2234089` |
| `scripts/benchmark-wls-verifier-resources.ts` | `03df87ba6def495bc837afc0d433d14acfc4c10bb7fb8be3570c04b7d47806a0` |

## Acceptance status

**Completed:** reproducible synthetic resource checks, proposed feature-specific
2 GB/4 GB test tiers, source-backed candidate hardware/security constraints,
offline browser control, rejection controls and private-proof-safe recovery plan.

**Still untested:** physical affordable Android timing/memory, actual installed
cache usage, low-storage eviction, thermal/background killing, cold process
restart/reboot and any secure independent distribution. Prior accepted Samsung
footage remains separate historical feature evidence, not a measured device
budget. No new physical-device row is accepted by this report.
