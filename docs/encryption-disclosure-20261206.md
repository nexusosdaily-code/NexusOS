# NexusOS Post-Quantum Encryption Disclosure — 5 to 6 December 2026

**Date:** 6 December 2026  
**Scope:** Post-quantum end-to-end encryption developments (`WLS_PQ_ENVELOPE/1`) across the core envelope library, self-custodial device wallets, community relays, on-device Wave Vault storage, WebRTC P2P file exchange and encrypted notes, and the independent static verifier (`wls-verify.live`), now live on `wnsp.io` and `wls-verify.live`.  
**Nature of this PR:** Documentation disclosure only. It preserves `main`'s application source, lockfile, and CI workflows unchanged. Workspace code, GitHub documentation exports, CI checks, and live website publication are distinct events; this document separates what is live on `wnsp.io` / `wls-verify.live`, what was verified in workspace tests, and what boundaries remain open.

---

## 1. Core Post-Quantum Envelope (`WLS_PQ_ENVELOPE/1`)

Implemented in `shared/wls-pq-envelope.ts` (`3503d4e2`, `109e061c`):

- **Standard cryptographic primitives:**
  - Key encapsulation: **NIST ML-KEM-768 (FIPS 203)** via `@noble/post-quantum/ml-kem.js` (1,184-byte public key, 2,400-byte secret key, 1,088-byte ciphertext, 32-byte shared secret).
  - Signatures & non-repudiation: **NIST ML-DSA-65 (FIPS 204)** via `@noble/post-quantum/ml-dsa.js`.
  - Authenticated encryption: **AES-256-GCM** (Web Crypto API, zero network calls).
  - Key derivation & ratcheting: **HKDF-SHA256** (Web Crypto API, zero network calls) with explicit domain separation (`NEXUS-WLS-PQ-*`).
- **Dynamic Polarisation (`H` / `V`) lane separation:**
  - Independent HKDF-derived keys separate the encrypted payload lane (`H`) from the encrypted ratchet-header / integrity-metadata lane (`V`).
  - Both lanes bind their `(wdm, oam, pol, dir)` coordinates into AES-256-GCM Additional Authenticated Data (AAD) so coordinate tampering fails decryption.
- **Dynamic Propagation (`+k` / `-k`) forward-secret ratchet:**
  - Outbound `+k` frames advance a one-way HKDF chain ratchet (up to 64 skipped messages bounded by `MAX_PQ_RATCHET_SKIP`) and erase consumed key material for forward secrecy.
  - Return `-k` frames carry ML-DSA-65 signed delivery receipts (`WLS_PQ_RECEIPT/1`) and fresh ML-KEM-768 rotation material to advance the session epoch.
- **Signed Device Bundles & Erasable Session Prekeys:**
  - `WLS_PQ_DEVICE_BUNDLE/1`: ML-DSA-65 signed public bundle binding a device's `wls1...` address, ML-DSA-65 signing key, and ML-KEM-768 encapsulation key.
  - `WLS_PQ_PREKEY/1`: Independently generated, single-use ML-KEM-768 session prekeys whose 2,400-byte secret key is zeroed in place immediately upon session bootstrap. Active ratchet sessions retain only the minimal ML-DSA-65 signing identity and never retain the long-lived `kemSecretKey`.
- **Honest cryptographic boundary:** Wavelength/coordinate encoding `(wdm, oam, pol, dir)` does **not** replace standard cryptography; confidentiality and authenticity rely strictly on ML-KEM-768, ML-DSA-65, AES-256-GCM, and HKDF-SHA256.
- **Specification, test vectors and threat model (added 9 December 2026):** The exact byte-level `WLS_PQ_ENVELOPE/1` specification (every HKDF call, salt/AAD field order, lane roles, `+k` step, `−k` rotation, 64-frame skip limit, best-effort erasure), published known-answer vectors and the cryptographic threat model are in [`wls-pq-envelope-v1-spec.md`](wls-pq-envelope-v1-spec.md) and [`wls-pq-envelope-v1-vectors.json`](wls-pq-envelope-v1-vectors.json). §11 of the specification corrects two descriptions above: the ratchet-header fields travel in clear (the `V` lane carries an encrypted copy plus the payload digest), and skipped messages are rejected rather than later decryptable.

---

## 2. Self-Custodial Device Wallets, Community Relays & Independent Verifier (`wls-verify.live`)

Implemented in `84edb771`, `109e061c`, `224aee48`, and `9613e75b`:

- **Device key backups & wallet memos:**
  - Self-custodial device key backups upgraded to Ψ-bound `WLS_PQ_ENVELOPE/1` using PBKDF2-SHA256 + HKDF-SHA256 + AES-256-GCM across `H`/`V` lanes (`shared/wls-self-custodial-tx.ts`, `WlsDeviceSignerPanel.tsx`).
  - Self-custodial wallet intents can attach an optional opaque `WLS_PQ_ENVELOPE/1` (`+k`) memo or invoice.
- **Community relay verification (`scripts/wls-community-relay/relay.mjs`):**
  - Community relays validate outer envelope signatures and enforce an **8 MiB** block byte-budget without holding decryption keys or seeing memo plaintext.
