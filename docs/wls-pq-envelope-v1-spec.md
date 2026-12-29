# `WLS_PQ_ENVELOPE/1` — Specification, Known-Answer Vectors and Threat Model

**Status:** Description of the version that is already built. The one addition since the first edition is the **transcript confirmation** in `−k` receipts (§7.6, §5 row 10): an optional signed receipt field. Envelope bytes, keys and the `+k` chain are unchanged, and receipts without the field still verify with unchanged signatures.
**Source of truth:** `shared/wls-pq-envelope.ts` (live code). Where a code comment and the code disagree, this document follows the code and lists the difference in §11.
**Known-answer vectors:** [`docs/wls-pq-envelope-v1-vectors.json`](wls-pq-envelope-v1-vectors.json), produced by `scripts/wls-pq-envelope-vectors.ts` and checked byte for byte by `scripts/wls-pq-envelope-vectors.test.ts` in the normal test suite.
**Related disclosure:** [`docs/encryption-disclosure-20261206.md`](encryption-disclosure-20261206.md).
**Reserved future extension (inactive):** [`docs/wls-pq-external-key-input-spec.md`](wls-pq-external-key-input-spec.md) defines where an external key source could one day be mixed into the key schedule. Version 1 never carries it; no code or hardware for it exists.

`WLS_PQ_ENVELOPE/1` uses only standard primitives:

| Purpose | Primitive | Implementation |
| --- | --- | --- |
| Key encapsulation | ML-KEM-768 (FIPS 203) | `@noble/post-quantum` 0.6.1 `ml_kem768` |
| Signatures | ML-DSA-65 (FIPS 204), empty context, hedged signing | `@noble/post-quantum` 0.6.1 `ml_dsa65` |
| Key derivation | HKDF-SHA256 (RFC 5869) | Web Crypto `deriveBits` |
| Authenticated encryption | AES-256-GCM, 96-bit IV, 128-bit tag | Web Crypto |
| Digests | SHA-256 | Web Crypto |

The H/V lanes, the `+k`/`−k` directions and the `(wdm, oam)` channel numbers are **public structure**. They are used for domain separation and binding. They add no secret and no cryptographic strength of their own.

---

## 1. Notation

- `UTF8(s)` — the UTF-8 bytes of string `s`.
- `HKDF(ikm, salt, info, L)` — HKDF-SHA256 extract-then-expand with `info = UTF8(info)` and output length `L` bytes (always 32 unless stated).
- `canonical(x)` — see §3.
- `hex(b)` — lowercase hexadecimal without prefix.
- `‖` — byte concatenation.
- `{epoch}`, `{counter}` inside a label — the decimal integer with no padding, e.g. `NEXUS-WLS-PQ-MSG-KEY-V1:0:0`.

## 2. Coordinates

A coordinate is a JSON object with exactly the four keys `wdm`, `oam`, `pol`, `dir`:

| Field | Type | Allowed values |
| --- | --- | --- |
| `wdm` | integer | `0 … 255` |
| `oam` | integer | `0 … 49` |
| `pol` | string | `"H"` or `"V"` |
| `dir` | string | `"+k"` or `"-k"` |

Every envelope carries one **envelope coordinate** plus one **lane coordinate** per lane. Each lane coordinate copies `wdm`, `oam` and `dir` from the envelope coordinate and sets `pol` to the lane name (`"V"` for the V lane, `"H"` for the H lane). The outer verifier rejects a lane whose `pol` does not match its lane or whose `wdm`/`oam`/`dir` differ from the envelope coordinate.

## 3. Canonical encoding

`canonical(x)` is `JSON.stringify` applied after every object, at every depth, has its keys re-ordered by UTF-16 code unit (ascending). Arrays keep their order. There is no whitespace. Numbers are JSON integers; `null` is the literal `null`. Every hashed, signed, salted or authenticated string in this format is `UTF8(canonical(...))`.

This is `portableCanonical` in `shared/wls-portable-proof.ts`.

