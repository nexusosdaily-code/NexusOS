# Photonic Ledger history export — PHOTONIC-LEDGER-HISTORY/1

Specification version 1, 2 December 2026. Stage 4 step 1 of the WLS source-trust
roadmap (scoped; see `docs/wls-stage3-migrations.md`).

This format lets anyone check a whole Photonic Ledger demonstration history
offline, instead of one block at a time. It is written by the NexusOS Photonic
Ledger page (`client/src/lib/photonic-ledger-history.ts`) and checked by a
separate checker in WLS Verifier (`artifacts/wls-verifier/src/history-check.ts`),
which has its own canonical encoding and pinned genesis and imports no NexusOS
code.

Demonstration blocks only: no money, wallet, account, sign-in or server record
is involved. The file is built on the visitor's device and goes only where they
save it.

## Encoding

All files are canonical JSON: object keys sorted by UTF-16 code unit order, no
whitespace, as produced by `JSON.stringify` over the key-sorted value. A file
whose bytes differ from its canonical re-encoding is refused, so duplicate keys,
reordered keys or alternate spellings cannot carry a second meaning. Hashes are
lowercase hex SHA-256 over the UTF-8 bytes of a canonical encoding.

## Record domain

`domain` is `nexusos.photonic-ledger.demonstration/1`. It names which ledger the
history belongs to and is included in the genesis bytes, every commitment, every
block hash and every checkpoint. The checker accepts only this domain.

## Genesis

`genesis.bytes` is exactly:

```
{"domain":"nexusos.photonic-ledger.demonstration/1","number":0,"payload":"NEXUSOS_WNSP_GENESIS_CORE","previousHash":"OPTICAL_VACUUM_NULL","timestamp":0,"version":1}
```

`genesis.sha256` is its fingerprint,
`8e2457063ed3a6dac0d76d64e6562f691b609a877290b8fe9bddc98359c899d5`. The checker
pins both; any other genesis is refused. The genesis is the same on every device,
so different devices (or the same device after **Clear ledger**) produce
different histories that share it.

## Blocks

`blocks` holds at most 500 blocks after genesis, in order. Each block is version 1:

| Field | Meaning |
| --- | --- |
| `version` | `1`. Any other value is refused. |
| `number` | 1, 2, 3 … with no gaps; position *n* holds block *n*. |
| `previousHash` | `hash` of the previous block (block 1: the genesis fingerprint). |
| `payload` | The text the visitor committed (1–4,096 characters, not only spaces). |
| `timestamp` | The device-clock time saved with the block (whole milliseconds ≥ 1). |
| `commitment` | SHA-256 of canonical `["PHOTONIC-LEDGER-ENTRY/1", domain, payload, timestamp]`. |
| `hash` | SHA-256 of canonical `{commitment, domain, number, previousHash, version}`. |

Only the saved payload and time are committed. Values the page derives from them
(Ψ label, band, anchor, coherence, the 32-bit display fingerprint and transaction
ID) are not part of the history and are not checked here.

## Head

`head` is `{number, hash}` of the last block (or `{0, genesis fingerprint}` for
an empty ledger). It is the exporter's statement that the file is complete to
that block. A file that ends earlier than its head is refused as truncated. If
someone removes blocks from the end *and* rewrites the head, only a checkpoint
obtained separately can reveal it.

## Checkpoint envelope — PHOTONIC-LEDGER-CHECKPOINT/1

```
{"format":"PHOTONIC-LEDGER-CHECKPOINT/1","publicKey":"<P-256 SPKI hex>","signature":"<128 hex>",
 "statement":{"domain":…,"genesisHash":…,"hash":…,"issuedAt":"<ISO time>","keyId":…,"number":…}}
```

- `keyId` is SHA-256 of the UTF-8 text of `publicKey` (hex).
- `signature` is ECDSA P-256 / SHA-256 (raw r‖s) over canonical
  `["PHOTONIC-LEDGER-CHECKPOINT/1", statement]`.
- `issuedAt` comes from the device clock and is not proven.
- The key is **disposable**: the ledger page creates a new key for each export,
  never stores or exports the private key, and the key identifies no person,
  device or authority. The verifier does not trust it for anything; it only
  checks that the statement is unchanged since signing.

A history file may embed one checkpoint (`checkpoint`, otherwise `null`). The
page also saves the same checkpoint as a separate `.wlscheckpoint` file so it can
be given to someone through another route. The checker accepts one separately
supplied checkpoint. For each checkpoint it requires the same domain and
genesis, a block at the checkpoint number, and an equal block hash there. A
different hash is reported as a fork; a history that ends before the checkpoint
is reported as truncated or behind.

## Size

A history file is at most 16 MiB (UTF-8). This covers the largest history the
ledger can export: 500 blocks of 4,096 characters, where JSON may write each
character as up to 6 bytes (for example `\u0000`), about 12.5 MB in total. A
checkpoint file is at most 8 KiB.

## What the checker does

In order, it reports the first failure: size and canonical encoding; format,
domain and exact field sets; the pinned genesis bytes and fingerprint; for each
block its version, consecutive number, previous-block link, commitment and hash;
the declared head; then each checkpoint's key fingerprint, signature and match.
It can also compare two histories that each pass: identical, one extends the
other, diverged at block *n*, or unrelated.

## What a pass means — and does not

A pass means the supplied bytes form one unbroken, unchanged chain from the
pinned genesis to the stated head, and agree with any checkpoint supplied.

It does **not** prove who may write this history; finality or consensus; the
real time; acceptance by any network or device; or Bitcoin settlement. Two
different histories that share the genesis can both pass; neither is
automatically authoritative, and the checker never chooses between them. Fork
choice, checkpoint witnesses, quorum and finality are undecided and need founder
approval plus independent and governance reviews.

## Versioning

New meanings require a new format or block version. Readers must refuse
versions they do not know rather than reinterpret them. Existing files never
gain new guarantees.

## Evidence

- Disposable adversarial vectors: `tests/fixtures/photonic-ledger-history-vectors.json`
  (generated by `scripts/generate-photonic-ledger-history-vectors.ts`).
- Node.js tests: `scripts/photonic-ledger-history.test.ts`; page wording and local
  saving: `client/src/components/photonic-ledger-history-export.test.tsx`.
- Native Chromium, Firefox and WebKit: `npm run test:browser-photonic-ledger-history`.
