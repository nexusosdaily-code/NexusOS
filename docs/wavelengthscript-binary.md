# Bounded binary WavelengthScript runtime

`WLS-BINARY/2` is an opt-in, repository-local **library execution profile**.
Actual WLS source compiles and executes byte operations and calls established
SHA-256 through the existing TypeScript host adapter and `@noble/hashes`.
This is not a new hash algorithm, a WLS-written implementation of SHA-256,
a registry package, a general JavaScript replacement, or a financial contract
capability. It adds no network, filesystem, DOM, storage or wallet instructions.

## Run an actual WLS program

The complete source in `examples/wls-binary/hash-slice.wls` is:

```text
WLS-BINARY/2
// Exact bytes: no implicit text, JSON or Unicode encoding.
BYTES_HEX ["payload","00616263ff"]
CONST ["start",1]
CONST ["end",4]
BYTES_SLICE ["message","payload","start","end"]
SHA256 ["digest","message"]
RETURN ["digest"]
```

The result is the SHA-256 of the three bytes `61 62 63`:
`ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`.

Use the supported compiler/runtime entry from Node or a browser bundle:

```ts
import {
  compileLibraryProgram, executeLibraryProgram, executeLibraryProgramAsync,
} from "./shared/wls-execution";

const source = `WLS-BINARY/2
SHA256 ["digest","input"]
RETURN ["digest"]`;
const code = compileLibraryProgram(source); // frozen diagnostic instructions
const result = executeLibraryProgram(source, {
  input: new Uint8Array([0x00, 0x80, 0xff]),
});
// result.value is a lowercase 64-character hexadecimal digest.
// result.trace records executed instruction names and source line numbers.

const controller = new AbortController();
const pending = executeLibraryProgramAsync(source, {
  input: new Uint8Array(1024 * 1024),
}, { signal: controller.signal });
controller.abort();
try { await pending; } catch (error) { /* cancellation; no partial result */ }
```

Compilation never executes cryptography. Execution always compiles the supplied
source itself; it does not accept caller-provided bytecode or callbacks.
The compiler-only entry is `shared/wls-binary-v2-compiler.ts`, also dispatched
by `shared/wls-library-compiler.ts`, with no hash/runtime dependency.

The existing offline source CLI also compiles/runs the literal example:

```sh
printf '{}\n' > generated-artifacts/binary-inputs.json
node_modules/.bin/node --import tsx scripts/wls-collections-cli.ts \
  run examples/wls-binary/hash-slice.wls generated-artifacts/binary-inputs.json --trace
```

Create `generated-artifacts/` first if needed. JSON byte arrays are deliberately
not converted to binary. Use literals in source or typed bytes via the runtime.

## Exact value and instruction contract

Inputs are a plain or null-prototype record of at most 32 named registers.
Only safe integer numbers and non-shared, non-detached `Uint8Array` values are
accepted; bytes are copied at entry, before the first asynchronous yield.
Subview offset/length are preserved using intrinsic metadata rather than
caller-shadowed properties. No text, float, boolean, ArrayBuffer, DataView,
Uint16Array, array, accessor-property or implicit encoding coercion is accepted.
The host's input record/values are trusted JS objects, not a sandbox against
arbitrary JavaScript proxies or executable callbacks supplied by the embedder.

Registers hold integers, owned bytes, or a digest string produced by SHA-256.
Binary RETURN values are copied; input mutation and returned views cannot alter
live VM registers. Digests cannot be silently reinterpreted as binary.

| Instruction | Arguments | Meaning |
| --- | --- | --- |
| `CONST` | destination, integer literal | Safe integer, no arithmetic/coercion |
| `BYTES_HEX` | destination, hex literal | Even number of ASCII hex digits; upper/lowercase accepted; empty valid; no prefix/whitespace |
| `BYTES_LEN` | destination, bytes register | Exact byte count |
| `BYTES_SLICE` | destination, bytes, start register, end register | Owned copy of `[start,end)`; requires `0 <= start <= end <= length`; no negative indexing/clamping |
| `SHA256` | destination, bytes register | Established SHA-256 of exactly those bytes; lowercase hex string |
| `RETURN` | register | Sole final instruction, owned result and trace |

There are no imports, branches, loops, external capabilities, user-defined
functions, generic EXEC instructions, or alternate algorithms in this profile.
Comments occupy their own `//` lines. All operand lists are strict JSON.
Unknown versions/instructions, malformed registers and wrong types fail closed.

## Resource and cancellation contract