## 4. Identities and the KEM key ID

- **Device identity.** ML-DSA-65 key pair from a 32-byte signing seed. The `wls1…` address derives from the ML-DSA-65 public key.
- **Long-term KEM seed:**
  `kemSeed = HKDF(signingSeed, UTF8(address), "NEXUS-WLS-PQ-KEM-SEED-V1", 64)`, then `ML-KEM-768.KeyGen(kemSeed)`.
- **KEM key ID:** `kemKeyId = hex(SHA-256(UTF8(hex(kemPublicKey))))`. This is the SHA-256 of the lowercase hex **text**, not of the raw key bytes.
- **Signed objects.** Bundles (`WLS_PQ_DEVICE_BUNDLE/1`), prekeys (`WLS_PQ_PREKEY/1`), envelopes and receipts are each signed over `UTF8(canonical([DOMAIN, unsigned]))`, where `unsigned` is the object without its ID and signature fields:

| Object | Signing domain | ID field |
| --- | --- | --- |
| Device bundle | `NEXUS-WLS-PQ-BUNDLE-V1` | — |
| Session prekey | `NEXUS-WLS-PQ-PREKEY-V1` | — |
| Envelope | `NEXUS-WLS-PQ-ENVELOPE-V1` | `envelopeId = hex(SHA-256(UTF8(canonical([domain, unsigned]))))` |
| Return receipt | `NEXUS-WLS-PQ-RECEIPT-V1` | `receiptId`, computed the same way |

## 5. Every HKDF call

| # | Purpose | IKM | Salt | Info | L |
| --- | --- | --- | --- | --- | --- |
| 1 | Long-term KEM seed | 32-byte signing seed | `UTF8(address)` | `NEXUS-WLS-PQ-KEM-SEED-V1` | 64 |
| 2 | H-lane key | frame key (§6) | lane salt (§6.1) | `NEXUS-WLS-PQ-LANE-H-V1` | 32 |
| 3 | V-lane key | frame key (§6) | lane salt (§6.1) | `NEXUS-WLS-PQ-LANE-V-V1` | 32 |
| 4 | Epoch-0 root key | ML-KEM-768 bootstrap shared secret | `UTF8(sessionId)` | `NEXUS-WLS-PQ-ROOT-V1:0` | 32 |
| 5 | Epoch-0 chain key | ML-KEM-768 bootstrap shared secret | `UTF8(sessionId)` | `NEXUS-WLS-PQ-SEND-CHAIN-V1:0` | 32 |
| 6 | Message key (+k step) | chain key at `(epoch, counter)` | `UTF8(sessionId)` | `NEXUS-WLS-PQ-MSG-KEY-V1:{epoch}:{counter}` | 32 |
| 7 | Next chain key (+k step) | chain key at `(epoch, counter)` | `UTF8(sessionId)` | `NEXUS-WLS-PQ-RATCHET-STEP-V1:{epoch}:{counter}` | 32 |
| 8 | Next-epoch root key (−k rotation) | `oldRootKey ‖ rotationSharedSecret` (64 bytes) | `UTF8(sessionId)` | `NEXUS-WLS-PQ-RATCHET-ROTATE-V1:{nextEpoch}` | 32 |
| 9 | Next-epoch chain key (−k rotation) | `oldRootKey ‖ rotationSharedSecret` (64 bytes) | `UTF8(sessionId)` | `NEXUS-WLS-PQ-SEND-CHAIN-V1:{nextEpoch}` | 32 |
| 10 | Receipt transcript confirmation (§7.6) | root key of `ackedEpoch` (before rotation) | `UTF8(sessionId)` | `canonical(["NEXUS-WLS-PQ-TRANSCRIPT-CONFIRM-V1", …])` (§7.6) | 32 |

Notes:

