# WavelengthScript: A Universal, Reversible, Light-Coordinate Language with Bounded Execution and Offline-Verifiable Communication Receipts

**Thesis Concept, Abstract, and Chapter Outline (Language Engineering Track)**  
**Project:** NexusOS / WavelengthScript (WLS)  
**Author / Founder:** Te Rata Pou  
**Date:** 20 December 2026  
**Zenodo Preprint DOI:** https://doi.org/10.5281/zenodo.25449294

---

## 1. Core Thesis Statement

> A complete, bounded computer programming and communication language (**WavelengthScript / WLS**) can be written, addressed, executed, and verified offline using deterministic, reversible optical-wavelength coordinates across human character scripts—without foreign-language runtime dependencies and without requiring trust in a central API server.

---

## 2. Abstract

Mainstream programming languages and communication protocols treat text encoding, network addressing, program execution, and integrity verification as four separate layers built on legacy binary and ASCII conventions. This separation makes auditability, authority containment, and independent offline verification difficult to enforce end-to-end.

This thesis presents the design, formal specification, implementation, and empirical evaluation of **WavelengthScript (WLS)**, a self-contained, bounded language and communication model built around deterministic, reversible optical-wavelength coordinates (`λ` and 4D orthogonal channel coordinates `Ψ(wdm, oam, pol, dir)`). Every human character—across modern and documented historical scripts—maps reversibly onto explicit wavelength coordinates, while channel addressing (`wnsp://Ψ(...)`), canonical program text (`WLS-CORE-TEXT/1`), bounded virtual machine execution, and cryptographic communication receipts (`.wlsproof`) share one unified formal vocabulary.

To ensure safety and independent auditability, WavelengthScript enforces a strict separation between **pure virtual machine evaluation** (deterministic, step- and memory-bounded, with zero embedded foreign-language runtimes) and **host effects** (storage, network, signing, and financial state changes gated by explicit authority and fail-closed validation). Every communication act—including P2P file transfers, messages, contract signatures, and financial transfers—produces a canonical, signed `.wlsproof` receipt verifiable completely offline in a separately hosted, reproducible, static, zero-cookie browser verifier (`wls-verify.live`).

We evaluate the system against our live codebase, automated test suites, negative security/tampering tests, and deterministic verifier builds. We explicitly distinguish what is proven today in software (reversible light-coordinate encoding, bounded deterministic execution, capability isolation, and offline cryptographic verification) from future hardware work (mapping logical `Ψ` coordinates onto physical photonic waveguides).

---

## 3. Four Concrete, Testable Contributions

1. **Reversible Light-Coordinate Character Encoding (`WNSP-CE` / Source Character Map):**
   A deterministic, lossless per-character mapping from human writing (modern and documented historical Unicode scripts) into optical wavelength coordinates and back, kept strictly distinct from legacy averaged labels (`docs/wls-source-characters.md`).
2. **Self-Contained Bounded Language & Virtual Machine (`WLS-CORE-TEXT/1` + `WNSP VM`):**
   A formal grammar, canonical representation, compiler, and bounded VM with zero foreign-language dependencies and a strict split between pure deterministic computation and host-gated side effects (`docs/wls-stage1-grammar.md`, `docs/wls-stage1-semantics.md`, `docs/wls-core-execution.md`).
3. **Unified Channel Addressing & Receipt Vocabulary (`wnsp://Ψ(...)` + `.wlsproof`):**
   One coherent protocol spanning P2P file exchange, messaging, contracts, and financial transfers, binding canonical payloads to SHA-256 digests, cryptographic signatures (`ML-DSA-65` and pinned P-256 live issuer keys), and verifiable block links.
4. **Independent, Reproducible, Zero-Cookie Offline Verification (`wls-verify.live`):**
   A static, deterministically built browser verifier with zero network calls (`connect-src 'none'`), zero cookies, and strict issuer-kind trust boundaries so any third party can independently replay and check `.wlsproof` artifacts offline (`docs/wls-portable-verifier-audit.md`).

---

## 4. Proposed Chapter Outline

### Chapter 1 — Introduction & Design Philosophy
- **1.1 Motivation:** Why separating encoding, addressing, execution, and verification breaks auditability and trust in everyday communication software.
- **1.2 The Light-Coordinate Hypothesis:** Designing a universal formal language anchored to physical optical coordinates (`λ`, `Ψ(wdm, oam, pol, dir)`) and reversible human character scripts so software speaks the coordinate model of future photonic hardware without retrofitting.
- **1.3 Core Thesis Statement & Scope Boundaries:** Clear line between proven software engineering (this thesis) and future physical optical/photonic lab hardware (explicitly out of scope for experimental proof).