Frozen limits apply to every run, with no caller option to raise them:

- 8,192 UTF-16 source code units, 128 instructions, 32 registers.
- 1 MiB maximum binary value; 2 MiB aggregate logical live-register memory.
- Integers cost 8 logical bytes; digest strings cost 128 logical bytes.
- At most 4 MiB cumulative SHA-256 input across all instructions in a run.
- Each synchronous host hash update receives at most 64 KiB.

Aggregate memory is **not total process heap**: it excludes input memory still
owned by the caller, compiled source/trace, runtime/hash internals and bounded
temporary copies. Replacement/slicing/RETURN can temporarily require an
additional copy of up to 1 MiB. No input chunk list or whole-file Blob is retained.
An embedder must separately bound concurrently admitted jobs; per-run limits do
not impose an application-wide concurrency or heap limit.

Synchronous execution has finite work and checks a pre-aborted signal through
`executeBinary` in `shared/wls-binary-v2-vm.ts`, but it cannot observe a browser
event while blocking the event loop. Use `executeLibraryProgramAsync` for actual
in-flight cancellation: it yields a normal event-loop task between instructions
and hash chunks, and checks AbortSignal before work resumes and before RETURN.
This is cooperative cancellation, not a real-time deadline or worker sandbox.
Hash state is destroyed on success, abort and host error; no partial digest
is returned. Errors reject/throw; there is no silent fallback to another VM.

## Compatibility and security boundary

Existing WLS-COLLECTION/1, WLS-MAP/1, WLS-PY/1 and WLS-JS/1 value contracts,
canonical package sources, release identities and source locks are unchanged.
The incoming `WLS-BINARY/1` runtime and `@wls/binary-hashing` local package
are also retained unchanged: literal integer slice endpoints, byte-only inputs,
1 MiB aggregate memory, synchronous execution and string instruction traces.
The `/2` profile deliberately differs: integer input registers, hex literals,
register-based slices, 2 MiB aggregate memory, source-line traces and an async
runner. Neither profile implicitly accepts the other's grammar. This separation
preserves existing package behavior rather than replacing source under a
retained execution-profile identity.
Collection manifests still reject the binary profile: there is no claimed
`wls.collections` binary dependency release or automatic package installation.
Wrong-profile contract/preview compilers explicitly reject binary headers
(including unknown versions) and header-stripped binary operations.

Source consumers need the complete local compiler dependency graph, including
both binary compilers. Consumers importing the combined runtime additionally
need the binary VM, host adapter and existing `@noble/hashes` dependency.
The compiler-only path remains free of that cryptographic dependency.
Neither source locks nor byte snapshots establish author authentication.
Hashing is not encryption, a private-content disclosure policy or a new
live-transfer verification protocol.

## Separately scoped streaming execution: `WLS-BINARY-STREAM/1`

This standalone, local-only profile hashes **synthetic inputs larger than 1 MiB**
without representing the whole input as a VM value. It does not increase either
owned-value profile's limits, replace `@wls/binary-hashing`, or change any
package manifest, release identity, lock or compiler distribution dependency.
Use its dedicated compiler/runtime modules; the retained combined library
dispatchers deliberately do **not** accept this profile.

Actual source (`examples/wls-binary/hash-stream.wls`):

```text
WLS-BINARY-STREAM/1
SHA256_STREAM ["digest","input"]
RETURN ["digest"]
```

`compileStreamingBinary` in `shared/wls-binary-stream-compiler.ts` is
compiler-only (no crypto dependency). `createStreamingBinaryExecution` in
`shared/wls-binary-stream-vm.ts` compiles the supplied source itself and
interprets it; callers cannot inject compiled instructions. SHA-256 remains
the established TypeScript/`@noble/hashes` host implementation, not WLS-written
cryptography.

```ts
import { createStreamingBinaryExecution } from "./shared/wls-binary-stream-vm";

const source = `WLS-BINARY-STREAM/1
SHA256_STREAM ["digest","input"]
RETURN ["digest"]`;
const size = 8 * 1024 * 1024 + 17;
const controller = new AbortController();
const job = createStreamingBinaryExecution(source, { input: size }, {
  signal: controller.signal,
});
try {
  for (let offset = 0; offset < size; offset += 65536) {
    const chunk = new Uint8Array(Math.min(65536, size - offset));
    for (let i = 0; i < chunk.length; i++) chunk[i] = (offset + i) % 251;
    await job.write("input", chunk); // Backpressure: await before next write.
  }
  job.end("input"); // Explicit EOF, including for a zero-byte input.
  const result = job.finish(); // Digest + source-line trace + exact byte accounting.
} finally {
  job.cancel(); // Idempotent disposal; does nothing after successful completion.
}
```