- The ratchet salt is the UTF-8 bytes of the session ID **hex text** (32–64 lowercase hex characters), not the decoded bytes.
- Root and chain keys are **siblings** from the same IKM (rows 4/5 and 8/9). The chain key is not derived from the root key.
- The `NEXUS-WLS-PQ-SEND-CHAIN-V1` label is used for the initiator's send chain and for the responder's matching receive chain. They are the same key.

## 6. Envelope construction

### 6.0 Frame key

| Mode | Frame key |
| --- | --- |
| `oneshot` | the ML-KEM-768 shared secret encapsulated to the recipient's long-term KEM key; `epoch = 0`, `counter = 0` |
| `ratchet` | the message key from §5 row 6 for this `(epoch, counter)` |

### 6.1 Lane key salt — field order

`laneSalt = UTF8(canonical([f1, …, f7]))`:

| Position | Field | Type |
| --- | --- | --- |
| 1 | literal `"WLS_PQ_ENVELOPE/1"` | string |
| 2 | `sessionId` | string |
| 3 | `epoch` | integer |
| 4 | `counter` | integer |
| 5 | envelope `wdm` | integer |
| 6 | envelope `oam` | integer |
| 7 | envelope `dir` | string |

The envelope `pol` is **not** in the salt. Lane separation comes from the different info labels (rows 2 and 3). Vector: `laneKeyDerivationAndAad.saltUtf8`.

### 6.2 AAD — field order

`AAD(lane) = UTF8(canonical([f1, …, f14]))`:

| Position | Field | V lane | H lane |
| --- | --- | --- | --- |
| 1 | literal `"NEXUS-WLS-PQ-AAD-V1"` | ✓ | ✓ |
| 2 | literal `"WLS_PQ_ENVELOPE/1"` | ✓ | ✓ |
| 3 | lane name | `"V"` | `"H"` |
| 4 | `mode` (`"oneshot"` / `"ratchet"`) | ✓ | ✓ |
| 5 | `sessionId` | ✓ | ✓ |
| 6 | `epoch` | ✓ | ✓ |
| 7 | `counter` | ✓ | ✓ |
| 8 | `fromAddress` | ✓ | ✓ |
| 9 | `toAddress` | ✓ | ✓ |
| 10 | `recipientKemKeyId` | ✓ | ✓ |
| 11 | `kemCiphertextHex` or `null` | ✓ | ✓ |
| 12 | envelope coordinate object | ✓ | ✓ |
| 13 | this lane's coordinate object | `pol:"V"` | `pol:"H"` |
| 14 | V-lane commitment | `null` | `{"ciphertextHex": …, "ivHex": …}` of the sealed V lane |

Coordinate objects are encoded with sorted keys, i.e. `{"dir":…,"oam":…,"pol":…,"wdm":…}`. The AAD does **not** include `senderPublicKey`, `senderEphemeralKemPublicKey` or `createdAt`; those fields are covered by the ML-DSA-65 signature only. Vectors: `vLaneAadUtf8`/`vLaneAadHex` and `hLaneAadUtf8`/`hLaneAadHex`.

### 6.3 Sealing order

1. `vPlain = UTF8(canonical(meta))`, where `meta = {sessionId, epoch, counter, prevChainLength, payloadSha256, contentType, createdAt, memoTag}` and `payloadSha256 = hex(SHA-256(payload))`.
2. Derive H and V lane keys (§5 rows 2–3).
3. **V lane first:** `AES-256-GCM(vKey, randomIV₁₂, vPlain, AAD(V))`.
4. **H lane second:** `AES-256-GCM(hKey, randomIV₁₂, payload, AAD(H))`. AAD(H) commits to the V lane's IV and ciphertext.
5. Build the unsigned envelope, compute `envelopeId`, and sign with ML-DSA-65 (§4).
6. Wipe the H and V lane keys (best-effort, §9).

`ciphertextHex` is the AES-GCM ciphertext followed by the 16-byte tag. The payload limit is 256 KiB.

### 6.4 Opening

