# WNSP protocol → WLS dependency coverage audit

Date: 17 November 2026
**Historical pre-implementation audit:** Statements below describe the state
at audit time, not today's delivered runtime. The subsequent
[completed implementation and release evidence](wls-protocol-execution.md)
records WLS-PY/2, canonical hashing, explicit entry/arguments/clock inputs,
Chromium/Firefox/WebKit execution and the corrected production build.
The original findings below are retained as an audit baseline.

Scope: the existing `wnsp_protocol_v7.py`, the WLS library catalogue, and the
Python-to-WLS execution connection. This is a compatibility audit, not a
compiler implementation, security certification or physical-validation report.

## Finding

**Reuse the existing WLS libraries. Do not rebuild the dependency system.**

There are three different states:

1. **Existing implementation:** a useful operation already executes in WLS.
2. **Missing connection:** Python syntax/imports do not yet reach that operation.
3. **Genuine gap or incompatible contract:** the required operation, precision,
   data representation or capacity is not supplied by the retained library.

The current Python Transpiler stops before resolving imports. Its VM supports
its bounded instruction profile, `print`, and functions defined in that program;
it does not automatically dispatch imports into the dependency catalogue.
Some numerical wrappers already compose WLS-PY kernel source with a caller.
Those wrappers are evidence of reuse, not a general Python module loader.

The existing JavaScript Map bridge is a useful integration example: it marshals
values to canonical native WLS programs and charges their cycles against the
caller's remaining budget. Python needs its own semantics-preserving adapters.

## Source examined

- `wnsp_protocol_v7.py`: 1,040 lines, 49,296 UTF-8 bytes.
- SHA-256: `66840a290a2bc44adc13ae1d8948774684f81a566ff057ae82bf840264aba2a6`
- Static Python AST: seven classes, 31 function/method definitions.
- WASCII lookup: **202 entries**. The separate ordinal fallback creates
  **256 entries**.
- The project copy was examined; equality with the browser's edited paste has
  not been established.

## Dependency coverage

| Protocol requirement | Existing implementation | Coverage and required work |
|---|---|---|
| SHA-256 in `_generate_psq` and `WNSPProtocolStack.transmit` | `@wls/binary-hashing`, canonical `binary.sha256`, `WLS-BINARY/1` | **Reuse.** Verified standard digest. Python still needs UTF-8 encoding/error-policy, slicing, f-string and call adapters. The canonical API returns a hexadecimal string. |
| Dictionary lookup/update, histogram entries | `wls.collections` Map releases, `map.get`, `map.set`, related operations, `WLS-MAP/1` | **Partial reuse.** Retained Maps contain at most 20 string-key/string-value entries. They are not arbitrary Python dictionaries, numeric histograms or nested records. Missing-key, mutation and identity semantics must also be preserved. |
| `set(...)` for unique states | Native Map-backed string Sets | **Partial reuse.** Membership/algebra exist, but these are bounded string Sets, not Python Sets of floating-point values. Preserve numeric equality and cardinality explicitly. |
| String/list operations | `WLS-COLLECTION/1` catalogue | **Partial reuse.** Retained lists hold at most 20 strings of bounded length. They do not represent lists of frames, numeric arrays or arbitrary nested Python objects. |
| Integer sums/dot operations | `@wls/numeric-vectors`, `WLS-PY/1` kernels | **Reuse within the declared contract.** Maximum vector length 16, integer magnitude bounds; not arbitrary-size floating-point statistics. |
| Decimal arithmetic | `@wls/fixed-point` and separately named `@wls/fixed-point-units` | **Not a drop-in physics/Python replacement.** Thousandths, bounded ranges and ties-away rounding differ from Python's floating-point values and `round`. Keep retained contracts unchanged. |
| Fractional/linear learning, feature scaling | Existing learning and scaling packages | **Already available, but not required for this protocol's encoder.** Their presence does not supply general Python/module compatibility. Do not add them merely because they exist. |
| Records, bounded loops, scalar arithmetic | Structured `WLS-CORE/1` compiler/runtime | **Partial building blocks.** These exist outside the Python profile; they do not automatically implement Python classes, import resolution or general numeric semantics. |
| `sqrt`, `log2`, `floor`, `ceil`, Python rounding | No matching general-purpose callable math dependency identified in the audited WLS catalogue/profile dispatch | **Genuine exposed-runtime gap.** Needed for spectral bandwidth, entropy, channel indexing and cycle estimates. Host-language math elsewhere in the project is not automatically a WLS dependency. |
| `ord`, Unicode iteration, `upper`, UTF-8 encoding, string formatting | Existing bounded strings and character-related project code | **Python bridge gap.** No automatic Python built-in/codec binding exists on this path. Preserve code points, formatting and encoding error policies; do not substitute UTF-16 code units. |
| `time.time()` | No clock capability in the audited pure dependency contracts | **Explicit capability/input design needed.** Timestamps affect frames and PSQ hashes. Do not silently replace them with zero or a fixed clock. |
| `wnsp_v7.constants`, `typing`, dataclasses, `Enum` | Constants already exist locally; no general Python import/dataclass/Enum bridge on this path | **Linking/lowering work.** Reuse the constants and define a bounded supported module surface. Dataclass construction, field order/defaults and `asdict` need real semantics. |