### Grammar, declared counts and work

- Only `SHA256_STREAM [digestRegister,inputName]` and a sole final
  `RETURN [digestRegister]` are accepted. Operands are strict JSON register names,
  matching the retained ASCII naming rules. Blank lines and whole-line `//`
  comments are accepted. No loops, branches, imports, generic calls, byte
  literals, slices, file handles, producers or I/O instructions exist here.
- Digest destinations and input names must be globally distinct. Each input is
  consumed exactly once, in source order; each digest destination is assigned
  once. RETURN must name a produced digest. Intermediate digests remain private
  until every source stream has ended and finish succeeds.
- Admission requires a plain/null-prototype data-property record with **exactly**
  the declared input names, no extras/symbols/getters. Each value is an exact
  safe integer byte count in `[0,268435456]`; no text/float/encoding coercion.
  Counts are snapshotted before consumption. The **sum** of all declarations
  must be at most 256 MiB, checked before creating any hash or owned chunk.
- Frozen per-job limits: 8,192 source UTF-16 units, 128 instructions, 32
  input/digest pairs, 65,536 bytes per chunk, 8,192 admitted nonempty chunks
  across **all** streams, and 268,435,456 cumulative declared/hash-input bytes.
  The chunk budget also bounds task scheduling overhead from tiny writes.
  Counts/limits cannot be increased by caller options.
- `write(name,bytes)` accepts only non-detached, non-shared Uint8Array values;
  intrinsic metadata preserves subview offset/length and ignores shadowed
  accessors. Empty chunks, overlarge chunks, excess bytes, a wrong stream,
  writes after EOF, or overlapping operations fail terminally. Zero-byte
  streams require no writes. `end(name)` rejects unless received bytes exactly
  equal the declaration. A full count is not itself EOF: explicit end is required.
  `finish()` rejects until every input has ended; there is no partial result.

### Ownership, cancellation and terminal cleanup

The VM owns at most **one 64 KiB byte snapshot**, taken synchronously when write
is called, before its first await. Mutation/detachment of caller bytes after
admission cannot change it. The borrowed view and input argument are released
before yielding, so a small view into a large caller buffer does not keep that
backing buffer in the pending VM write. Chunks are fed to the incremental host
hash and zeroed/released before write acknowledgement. No chunk queue, Blob,
whole-file copy, concatenation or prehash is retained. Hash-internal fixed-size
state/block buffers are additional to this owned-byte bound.

The bound is logical VM ownership, **not a claim about process heap or immediate
garbage collection**. It excludes caller buffers, source/compiled instructions,
small bounded digest/trace metadata (at most 32 digests/33 executed instructions),
JS runtime/crypto internals, transient allocation/GC behavior and other jobs.
`job.status` exposes state, cumulative bytes/chunks, current/peak owned bytes
and active-hash presence as diagnostics, not a process-memory measurement.

Each admitted write yields an ordinary event-loop timer task before hashing.
An AbortSignal abort clears the pending snapshot, destroys the active hash,
removes its listener and discards private digests immediately; the pending
write then rejects when resumed, without hashing the discarded chunk. Abort
also cleans idle sessions waiting for caller input. A pre-aborted session
starts failed and accepts no work. An already synchronous 64 KiB host update
cannot be preempted: cancellation is cooperative, not a real-time deadline.

Compilation/declaration errors throw before a session exists. Every operational
error (including overlap, early finish, under/overflow, host update/finalization
failure), explicit `cancel(reason)`, and AbortSignal failure is terminal: no
retry/reset/resume on that session, no result publication, and owned/hash/digest
state is cleared. Later calls reject with the stored failure. Successful finish
also destroys remaining state and removes the listener; later work rejects.
Explicit cancel is idempotent; a separate newly admitted session can recover.
Zeroing owned memory is best effort, not secure erasure of all runtime copies.

### Caller admission responsibility and unchanged boundaries

The trusted embedder must bound concurrent sessions, aggregate input/work,
producer memory, wait time and abandoned sessions; enforce deadlines using
AbortSignal or cancel; await every write; and dispose jobs it stops feeding.
An idle job has no implicit timeout. This interface accepts no asynchronous
producer callback that might hang or deliver a late whole-file result.
Executable JS supplied by the embedder (including proxies) is not sandboxed.
Per-job accounting is not global admission control, a worker isolation boundary,
source authentication, encryption or an authenticated checksum protocol.

