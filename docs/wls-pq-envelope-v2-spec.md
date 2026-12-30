<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io) -->

> **License:** GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`, see root `LICENSE`). Copyright (C) 2026 Te Rata Pou / NexusOS.
# `WLS_PQ_ENVELOPE/2` — Specification, Known-Answer Vectors and Threat Model

**Status:** New version, added alongside version 1. Version 1 ([`wls-pq-envelope-v1-spec.md`](wls-pq-envelope-v1-spec.md)) is unchanged and is still used whenever either side has no version 2 key. Nothing stored under version 1 is rewritten.
**Source of truth:** `shared/wls-pq-envelope-v2.ts` (live code).
**Known-answer vectors:** [`docs/wls-pq-envelope-v2-vectors.json`](wls-pq-envelope-v2-vectors.json), produced by `scripts/wls-pq-envelope-v2-vectors.ts` and checked byte for byte by `scripts/wls-pq-envelope-v2.test.ts`.
**X-Wing draft vectors:** [`docs/xwing-draft-09-vectors.json`](xwing-draft-09-vectors.json) (the three published vectors of the pinned draft, also checked by `scripts/wls-pq-envelope-v2.test.ts`).
**Related disclosure:** [`docs/encryption-disclosure-20261206.md`](encryption-disclosure-20261206.md) §7.

## 0. What changed from version 1

| Area | Version 1 | Version 2 |
| --- | --- | --- |
| Key agreement | ML-KEM-768 only | **X-Wing** = ML-KEM-768 + X25519 with the fixed SHA3-256 combiner |
| Binary fields in JSON | lowercase hex (2 characters per byte) | **canonical unpadded base64url** (4 characters per 3 bytes) |
| Coordinate binding | lane keys, AAD, signature | also the **root, chain, chain-step, message-key and rotation** HKDF calls |
| V-lane metadata check on open | partial (v1 §11 item 3) | exact key set; `createdAt` must equal the outer `createdAt` (§6.3) |
| One-shot coordinate `pol` | any (v1 §11 item 4) | must be `"H"` |
| One-shot receipts | carry rotation fields that rotate nothing (v1 §11 item 7) | `mode:"oneshot"`, **no** rotation or transcript fields |
| Ratchet receipts without a transcript confirmation | accepted as "unconfirmed" when the caller allows | **rejected**; v2 has no legacy allowance |
| Labels | `…-V1` | `…-V2` (one `CHAIN` label replaces the role-named `SEND-CHAIN`) |

Unchanged: ML-DSA-65 signatures, HKDF-SHA256, AES-256-GCM, the H/V lanes, `+k`/`−k`, the 64-frame skip window (`MAX_PQ_RATCHET_SKIP`), the payload limit, and the canonical JSON of v1 §3.

## 1. Primitives

| Purpose | Primitive | Implementation |
| --- | --- | --- |
| Key encapsulation | **X-Wing, pinned to `draft-connolly-cfrg-xwing-kem-09`** | `@noble/post-quantum` 0.6.1 `XWing` (`hybrid.js`), built on `ml_kem768` and `@noble/curves` `x25519` |
| Signatures | ML-DSA-65 (FIPS 204), empty context, hedged | `@noble/post-quantum` 0.6.1 `ml_dsa65` |
| Key derivation | HKDF-SHA256 (RFC 5869) | Web Crypto |
| Authenticated encryption | AES-256-GCM, 96-bit IV, 128-bit tag | Web Crypto |
| Digests | SHA-256 | Web Crypto |

`kemScheme` is the string `X-Wing/draft-connolly-cfrg-xwing-kem-09`. Moving to a later draft or the final RFC is a new envelope version, not a silent change. X-Wing sizes: public key 1216 bytes, secret key 32 bytes (the seed; ML-KEM and X25519 keys are expanded from it with SHAKE-256), ciphertext 1120 bytes, shared secret 32 bytes, encapsulation randomness 64 bytes. The implementation matches all three published vectors of the pinned draft byte for byte.

No custom combiner is used. The X-Wing shared secret goes into HKDF exactly where version 1 used the ML-KEM-768 shared secret.

## 2. Encoding

- **base64url** fields: ML-DSA-65 public keys (`publicKey`, `senderPublicKey`, `ownerPublicKey`), X-Wing public keys (`kemPublicKey`, `senderEphemeralKemPublicKey`, `responderNextKemPublicKey`), signatures (`signature`, `bundleSignature`), X-Wing ciphertexts (`kemCiphertext`, `rotationKemCiphertext`), lane `iv` and lane `ciphertext`, and the local-only `kemSecretKey`.
- Encoding is RFC 4648 §5 **without padding**. Decoders reject `=`, `+`, `/`, whitespace, a length ≡ 1 (mod 4), and **non-zero trailing bits**, so each byte string has exactly one accepted text. Fixed-size fields are checked for their exact decoded length.
- **hex** fields (unchanged from v1): `envelopeId`, `receiptId`, `kemKeyId`, `signerKeyId`, `prekeyId`, `sessionId`, `payloadSha256`, `transcriptConfirmation`, and the local-only ML-DSA-65 `secretKey`. `wls1` addresses are unchanged.
- The v1 field names `kemCiphertextHex`, `ivHex`, `ciphertextHex` and `rotationKemCiphertextHex` lose the `Hex` suffix.

## 3. Identities, bundles and prekeys

- The **same ML-DSA-65 key** signs under v1 and v2. `address = wls1 + …` and `signerKeyId` are derived from the hex of the decoded ML-DSA public key exactly as in v1, so a device keeps one address across versions.
- The v2 **`kemKeyId` = lowercase hex SHA-256 of the raw 1216-byte X-Wing public key** (v1 hashed the hex text).
- Deterministic generation from a 32-byte signing seed: X-Wing seed = `HKDF(signingSeed, salt = UTF8(address), info = "NEXUS-WLS-PQ-XWING-SEED-V2", 32)`. Attaching X-Wing to an existing identity uses a fresh random seed.
- `WLS_PQ_DEVICE_BUNDLE/2` fields: `schema, address, signerKeyId, kemKeyId, signingScheme, kemScheme, custody, publicKey, kemPublicKey, createdAt, bundleSignature`. The signature covers `canonical(["NEXUS-WLS-PQ-BUNDLE-V2", unsignedBundle])`. The exact key set is enforced.
- `WLS_PQ_PREKEY/2` fields: `schema, prekeyId (= kemKeyId), ownerAddress, ownerPublicKey, signingScheme, kemScheme, kemPublicKey, kemKeyId, createdAt, signature`, signed over `canonical(["NEXUS-WLS-PQ-PREKEY-V2", unsignedPrekey])`.
- A device that has a v2 bundle **keeps its v1 bundle and keys**, so every v1 envelope, locked file, share, recovery file and P2P note addressed to it still opens.

## 4. Coordinates

As in v1 §2: `(wdm, oam, pol, dir)` with the same ranges. Forward frames use `pol "H"`, `dir "+k"`; receipts use `pol "V"`, `dir "−k"`. One-shot envelopes **must** use `pol "H"` (either `dir`). A ratchet session has one base coordinate `Ψ(baseWdm, baseOam, H, +k)`; every forward frame of the session carries exactly that coordinate, and opening rejects any other.

## 5. Every HKDF call

`salt` for every ratchet call is `UTF8(sessionId)`. `C+` is the session's forward coordinate object `{wdm, oam, pol:"H", dir:"+k"}`; `C−` is the receipt's coordinate object `{wdm, oam, pol:"V", dir:"-k"}`. `canonical` is v1 §3. The coordinate binding is new in v2.

| # | Output | IKM | info |
| --- | --- | --- | --- |
| 1 | X-Wing identity seed | signing seed | `NEXUS-WLS-PQ-XWING-SEED-V2` (salt = address) |
| 2 | Epoch-0 root key | bootstrap X-Wing shared secret | `canonical(["NEXUS-WLS-PQ-ROOT-V2", 0, null, C+])` |
| 3 | Epoch-0 chain key | bootstrap X-Wing shared secret | `canonical(["NEXUS-WLS-PQ-CHAIN-V2", 0, null, C+])` |
| 4 | Message key | chain key | `canonical(["NEXUS-WLS-PQ-MSG-KEY-V2", epoch, counter, C+])` |
| 5 | Next chain key | chain key | `canonical(["NEXUS-WLS-PQ-CHAIN-STEP-V2", epoch, counter, C+])` |
| 6 | Next-epoch root key | `oldRootKey ‖ rotationSharedSecret` | `canonical(["NEXUS-WLS-PQ-ROTATE-ROOT-V2", nextEpoch, null, C−])` |
| 7 | Next-epoch chain key | `oldRootKey ‖ rotationSharedSecret` | `canonical(["NEXUS-WLS-PQ-CHAIN-V2", nextEpoch, null, C−])` |
| 8 | H lane key | frame key | `NEXUS-WLS-PQ-LANE-H-V2` (lane salt §6.1) |
| 9 | V lane key | frame key | `NEXUS-WLS-PQ-LANE-V-V2` (lane salt §6.1) |
| 10 | Transcript confirmation | epoch root key | `canonical(["NEXUS-WLS-PQ-TRANSCRIPT-CONFIRM-V2", sessionId, ackedEpoch, C−, fromAddress, toAddress, n, transcriptDigest])` with `transcriptDigest = hex SHA-256(canonical(["WLS_PQ_TRANSCRIPT/2", envelopeIds]))` |

All outputs are 32 bytes. The rotation is bound to the `−k` coordinate of the receipt that carries the rotation ciphertext, so both sides must agree on the receipt coordinate to reach the next epoch.

## 6. Envelope construction

### 6.0 Frame key
One-shot: the X-Wing shared secret from encapsulating to the recipient bundle's `kemPublicKey`. Ratchet: the message key of row 4.

### 6.1 Lane salt
`canonical(["WLS_PQ_ENVELOPE/2", sessionId, epoch, counter, wdm, oam, dir])`.

### 6.2 AAD
`canonical(["NEXUS-WLS-PQ-AAD-V2", "WLS_PQ_ENVELOPE/2", lane, mode, sessionId, epoch, counter, fromAddress, toAddress, recipientKemKeyId, kemCiphertext, envelopeCoordinate, laneCoordinate, vLaneCommitment])`, where `vLaneCommitment` is `null` for the V lane and `{iv, ciphertext}` of the V lane (base64url) for the H lane.

### 6.3 Sealing and opening
The V lane carries `canonical({sessionId, epoch, counter, prevChainLength, payloadSha256, contentType, createdAt, memoTag})`. The H lane carries the payload. The envelope is signed with ML-DSA-65 over `canonical(["NEXUS-WLS-PQ-ENVELOPE-V2", unsignedEnvelope])`; `envelopeId` is the hex SHA-256 of the same bytes.

On open, the V metadata must have **exactly** those eight keys; `sessionId`, `epoch`, `counter` must equal the header; `createdAt` must equal the outer `createdAt`; `prevChainLength` is a non-negative integer and is `0` for one-shot and epoch-0 frames; `contentType` is 1–255 characters; `memoTag` is `null` or at most 256 characters; and the H-lane plaintext must hash to `payloadSha256`.

Envelope fields: `schema, signingScheme, kemScheme, aeadScheme, kdfScheme, mode, sessionId, epoch, counter, fromAddress, toAddress, senderPublicKey, senderEphemeralKemPublicKey, recipientKemKeyId, kemCiphertext, coordinate, vLane, hLane, createdAt, envelopeId, signature`. The exact key set is enforced.

## 7. Ratchet and receipts

### 7.1 Bootstrap
The initiator encapsulates with X-Wing to the responder's signed `WLS_PQ_PREKEY/2` (rows 2–3), and advertises a fresh X-Wing ephemeral public key in frame 0. The responder decapsulates with the one-time prekey secret and erases it in place.

### 7.2 `+k` steps
As v1 §7.3–7.4 with rows 4–5. The 64-frame skip window is unchanged; skipped keys are discarded.

### 7.3 `−k` ratchet receipt and rotation
The responder's receipt (`mode:"ratchet"`) always carries `nextEpoch = ackedEpoch + 1`, `rotationKemCiphertext` (X-Wing encapsulation to the initiator's current ephemeral key), `responderNextKemPublicKey` (fresh X-Wing key) and `transcriptConfirmation` (row 10). The initiator recomputes the confirmation over the envelope IDs it sent up to `ackedCounter`, refuses the rotation on any mismatch, then decapsulates and derives rows 6–7. The receipt is signed over `canonical(["NEXUS-WLS-PQ-RECEIPT-V2", unsignedReceipt])`.

### 7.4 One-shot receipts
`mode:"oneshot"`, `ackedEpoch = 0`, `ackedCounter = 0`, and **none** of `nextEpoch`, `rotationKemCiphertext`, `responderNextKemPublicKey`, `transcriptConfirmation`. It is a signed delivery acknowledgement only. Receipts must carry `pol "V"`, `dir "−k"`.

## 8. Negotiation

- Each device publishes its v1 bundle and, once it has refreshed its key, a v2 bundle beside it.
- A sender uses **version 2 only when this device has a v2 identity and the peer has published a valid v2 bundle** (and, for live sessions, offered a v2 prekey). Otherwise it uses version 1. There is no downgrade from a v2 offer to v1 inside one session: a session's version is fixed by the frames it starts with.
- Receivers dispatch on `schema` (`…/1` or `…/2`). Every stored version 1 object keeps opening with the version 1 code and keys.
- The app shows the version used for each share and transfer ("Encryption version 1" / "Encryption version 2").
- A v1 bundle offered beside a v2 bundle is not a downgrade attack surface for v2 traffic: when both v2 bundles are present the version is 2. An active attacker who strips a peer's v2 bundle in transit can force version 1, which remains post-quantum (ML-KEM-768) but without the classical second layer; the UI shows the version so this is visible.

## 9. Measured sizes

Measured with `JSON.stringify` on freshly generated keys (`scripts/wls-pq-envelope-v2.test.ts`, "measured size reduction"):

| Object | Version 1 (characters) | Version 2 (characters) | v2 / v1 |
| --- | --- | --- | --- |
| One-shot envelope, empty payload | 14,218 | 9,824 | 0.691 |
| One-shot envelope, 1 KiB payload | 16,266 | 11,189 | 0.688 |
| One-shot envelope, 64 KiB payload | 145,290 | 97,205 | 0.669 |
| Device bundle | 13,339 | 9,106 | 0.683 |
| Signed prekey | 13,299 | 9,066 | 0.682 |

Binary-field overhead falls from 2× (hex) to about 1.33× (base64url). X-Wing adds 32 bytes to each KEM ciphertext (1088 → 1120) and 32 bytes to each KEM public key (1184 → 1216). The test asserts the 1 KiB ratio stays between 0.6 and 0.7.

## 10. Known-answer vectors

`docs/wls-pq-envelope-v2-vectors.json` (format `WLS_PQ_ENVELOPE/2-KAT/1`) contains the two identities, the one-shot envelope with its X-Wing ciphertext and shared secret, lane keys, exact AAD bytes and one-shot receipt; and the ratchet section with the prekey, bootstrap shared secret, the exact coordinate-bound `info` strings and outputs of rows 2–7, packet 0 lane keys, two packets, the transcript list, digest, `info` and confirmation, the rotation shared secret, the epoch-1 keys and the signed ratchet receipt.

Seeds use the label prefix `WLS-PQ-ENVELOPE-V2-KAT-SEED:` and the harness-only RNG stream `WLS-PQ-ENVELOPE-V2-KAT-RNG`, as in v1 §8. The generator re-derives every value with Node's own HKDF, AES-256-GCM and base64url and aborts on any difference.

```bash
node node_modules/tsx/dist/cli.mjs scripts/wls-pq-envelope-v2-vectors.ts --check   # or --write
npx vitest run --project server scripts/wls-pq-envelope-v2.test.ts
```

## 11. Erasure

As v1 §9 (best-effort). In addition: X-Wing secret seeds held by sessions and prekeys are `Uint8Array`s wiped on rotation or consumption; copies of seeds passed to `XWing.keygen` are wiped after use; X-Wing shared secrets are wiped after deriving keys. The long-term `kemSecretKey` is a base64url **string** in the identity and cannot be wiped.

## 12. Where version 2 is used

| Place | Version 2 use |
| --- | --- |
| P2P file transfers and notes | negotiated per peer (§8); prekey bootstrap and every `−k` rotation use X-Wing; P2P session identities stay per session |
| Wave Vault sharing to a recipient | the per-recipient key wrap is `WLS_PQ_VAULT_KEY_WRAP/2` when the recipient has a published, matching v2 key (§12.2) |
| Device link ("add another device") | `WAVE_VAULT_DEVICE_LINK/2` when the new device offers an X-Wing key (§12.3) |
| Device signer panel | verifies v1 and v2 envelopes, receipts and bundles; downloads the person's v2 bundle. Payment memos are sealed as version 2 when the recipient bundle is version 2 and then travel in a `WLS_SELF_CUSTODIAL_TX/2` intent (`docs/wls-self-custodial-tx-v2-spec.md`); a version 1 recipient keeps the unchanged `WLS_SELF_CUSTODIAL_TX/1` with a v1 memo. The panel shows which was used |
| wls-verify.live relay proof check | verifies v1 and v2 envelopes, receipts, bundles, v2 vault key wraps and `/1` or `/2` payment intents (source updated; the pinned live release changes only after an approved rebuild); opens v2 one-shot envelopes locally with a key backup (§12.1) |
| Owner-only Wave Vault records | new locked files (single record and chunked) and locked file names are sealed with version 2 to the owner's own derived X-Wing key (§12.4); existing version 1 files keep opening unchanged and are never rewritten. The file list shows "File v1" or "File v2" per locked file |

### 12.1 Version 2 key derived from the device key

The Wave Vault and verifier X-Wing key is not stored. It is derived from the existing ML-DSA-65 device secret key:

```
seed = HKDF-SHA256(ikm = ML-DSA-65 secret key bytes, salt = UTF-8(wls1 address),
                   info = "NEXUS-WLS-PQ-XWING-FROM-DEVICE-KEY-V2", L = 32)