## Function-level mapping

| Source location | Reusable parts | Remaining blockers |
|---|---|---|
| `compute_wnsp_density`, line 238 | Arithmetic/control-flow and structured-record building blocks | Float/scientific notation, exponentiation and large intermediate integers, Python rounding, nested arrays/records, formatted strings. |
| `channel_density_at_wdm`, line 378 | Arithmetic and conditional building blocks | Numeric semantics, defaults/annotations, clamp/built-ins and record construction. |
| `compute_spectral_vector`, line 421 | Map/Set/string ideas and bounded iteration | 202-entry wavelength table, potentially 100 histogram bins, numeric/nested values, comprehensions/generators, Unicode, sorting/tie order, `sqrt`/`log2`/rounding. |
| `WnspFrame`, line 568; `_wascii_wavelength`, line 585 | Record and lookup building blocks | Dataclass/`asdict`, typed fields, tuple returns, numeric tables and Unicode fallback. |
| `_generate_psq`, line 598 | **Existing SHA-256** | Clock binding, UTF-8 conversion, exact Python formatting, digest-prefix slicing. |
| `_coherence`, line 608 | Sum/loop concepts | Frame-member access, float variance, square root, clamp and empty-input semantics. |
| `WNSPCharacterEncoder`, line 628 | String processing and arithmetic concepts | Python object/method lowering, Unicode `ord`/iteration, fractional division, numeric token records and token lists. |
| `LambdaEncodingScheme`, line 670; `WNSPSpectralEncoder`, line 677 | Existing record/arithmetic building blocks | Enum/defaults/static methods, typed constructors, keyword arguments, XOR checksum, rounding, frame arrays, range/enumerate/slicing and timestamps. |
| `WNSPProtocolStack`, line 848 | **Existing SHA-256** plus the encoder pieces above | Nested object calls/results, clock, UTF-8 replacement policy and `ceil`; connecting its wrapper does not resolve the underlying blockers. |
| Compatibility wrappers from line 946 | Reuse the same underlying physics/encoder work | Classes, wrapper defaults and field access remain. Avoid a second independent implementation. |

## Contracts that must not change silently

### Representation and size

An actual native Map lookup returned the string `"380"`, not numeric `380`.
The retained Map VM rejected both a numeric payload and a 21st entry.
Consequently, placing the 202-entry WASCII table or 256-entry ordinal table into
one existing Map is not presently supported.

