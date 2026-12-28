# Q51 and damaged memory bits: finding and hardened storage design (2026-12-29, Perth)

**Where these results came from: a test machine**, not the live website. Exploratory results, not a written proof.

## Finding
Error correction protects the 51-bit Q51 number, but it is stored as a 64-bit binary64 wavelength. Higher stored bits do not match Q51 bits one to one (bands are 3.125 nm wide, so changes carry). One damaged stored bit could give a **wrong answer that is accepted**. "Single-bit error correction" in our earlier papers applies to a bit of the 51-bit number, not any bit in memory. The published bijection is unaffected.

Sample of 300 words per level, every damage position:

| Design | 1 bit: wrong accepted | 2 bits: wrong accepted |
|---|---|---|
| Today, standard (r=1) | 6.53% | 41.81% |
| Today, strong (r=2) | 1.29% | 2.73% |
| Store 51-bit number + one lane copy, standard | 0 | 41.04% |
| Store 51-bit number + one lane copy, strong | 0 | 0.12% |
| Hardened (below) | 0 | 0 |

## Hardened design (not built into the product)
In one 64-bit integer: bits 0-50 the Q51 word; 51-54 and 55-58 two copies of the lane; 59 parity of the 47 codeword bits; 60-63 zero. Read: refuse if a lane copy or a zero bit differs; decode; refuse unless (parity of stored codeword XOR stored parity) equals the number of corrected bits modulo 2.

Re-check with a different random seed and 1,500 words per level (including all-zero and all-one payloads), all 64 single and 2,016 double positions: 0 wrong accepted; outcome did not depend on the data. The same script gave the same results against this repository's copy of the two Q51 modules.

**Limit: three damaged bits.** All 41,664 patterns on 60 words: standard level 31% wrong accepted, strong level 0.006%.

## Live website
P2P file sharing's negotiated recovery uses this decoder. It also checks the whole file's SHA-256 before handing it over, so from reading the code a wrong decode should end in a refused transfer, not a wrong file. Damage was not injected into a live or end-to-end transfer.

Script: `2026-12-29-q51-damaged-bits-check.ts` (run from the repository root with tsx).
