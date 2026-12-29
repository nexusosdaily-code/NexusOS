# Lane stress test, 29 December 2026

**These results are from a test machine (the development workspace), not the live website.** Made-up data only.

The project's lane functions were called directly by six processes running side by side for 260 seconds each. The script is beside this file (`2026-12-29-lane-stress-test-harness.ts.txt`). The first run had no failures; a 30-second trial before it also had none.

| Test | Count | Result |
|---|---|---|
| Short lane check: correct items | 1,064,000 | all accepted |
| Offered to a wrong lane | 15,960,000 | all refused |
| Content changed / kind changed | 1,064,000 each | all refused |
| **Label removed** | 1,064,000 | **all accepted** (by design, for older senders) |
| File stripes, clean round trip (113 MB) | 39,339 | all identical |
| Damage within the repair limit | 21,280 | all repaired |
| Damage beyond the limit / too many missing | 21,280 each | all refused |
| Chunk number, file/control type or lane label rewritten | 21,280 each | all refused |
| Another lane's data relabelled as the file lane | 21,280 | all refused |
| One flipped bit | 21,280 | no wrong data returned |

No wrong data was returned in any case.

## Speed (single process, 4 MB, 16 KB pieces, 3 repair symbols, second pass)

| File lane | Encoded size | Encode | Decode |
|---|---|---|---|
| Without lane hardening | 1.613x | 6.6 MB/s | 7.0 MB/s |
| With lane hardening | 1.617x | **2.9 MB/s** | **2.9 MB/s** |

A short lane check took about 41 microseconds per 200-character message.

## Limits

- The processes shared no data, so this does not test mix-ups inside a busy server.
- The server, database, network and many real users were not tested.
- Phone and tablet speeds were not measured.
- The lane checks are not encryption or proof of who sent something: the method is public.
