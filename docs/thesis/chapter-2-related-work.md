# Chapter 2 — Background & Related Work

This chapter situates **WavelengthScript (WLS)** within three established bodies of work—character encodings, bounded deterministic virtual machines, and offline-verifiable execution—and identifies the exact gap WLS fills.

---

## 2.1 Character Encodings and Universal Script Representation

Standard computing systems represent human text through **ASCII** (7-bit English teletype codes, 1963) and **Unicode / UTF-8** (variable-length byte sequences mapping code points $U+0000$ through $U+10FFFF$). While UTF-8 is universally interoperable, its byte representation is opaque with respect to physical or domain-level channel coordinates: applications must layer separate hashing, addressing, and framing schemes on top of raw bytes.

Prior domain-specific encodings (such as Base64, Bech32, or content-addressed multihashes) optimise transport safety or error detection, but do not unify character representation with a physical-style spectral coordinate model. Conversely, legacy identifier hashes and averaged spectral labels (`vm-printable-ascii-average-v1`) collapse distinct strings onto identical values (`ab`, `BA`, and `Ab` collide) and cannot reconstruct the original program.

**WLS-SRC-CHAR/1** (Chapter 3.1) bridges this gap by defining a **strictly bijective, comment-only light-coordinate map** (`ce-utf8-coordinate-v1`, $\lambda = 380 + 3.125 \times \text{wdm}\;\text{nm}$) across all valid Unicode scalars—modern and documented historical scripts alike—while explicitly distinguishing reversible script encoding from linguistic decipherment.

---

## 2.2 Bounded, Deterministic Virtual Machines and DSLs

Several mature systems enforce bounded or deterministic execution for untrusted or auditable programs:

| System | Primary Domain | Determinism & Resource Bounds | Trusted Computing Base / Host Split | Offline Proof & Character-Coordinate Layer |
|---|---|---|---|---|
| **WebAssembly (WASM)** | Portable sandboxes & web/cloud | Deterministic core (modulo NaN canonicalisation); fuel metering added by host | Explicit host imports (WASI) | None built in; binary bytecode only |
| **eBPF** | Linux kernel packet/trace filtering | Static verifier proves termination & bounded loops/memory | Strict helper-function allowlist | No user-facing offline receipt or character-coordinate format |
| **Move / Michelson** | On-chain smart contracts | Deterministic gas-metered execution; strong resource/stack typing | Ledger-coupled consensus execution | Verification relies on blockchain state/nodes rather than standalone P2P `.wlsproof` files |
| **WavelengthScript (WLS-CORE/1)** | Verifiable P2P communication & bounded programs | Finite arithmetic, strict cycle/depth/size ceilings (2,048 cycles, 64 KB source), fail-closed errors | Zero foreign-language runtime in core; explicit host capabilities | Unified reversible light-coordinate source (`WLS-SRC-CHAR/1`), `wnsp://Ψ` addressing, and offline `.wlsproof` replay (`wls-verify.live`) |

WavelengthScript borrows the discipline of **explicit host-capability injection** (like WASI and eBPF helpers) and **strict cycle/stack metering** (like smart-contract VMs), while targeting a different problem: everyday human-and-machine communication (P2P file transfers, messages, contracts, and receipts) verifiable by non-expert participants completely offline in a static browser page.

---

## 2.3 Reproducible Builds, Post-Quantum Signatures, and Offline Verification

Software supply-chain research (reproducible builds, SLSA, Sigstore) demonstrates that trusting a server's runtime output is insufficient if the verifier itself is served dynamically by the same operator. Meanwhile, **NIST FIPS 204 (ML-DSA-65)** standardises lattice-based post-quantum signatures resistant to Shor's algorithm on future quantum computers.

WavelengthScript combines both principles:
- **Document and contract signing** uses standard **ML-DSA-65** over canonical SHA-256 digests (`docs/wls-portable-verifier-audit.md`).
- **Portable receipts (`.wlsproof`)** use canonical UTF-8 JSON and ECDSA P-256 over a pinned live issuer key (`WLS_LIVE_ISSUER_SEED`), verified inside a **separately hosted, deterministically built, zero-cookie static browser verifier** (`wls-verify.live`) enforcing `connect-src 'none'`.

---

## 2.4 Summary of the Research Gap

No prior system unifies **(a)** a reversible, light-coordinate representation of human source characters, **(b)** a structured channel-addressing grammar (`wnsp://Ψ`), **(c)** a self-contained bounded VM free of foreign-language runtimes, and **(d)** one shared, offline-verifiable receipt format checked in a reproducible static browser verifier. Chapters 3 through 5 specify, architect, and empirically evaluate our solution to that gap.