(xwingPublicKey, xwingSecretSeed) = X-Wing.KeyGen(seed)
```

Every device and every `.wlskey.json` backup that holds the version 1 key therefore already holds the version 2 key, so no stored key file is rewritten and the device link carries nothing new. The v2 bundle has the same `address`, `signerKeyId` and ML-DSA-65 public key as the v1 bundle; the server and the sharing device accept a v2 bundle only when those three match the person's published v1 bundle. The distinct HKDF label separates this key from every other use of the signing key; the signing key itself is still used only for ML-DSA-65.

### 12.2 `WLS_PQ_VAULT_KEY_WRAP/2`

Same role as the v1 `private_vault_recipient_key_wrap`: it re-wraps the file key of a sealed file (single or chunked) for one recipient. Binary fields are base64url (`ownerPublicKey`, `kemCiphertext`, lane `iv`/`ciphertext`, `signature`); IDs stay lowercase hex.

- KEM: X-Wing to the recipient's v2 key. `recipientKemKeyId` = SHA-256 hex of the raw X-Wing public key.
- HKDF salt = canonical JSON of `[schema, wrapMode, sourceEnvelopeId, sourceRecordId, ownerAddress, ownerKemKeyId, recipientAddress, recipientKemKeyId, wdm, oam, pol, dir]`.
- Lane keys: `info = "NEXUS-WLS-PQ-VAULT-KEY-WRAP-LANE-{V|H}-V2|" + canonical([wdm, oam, lanePol, dir])` — the coordinate tuple is bound into the key schedule.
- AAD domain `NEXUS-WLS-PRIVATE-VAULT-KEY-WRAP-AAD-V2`; the H-lane AAD commits to the V-lane IV and ciphertext.
- The V lane carries the full metadata record (`wrapMode`, source IDs, recipient, `payloadSha256`, coordinate, `createdAt`); opening checks it byte-for-byte.
- Signature: ML-DSA-65 by the owner over canonical `["NEXUS-WLS-PRIVATE-VAULT-KEY-WRAP-V2", unsigned]`; `wrapId` = SHA-256 of the same bytes.
- Negotiation: the sharing device uses v2 only when the recipient's published v2 bundle verifies and matches their v1 bundle; otherwise v1. The server checks a v1 wrap against `kem_key_id` and a v2 wrap against `kem_key_id_v2`. The app shows "Encryption version 1/2" on each share.

### 12.3 `WAVE_VAULT_DEVICE_LINK/2`

The new device sends, beside the v1 ML-KEM-768 throwaway key and HMAC, a throwaway X-Wing public key (base64url) and `macV2` = HMAC over canonical `["WAVE_VAULT_DEVICE_LINK/2", "join", linkId, kemPublicKey, kemPublicKeyV2]` with the same code-derived MAC key. The existing device verifies both MACs (a forged or half-present v2 offer is refused) and then seals with X-Wing:

- transfer key = HKDF-SHA256(X-Wing shared secret ‖ code secret, salt = linkId, info = `NEXUS-WAVE-VAULT-DEVICE-LINK-TRANSFER-V2`);
- AAD = canonical `["WAVE_VAULT_DEVICE_LINK/2", "transfer", linkId, digest(kemPublicKey), digest(kemPublicKeyV2)]`;
- payload `{ schema, kemCiphertext, iv, ciphertext }` in base64url.

The comparison words stay derived from the ML-KEM-768 key, so old and new devices show the same phrase. An older new device that sends no v2 key gets a v1 transfer. A relay that strips the v2 fields can force a v1 transfer, which remains ML-KEM-768 protected and mixed with the 80-bit code secret.

### 12.4 Owner-only Wave Vault records (`private_vault_record`, `WLS_PQ_CHUNKED_VAULT/2`)

A device seals a new locked file to itself with version 2 whenever it can derive its X-Wing key from its device key (§12.1), which every paired device can. Otherwise it falls back to version 1. Shares (§12.2) choose their own version from the recipient's keys, independent of the file's version: a version 2 file can be shared with a version 1 or a version 2 key wrap, and a version 1 file likewise.

**Single record** (`application/vnd.wls.pq-envelope+json`, up to 256 KiB):

- `schema = "WLS_PQ_ENVELOPE/2"`, `envelopeKind = "private_vault_record"`, `kemScheme` = the pinned X-Wing revision.
- KEM: X-Wing encapsulation to the owner's derived key; `ownerKemKeyId` = SHA-256 hex of that raw X-Wing public key. `ownerPublicKey`, `kemCiphertext`, lane `iv`/`ciphertext` and `signature` are base64url; IDs are lowercase hex.
- Lane keys: HKDF-SHA256 over the X-Wing shared secret, salt = canonical JSON of `[schema, envelopeKind, recordId, ownerAddress, ownerKemKeyId, wdm, oam, pol, dir]`, `info = "NEXUS-WLS-PQ-VAULT-LANE-{V|H}-V2|" + canonical([wdm, oam, lanePol, dir])`.
- AAD domain `NEXUS-WLS-PRIVATE-VAULT-AAD-V2`; the H-lane AAD commits to the V-lane IV and ciphertext. The V lane carries the metadata record (record type, content type, `payloadSha256`, coordinate, `createdAt`); opening checks it exactly.
- Signature: ML-DSA-65 by the owner over canonical `["NEXUS-WLS-PRIVATE-VAULT-V2", unsigned]`; `envelopeId` = SHA-256 of the same bytes.

**Chunked container** (`application/vnd.wls.pq-envelope-chunked+bin`, above 256 KiB): magic `"WLSPQV2\0"`, a 4-byte big-endian header length, the version 2 header record above (its payload is the chunk manifest, format `WLS_PQ_CHUNKED_VAULT/2`), then AES-256-GCM chunks. The per-file chunk key is HKDF-SHA256 of the manifest's content key with salt = canonical `["WLS_PQ_CHUNKED_VAULT/2", envelopeId, recordId, ownerAddress, ownerKemKeyId, wdm, oam, pol, dir]` and `info = "NEXUS-WLS-PQ-VAULT-CHUNK-KEY-V2"`; each chunk's AAD is canonical `["NEXUS-WLS-PRIVATE-VAULT-CHUNK-AAD-V2", "WLS_PQ_CHUNKED_VAULT/2", envelopeId, recordId, ownerAddress, ownerKemKeyId, coordinate, chunkIndex, chunkCount, isFinal, length]`, so reordering, truncation, trailing bytes and bit flips fail closed. Version 1 containers keep the `"WLSPQV1\0"` magic and v1 rules.

**Recovery and other devices:** the X-Wing key is derived, not stored, so a restored `.wlskey.json` backup or a linked device opens version 2 files without any new key material.

**Version label:** when bytes are uploaded, the server keeps only the first 64 bytes to read the chunked magic or the leading `schema` field and stores the result as a display label (`encryption_version` 1 or 2). It does not verify the file; devices verify it when opening. Files stored before this label existed were all version 1 and are labelled so once, without rewriting their bytes.

**Owner-chosen upgrade of a version 1 file:** nothing is upgraded automatically. On a "File v1" locked file the owner can choose "Upgrade to version 2". The owner's device opens the file, re-seals the same content as version 2 and, for every share that could open the old file, makes a new key wrap to the person's currently published key (the wrap version still follows their keys, §12.2). The new bytes are uploaded as a separate storage object; the server accepts them only if their first bytes are version 2. A final confirmation then switches the file to the new object in one database transaction, together with the new key wraps. A share without a matching published key loses its old wrap (it opened only the old bytes) and becomes a waiting share that the owner's device finishes later; the owner is shown that list. The old object is removed only after the switch. If any step before the switch fails, the original file and its shares stay unchanged. The file ID, wave file URI and the locked name record (including details key wraps) are kept unchanged.

**Locked file names** (`WAVE_VAULT_LOCKED_DETAILS/1`) keep their schema; their `keyEnvelope` is now a version 2 owner-only record for new files. The server verifies the owner signature of either version.

## 13. Threat model

Version 1 §10 applies unchanged, with these differences:

- **Hybrid key agreement.** Confidentiality of new v2 traffic now needs both ML-KEM-768 **and** X25519 to be broken (X-Wing's combiner hashes both shared secrets with the X25519 ciphertext and public key). A flaw in either ML-KEM-768 or its implementation alone no longer exposes v2 traffic. Signatures are still ML-DSA-65 only; there is no classical signature layer.
- **Coordinate binding in the key schedule.** Two parties that disagree on the session's base coordinate, or on the receipt coordinate of a rotation, derive different keys and fail closed, instead of relying only on the AAD check.
- **Closed v1 gaps.** V-metadata cross-checks, one-shot `pol`, one-shot receipt shape and the legacy receipt allowance are tightened (§0).
- **Downgrade.** Version 1 stays available for compatibility; an active network attacker who can alter bundle discovery can force version 1. Version 1 remains ML-KEM-768 protected. The version is shown in the app.
- **Derived vault key.** The v2 vault key is a deterministic function of the ML-DSA-65 secret key (§12.1). Anyone who obtains the signing key also obtains the v2 decryption key; this was already true of a device or backup holding both v1 keys. This now also covers new owner-only locked files (§12.4).
- **Owner-only files.** New locked files gain the X25519 layer; files locked before this release stay version 1 (ML-KEM-768 only) until their owner chooses to upgrade them (§12.4). The per-file version label is set by the server from the first bytes and is informational only: a server could mislabel a file, but cannot make a device accept a tampered file.
- **Not covered.** A compromised device, the operator controlling delivered code, metadata (sizes, timing, addresses, key IDs, coordinates), chain-key compromise until the next `−k` rotation, and the absence of an independent external audit are unchanged from v1. The X-Wing draft is not yet a final RFC; the pinned revision is fixed by `kemScheme`.