A suitable table representation or explicit new release/profile may be needed.
Composition/chunking is also an option only if its observable semantics and
aggregate work remain within a declared budget. Do not silently enlarge old
releases, truncate tables or stringify nested Python objects and call them
equivalent dictionaries.

The numeric-vector wrapper rejected 17 elements, consistent with its declared
16-element contract. A 100-bin histogram cannot simply be passed to it.

### Precision and rounding

An executable control demonstrated a real difference:

- Python: `round(0.125 / 2, 3)` → `0.062`.
- Existing WLS fixed-point division: `"0.125" / "2"` → `"0.063"`.

Both match their own contracts. Replacing one with the other would change the
protocol. At 550 nm, reference energy is approximately `3.611719740270779e-19`
joules and mass approximately `4.018580171462243e-36` kg. Thousandths cannot
represent these values.

The structured VM already accepts finite fractional numbers, but its exact-safe
integer checks are another boundary: Python's `299792458 ** 2` is
`89875517873681764`, beyond JavaScript's exact-safe integer range. Existing float
support therefore does not establish compatibility with all protocol arithmetic.

### Hashing, text and time

Canonical WLS SHA-256 of UTF-8 `abc` returned:

`ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`

The primitive exists and must be reused. Complete hash parity also requires
identical input bytes: the protocol uses both default UTF-8 encoding and
`errors="replace"`, formats values into strings, and includes timestamps in PSQ
input. Retained hashing limits and caller cancellation/budget contracts remain
in force.

### Reference behaviour

An isolated execution of the original `compute_spectral_vector` function,
without importing or running the complete protocol module, confirmed:

- Empty input returns an empty vector.
- `A` produces one mapped character.
- A nonempty unmapped-only input (`U+10FFFF`) returns an empty vector, through
  the existing explicit guard. It does not divide by zero or automatically
  interpolate that character.

Future translation checks must preserve actual behaviour, not infer it solely
from prose descriptions.

## Recommended implementation order — not implemented by this audit

1. Specify this module's supported Python surface and numeric/Unicode contract.
   Distinguish compile-only, explicit execution, and clock inputs/capabilities.
2. Add profile-aware Python dependency bindings using canonical WLS sources,
   existing version/lock mechanisms where applicable, typed adapters and a
   shared caller budget. Do not weaken wrong-profile rejection.
3. Reuse SHA-256 and compatible collection operations first. Define the missing
   table/nested-data representation, float/math operations and required Python
   class/dataclass/Enum lowering; do not rebuild already working algorithms.
4. Compare translated functions with Python reference results, using controlled
   clocks, Unicode/encoding cases, rounding boundaries, unmapped inputs,
   lookup-table boundaries and resource-limit failures.
5. Verify the actual page workflow: Python input → WLS → validated bytecode →
   explicit VM execution. Loading definitions alone is not execution coverage.

## Verification and limits

This audit used source inspection, Python AST analysis, small executions of
canonical WLS dependencies, and an isolated original-function reference probe.
It did **not** establish full-module translation, run a whole-site regression
suite, alter source-language/runtime support, change application settings,
access wallets, transmit messages, publish the website or install packages.

The corrected probes used the hash API's actual hex-string output and included
the reference function's empty-vector guard; exploratory harness expectations
were not treated as application defects.

## Main evidence paths

- `shared/wavelength-python.ts`, `shared/wavelength-python-vm.ts`
- `shared/wls-library-catalogue.ts`, `shared/wls-package.ts`
- `shared/wls-library-compiler.ts`, `shared/wls-map-vm.ts`
- `shared/wls-execution.ts`, `shared/wavelength-javascript-vm.ts`
- `shared/wls-binary-library-catalogue.ts`, `shared/wls-binary-vm.ts`
- `shared/wls-numeric-vectors.ts`, `shared/wls-fixed-point.ts`
- `shared/wls-core-runtime.ts`
- `wnsp_protocol_v7.py`, `wnsp_v7/constants.py`