The recipient verifies the outer signature and shape, derives the lane keys, opens V, parses the metadata, checks that `sessionId`, `epoch` and `counter` match the header, opens H, and checks `SHA-256(H plaintext) = payloadSha256`.

## 7. Lanes, directions and the ratchet

### 7.1 Lane roles

- **H lane** — the encrypted payload.
- **V lane** — encrypted integrity metadata: the session position, `prevChainLength` and the payload digest.
- **V/−k** — the return direction. Signed return receipts (`WLS_PQ_RECEIPT/1`) must have `pol:"V", dir:"-k"`. Receipts are signed but **not encrypted**.

### 7.2 Bootstrap (epoch 0)

The initiator encapsulates to the responder's single-use signed prekey (`WLS_PQ_PREKEY/1`), derives the root and chain keys (§5 rows 4–5), and creates an ephemeral ML-KEM-768 key pair. Packet `(0,0)` carries the bootstrap `kemCiphertextHex`. Every packet with `counter = 0` carries `senderEphemeralKemPublicKey`. The responder decapsulates with the prekey secret, derives the same keys, and zeroes the prekey secret in place.

### 7.3 `+k` chain step

For each forward packet at `(epoch, counter)`:

```
messageKey    = HKDF(chainKey, UTF8(sessionId), "NEXUS-WLS-PQ-MSG-KEY-V1:{epoch}:{counter}")
nextChainKey  = HKDF(chainKey, UTF8(sessionId), "NEXUS-WLS-PQ-RATCHET-STEP-V1:{epoch}:{counter}")
```

The packet is sealed with `messageKey` as the frame key. The sender then wipes the old chain key and the message key, stores `nextChainKey`, and increments `counter`. Forward packets always use `pol:"H", dir:"+k"`. Vector: `chainStep`.

The ratchet runs in **one direction**: the initiator sends `+k`, and the responder answers with `−k` receipts. Replies from the responder in the P2P layer (`sealP2PPqReply` in `shared/p2p-pq-framing.ts`) use separate one-shot envelopes, not this chain.

### 7.4 Receive window — 64-frame skip limit

The receiver holds `recvCounter`, which is the next expected counter. For an incoming `counter`:

- `counter < recvCounter` → rejected (replayed or stale).
- `counter − recvCounter > MAX_PQ_RATCHET_SKIP = 64` → rejected.
- Otherwise the receiver steps a **copy** of the chain forward to `counter`, discarding the message keys it skips over, and decrypts. Only after decryption succeeds does it commit `recvChainKey = nextChainKey` and `recvCounter = counter + 1`.

Skipped message keys are **not stored**. A packet that arrives after a later packet has been accepted can never be opened. Out-of-order delivery is treated as loss.

### 7.5 `−k` receipt and epoch rotation

The responder acknowledges an opened packet from the current epoch:

1. `rotationSharedSecret, rotationKemCiphertextHex = ML-KEM-768.Encaps(initiator's current ephemeral KEM public key)`.
2. New root and chain keys from `oldRootKey ‖ rotationSharedSecret` (§5 rows 8–9), with `nextEpoch = epoch + 1`. The concatenated IKM is wiped.
3. Generate the responder's next KEM key pair. The public key is placed in `responderNextKemPublicKey`.
4. Sign the receipt over `canonical(["NEXUS-WLS-PQ-RECEIPT-V1", unsigned])`, where `unsigned` has the fields `schema, signingScheme, kemScheme, kdfScheme, sessionId, fromAddress, toAddress, senderPublicKey, ackedEnvelopeId, ackedEpoch, ackedCounter, nextEpoch, rotationKemCiphertextHex, responderNextKemPublicKey, coordinate (V/−k), receivedAt`, plus `transcriptConfirmation` (§7.6) when present. The confirmation is computed from the old root key **before** step 2's keys replace it.
5. Commit: wipe the old root key, old receive chain key and old local KEM secret; set `epoch = nextEpoch`, `recvCounter = 0`, `prevChainLength = old recvCounter`.