- **Independent Static Verifier (`wls-verify.live`):**
  - Added offline `WLS_PQ_ENVELOPE/1` outer-signature and receipt verification to `artifacts/wls-verifier/src/RelayProofCheck.tsx`.
  - Added `shared/wls-pq-envelope.ts` to the reproducible release input list (`scripts/wls-verifier-release/build.mjs`, `9613e75b`).
  - Built reproducible static release archive `wls-verifier-release-pq-2026-12-06.tar` with **SHA-256 `26388de107ab70a26b466fc1bec25a67f9a934f93e4d520edd7b279ff35cab42`**, pinned in `scripts/wls-verifier-release/mirror/RELEASE_SHA256`, and deployed to `https://wls-verify.live`.

---

## 3. On-Device Private Wave Vault Encryption & Per-Recipient Sharing

Implemented in `0bb4816f`, `51013bc4`, `0f87b7df`, `a9f1553a`, `48f6d51f`, `3467cd2c`, `5f9881dc`, `24fc09b1`, and `ffebc051`:

- **Client-side sealing before upload (`artifacts/nexusos/src/lib/private-vault-crypto.ts`):**
  - **Single-record JSON envelopes** (`application/vnd.wls.pq-envelope+json`): On-device `WLS_PQ_ENVELOPE/1` sealing for files up to **256 KiB**.
  - **Chunked binary containers** (`WLS_PQ_CHUNKED_VAULT/1`, magic `"WLSPQV1\0"`, `application/vnd.wls.pq-envelope-chunked+bin`): On-device chunked encryption supporting chunks up to **4 MiB** and files up to **255 MiB** (fitting within the 256 MiB storage ceiling alongside the 64 KiB max PQ header and per-chunk authentication tags).
  - **Streamed/sliced downloads (`0f87b7df`):** Large chunked vault files are sliced and decrypted incrementally on download rather than buffering the entire container in memory.
- **Per-recipient ML-KEM-768 key wrapping (`a9f1553a`):**
  - Sealed private vault files can be shared with another user's verified `WLS_PQ_DEVICE_BUNDLE/1` by wrapping the file's decryption key with the recipient's ML-KEM-768 public key (`private_vault_recipient_key_wrap`, bounded to **24 KiB**), without decrypting or re-uploading the file on the server.
- **Key persistence, cross-tab safety & backward compatibility:**
  - Exclusive `navigator.locks` coordination (`nexusos_device_identity_v1_lock`) prevents concurrent tabs from clobbering ML-KEM-768 keys during legacy v1 key upgrades.
  - Explicit UI warnings surface if browser storage is blocked or fails during key pairing/upgrade, and when sharing sealed files (custody warning).
  - Historical unencrypted Wave Vault files uploaded prior to this release remain untouched and downloadable as before.

---

## 4. Post-Quantum End-to-End Encrypted P2P File Exchange & Encrypted Notes

Implemented in `40db001c`, `8e35f666`, `bfbe09d9`, and `1fb742ba` (`shared/p2p-pq-framing.ts`):

- **WebRTC P2P file transfer encryption:**
  - Establishes a `WLS_PQ_ENVELOPE/1` ML-KEM-768 ratchet session between sender and receiver over WebRTC data channels.
  - Frames file chunks (`pq-chunk`), completion manifests (`pq-end`), and signed return receipts (`pq-ack`) with bounded wire limits (**128 KiB** max chunk frame, **32 KiB** max signed receipt).
  - Rotates the ML-KEM-768 epoch via ML-DSA-65 signed `-k` receipts every **16 chunks (256 KiB)** and upon transfer completion.
  - Enforces signaling-relay downgrade protection so an active PQ session cannot be silently downgraded to unencrypted transfer.
- **Encrypted P2P notes (`pq-msg`):**
  - Peers can exchange encrypted notes in both directions during an active PQ file transfer (with atomic acceptance cutoff before `pq-end`).
  - Peers can also send standalone encrypted P2P notes without attaching a file, with a direct **Reply** action on received notes.

---

## 5. Verification Summary (6 December 2026)

### Workspace verification
- **Focused encryption suites:** **5 test files / 59 tests passed, 0 failed**:
  - `scripts/wls-pq-envelope.test.ts` & `scripts/wls-self-custodial-tx.test.ts` (19 passed)
  - `client/src/lib/private-vault-crypto.test.ts`, `client/src/pages/wave-vault-encryption.test.tsx`, & `server/p2p-pq-e2e.test.ts` (40 passed)
- **Pre-publish checks:** `check:preloads`, `test:constitution` (44/44), `test:publish-preflight` (514/514), `check:development-record` (`Stage 2 READY`), and `tsc --noEmit` (0 errors).

### Live production verification (6 December 2026)
- **`https://wls-verify.live`:**
  - All 7 served files under `site/` (`index.html`, `assets/index-CQ5YrthJ.css`, `assets/index-CkeFlmRg.js`, `assets/transaction-reconciliation-example-hWUfg9wY.js`, `favicon.svg`, `offline-sw.js`, `robots.txt`) returned `200 OK` and matched the reproducible archive `26388de107ab70a26b466fc1bec25a67f9a934f93e4d520edd7b279ff35cab42` **byte-for-byte**.
  - **Zero `Set-Cookie` headers** on all responses.
  - Strict CSP active (`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`).
