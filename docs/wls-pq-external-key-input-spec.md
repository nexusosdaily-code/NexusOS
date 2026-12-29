# External Key Input for the PQ Envelope — Specification (inactive)

**Status:** Specification only. **Inactive.** No code, hardware, key source or vendor integration for this exists today. Nothing in NexusOS reads, produces or depends on an external key input. No envelope byte, key, label or behaviour changes because of this document.
**Not a claim:** This document is not a performance claim, a security claim or a statement about what any photonic, optical or quantum hardware can do. It describes one interface that a future source *could* use, and how the envelope must behave if that source is wrong, weak, missing or hostile.
**Authorship:** The interface, labels, failure rules and security reasoning below were drafted by the assistant (Replit Agent) as a design proposal for the project. They have not been independently reviewed. The project's direction to keep hardware on hold and to reserve one safe insertion point is the reason the document exists; the cryptographic choices are the assistant's and are open to correction.
**Builds on:**
- [`WLS_PQ_ENVELOPE/1` specification](wls-pq-envelope-v1-spec.md) — the built version. Row numbers ("row 4", "row 8") below refer to its §5 table.
- `WLS_PQ_ENVELOPE/2` (planned, not yet written or built) — the X-Wing hybrid version. Its specification is separate work, and that work explicitly excludes external input. Where this document says "KEM secret", it means the ML-KEM-768 shared secret in version 1 and the X-Wing shared secret in version 2.

---

## 1. Purpose and the one rule

A future external key source — for example a quantum key distribution link or another optical key-delivery link — might deliver the same secret bytes to both ends of a conversation. This document reserves **one** place where such bytes may enter the envelope's key schedule.

**The one rule:** the external input is only ever **mixed in** as one extra, labelled input to HKDF, next to the KEM secret. It never replaces the ML-KEM-768 or X-Wing secret, never shortens or skips a KEM step, and never removes any existing HKDF call. If the external bytes are weak, false, attacker-chosen or missing, the keys are still at least as strong as today's keys, provided the stated HKDF assumption (§4.3) holds.

## 2. Versioning — where this may and may not appear

- **Version 1 never carries it.** The v1 wire format and known-answer vectors are frozen. Every v1 envelope, receipt, Wave Vault file, share and P2P note is, and stays, "external input absent". This extension must not be added to v1 bytes.
- **Version 2 (planned) does not carry it either.** The X-Wing version is specified without it.
- **A later version only.** Activating this extension requires a new, separately versioned specification (provisionally a version 3, or a separately named and negotiated version 2 profile), new known-answer vectors, an independent review and explicit founder approval. Until then the names reserved below must not be used for anything else.

## 3. The input

### 3.1 Value

| Item | Definition |
| --- | --- |
| Value `E` | exactly **32 bytes** (`EXTERNAL_INPUT_BYTES = 32`). No other length is accepted: no truncation, no padding, no hashing of a longer value down to 32 bytes. |
| Use | each value is used for **at most one** mixing event (one bootstrap, one one-shot envelope or one `−k` rotation). |

### 3.2 Reserved names

These names are reserved now so that later work has one fixed place to start. They do not collide with any existing `NEXUS-WLS-PQ-*` label.

| Name | Value | Use |
| --- | --- | --- |
| Record schema | `WLS_PQ_EXTERNAL_INPUT/1` | the source's signed record (§3.3) |
| Record signing domain | `NEXUS-WLS-PQ-EXTERNAL-INPUT-V1` | ML-DSA-65 signature over the record |
| Value commitment label | `NEXUS-WLS-PQ-EXTERNAL-COMMIT-V1` | binds the record to `E` (§3.3) |
| **Mixing label (HKDF info)** | `NEXUS-WLS-PQ-EXTERNAL-MIX-V1` | the single HKDF call that mixes `E` in (§4) |
| **Reserved coordinate** | `Ψ(255,49,V,+k)` — `{"dir":"+k","oam":49,"pol":"V","wdm":255}` | names the external-input slot in the mixing salt and in the record |

The reserved coordinate is **public structure**, like every other coordinate in the envelope (v1 spec §2 and §10.2). It is a label for domain separation. It does not refer to a physical optical channel, carries no secret and adds no strength. A future version that activates this extension must refuse to use `Ψ(255,49,V,+k)` as an ordinary envelope or lane coordinate.

### 3.3 Source identity and the signed record

Each source has its own ML-DSA-65 (FIPS 204) signing identity, with a `wls1…` address derived exactly as for device identities (v1 spec §4). Both endpoints must **pin** the source's public key through a channel they already trust. A key delivered alongside the record, or by the NexusOS server, is not a pin.

For every value, the source gives each endpoint the value `E` and this record:

| Field | Type | Meaning |
| --- | --- | --- |
| `schema` | string | `"WLS_PQ_EXTERNAL_INPUT/1"` |
| `signingScheme` | string | the ML-DSA-65 scheme string used by device identities |
| `sourceId` | string | the source's `wls1…` address |
| `sourcePublicKey` | hex | the source's ML-DSA-65 public key |
| `inputId` | hex, 32 characters | a 16-byte identifier chosen by the source; **not** derived from `E` |
| `coordinate` | object | must equal the reserved coordinate |
| `valueBytes` | integer | must be `32` |
| `valueCommitment` | hex, 64 characters | `hex(SHA-256(UTF8("NEXUS-WLS-PQ-EXTERNAL-COMMIT-V1") ‖ E))` |
| `entropyClaimBits` | integer `0 … 256` | the source's own statement of how much entropy `E` holds — **recorded, never trusted** (§5) |
| `producedAt` | string | canonical ISO-8601 UTC timestamp |
| `signature` | hex | ML-DSA-65 over `UTF8(canonical(["NEXUS-WLS-PQ-EXTERNAL-INPUT-V1", unsigned]))`, where `unsigned` is the record without `signature` (canonical encoding as in v1 spec §3) |

Unknown fields make the record malformed. The record and `E` travel from the source to each endpoint over the source's own delivery path. **They are never placed inside an envelope**, because the commitment would let anyone holding it test guesses of a weak `E`.

## 4. Position in the key schedule

### 4.1 Mixing step

When an envelope operation uses an accepted external value, the KEM secret `S` is first replaced *by a value derived from both `S` and `E`*:

```
mixSalt = UTF8(canonical([
  "NEXUS-WLS-PQ-EXTERNAL-MIX-V1",
  envelopeSchema,          // the activating version's schema string
  sessionId,
  epoch,                   // the epoch the derived keys belong to
  {"dir":"+k","oam":49,"pol":"V","wdm":255},
  sourceId,
  inputId
]))

S* = HKDF(ikm = S ‖ E, salt = mixSalt, info = "NEXUS-WLS-PQ-EXTERNAL-MIX-V1", L = 32)
```

`S` and `E` are both exactly 32 bytes, so `S ‖ E` is unambiguous. `S` is always present in the input. `S*` is then used wherever `S` is used today; every existing HKDF call and label stays as it is. `S ‖ E` and `S` are wiped after `S*` is derived (best-effort, as in v1 spec §9).

### 4.2 The exact insertion points

| Operation | Today (v1 spec) | With an accepted external value |
| --- | --- | --- |
| Ratchet bootstrap, epoch 0 | rows 4 and 5 use `S = ` bootstrap KEM secret as IKM | rows 4 and 5 use `S*` as IKM |
| `−k` rotation to `nextEpoch` | rows 8 and 9 use IKM `oldRootKey ‖ S`, `S = ` rotation KEM secret | rows 8 and 9 use IKM `oldRootKey ‖ S*` |
| One-shot envelope | §6.0: frame key `= S` | frame key `= S*` |

In version 2 the same three positions apply to the X-Wing shared secret. `E` is never fed into the X-Wing combiner itself; that combiner stays exactly as standardised.

Nothing else changes: lane keys, `+k` chain steps, message keys, AAD, signatures and the 64-frame window are untouched. The value is mixed at most once per epoch (bootstrap or rotation) or once per one-shot envelope.

Who mixes: the party that creates the KEM secret decides. The initiator decides at bootstrap; the responder decides when it creates a `−k` receipt; the sender decides for a one-shot envelope.

### 4.3 Why a bad input cannot lower security

- **Absent input** means no mixing step at all: the schedule is byte-for-byte today's schedule.
- **Present input** keeps `S` inside the HKDF input. If `S` is secret, `S*` is as unpredictable as `S` under the usual assumption that HKDF-SHA256 (HMAC-SHA256) behaves as a good extractor and pseudorandom function on a concatenated input in which at least one part is secret. Established hybrid key schedules rely on the same assumption. This is an assumption, not a proof, and this composition has not been reviewed.
- **Attacker-chosen `E`** — including all zeros, a repeated value or a value chosen after seeing public data — does not remove `S`. The attacker would still need `S`.
- **What mixing can add:** only if `E` really is secret and shared by both ends could it help against a future break of the KEM. That benefit is **not claimed**, because nothing in the envelope can check it (§5).

### 4.4 Recording the outcome

A version that activates this extension adds one field, `externalInput`, to the envelope (and to `−k` receipts), covered by the ML-DSA-65 signature and by both lanes' AAD:

```
{"status":"absent"}
{"status":"mixed","sourceId":"wls1…","inputId":"<32 hex>"}
```