The initiator verifies the receipt (sender, recipient, `ackedEpoch = epoch`, `nextEpoch = epoch + 1`), decapsulates with its ephemeral KEM secret, derives the same keys, wipes the old root key, send chain key and KEM secret, sets `sendCounter = 0`, and generates a new ephemeral KEM key pair. Packet 0 of the new epoch announces the new public key. Vector: `epochRotation`.

The responder rotates when it **creates** the receipt. Packets from the old epoch that are still in flight are rejected after that point (epoch mismatch).

### 7.6 Transcript confirmation in `−k` receipts

A receipt names one envelope. On its own it does not show that both ends agree on **every** frame of the epoch: a frame lost inside the 64-frame skip window (§7.4), or a different order or an extra frame in the receiver's record, would otherwise go unnoticed while both sides advance. The transcript confirmation closes that gap.

**Transcript.** Each side keeps the ordered list of `envelopeId`s for the current epoch:

- the initiator records every envelope it seals, indexed by `counter`;
- the responder records every envelope it **accepts** (including the bootstrap packet `(0,0)`), in acceptance order.

Both lists are cleared when the epoch rotates. The responder may only acknowledge the **last** envelope it accepted (`ackedCounter = recvCounter − 1`); otherwise receipt creation fails.

**Derivation.**

```
transcriptDigest = hex(SHA-256(UTF8(canonical(["WLS_PQ_TRANSCRIPT/1", [envelopeId₀, envelopeId₁, …]]))))
info             = canonical(["NEXUS-WLS-PQ-TRANSCRIPT-CONFIRM-V1", sessionId, ackedEpoch,
                              receipt coordinate (V/−k), fromAddress (responder), toAddress (initiator),
                              frameCount, transcriptDigest])
transcriptConfirmation = hex(HKDF(rootKey of ackedEpoch, UTF8(sessionId), info, 32))
```

The IKM is the epoch's root key, which both ends hold and neither discloses. The value is an HKDF (PRF) output bound to the session, epoch, coordinate, both addresses and the exact ordered list. It is **not** a hash of a key, and publishing it does not reveal the root key. The digest keeps `info` short for long epochs.

**Sender check.** Before decapsulating or changing any state, the initiator:

1. requires `ackedCounter < sendCounter` and its own record at `ackedCounter` to equal `ackedEnvelopeId`;
2. recomputes the value over its records `0 … ackedCounter` with its own copy of the epoch root key;
3. compares in constant time. On any difference it throws `Transcript confirmation mismatch … Epoch rotation refused; session state unchanged.` There is no fallback: the epoch, counters, keys and transcript are left exactly as they were.

**Signature coverage.** The field is part of `unsigned`, so the ML-DSA-65 signature and `receiptId` cover it. Changing, adding or removing it on a confirmed receipt breaks the signature.

**Older receipts.** A receipt without the field (from a peer that predates this section) still verifies offline; the verifier reports `transcriptConfirmation: null`. When applied:

- the library default **refuses** it (`allowUnconfirmedLegacyReceipt` is off), so new sessions between updated peers require the value;
- with `allowUnconfirmedLegacyReceipt` the rotation is accepted but the result is marked `transcriptStatus: "unconfirmed"`. The P2P layer uses this mode and shows the count of unconfirmed receipts in the transfer status;
- the rule is **sticky**: once a session has applied a confirmed receipt, later receipts without the value are refused even in legacy mode.

Because the field is signed, an attacker cannot strip it to force the legacy path; an unconfirmed receipt can only come from the peer's own (older) software.

**One-shot receipts** (`createOneshotReturnReceipt`, P2P reply receipts) have no shared epoch key and rotate nothing (§11 item 7). They carry no confirmation and are always reported as unconfirmed; the P2P reply path checks `ackedEnvelopeId` against the single envelope it sent.

Vector: `transcriptConfirmation`.

## 8. Known-answer vectors

