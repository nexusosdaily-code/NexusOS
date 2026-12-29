# Q51 lane orthogonality in file sharing, without encryption (2026-12-29, Perth)

**Test machine**, not the live website. No encryption or signatures were used. Run in the workspace and again, with a different random seed, on a fresh copy of this repository (17a59fb) with the same results.

## Lost-data recovery step (the file-sharing path that reads Q51 lanes)
1,800 trials per row, foreign lanes 0, 1, 3, 4, 5, 15, parity 1, 2, 4, 8.

| Case | Result |
|---|---|
| Undamaged file stripe | 1,800 original |
| Whole stripe from another lane under a file header | 1,800 refused |
| Header names another lane | 1,800 refused |
| Some foreign symbols, no more than parity | 1,800 repaired to the original |
| Foreign symbols beyond parity | 1,800 refused |
| **Whole foreign stripe with its lane label rewritten to file** | **1,800 accepted** |
| Few relabelled symbols (up to half parity) | 1,350 repaired to the original |
| Many relabelled symbols | 1,800 refused |

## Verdict
Independence held against data **accidentally** arriving from another lane. It does **not** hold against **deliberate** relabelling: the lane is a label that anyone can rewrite. Without a secret key, no unkeyed check can stop someone who recomputes it; that job belongs to encryption and signatures, which this test left out on purpose. The whole-file SHA-256 check was also outside this test.

## Scope found by reading the code
- File pieces carry a lane only when both sides negotiate adaptive recovery; otherwise they carry none.
- The session handshake, checkpoint and acknowledgement lane checks refused other lanes in tests (lanes 0, 1, 3, 4, 5), but the app does not switch these options on. The acknowledgement latch in the transfer code acknowledges its own record, not the other side's reply.

Script: `2026-12-29-q51-file-sharing-lane-audit.ts` (run from the repository root with tsx).