- **`https://wnsp.io`:**
  - `GET /` and `GET /api/health` returned `200 OK` (`status: healthy`).
  - `GET /wls-stage0-source-catalog.json` returned `200 OK` with live SHA-256 `febc855a48923be613b50445139f63c81c39c1492b70647bbb2bb0f4ef99cef7`, matching the published workspace build.

---

## 6. Explicit Security Boundaries and Open Items

- **Browser-delivered code trust boundary:** Because `wnsp.io` serves the web application JavaScript from the operator's server, client-side encryption protects stored vault blobs and relayed payloads against passive storage or relay inspection, but does **not** establish operator-inaccessible secrecy against a compromised or malicious server delivering altered browser code. Independent client distribution remains open.
- **Metadata remains visible:** File sizes, upload/download timing, participant accounts, signaling room activity, and standard HTTP/security logs remain visible to the server and network.
- **No independent cryptographic audit yet:** While the underlying primitives (`@noble/post-quantum` ML-KEM-768 / ML-DSA-65 and browser Web Crypto AES-256-GCM / HKDF-SHA256) are standard, our combined `WLS_PQ_ENVELOPE/1` protocol, ratchet, and chunked-vault composition has not yet undergone an independent external cryptographic audit.
- **Self-custodial key loss risk:** Device ML-DSA-65 / ML-KEM-768 keys live in browser `localStorage` unless exported by the user into a passphrase-protected backup. Clearing browser storage without a backup permanently loses access to sealed vault files.
- **Historical files unchanged:** Unencrypted Wave Vault files uploaded before this release remain unencrypted as historical records; no bulk re-encryption migration was performed.
- **No source bulk-sync in this PR:** This disclosure documents the live encryption developments transparently without overwriting GitHub `main`'s application source, lockfile, or CI baseline.

## 7. Version 2 (`WLS_PQ_ENVELOPE/2`) — X-Wing hybrid key agreement and base64url (December 2026)

- **What changed:** new envelopes, receipts, device bundles and prekeys can use version 2. Key agreement is X-Wing (ML-KEM-768 combined with X25519, pinned to `draft-connolly-cfrg-xwing-kem-09`) at session start, prekey bootstrap and every `−k` rotation, so new traffic stays confidential unless both ML-KEM-768 and X25519 are broken. Binary fields are base64url instead of hex (about 1.33× instead of 2× overhead; measured envelopes are about 31% smaller). The coordinate tuple is also bound into the chain-step, message-key and rotation key derivations. Full specification, vectors and threat model: [`docs/wls-pq-envelope-v2-spec.md`](wls-pq-envelope-v2-spec.md).
- **Where it is used:** files people lock in their own Wave Vault (single and chunked, plus their locked names, sealed to the owner's own key derived from the device key; the file list shows "File v1" or "File v2"), P2P transfers and notes (negotiated per peer), Wave Vault shares to a recipient with a published version 2 key (`WLS_PQ_VAULT_KEY_WRAP/2`), the "add another device" link (`WAVE_VAULT_DEVICE_LINK/2`), and verification in the Device Signer and wls-verify.live.
- **Published keys:** a published encryption key gains a version 2 part, derived from the same device key, so backups and linked devices need no change. People are asked once, in plain language, to refresh their published key.
- **Payment memos (11 December 2026):** an encrypted memo or invoice attached to a self-custodial payment intent is sealed as version 2 when the recipient has a version 2 key. Because version 1 intents pin a version 1 memo, those intents use a new intent version, `WLS_SELF_CUSTODIAL_TX/2`, with its own signing label; version 1 intents are unchanged. Community relays and the verifier source accept both; relays or verifiers that only know version 1 reject a version 2 intent instead of passing it unchecked. Specification and vectors: [`docs/wls-self-custodial-tx-v2-spec.md`](wls-self-custodial-tx-v2-spec.md).
- **Compatibility:** version 1 is unchanged and stays supported. Every existing version 1 envelope, locked file, share, recovery file and P2P note still opens; nothing stored was rewritten. Version 2 is used only when both sides have a version 2 key; the app shows which version each share used.
- **Owner-only locked files (11 December 2026):** new locked files use version 2 whenever the device holds its device key, which every paired device does; existing version 1 locked files keep opening unchanged and are not rewritten. Restored recovery files and linked devices open version 2 files with no new key material. A version 2 file can still be shared to someone who only has a version 1 key.
- **Remaining boundaries:** payment memos to a recipient without a version 2 key, and version 1 intents, stay version 1. Older locked files stay version 1 unless re-uploaded. The per-file version label is a display label set by the server from the file's first bytes; devices verify each file when opening it. Someone able to tamper with key discovery can force version 1, which is still ML-KEM-768 protected. Signatures remain ML-DSA-65 only. The X-Wing draft is not yet a final RFC, and no independent external audit has been performed. Section 6 boundaries still apply.
