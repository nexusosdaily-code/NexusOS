# Callable bounded binary hashing in WavelengthScript

## Local package

This retained `/1` contract is unchanged. The separate
[WLS-BINARY/2 runtime](wavelengthscript-binary.md) adds richer values and
asynchronous cancellation without redefining this package's limits or ABI.

`@wls/binary-hashing` version `0.1.0` is a local source dependency using the
explicit `WLS-BINARY/1` library execution profile. It is not an npm release.
It uses the established SHA-256 host adapter; it is **not** a WLS-written
cryptographic primitive or a claim of faster cryptography.

The following is actual executable WLS profile source:

```text
WLS-BINARY/1
SHA256 ["digest","input"]
RETURN ["digest"]
```

Pass `{ input: Uint8Array }` to `executeLibraryProgram(source, inputs)` from
`shared/wls-execution.ts`. `hashBinaryWavelength(bytes, signal?)` is the package
convenience entry point and compiles/interprets the same source. The returned
`value` is the lowercase 64-character SHA-256 hex digest; `trace` records the
executed instructions. The direct binary interpreter also reports `hashedBytes`.
Inputs are exact binary bytes, **not** implicitly encoded text, arrays, numbers,
Blob objects, shared buffers or source-language conversions.

### Locked consumers (repository-local source release)

The same `@wls/binary-hashing` **0.1.0** identity now has a distinct dependency
surface: program **`binary.sha256`**, with canonical source at
`shared/wls-binary-library/0.1.0/sha256.wls`. It is not part of any
`wls.collections` version. Retained collection source commitments are unchanged.
This delivers callable source execution, not an npm publication, machine-code
binary package, module download mechanism or new financial/privacy capability.

Use the existing `WLS-PACKAGE/1` and `WLS-LOCK/1` APIs (their historical
`Collection` names are retained for compatibility):

```ts
import {
  executeLockedCollectionPackageProgram,
  verifyCollectionPackageLock,
} from "./shared/wls-package-lock";

// Load exact owner-reviewed text, not JSON.parse/stringify-normalized manifest text.
// See scripts/fixtures/wls-binary-package.json and its .lock.json.
await verifyCollectionPackageLock(manifestText, lockText);
const result = await executeLockedCollectionPackageProgram(
  manifestText, lockText, "binary.sha256",
  { input: new Uint8Array([97, 98, 99]) },
);
// result.value = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
// result.trace = ["SHA256", "RETURN"]; result.hashedBytes = 3
```

Consumer manifest:

```json
{
  "profile": "WLS-PACKAGE/1",
  "name": "example.binary-consumer",
  "version": "0.1.0",
  "executionProfile": "WLS-BINARY/1",
  "dependencies": {"@wls/binary-hashing": "0.1.0"},
  "programs": ["binary.sha256"]
}
```

Create a lock explicitly with `createCollectionPackageLock(manifestText)` after
reviewing the source; retain the exact manifest text and resulting JSON lock.
Execution never silently creates or repairs locks. It captures source before
asynchronous integrity hashing and executes that verified snapshot. Whitespace
changes, changed source under the same version, different profiles, wrong
dependency identities/versions and undeclared programs fail closed.
Mixed collection/binary dependencies and `WLS-BINARY/2` are not supported by
this release. The retained JSON collection CLI/suite has no binary input
encoding: use the JavaScript/TypeScript API with real `Uint8Array` inputs,
not JSON arrays or string coercion. Package-check/lock/verify CLI operations
can inspect the manifest, but JSON package-run cannot supply binary bytes.

**Trust boundary:** locks commit to exact manifest and WLS source bytes only.
They do not pin or authenticate the TypeScript interpreter, the SHA-256 host
implementation, build tools or generated JavaScript bundles. A caller who
replaces both source and its lock can create another internally consistent
commitment; that is not author authentication. Review and distribute the host
implementation/dependencies separately through a trusted channel. No signing
or authenticated author-distribution system is added here.

### Offline source and standalone distributions

Run `npm run generate:wls-library` to generate separate collection and binary
source artifacts; `npm run check:wls-library` is read-only and fails on missing,
invalid or stale canonical source/artifacts. The generator imports only
compiler/catalogue modules and can rebuild when both generated artifacts and
all binary runtime/host modules are absent. It does not execute SHA-256.

For a source distribution, include these local runtime files under `shared/`:

```text
wnsp-model.ts
wls-library-compiler.ts
wls-binary-compiler.ts
wls-binary-v2-compiler.ts
wls-library-inputs.ts
wls-collection-vm.ts
wls-map-vm.ts
wls-binary-vm.ts
wls-binary-v2-vm.ts
wls-binary-hash-host.ts
wls-execution.ts
wls-library-catalogue.ts
wls-library.ts
wls-library-sources.generated.ts
wls-binary-library-catalogue.ts
wls-binary-library.ts
wls-binary-library-sources.generated.ts
wls-package.ts
wls-package-lock.ts
```

Also ship the reviewed manifest/lock, the exact locked `@noble/hashes` host
dependency (with its license notices), and an explicit TypeScript loader or
compiled build. Canonical `shared/wls-binary-library/` sources are needed for
rebuilding artifacts, not runtime source loading. Rebuilding also needs the
retained `shared/wls-library/` canonical sources, both generator scripts,
compiler/catalogue modules and their local imports. Do not infer host versions
from the WLS source lock.

