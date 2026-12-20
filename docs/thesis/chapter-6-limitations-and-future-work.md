# Chapter 6 — Limitations, Honest Boundaries & Future Work

A credible language-engineering thesis is strengthened by stating its exact limits clearly rather than hiding them behind broad claims.

---

## 6.1 Current Limitations and Honest Boundaries

1. **Software execution on silicon, not physical photonic hardware:**
   WavelengthScript's character coordinates (`λ`), channel addresses (`Ψ(wdm, oam, pol, dir)`), and physics-derived helpers are **software representations** executing on conventional CPUs and standard internet transport (HTTPS / WebRTC). This thesis proves that a complete, bounded programming and communication language can be written, executed, and verified offline in light coordinates in software; it does not claim experimental proof of physical optical-waveguide computation.
2. **Single reference implementation:**
   Although our Stage 1 conformance assertions are authored independently of the compiler and VM and verified across Node.js, Chromium, Firefox, and WebKit, all four environments execute the same TypeScript reference implementation. An independently authored second implementation (for example, in Rust or C) has not yet been built.
3. **Pinned issuer trust and distribution origin:**
   Offline replay at `wls-verify.live` removes runtime dependence on the NexusOS API server (`wnsp.io`), but verification still depends on **(a)** the pinned NexusOS live issuer public key (`WLS_LIVE_ISSUER_SEED`) for issuer-signed proofs and **(b)** the hosting origin that delivers the static verifier bundle (until community-operated independent mirrors are deployed).
4. **Offline revocation freshness:**
   A fully disconnected browser copy cannot learn of a key compromise or newer trust checkpoint on its own until the user imports an updated signed trust file or the current checkpoint expires.
5. **No formal mechanized proof yet:**
   Determinism, termination under the 2,048-cycle budget, and prototype-pollution immunity are backed by extensive automated testing and negative security cases, not yet by a machine-checked formal proof in a theorem prover.

---

## 6.2 Future Work

1. **Independent Second Implementation & Differential Fuzzing:**
   Build a clean-room WLS-CORE/1 parser and VM in a second systems language directly from Chapter 3's formal specification and fuzz both implementations against each other across millions of generated inputs.
2. **Machine-Checked Soundness & Termination Proofs:**
   Encode the small-step operational semantics and resource bounds of `WLS-CORE/1` in Lean 4 or Coq to mechanically prove progress, preservation of value bounds, and guaranteed termination within $N \le 2{,}048$ steps.
3. **Community-Operated Independent Verifier Mirrors:**
   Distribute the deterministic `wls-verify.live` static release archive across multiple independent, separately owned static mirrors so users can cross-check verifier bundle digests without relying on a single operator.
4. **Hardware Mapping of `Ψ` Coordinates:**
   Collaborate with optical communications and integrated-photonics researchers to map the logical `WLS-SRC-CHAR/1` wavelength bins and 4D `Ψ(wdm, oam, pol, dir)` channel space onto physical WDM/OAM modulators and measure real optical error rates.

---

## 6.3 Conclusion

This thesis demonstrates that **encoding, addressing, bounded execution, and offline cryptographic verification do not need to live in four fragmented silos**. By grounding WavelengthScript in reversible optical-wavelength coordinates across human character scripts (`WLS-SRC-CHAR/1`), enforcing a strict zero-foreign-language core and VM/host effect split (`WLS-CORE/1`), and pairing every communication act with a canonical `.wlsproof` verified in a reproducible, zero-cookie static verifier (`wls-verify.live`), we have built and empirically validated a new formal language of verifiable communication—working on today's computers and structurally prepared for tomorrow's photonic hardware.
