# WLS build launch: larger source and private attachments

In the WavelengthScript Compiler, choose **Extended build example**, then
**Compile** and **Open in VM**. Review the exact compiled instructions in
**Launch build**. Optionally select private files, wait for their hashes,
approve the exact build, and launch it. Editing the source or changing the
file selection clears approval. The launch creates a private record under
**Explorer → My receipts**. Including a blinded commitment in a NexusOS block
is a separate action.

| Input | Limit |
| --- | --- |
| `WLS-CORE-LAUNCH/2` source, including its required first-line header | 128 KiB of UTF-8 |
| Existing `WLS-CORE/1` and `WLS-PY/1` launch source | 64 KiB of UTF-8 |
| Optional private attachments, separate from source | 1–4 non-empty files, at most 16 MiB combined |
| Staged and attached build files per account | 64 MiB and 16 files |

The extended profile adds a 16,384-token lexer limit and a 512 KiB cap on
the canonical compiled program. It retains the 2,048-instruction and
2,048-cycle VM ceilings and applies separate expression, value and output
bounds. It grants no host capabilities. A file never becomes a VM value.

The browser hashes files in 64 KiB slices. The server verifies incoming length
and SHA-256, then reads and checks the same immutable storage generation before
launch. A reservation is scoped to one account and one launch. Unclaimed
reservations expire after an hour; bytes attached to a successful build expire
after seven days, subject to the background cleanup schedule. Keep the original
files: the receipt retains only numerical size, SHA-256 and
**attached, not consumed** evidence, not a download. The public block has
a blinded commitment and no attachment metadata. Exact retry in the same form
recovers already-confirmed uploads and receipts without uploading again.

## Verification

Run the standalone source measurement with
`node --expose-gc --import tsx scripts/benchmark-wls-build-source.ts`.
The 131,072-byte fixture compiled into 482 instructions, ran in 965 cycles and
produced two bytes (`42`). In 35 measured runs on the development host,
the 95th percentile was 6.04 ms for compilation, 1.43 ms for the VM,
and 4.77 MiB of sampled incremental Node heap. These are synthetic
measurements, not browser memory peaks or performance guarantees.

The PostgreSQL integration uses disk-backed synthetic files and an isolated
private storage stand-in, not production credentials or storage. Set
`WLS_BUILD_BROWSER=all` to run the actual editors and receipt UI in Chromium,
Firefox and WebKit; engines may be selected individually. Set
`WLS_BUILD_BENCHMARK=1` to print the maximum-size transfer timing, largest
ingested chunk and receipt response size. On the local test host, ingest and
stored verification took 248 ms, the largest ingested chunk was 64 KiB,
and the receipt response was 491 bytes. The test exercises a file exactly
16 MiB, one byte over, substituted bytes, interrupted transfers, lost response
recovery, owner isolation, quota, cleanup and concurrent launch admission.
This is not evidence of proxy throughput or physical device behavior.

The schema change is additive. It does not copy any development data or alter
wallet, staking, WLS file requests, ordinary P2P or Wave Vault limits.