`docs/wls-pq-envelope-v1-vectors.json` (format `WLS_PQ_ENVELOPE/1-KAT/1`) contains:

| Section | Contents |
| --- | --- |
| `laneKeyDerivationAndAad` | frame key, lane salt, H/V lane keys, exact V and H AAD bytes, V metadata plaintext |
| `chainStep` | bootstrap ciphertext and shared secret, epoch-0 root/chain keys, one `+k` step (message key, next chain key), packet 0 with its lane keys and AAD |
| `epochRotation` | old root key, rotation ciphertext and shared secret, IKM, epoch-1 root/chain keys, the signed `−k` receipt in the **older shape without** `transcriptConfirmation` (kept byte-identical) |
| `transcriptConfirmation` | epoch-1 root key, two epoch-1 packets, the ordered envelope-ID list, `transcriptDigest`, the exact `info` string, the confirmation value and a confirmed signed receipt (§7.6) |
| `oneshotEnvelope` | a complete signed one-shot envelope and its plaintext |

**Seeds.** All seeds are synthetic and derived from public labels: `seed(name, N)` = the first `N` bytes of `SHA-256(UTF8("WLS-PQ-ENVELOPE-V1-KAT-SEED:" + name) ‖ u32be(0)) ‖ SHA-256(… ‖ u32be(1)) ‖ …`. They are never real keys and protect nothing.

**Randomness.** The public API draws AES-GCM IVs and the ML-DSA-65 hedged-signing `rnd` from `crypto.getRandomValues`. To make the vectors reproducible, the generator temporarily replaces that function with the stream `SHA-256(UTF8("WLS-PQ-ENVELOPE-V1-KAT-RNG") ‖ u32be(i))` and records each draw in `deterministicRng.draws`. Production code does not do this. In production these values are random, so the signatures and ciphertexts differ on every run, while the derived keys stay deterministic for given inputs.

**Two independent derivations.** The generator runs the live code and also recomputes every documented value straight from this specification with Node's own `hkdfSync` and AES-256-GCM, without the library's internal helpers. It aborts on any difference. It also checks that the consumed chain key, the old root keys and the consumed prekey secret are zeroed. The test re-runs the generator and requires byte-for-byte equality with the committed file.

```bash
node node_modules/tsx/dist/cli.mjs scripts/wls-pq-envelope-vectors.ts --check   # or --write
npx vitest run scripts/wls-pq-envelope-vectors.test.ts
```

## 9. Erasure (best-effort)

The code overwrites the following `Uint8Array` buffers with zeros (`buf.fill(0)`) when they are no longer needed. This is **best-effort erasure**. JavaScript engines and browsers may copy, move or retain memory (garbage collection, JIT, Web Crypto internals, hex strings, swap), so erasure cannot be guaranteed.

| Value | When it is wiped |
| --- | --- |
| H and V lane keys | after every seal and open |
| One-shot KEM shared secret | after sealing and after opening |
| Bootstrap shared secret | after the root and chain keys are derived |
| Single-use prekey secret | in place, when the responder accepts the session |
| Consumed chain key and message key | after each `+k` step (sender), after a successful open (receiver) |
| Skipped message keys and intermediate chain keys | after the receive window is walked |
| Rotation IKM and rotation shared secret | after each `−k` rotation |
| Old root key, old chain key, old local KEM secret | on epoch rotation (the session holds the array returned by `ml_kem768.keygen` itself, not a copy) |
| ML-KEM-768 key-generation seeds produced by the library | immediately after `ml_kem768.keygen` (identity, prekey, initiator ephemeral, next-epoch keys) |
| Long-term ML-KEM-768 secret key byte array | immediately after it is hex-encoded into the device identity |
| Unused `nextChainKey` | when `sealForwardPacket` fails after the chain step (session state is not advanced) |
| Unused next-epoch root key, chain key and KEM secret | when `createReturnReceipt` or `applyReturnReceipt` fails before committing the rotation |
| Single-use prekey secret, if prekey signing fails | before the error is returned |