Because the field is signed and authenticated, an attacker cannot change `mixed` to `absent` or the reverse without the frame failing to open. The local reason for an `absent` outcome (§6) is written to the sealer's local log only; it is not put on the wire.

## 5. Trust boundary

**What the ML-DSA-65 signature establishes:** that the holder of the pinned source key produced this record, with this `inputId`, this commitment and this entropy claim, and that `E` matches the commitment.

**What it does not establish:**

- **Quality.** A signature proves **who supplied the bytes, not their quality**. A pinned, honest-looking source can still deliver predictable, reused or leaked bytes.
- **Secrecy.** It does not show that nobody else holds `E` (for example the source operator, its supplier or someone on its delivery path).
- **The entropy claim.** `entropyClaimBits` is the source's own statement. **A receiver cannot verify a sender's entropy claim**, and the sender cannot verify the source's. The value is recorded for audit and for the low-claim rule in §6, and is never used to raise any security estimate.
- **Hardware behaviour.** It says nothing about how the value was produced or whether any physical process behaved as described.

The external input is therefore treated as **untrusted, optional extra material**. The confidentiality and authenticity of the envelope continue to rest only on ML-KEM-768 (or X-Wing), ML-DSA-65, HKDF-SHA256 and AES-256-GCM.

## 6. Failure modes

Every check is made **once, when the sealing party starts the operation** (bootstrap, one-shot seal or receipt creation). In every failure case below the operation **proceeds without the input**, records `{"status":"absent"}`, and writes the reason to the local log. It **never blocks delivery, never waits and never silently retries**.

| Case | Condition | Result |
| --- | --- | --- |
| **Missing** | no value is configured or held for this peer and source | absent; reason `missing` |
| **Late** | the value is not already held when the operation starts (there is no waiting period) | absent; reason `late` |
| **Malformed** | `E` is not exactly 32 bytes; the record has unknown or missing fields, a wrong schema, a wrong coordinate, `valueBytes ≠ 32`, a bad encoding or a non-canonical timestamp; or `E` does not match `valueCommitment` | absent; reason `malformed` |
| **Low claimed entropy** | `entropyClaimBits < 256` | absent; reason `low-claimed-entropy`. A claim of 256 is still not trusted (§5); it only passes this filter. |
| **Repeated value** | this `inputId` or this `valueCommitment` has been used before by this device for any session | absent; reason `repeated`. The value is not used again. |
| **Signature failure** | the signature does not verify, or the source key is not pinned by this device | absent; reason `signature-failure` |

The log entry records the reason, `sourceId` (if readable), `inputId` (if readable), the recorded `entropyClaimBits` (if readable) and the time. It never records `E`.

### 6.1 Receiving side

- `{"status":"absent"}` — the receiver derives keys with today's schedule. Nothing to check.
- `{"status":"mixed", …}` — the receiver looks up its own record for `sourceId` and `inputId`, applies the same malformed, signature, commitment and repeat checks, mixes `E` as in §4.1 and opens the frame. If the receiver does not hold a valid matching value, the frame **cannot** be opened, because its keys depend on `E`. This is reported visibly as "external key input unavailable". It is not retried silently and the receiver does not guess an unmixed key.

To keep that from blocking delivery, a sealing party **may only mark a value `mixed` after both ends have confirmed holding the same `inputId`**. How that confirmation happens is a separate, unwritten design. Until it exists, the only safe behaviour is `absent`. This is an open question for any future activation, not a solved problem.

## 7. Threat-model entry (future, inactive)

Recorded in [`threat_model.md`](../threat_model.md) as a future, inactive item:

- **Inactive.** No external source, code path or configuration exists.
- **Hostile or broken source.** Bounded by §4.3: at worst the keys equal today's keys. A source can force `absent` by withholding values; that is a denial of the optional extra, not a loss of baseline security.
- **Downgrade.** `externalInput` is signed and in the AAD; stripping or adding it fails the frame.
- **Exposure through records.** The value commitment allows offline guessing of a weak `E`; records therefore stay off the wire and out of logs.
- **Receiver availability.** A `mixed` frame needs the receiver to hold `E`; the both-ends confirmation step (§6.1) is undefined, so activation is blocked until it is designed and reviewed.
- **No capability claim.** The presence of this specification says nothing about any hardware, vendor or link.

## 8. Wording checks applied

- Hardware wording: no photonic, optical or quantum capability is described as built, tested or demonstrated. Example sources are named only as hypothetical future suppliers of bytes.
- Research attribution: the assistant-drafted design is labelled as such and as unreviewed; it is not presented as the founder's cryptographic work or as validated research.
- Documentation only: no verifier release, envelope change or vector change accompanies this document.
