# `WLS_SELF_CUSTODIAL_TX/2` — payment intents with a version 2 encrypted memo

Status: implemented in `shared/wls-self-custodial-tx.ts`, the Device Signer panel, the
community relay (`scripts/wls-community-relay/relay.mjs`) and the wls-verifier relay proof
check source. Known-answer vectors: `docs/wls-self-custodial-tx-v2-vectors.json`
(generator `scripts/wls-self-custodial-tx-v2-vectors.ts --check`).

## 1. Why a new intent version

A `WLS_SELF_CUSTODIAL_TX/1` intent may carry an optional `pqEnvelope`. Version 1 verifiers
and relays check that attachment field by field as a `WLS_PQ_ENVELOPE/1` envelope (hex
fields, ML-KEM-768). A `WLS_PQ_ENVELOPE/2` memo (base64url fields, X-Wing; see
`docs/wls-pq-envelope-v2-spec.md`) inside a `/1` intent would be rejected by every deployed
checker, and silently changing what `/1` accepts would make two verifiers disagree about the
same bytes. Version 2 memos therefore travel in a new intent version.

## 2. Rules

| Intent schema | Signing label | `pqEnvelope` |
| --- | --- | --- |
| `WLS_SELF_CUSTODIAL_TX/1` | `NEXUS-WLS-SELF-CUSTODIAL-TX-V1` | absent, or `WLS_PQ_ENVELOPE/1` |
| `WLS_SELF_CUSTODIAL_TX/2` | `NEXUS-WLS-SELF-CUSTODIAL-TX-V2` | **required**, `WLS_PQ_ENVELOPE/2` |

- Version 1 intents are unchanged byte for byte: same fields, same signing label, same txId.
  Every existing `/1` intent and relay block still verifies.
- A `/2` intent has exactly the `/1` field set (`pqEnvelope` is mandatory). Only `schema`,
  the signing label and the memo format differ.
- A `/2` intent without a memo, a `/2` intent with a v1 memo, and a `/1` intent with a v2
  memo are all rejected.
- Signers choose the version from the memo: a v2 memo gives `/2`; no memo or a v1 memo
  gives `/1`. The Device Signer panel seals a v2 memo when the recipient's public bundle is
  `WLS_PQ_DEVICE_BUNDLE/2`, otherwise a v1 memo, and shows which version was used.
- Relay blocks stay `WLS_RELAY_BLOCK/1`; a block may contain `/1` and `/2` intents.
  `pqEnvelopeCount` counts both memo versions.

## 3. Checking the attached version 2 memo (outer only)

Relays and verifiers never decrypt. For a `/2` intent they check the memo without any
secret key:

1. Field set, `schema = "WLS_PQ_ENVELOPE/2"`, `signingScheme = "ML-DSA-65/FIPS-204"`,
   `kemScheme = "X-Wing/draft-connolly-cfrg-xwing-kem-09"`, `aeadScheme = "AES-256-GCM"`,
   `kdfScheme = "HKDF-SHA256"`.
2. Every binary field is canonical unpadded base64url of the exact length: sender key 1952
   bytes, signature 3309 bytes, X-Wing ciphertext 1120 bytes, optional ephemeral X-Wing key
   1216 bytes, lane IV 12 bytes, lane ciphertext at least 16 bytes.
3. Coordinate `pol = "H"`, `dir = "+k"`; the lane coordinates share `wdm`, `oam`, `dir`;
   one-shot memos use epoch 0, counter 0 and no ephemeral key.
4. Binding: memo `fromAddress` = intent `fromAddress`; the memo sender key, decoded to
   lowercase hex, equals the intent `publicKey`; memo `toAddress` = intent `toAddress`;
   intent `payloadHash` = memo `envelopeId`.
5. `envelopeId = SHA-256(canonical(["NEXUS-WLS-PQ-ENVELOPE-V2", memo without envelopeId and signature]))`,
   and the ML-DSA-65 signature verifies over the same UTF-8 bytes.

## 4. Intent ID and signature

```
unsigned = intent without txId and signature
signing  = canonical([label for unsigned.schema, unsigned])      (sorted keys, no whitespace)
txId     = lowercase hex SHA-256(UTF-8(signing))
signature = ML-DSA-65 over UTF-8(signing) with the device key
```

The separate `/2` label means a `/2` signature can never be replayed as a `/1` intent.

## 5. Compatibility

- Older relays and verifiers reject `/2` with "Unsupported schema" rather than accepting a
  memo they cannot check. Senders who need an older relay or verifier to accept an intent
  should send to a version 1 key (the panel then uses `/1`).
- Recipients open a v2 memo with the version 2 key derived from their device key
  (`docs/wls-pq-envelope-v2-spec.md` §12.1). Nothing stored is rewritten.
- The intent checker does not import the envelope library (which imports the intent module);
  the v2 memo checks in §3 are restated independently in the intent module and again in the
  relay.

## 6. Vectors

`docs/wls-self-custodial-tx-v2-vectors.json` holds one `/2` intent with a one-shot v2 memo
and, for comparison, one unchanged `/1` intent with a v1 memo, both from synthetic seeds and
a recorded deterministic RNG. The generator re-derives the txId and signing bytes
independently and checks the memo binding; the test suite checks that the library and the
independent relay accept both and reject relabelled schemas, swapped memo versions, missing
memos and tampering. Verify the vectors at `2026-12-11T00:30:00.000Z` (they expire one hour
after creation).

## 7. Limits

An intent still expresses intent only; it does not move funds on wnsp.io. The memo is
hidden from relays, but the addresses, amount and timing in the intent are public, as for
`/1`.