Seeds passed in by the caller (`kemSeed`, `ephemeralKemSeed`, `nextLocalKemSeed`, `rotationKemSeed`) belong to the caller and are **not** wiped. The 32-byte encapsulation randomness that `ml_kem768.encapsulate` draws internally is not exposed to this code and is not wiped. Values held as hex **strings** (for example the long-term ML-DSA-65 and ML-KEM-768 secret keys in the device identity) cannot be wiped.

These erasure steps change no wire bytes; the known-answer vectors (§8) are unchanged. `scripts/wls-pq-envelope-erasure.test.ts` checks the rows added for §11 items 1 and 2 (library key arrays and seeds, failed seals, failed rotations, failed prekey signing, and shared secrets after an invalid seed) against the library's original arrays. The earlier rows are covered by `scripts/wls-pq-envelope.test.ts` and the vector generator (§8).

## 10. Threat model

### 10.1 What the coordinates and labels protect against

These are integrity and domain-separation properties. They hold because the coordinates and labels are fed into HKDF, AES-GCM AAD and ML-DSA-65 signatures, not because the coordinates are secret.

- **Cross-lane mixing.** The H and V lanes use different HKDF info labels, so they have different keys. Each lane's AAD also names the lane and its `pol`. A V ciphertext placed in the H slot, or the other way round, fails authentication. The H AAD commits to the exact V IV and ciphertext, so a V lane cannot be swapped under a valid H lane.
- **`+k`/`−k` reflection.** `dir` is in the lane salt, both AADs and the signature. Forward packets must be `H/+k`, and receipts must be `V/−k` with a different signing domain (`…-RECEIPT-V1` instead of `…-ENVELOPE-V1`). A forward packet cannot be reflected back as a receipt, and a receipt cannot be accepted as a forward packet.
- **Replay or reorder within a session.** `epoch` and `counter` are in the lane salt, every per-step HKDF label, the AAD, the V metadata and the signature. The receiver rejects counters below `recvCounter`, gaps over 64 and epochs other than the current one. A replayed or re-ordered ratchet frame is rejected. This applies to **ratchet mode only**: one-shot opening is stateless, so a replayed one-shot envelope decrypts again and the application must remove duplicates (for example by `envelopeId`).
- **Disagreement about an epoch's frames.** A `−k` receipt carries a signed HKDF confirmation over the ordered envelope IDs the receiver accepted (§7.6). If a frame was lost inside the skip window, reordered or added, the sender's own computation differs and it refuses the rotation instead of advancing while the two ends disagree. A man in the middle cannot forge the value without the epoch root key, and cannot strip it without breaking the ML-DSA-65 signature.
- **Splicing between sessions.** `sessionId` is the ratchet HKDF salt and is part of the lane salt, AAD, V metadata and signature. `fromAddress`, `toAddress`, `recipientKemKeyId` and `kemCiphertextHex` are in the AAD. Frames, lanes or receipts copied from another session, sender, recipient or KEM key fail to verify.

### 10.2 What they do not protect against

