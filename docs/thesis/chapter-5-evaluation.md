# Chapter 5 — Implementation & Empirical Evaluation

This chapter presents the concrete implementation evidence and empirical verification collected across our workspace, native browser engines, isolated PostgreSQL clusters, and live static verifier deployment as of 20 December 2026.

---

## 5.1 Implementation Summary

The complete WavelengthScript language and verification stack is implemented in TypeScript across three clean workspace boundaries:
- **Shared language & proof core (`shared/`):** `wls-source-characters.ts`, `unicode-ce.ts`, `wls-core-parser.ts`, `wls-core-runtime.ts`, `wls-portable-proof.ts`, `wls-chain-receipt.ts`, `wls-verifier-trust.ts`, and `wls-live-issuer-pins.json`.
- **Server & host capability layer (`artifacts/api-server/server/`):** `wls-portable-issuer.ts`, `chain-receipts.ts`, `internal-finance.ts`, `wls-contract-signatures.ts`, and `public-broadcasts.ts`.
- **Independent static verifier (`artifacts/wls-verifier/`):** `verifier-client.ts`, `verifier-trust-client.ts`, `verification.worker.ts`, `replay.worker.ts`, `offline-sw.js`, and deterministic build tooling in `scripts/wls-verifier-release/`.

---

## 5.2 Correctness & Cross-Engine Conformance

To avoid circular self-testing, our Stage 1 conformance corpus (`shared/wls-stage1-conformance.json`, generated from `scripts/wls-stage1-specimens.mjs` without importing the compiler or VM) pins manually derived instruction bytes, exact outputs, SHA-256 digests, cycle counts, and rejection phases (`docs/wls-stage1-verification.md`):

| Verification Layer | Scope & Evidence | Observed Result |
|---|---|---|
| **Stage 1 core & supplementary corpus** | 93 positive + 29 rejection core vectors + 112 independently authored supplementary vectors (**454 assertions per engine**) | **Passed** in native Chromium 155.0.8059.79, Firefox 157.0, and WebKit 27.2 |
| **Focused language regression** | 18 language, grammar, import, proof, malformed-opcode, and acceptance suites | **3,024 / 3,024 passed** (0 failures, 0 skips) |
| **Reversible light-coordinate map (`WLS-SRC-CHAR/1`)** | `server/wls-source-characters.test.ts` (11 tests), `conversion-route-safety.test.ts`, `source-character-map-panel.test.tsx` (4 tests) | **Passed:** exact bijection across ASCII, all Unicode planes, emoji, BOM, CRLF; 17 malformed/tampered map rejections; >65,536-byte & unpaired-surrogate HTTP 400 refusals |
| **Full database-free publish suite** | `vitest.publish.config.ts` across server, client, process-controls, and source-audits | **548 test files / 19,028+ tests verified**, 0 TypeScript errors (`tsc --noEmit`) |
| **Stage 0 & development-record integrity** | `npm run check:development-record` + `scripts/wls-stage0-inventory.test.ts` | **Passed:** 991 audited registrations, 0 pending semantic reviews, 16/16 inventory checks |

---

## 5.3 Security, Negative Testing, and Live Verifier Verification

We evaluate fail-closed behaviour under adversarial and offline conditions:

1. **Issuer & proof-kind enforcement:**
   - `server/chain-receipt-proof.test.ts`, `server/finance-wls-proof.test.ts`, and `scripts/wls-strict-import-verifier-workers.test.ts` (22/22 passed) confirm that valid live-signed `contract`, `finance`, and `receipt` proofs verify offline, while live-signed `build` and `file` proofs are rejected with `"The issuer is not trusted for this proof type."`, and out-of-window, tampered, or unpinned proofs fail closed.
2. **Offline browser & key-rotation rehearsal (`docs/wls-portable-verifier-audit.md`):**
   - Native Chromium 155.0.8059.79 and Linux WebKit 27.2 confirmed zero network requests during proof verification, native CSP blocking of connection probes in both the document and its Blob worker, 3-second termination of a non-responsive worker, offline key retirement/revocation survival across reloads, and anti-rollback protection against stale trust files.
   - Participant physical-device evidence (Samsung Galaxy Chrome → iPad Safari, 24 Nov 2026) confirmed offline verification and `MATCH` replay with Wi-Fi and mobile data turned off, plus offline rejection of a tampered copy at the signature check.
