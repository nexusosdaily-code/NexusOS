# WavelengthScript JavaScript computation and Map bridge — WLS-JS/1

This is a working, bounded source-to-WavelengthScript compiler and pure VM, not
a general JavaScript runtime. It runs on current electronic computers. Wavelength
coordinates are software instruction metadata, not a claim of photonic execution.

## Use it

Open **Spectral IDE → Import**, choose **JavaScript**, then select **Compile
subset → WLS** or **Run JavaScript subset**. The latter displays real printed
output. Bytecode can be loaded into the editor for inspection, but cannot be
deployed or executed by the financial contract VM.

Both authenticated conversion endpoints support the same operations:

```http
POST /api/ide/transpile
Content-Type: application/json
```

```json
{
  "source_language": "javascript",
  "source_code": "const result = 1 + 2; const values = new Map(); values.set(\"a\", \"x\"); console.log(result, values.get(\"a\"));",
  "execute": true
}
```

`POST /api/dev/transpile` provides the same conversion through existing API-key
authentication. Session authentication, API-key checks and rate limits are
unchanged. No new public execution endpoint is introduced.

The response identifies `execution_mode: "javascript_subset"`,
`execution_profile: "WLS-JS/1"` and `executable: true` **only for that engine**.
The actual `execution.output` is `["3 x"]`. `execution.native_operations`
records the actual `map.empty`, `map.set`, `map.has` and `map.get` calls;
`execution.cycles` includes their instruction work.

Without `execute: true`, the API only compiles and returns `execution: null`.
`manifest`, `spectral_address` and developer `vm_instructions` are null:
compilation grants no contract address, deployment instruction or financial
authority. Syntax, type, resource and runtime failures return HTTP 400 without a
successful/partial execution envelope. There is no silent fallback to previews
for rejected JavaScript.

## Supported source contract

- Flat statements separated by semicolons; a final semicolon is optional.
- `const` and `let` declarations with initializers, and assignment to existing
  mutable `let` variables. Duplicate declarations and reserved bindings fail.
- Safe integers; `+`, `-`, `*`, `/`, `%`, unary `+` and `-`. Every intermediate
  result must be a safe integer. Division must produce an integer and cannot
  divide by zero. No coercive arithmetic.
- Strings, single/double quotes and explicit common/hex/Unicode escapes.
  Concatenation requires two strings. Booleans, null and undefined.
- `===`, `!==`, unary `!`; relational comparisons between two strings or two
  integers. No mixed-type relational coercion.
- `console.log` of up to 16 scalar values, with JavaScript scalar formatting.
  Negative zero is preserved. Format-substitution strings with additional
  arguments are unsupported and rejected. Log Map scalar results rather than
  Map objects.
- `new Map()` and `.set(key, value)`, `.get(key)`, `.has(key)`, `.delete(key)`,
  `.size`, `.clear()`, including `.set()` chaining and variable aliases.
- Line and block comments, with strings tokenized before comment markers.

Not supported: general functions, loops, branches, modules/imports, arrays,
object literals, arbitrary properties, computed properties, template literals,
floats/non-decimal literals, coercive arithmetic, general constructors, arbitrary
function calls, increment/decrement or the wider JavaScript standard library. Unsupported syntax is
an error, not claimed semantic support.

## Native Map semantics

Map calls dispatch to the actual canonical local `.wls` dependencies via the
existing Map compiler/VM, not a replacement host Map implementation. The adapter
uses reference identities around immutable native snapshots so aliases and
chained `.set()` calls observe the same mutable JavaScript Map.

Keys and values must be strings. Non-string values are rejected, not converted.
Missing `.get()` returns undefined, while a stored empty string remains an empty
string. `.delete()` returns whether the key existed. `.clear()` preserves alias
identity and returns undefined. Separate Maps have separate identities.
Keys such as `__proto__` and `constructor` are data, never object properties.

Native limits remain 20 entries, 256 UTF-16 code units per key/value, 128 native
instructions, 1,024 cycles per native call, 32 native registers and 65,536 logical
native-memory bytes. Source conversion cannot raise these limits.

## Aggregate resource limits

- 20,000 source characters; 65,536 serialized-bytecode characters.
- 2,048 top-level instructions and 2,048 total execution cycles, including
  canonical dependency work. A native call receives only the remaining cycle
  budget, capped by its unchanged native limit.
- Expression depth 64, 8,192 source tokens, 64 variables, stack depth 256.
- Scalar strings up to 4,096 characters; output up to 65,536 characters.
- Live stack/variable logical memory up to 65,536 bytes, with aliased Map
  snapshots counted once. Output and each native invocation have separate
  bounds; this is not a claim about exact host heap usage.

A program composing many individually valid Map calls can exhaust the total
cycle budget before reaching an individual container bound. Limits are enforced
as errors; the compiler and runtime do not increase budgets to fit a workload.

## Safety and verification

Submitted code is tokenized into explicit `JS_*` stack/Map instructions with a
strict versioned compiler. Neither source nor bytecode is sent to `eval`,
`Function`, a subprocess, a host JavaScript runtime, filesystem, network,
database, wallet, installer or dynamic module resolver.

Generic server/browser contract compilers and Learn's preview compiler reject
both WLS-JS-marked source and header-stripped JS instructions. Historical
encoding previews remain non-executable. Profile markers do not establish
cryptographic authenticity or financial authority.

Verification compares fixed supported fixtures against isolated native Node
execution, including arithmetic precedence, output, aliases, empty/missing keys,
deletion, chaining, clearing and reserved-property keys. Untrusted source is
never executed by that comparison harness. Malformed bytecode, type failures,
escape attempts, resource bounds, actual API callback behaviour and IDE
interactions are also tested. These checks are not live-account, physical-phone
or independent security certification.