- **Anything that needs a secret.** `wdm`, `oam`, `pol`, `dir`, `sessionId`, `epoch` and `counter` are public and are sent in clear. They add no confidentiality and no key strength. Confidentiality and authenticity depend only on ML-KEM-768, ML-DSA-65, HKDF-SHA256 and AES-256-GCM.
- **A compromised device.** Malware or anyone with access to an unlocked device can read the plaintext, the keys in storage and the live session state.
- **Size and timing visible to servers.** Ciphertext length tracks plaintext length (no padding). Envelope headers, addresses, key IDs, counters, timestamps, frame sizes and timing are visible to relays, signalling servers and the network.
- **The operator controlling delivered code.** The web application is served by the operator. A compromised or malicious server can deliver altered JavaScript that leaks keys or plaintext. See §6 of the [encryption disclosure](encryption-disclosure-20261206.md).
- **Chain-key compromise.** **A leaked chain key exposes every later frame in that epoch until the next `−k` rotation.** Each later message key is computed from the chain key with public labels. Earlier frames stay protected because the chain only moves forward and consumed keys are erased (best-effort). A leaked **root key** together with a recorded rotation ciphertext does not reveal the next epoch, because the rotation also needs the ML-KEM-768 decapsulation key.
- **Older peers.** Receipts from software that predates §7.6 carry no confirmation. When accepted for compatibility they are explicitly marked **unconfirmed**: such an epoch's frames were not confirmed. One-shot receipts are always unconfirmed.
- **What the confirmation does not prove.** It shows that the receiver's record of envelope IDs matches the sender's. It does not prove that the receiver's application processed or stored the payloads, and it says nothing about frames after `ackedCounter`, which belong to no receipt until a later one.
- **Receipt confidentiality.** Receipts are signed, not encrypted. Their contents (acknowledged envelope, epoch, counter, next KEM public key, received time, transcript confirmation) are public to anyone who sees them. The confirmation is a keyed value; without the epoch root key an observer cannot test guesses about which envelope IDs it covers.
- **No independent audit.** This composition has not had an independent external cryptographic audit.

## 11. Places where comments or wider descriptions and the code differ

These were found while writing this specification. Items 1 and 2 only concerned memory erasure and were fixed under version 1 without changing any wire bytes (§9). On 10 December 2026 the founder decided to keep items 3, 4 and 7 unchanged in version 1 and defer any change to a future version 2 specification, because changing them would change accepted messages or wire bytes. Items 5 and 6 are wording differences and are recorded here only.

1. **Erasure of library-returned secrets — fixed in v1.** Earlier code zeroed only a **copy** of each KEM secret (`new Uint8Array(kem.secretKey)`) and left the original array returned by `ml_kem768.keygen` and the 64-byte seeds from `randomBytes` to the garbage collector. The code now keeps and wipes the library's own array and zeroes seeds it generated itself (§9). Caller-supplied seeds are not wiped.
2. **Failed seal — fixed in v1.** If `sealForwardPacket` fails after the chain step, `nextChainKey` is now wiped along with the message key. Session state is still not advanced. Failed epoch rotations likewise wipe their unused next-epoch keys (§9).
3. **V metadata check — deferred to v2 (founder decision).** On open, only `sessionId`, `epoch`, `counter` and the shape of `payloadSha256` are compared with the header. `prevChainLength`, `contentType`, `createdAt` and `memoTag` are authenticated by AES-GCM but not cross-checked against the outer `createdAt`. Version 1 keeps this behaviour.
4. **One-shot envelope `pol` — deferred to v2 (founder decision).** `sealPqEnvelope` accepts a caller-supplied envelope coordinate with `pol:"V"`. The lanes are still `V` and `H`; only the envelope coordinate field differs. Version 1 keeps this behaviour.
5. **Label naming.** `NEXUS-WLS-PQ-SEND-CHAIN-V1` also derives the responder's receive chain (§5). The name describes the initiator's role. Labels are frozen in version 1.
6. **Disclosure wording.** The disclosure describes the V lane as a "ratchet-header" lane. In version 1 the ratchet header fields (`sessionId`, `epoch`, `counter`, KEM ciphertext, ephemeral key) are sent **in clear** in the outer envelope. The V lane carries an encrypted copy of the position plus `prevChainLength` and the payload digest. The disclosure also says the ratchet allows "up to 64 skipped messages". In fact skipped keys are discarded, so skipped messages can never be decrypted later (§7.4).
7. **One-shot receipts — deferred to v2 (founder decision).** `createOneshotReturnReceipt` puts the recipient's long-term KEM public key in `responderNextKemPublicKey`. Without the sender's bundle it encapsulates `rotationKemCiphertextHex` to the recipient's own key. In that mode the rotation fields do not rotate anything. Version 1 keeps this behaviour.