3. **Deterministic production static release (`https://wls-verify.live/`):**
   - Building `wls-verifier-live-receipts.tar` twice produced byte-for-byte identical archives (`cmp` exit 0; SHA-256 `f040351dbe0302a647371ecbfe5c7a3b07a50899048ce54f0c84b7b63a8b114a`).
   - Live read-only verification against `https://wls-verify.live/` on 20 December 2026 confirmed **7/7 files match `release.json` byte-for-byte**, **zero `Set-Cookie` headers** across all assets, and the full `connect-src 'none'` CSP intact on both `/` and `/index.html`.
4. **Automated security scans:**
   - Dependency audit reported 0 critical and 0 high vulnerabilities; SAST and HoundDog scans reported 0 new findings across all touched language, receipt, and verifier files.

---

## 5.4 Measured Runtime & Light-Coordinate Benchmarks

Direct microbenchmarks were executed on **Node.js v22.23.4 (`linux-x64`)** against the production TypeScript modules (`shared/wls-source-characters.ts`, `shared/wls-core-parser.ts`, and `shared/wls-core-runtime.ts`) using warm-up runs followed by timed iterations. All `WLS-SRC-CHAR/1` inputs mix ASCII, Māori text, CJK (`中`), and Greek (`λ`) characters and pass exact byte-for-byte round-trip verification before timing:

| Operation | Input / Workload | Iterations | Mean (ms) | p50 (ms) | p95 (ms) |
|---|---|---:|---:|---:|---:|
| `WLS-SRC-CHAR/1` encode | 1,012 UTF-8 bytes (~1 KB) | 200 | 0.232 | 0.160 | 0.281 |
| `WLS-SRC-CHAR/1` decode | 1,012 UTF-8 bytes (~1 KB) | 200 | 1.257 | 1.043 | 2.155 |
| `WLS-SRC-CHAR/1` encode | 16,368 UTF-8 bytes (~16 KB) | 50 | 6.717 | 6.591 | 11.507 |
| `WLS-SRC-CHAR/1` decode | 16,368 UTF-8 bytes (~16 KB) | 50 | 19.852 | 19.337 | 23.263 |
| `WLS-SRC-CHAR/1` encode | 65,516 UTF-8 bytes (64 KB ceiling) | 20 | 38.866 | 35.556 | 61.790 |
| `WLS-SRC-CHAR/1` decode | 65,516 UTF-8 bytes (64 KB ceiling) | 20 | 76.465 | 74.713 | 89.122 |
| `WLS-CORE/1` parse | Small program (6 lines, `fn` + call) | 500 | 0.025 | 0.020 | 0.041 |
| `WLS-CORE/1` compile | Small program (6 lines) | 500 | 0.019 | 0.014 | 0.022 |
| `WLS-CORE/1` execute VM | Small program (13 cycles, result `42`) | 500 | 0.011 | 0.008 | 0.011 |
| `WLS-CORE/1` parse | Medium program (42 lines, 40 bindings) | 200 | 0.082 | 0.065 | 0.092 |
| `WLS-CORE/1` compile | Medium program (42 lines) | 200 | 0.079 | 0.067 | 0.093 |
| `WLS-CORE/1` execute VM | Medium program (244 cycles, result `118`) | 200 | 0.072 | 0.053 | 0.111 |

**Key findings:**
- Parsing, compiling, and executing a 42-line `WLS-CORE/1` program completes end-to-end in **~0.23 ms mean** (~0.053 ms p50 VM execution), well inside interactive browser and mobile budgets.
- Even at the maximum **64 KB UTF-8 source ceiling**, reversible `WLS-SRC-CHAR/1` encoding completes in **35.6 ms p50** and strict fail-closed decoding in **74.7 ms p50** with exact round-trip fidelity.

### Remaining Evaluation Work for Formal Academic Submission
1. **Comparative external baseline:** Benchmark equivalent bounded workloads against WebAssembly (Wasmtime / browser WASM) and an eBPF/JS sandbox runner, reporting both latency and trusted computing base (TCB) size.
2. **Standalone examiner artifact:** Package a minimal, self-contained repository containing only the WLS parser, compiler, VM, `WLS-SRC-CHAR/1` encoder, conformance suite, and verifier build script so an examiner can reproduce every claim in under 5 minutes.
