# WavelengthScript: A Universal, Reversible, Light-Coordinate Language with Bounded Execution and Offline-Verifiable Communication Receipts

**Language Engineering Thesis Manuscript (Working Draft)**  
**Author / Founder:** Te Rata Pou  
**Project:** NexusOS / WavelengthScript (WLS)  
**Date:** 20 December 2026  
**Zenodo Preprint DOI:** https://doi.org/10.5281/zenodo.25449294

---

## Core Thesis Statement

> A complete, bounded computer programming and communication language (**WavelengthScript / WLS**) can be written, addressed, executed, and verified offline using deterministic, reversible optical-wavelength coordinates across human character scripts—without foreign-language runtime dependencies and without requiring trust in a central API server.

---

## Manuscript Index

| Chapter | Title | Status | File |
|---|---|---|---|
| Overview | Thesis Concept, Abstract & 6-Chapter Plan | Complete | [`../wls-language-engineering-thesis-outline.md`](../wls-language-engineering-thesis-outline.md) |
| Chapter 1 | Introduction & Design Philosophy | Drafted | [`chapter-1-introduction.md`](./chapter-1-introduction.md) |
| Chapter 2 | Background & Related Work | Drafted | [`chapter-2-related-work.md`](./chapter-2-related-work.md) |
| Chapter 3 | Formal Language Specification (`WLS-SRC-CHAR/1`, `wnsp://Ψ`, `WLS-CORE/1`) | Drafted | [`chapter-3-formal-specification.md`](./chapter-3-formal-specification.md) |
| Chapter 4 | Architecture: VM/Host Split & Verifiable Proof Pipeline | Drafted | [`chapter-4-architecture-and-proofs.md`](./chapter-4-architecture-and-proofs.md) |
| Chapter 5 | Implementation & Empirical Evaluation | Drafted | [`chapter-5-evaluation.md`](./chapter-5-evaluation.md) |
| Chapter 6 | Limitations, Honest Boundaries & Future Work | Drafted | [`chapter-6-limitations-and-future-work.md`](./chapter-6-limitations-and-future-work.md) |

---

## Grounded Source Artifacts in This Repository

Every technical claim in this manuscript corresponds directly to live, tested artifacts in this workspace:

- **Reversible character-to-wavelength encoding:** `shared/wls-source-characters.ts`, `shared/unicode-ce.ts`, `docs/wls-source-characters.md`
- **Formal grammar & reference semantics:** `docs/wls-stage1-grammar.md`, `docs/wls-stage1-semantics.md`, `shared/wls-stage1-conformance.json`
- **Core parser, compiler & bounded VM:** `shared/wls-core-parser.ts`, `shared/wls-core-runtime.ts`, `docs/wls-core-execution.md`
- **Portable proof & offline static verifier:** `shared/wls-portable-proof.ts`, `artifacts/wls-verifier/`, `scripts/wls-verifier-release/`, live at `https://wls-verify.live/`
- **Auditable development inventory:** `shared/wls-capability-inventory.json`, `shared/wls-stage0-registration-reviews.json`
