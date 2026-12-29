# Q51 lane hardening trial across all six lanes (2026-12-29, Perth)

**Test machine**, not the live website. No encryption, signatures or secret keys. **A trial script: nothing in the product changed.** Run in the workspace and again, with a different seed, on a fresh copy of this repository with the same verdicts.

## Design
Data symbols, then 2 whole-item check symbols (SHA-256 of lane, length and data), then 4 Reed-Solomon parity symbols; every symbol XORed with a public per-lane, per-position pattern.

## Results: lanes 0-5, every other lane as source, 1,000 trials per cell, identical on every lane
| Case | Result |
|---|---|
| Genuine | all original |
| One stray piece, 1-2 relabelled pieces, one damaged piece | all repaired to the original |
| Other lane's item as is, or wholly relabelled; 3+ relabelled pieces; last piece cut off | all refused |
| 1-5 pieces from another item on the same lane | original or refused (roughly 40/60), never altered |
| **Forger who follows the public method** | **all accepted** |

## Limits
Six extra symbols per item (large share of short items). Short items only were tried (7 to 27 data symbols). Stopping a deliberate forger needs a secret key (a signature or keyed seal; encryption is not required). Live messaging, calls, receipts and Wave Vault do not use lanes yet.

Script: `2026-12-29-q51-all-lanes-hardening-trial.ts` (run from the repository root with tsx).
