# Chapter 4 — Architecture: VM/Host Split & Verifiable Proof Pipeline

This chapter details how **WavelengthScript (WLS)** enforces its security, privacy, and offline-verifiability guarantees across the NexusOS server (`wnsp.io`) and the independent static verifier (`wls-verify.live`).

---

## 4.1 Zero Foreign-Language Core & Explicit Profile Boundaries

A recurring failure mode in domain-specific languages is embedding a general-purpose scripting runtime (such as Python or an unrestricted JavaScript `eval`) inside the language core. Doing so balloons the trusted computing base and breaks determinism.

WavelengthScript enforces a strict **WLS-only boundary** inside its core language and VM (`shared/wls-core-parser.ts`, `shared/wls-core-runtime.ts`):
- No foreign-language interpreter is embedded inside `WLS-CORE/1` or `WLS-CORE-LAUNCH/2`.
- Source text is never evaluated via `eval`, `new Function`, or host JavaScript globals.
- Any separate legacy entry subset (`WLS-PY/1`) is strictly isolated behind its own explicit profile header and bounded instruction compiler, never conflated with core WLS or arbitrary Python modules.

---

## 4.2 Pure VM vs. Host-Effect Capability Separation

Every action in NexusOS passes through a strict split between **pure computation** and **host effects**:

```text
  Human Source  ──►  WLS-SRC-CHAR/1 (comment-only reversible light coordinates)
       │
       ▼
  Parser & Compiler  ──►  Canonical Instruction IR  (no execution on compile)
       │
       ▼
  Pure WLS VM (bounded: 2,048 cycles, 32 depth, 64 KB)
       │  proposes pure result / explicit capability call
       ▼
  Host Effect Gate (auth, privacy, financial policy, fail-closed checks)
       │  commits state only if authorised
       ▼
  Canonical Receipt + Block Link + Signed .wlsproof
```

Key architectural invariants:
1. **Compilation never executes:** Loading or compiling a module registers definitions and validates bounds without invoking field bodies or mutating host state.
2. **Fail-closed capabilities:** Calling an unconnected or unauthorised service halts execution immediately with the missing capability name; it never logs a synthetic success.
3. **Public source is not authority:** Publishing WLS source code, channel names (`Ψ(...)`), or wavelength annotations grants zero permission to read private files, inspect stored state, or move balances.
4. **Auditable route inventory (Stage 0):** Every server route registration (991 audited registrations as of 20 December 2026) is tracked with source SHA-256 fingerprints and semantic authority/privacy reviews (`shared/wls-stage0-registration-reviews.json`).

---

## 4.3 Unified Portable Proof Format (`.wlsproof`) and Block Links

Rather than letting each feature invent ad-hoc logs, contracts, financial transfers, and P2P/chain receipts all emit one canonical portable proof format (`shared/wls-portable-proof.ts`, `docs/wls-portable-verifier-audit.md`):

- **Canonical encoding:** UTF-8 JSON without BOM, insignificant whitespace, duplicate keys, unknown fields, or trailing newline; object keys are sorted lexicographically and array order is preserved.
- **Signed payload:** The issuer signs the canonical encoding of:
  `["NEXUS-WLS-PORTABLE-PROOF", 1, kind, keyId, issuedAt, claim]`
  using ECDSA P-256 with SHA-256 (64-byte IEEE P1363 `r || s` lower-case hex). The `keyId` is the SHA-256 digest of the lower-case hex DER SPKI public key.
- **Key isolation & live issuer scope:**
  - Development environments use a local, disposable pilot key (`localPortableIssuer`, stored under ignored `generated-artifacts/wls-portable-pilot/` and hard-disabled when `REPLIT_DEPLOYMENT === "1"`).
  - Published deployments (`wnsp.io`) derive the live P-256 signing key via HKDF-SHA256 from the deployment secret `WLS_LIVE_ISSUER_SEED` (`artifacts/api-server/server/wls-portable-issuer.ts`), and **refuse to sign** unless the derived public key matches an active, unrevoked entry in `shared/wls-live-issuer-pins.json`.
  - Under explicit founder approval, the live issuer key signs `contract`, `finance`, and `receipt` (including P2P transmission receipts in `artifacts/api-server/server/chain-receipts.ts`), while `build` and `file` proofs remain development-only.
- **Participant privacy:** Public financial records and Explorer entries link wallet addresses only—never names, wave addresses, or private attachments. Participant-only `.wlsproof` downloads enforce authenticated owner boundaries.

---

## 4.4 Independent, Reproducible, Zero-Cookie Static Verifier (`wls-verify.live`)

Offline verification is meaningless if the verifier depends on the server being audited. We therefore separate the verifier (`artifacts/wls-verifier/`) into an **independent static deployment** at `https://wls-verify.live/`:

1. **Deterministic release pipeline (`scripts/wls-verifier-release/build.mjs`):** Builds from an explicit, reviewed source allowlist (no website inputs, no pilot keys, no `.env` files) with pinned Node (`22.23.4`) and pnpm (`10.26.1`) under `TZ=UTC`, `LC_ALL=C`. Every release is built twice and verified byte-for-byte identical via `cmp` before distribution.
2. **Strict static, zero-cookie hosting:** Served solely as static files with zero `Set-Cookie` headers and a strict Content Security Policy on `/*`:
   `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
3. **Isolated worker execution:** Proof parsing, signature verification, and bounded replay run off the UI thread inside a Blob Web Worker (`verification.worker.ts` / `replay.worker.ts`), bounded to 768 KiB proof files, 256 KiB compiled programs, 1,000-block suffixes, and a hard 3-second watchdog termination timeout.
4. **Client-side issuer-kind gate (`LIVE_ISSUER_KINDS`):** Even if a proof carries a valid signature from the pinned live key, `verifier-client.ts` rejects any proof whose `kind` is not explicitly in `LIVE_ISSUER_KINDS` (`contract`, `finance`, `receipt`), preventing live-key misuse for unapproved proof types (`build`, `file`).
5. **Offline key rotation & revocation:** The trust protocol (`shared/wls-verifier-trust.ts`) supports signed, expiring trust checkpoints (2-of-3 quorum in rehearsal), monotonic sequence anti-rollback, retirement cutoffs (preserving older valid proofs), and compromise revocations (invalidating all proofs from a compromised key across open tabs and offline reloads).
