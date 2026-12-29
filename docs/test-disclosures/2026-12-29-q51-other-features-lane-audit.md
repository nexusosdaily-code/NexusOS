# Q51 lane orthogonality: the other features, without encryption (2026-12-29, Perth)

**Test machine**, not the live website. No encryption or signatures. Run in the workspace and again, with a different seed, on a fresh copy of this repository (41c934c).

## Scope
These results are about the **shared library's lane decoders**. From reading the code, the live messaging, call, livestream, receipt and Wave Vault features do not import them; a demonstration hub and the WavelengthScript VM do.

## Text lanes (messaging 1, file 2, calls 3, vault 4, receipts 5), every source/target pair, about 1,000 trials per cell
| Case | Result on every text lane |
|---|---|
| Genuine | original |
| Another lane's frame as it is | all refused |
| One stray piece from another lane | all refused (no repair) |
| Whole frame with its lane label rewritten | **all accepted** |
| One piece with its label rewritten, inside a genuine frame | **all accepted, content altered** |

Key check (lane 0, 1,250 trials): as is and stray piece all refused; relabelled frame or piece accepted, giving a different fingerprint. Wave Vault resume: checkpoints from lanes 0, 1, 2, 3, 5 refused.

## Compared with file-sharing recovery
Not the same quality. Its parity repaired or refused a few relabelled pieces; text frames have no parity and accept them.

## Hardening trial for the file-sharing recovery step (not built into the product)
A public per-lane, per-position pattern over every symbol: relabelled foreign stripes went from 1,800 accepted to 1,800 refused; repair of stray pieces unchanged. A sender who copies the public pattern is still accepted (1,800 of 1,800); stopping that needs a secret key (a signature or keyed seal; encryption is not required). Not tried on text frames.

Scripts: `...-other-features-lane-audit.ts` and `...-lane-bound-trial.ts` (run from the repository root with tsx).