Alternatively bundle the API entry using a trusted build of esbuild with
`bundle: true`, `platform: "browser"`, `target: "es2022"`, and `format: "esm"`
or `"cjs"`; keep all host dependencies bundled rather than marked external.
ESM and CommonJS standalone distributions require neither repository paths,
canonical assets, `node_modules`, a package registry nor network access at
runtime. The host environment must supply `crypto.subtle` and standard typed
arrays/TextEncoder/TextDecoder. A bundle is host JavaScript, not a native WLS
cryptographic implementation or a binary package release.

`server/wls-binary-package-distribution.test.ts` copies the complete runtime
graph and installed host dependency into a relocated tree, runs a real locked
consumer from an unrelated working directory, builds both formats, removes the
entire copied source/assets/dependency tree and executes each bundle again.
Network entry points are blocked and counted, with a rejection sensitivity
control. Results are compared with independent Node SHA-256 and negative locks.
This is offline Node portability evidence; it is not a native-browser locked
consumer test or a host-authenticity guarantee.

## Instructions

| Instruction | Operands | Meaning |
|---|---|---|
| `BYTES_LEN` | `["destination","bytes"]` | Byte length as an integer |
| `BYTES_SLICE` | `["destination","bytes",start,end]` | Owned copy of `[start,end)` |
| `SHA256` | `["destination","bytes"]` | Established SHA-256 |
| `RETURN` | `["register"]` | Return bytes, integer or digest |

Slicing rejects negative, reversed or out-of-range indices; it never silently
clamps them. Registers must be initialised before use. There are no branches,
loops, user callbacks, file access, network access, wallet APIs or arbitrary host
function calls. Programs are compiled from source, not externally supplied
bytecode. Both the compiler-only and runtime library dispatchers recognise the
explicit new header; old collection, map, Python and general application VM
profiles do not acquire these instructions.

## Bounds and ownership

- Source: 8,192 characters; at most 128 instructions, ending with `RETURN`.
- At most 32 registers, including input registers.
- Aggregate logical register memory: 1 MiB. Byte values cost their byte length;
  strings cost two bytes per character and integers cost eight bytes.
- Aggregate bytes processed by SHA-256 per run: 4 MiB, across all hash calls.
- Hash updates: at most 64 KiB each.
- The interpreter snapshots input bytes and never changes caller buffers.
- Slices reserve their temporary byte allocation before copying, even when
  replacing a register. Returned byte values are independently copied.
- Owned byte registers are cleared on exit and when replaced. This is not a
  guarantee of physical RAM erasure, JavaScript garbage-collector behaviour,
  operator-inaccessible secrecy or participant encryption.

The memory limit is **aggregate**, not a promise that a 1 MiB input plus an
additional digest register fits. The convenience program needs space for both:
maximum input is 1 MiB minus 128 bytes. A custom program can overwrite its input
register with the digest to hash an entire 1 MiB snapshot. Host bookkeeping,
SHA-256 state and the returned independent byte copy are outside the logical
register budget, but remain bounded by these fixed limits.

Cancellation rejects an already-aborted signal and checks it between instructions
and hash chunks. This interpreter is synchronous: ordinary browser events cannot
interrupt a running call on the same thread. It does not promise asynchronous
mid-call cancellation or UI responsiveness. The separately audited worker
adapter remains the mechanism for asynchronous file-hashing jobs; this new
profile does not enable live P2P prehashing or change the P2P checksum protocol.

## Audit

`server/wls-binary-hashing.test.ts` checks real source compilation and execution,
independent Node SHA-256 vectors, offset views, empty/padding/chunk boundaries,
binary slicing and ownership, invalid operands/source, getter rejection, shared
memory rejection, memory/register/instruction/work limits, cancellation and
retained-profile isolation.

The native-browser audit now executes this exact WLS source through the shared
library dispatcher in Chromium, Firefox and WebKit, comparing results against
independent Node SHA-256. This is desktop engine evidence, not physical iPhone,
Safari, Samsung or network-throughput verification.

```sh
node_modules/.bin/node --import tsx scripts/audit-hash-browser.ts
npm run check:types
npm run build
```

Release-build and browser-run outcomes must be reported from their completed
results, not inferred from the existence of these commands. No public registry,
website disclosure, GitHub push, wallet operation or privacy activation is part
of this local dependency integration.

### Completed verification — 3 November 2026

- Focused dependency/hash/transfer/lock regression: 97 tests passed.
- `npm run check:types`: passed.
- Native Chromium, Firefox and WebKit: each passed actual WLS source execution,
  independent SHA-256 comparisons and the existing 19-worker-job audit with no
  workers remaining before context closure.
- `npm run build`: passed, including 283 passing test files and 11,902 passing
  tests. Four existing conditional test files / 51 tests were skipped by the
  release-build environment; these are not counted as passes. No tests were
  removed or newly disabled.
- Isolated generator and relocated-source distribution fixtures now carry the
  new compiler-only transitive dependency. Their assertions were preserved.
- Client/server builds, entry/vendor bundle budgets, Wave Vault navigation,
  critical preloads and startup-safety artifact checks all passed.
- Generated dependency-guide consistency passed, and its static rendering was
  visually checked without starting application/payment workers.

This is local verification, not a security certification, a complete Python
test run, physical-phone verification or proof of production behaviour.