### Chapter 2 — Background & Related Work
- **2.1 Character Encodings & Universal Script Representation:** ASCII/UTF-8 versus reversible domain-coordinate encodings; clarifying documented script encoding vs. linguistic decipherment.
- **2.2 Bounded & Deterministic Domain-Specific Languages:** Comparison with WebAssembly (WASM), eBPF, Move, Michelson, and sandboxed DSLs (determinism, gas/step bounds, trusted computing base size).
- **2.3 Verifiable Execution & Offline Proof Systems:** Reproducible builds, client-side cryptographic verification, post-quantum signatures (NIST FIPS 204 / ML-DSA-65), and zero-trust verifier architectures.

### Chapter 3 — Formal Language Specification
- **3.1 Lexical & Character Coordinate Layer:** Exact per-character reversible mapping, Unicode catalogue coverage, and canonical text rules (`WLS-CORE-TEXT/1`, `docs/wls-core-text.md`, `docs/wls-source-characters.md`).
- **3.2 Channel Addressing Grammar:** Syntax and invariants of `wnsp://Ψ(wdm, oam, pol)/path` across the 51,200-channel Hilbert coordinate space.
- **3.3 Syntax & Type System:** Formal EBNF grammar (`docs/wls-stage1-grammar.md`), exact numeric/financial types (`docs/wls-fin-exact.md`), and strict import/provenance rules.
- **3.4 Operational Semantics & Resource Bounds:** Small-step / big-step deterministic evaluation rules (`docs/wls-stage1-semantics.md`), step/memory caps, and guaranteed termination / fail-closed error semantics.

### Chapter 4 — Architecture: VM/Host Split & Verifiable Proof Pipeline
- **4.1 Zero Foreign-Language Boundary:** Why WLS prohibits embedded foreign runtimes (e.g., Python) inside the language core to keep the trusted computing base auditable.
- **4.2 Pure VM vs. Host Effects:** Capability-gated execution (`docs/wls-core-execution.md`, `docs/wls-capability-trust-inventory.md`) ensuring public source code is never execution authority.
- **4.3 Unified Receipt & Proof Format (`.wlsproof` + Block Links):** Canonical serialization, SHA-256 payload binding, ML-DSA-65 and pinned issuer signatures, and coverage across contracts, financial transfers, and P2P/chain receipts.
- **4.4 Independent Static Offline Verifier (`wls-verify.live`):** Deterministic tar release pipeline, byte-for-byte reproducibility (`cmp`), strict CSP (`connect-src 'none'`), zero-cookie static hosting, and issuer-kind trust enforcement (`LIVE_ISSUER_KINDS`).

### Chapter 5 — Implementation & Empirical Evaluation
- **5.1 Implementation Overview:** Parser, compiler, VM, P2P file-exchange integration, and standalone verifier bundle.
- **5.2 Correctness & Conformance:** Automated verification across Stage 0/Stage 1 inventories, grammar/semantics conformance tests, and 19,000+ database-free server/client/process-control tests (`docs/wls-stage1-verification.md`, `docs/wls-stage1-coverage.md`).
- **5.3 Security & Negative Testing:** Tampered receipts, out-of-window timestamps, unauthorized proof kinds, over-budget programs, and fail-closed verification checks.
- **5.4 Performance & Comparative Benchmarks:** *(To be completed for final thesis)* Reproducible compile, execution, and verification benchmarks comparing WLS against 2–3 established bounded runtimes (e.g., WASM / eBPF / JS sandbox).

### Chapter 6 — Limitations, Honest Boundaries & Future Work
- **6.1 Software vs. Physical Photonic Hardware:** Current execution runs on silicon CPUs and standard internet transport (HTTPS/WebRTC); physical optical-waveguide execution remains future hardware engineering.
- **6.2 Trust & Operational Boundaries:** Pinned live issuer keys vs. independently operated community mirrors; operator visibility vs. participant-held encryption keys.
- **6.3 Future Research Directions:** Formal mechanized soundness proofs (e.g., Lean/Coq), third-party verifier mirrors, and optical hardware mapping of `Ψ` channels.

---

## 5. Readiness Checklist: What Exists Today vs. What Remains to Write

| Thesis Component | Current Status in Workspace | Next Step |
|---|---|---|
| Core language, parser, compiler & VM | **Implemented & tested** (`shared/wls-core-*.ts`) | Extract standalone minimal artifact repo for examiners |
| Grammar, semantics & verification docs | **Drafted** (`docs/wls-stage1-grammar.md`, `docs/wls-stage1-semantics.md`, `docs/wls-stage1-verification.md`) | Unify notation into formal EBNF + inference rules |
| Reversible character light-coordinate map | **Implemented & tested** (`docs/wls-source-characters.md`) | Document exact bijection & round-trip proof |
| Offline `.wlsproof` + static verifier (`wls-verify.live`) | **Live & byte-verified** | Include reproducible build + offline test script in appendix |
| Literature review & comparative benchmarks | **Not yet written** | Benchmark against 2–3 bounded VMs & add bibliography |