No wallet, live transfer, storage, networking, privacy protocol, worker, public
page or production integration is added or modified. This synthetic contract
does not authorise attaching real private files, live funds or existing
single-pass transfers to an extra prehash.

## Verification

```sh
WNSP_PUBLISH_BUILD=1 DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/forbidden \
  node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server \
  server/wls-binary.test.ts server/browser-vm-security.test.ts \
  server/wls-package-lock.test.ts server/wls-library-distribution.test.ts \
  scripts/generate-wls-library.test.ts --maxWorkers=1

node_modules/.bin/node --import tsx scripts/test-browser-wls-binary.ts

# Standalone streaming source, independent Node/OpenSSL digests, terminal cleanup:
WNSP_PUBLISH_BUILD=1 DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/forbidden \
  node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server \
  server/wls-binary-stream.test.ts --maxWorkers=1
node_modules/.bin/node --import tsx scripts/test-browser-wls-binary.ts --stream

# Opt-in slow lane: actually consume 256 MiB (4096 acknowledged 64 KiB chunks).
# Neither default unit tests nor the ordinary browser command enables this.
WNSP_BINARY_STREAM_MAX_TEST=1 WNSP_PUBLISH_BUILD=1 \
  DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/forbidden \
  node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server \
  server/wls-binary-stream.test.ts --maxWorkers=1
node_modules/.bin/node --import tsx scripts/test-browser-wls-binary.ts --stream --max-stream
```

Unit checks include independent published empty/abc/multi-block/million-a
vectors and Node SHA-256 comparisons across padding and chunk boundaries.
The native fixture executes a bundled ordinary page script in Chromium,
Firefox and WebKit with CSP forbidding connections and workers. No application
shell or real services run. Every requested engine is mandatory; unavailable
engines fail rather than skip. The report under ignored
`generated-artifacts/wls-binary/browser.json` starts RUNNING and becomes PASS
only after all selected engines pass independently checked digests, malformed
input, limits, cancellation/recovery and request-isolation assertions.

These are synthetic Linux desktop checks, not physical iOS/Safari, performance,
production, or complete security evidence.

The streaming runner writes its own fail-closed report to
`generated-artifacts/wls-binary-stream/browser.json`. Every requested native
engine must pass actual source execution for 13 padding/chunk/size vectors,
including 1 MiB + 1, 2 MiB + 17 and 8 MiB + 65, with bounded producer chunks
and independently incrementally calculated Node/OpenSSL SHA-256 results.
Published empty/abc vectors, snapshot mutation, byte accounting, owned-chunk
release after acknowledgement, cancellation while a write is pending,
pre-cancellation, overlapping writes, malformed/oversized/detached inputs,
short-input cleanup and fresh-session recovery also execute as an ordinary
bundled page task. CSP forbids connections and workers; unexpected requests,
page errors and missing engines fail the run. Unit checks additionally cover
the published million-a vector, cumulative byte and chunk boundaries, multi-input
source order, host failures and actual zeroing of the chunk passed to the host.
This is bounded-ownership/behavioral evidence, not a browser heap benchmark.

The opt-in maximum-size run adds an actual 256 MiB synthetic stream to the
existing vectors in every requested native engine (Chromium/Firefox/WebKit by
default). The producer generates only one bounded chunk at a time, mutates it
after snapshot admission, and awaits acknowledgement before producing the next.
Each acknowledgement must release the VM's owned snapshot, account for exactly
the next bytes and chunk, and never exceed 64 KiB peak logical snapshot ownership.
Final declared/hashed counts must both be 268435456, with 4096 chunks, no owned
snapshot and no active hash. Node/OpenSSL independently computes SHA-256
incrementally with 64 KiB buffers; neither side constructs a whole-input value
or retains a chunk history. These ownership counters do not measure total browser
heap, garbage-collector behavior, producer backing buffers or hash-internal state.
The slow unit case has its own 120-second deadline; native maximum-size cases
have a 180-second deadline per engine. Missing engines, incomplete vectors,
wrong digests/accounting, page faults and unexpected requests fail the run.
Its separate ignored report is
`generated-artifacts/wls-binary-stream-max/browser.json`; it cannot overwrite the
ordinary streaming report. No real files, application services, storage, wallet
data or application startup are used; loopback HTTP serves only the fixture.
