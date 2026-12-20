# Chapter 3 — Formal Language Specification

This chapter specifies the three formal layers of **WavelengthScript (WLS)** as implemented and verified in our Stage 1 conformance baseline:

1. **The Reversible Light-Coordinate Character Layer (`WLS-SRC-CHAR/1`)**
2. **The Channel Addressing Grammar (`wnsp://Ψ`)**
3. **The Executable Core Language (`WLS-CORE/1` and `WLS-CORE-LAUNCH/2`)**, including its lexical rules, EBNF grammar, value model, deterministic semantics, resource bounds, and VM/host effect boundary.

All rules below reflect the normative contracts verified in `shared/wls-source-characters.ts`, `docs/wls-source-characters.md`, `docs/wls-stage1-grammar.md`, `docs/wls-stage1-semantics.md`, and `docs/wls-core-execution.md`.

---

## 3.1 Reversible Light-Coordinate Character Layer (`WLS-SRC-CHAR/1`)

### 3.1.1 Bijective Coordinate Mapping (`ce-utf8-coordinate-v1`)

Let $S$ be a valid Unicode string containing no unpaired UTF-16 surrogates whose UTF-8 byte length satisfies $|B(S)| \le 65{,}536$. Each Unicode scalar value $c \in S$ encodes to a canonical sequence of $k \in \{1, 2, 3, 4\}$ UTF-8 bytes $(b_1, \dots, b_k)$ where $b_i \in \{0, \dots, 255\}$.

Each byte $b_i$ maps bijectively to a light-coordinate pair $(\text{wdm}_i, \text{oam}_i)$ and visible-spectrum wavelength $\lambda_i$ (in nanometres):

$$\text{wdm}_i = b_i \bmod 128 \in \{0, \dots, 127\}$$
$$\text{oam}_i = \lfloor b_i / 128 \rfloor \in \{0, 1\}$$
$$\lambda_i = 380 + 3.125 \times \text{wdm}_i \;\text{nm} \in [380.000,\; 776.875]\;\text{nm}$$

Because $b_i = 128 \cdot \text{oam}_i + \text{wdm}_i$, the inverse map recovers the exact UTF-8 byte sequence and therefore the exact original Unicode string $S$ with zero information loss. Printable ASCII characters ($b_i < 128$) have $\text{oam}_i = 0$ and occupy a single coordinate token; multi-byte Unicode scalars (including non-Latin and documented historical scripts) join their $k$ byte tokens with `.` and mark high-bit bytes ($\text{oam}_i = 1$) with `^`.

### 3.1.2 Canonical Line Format and Strict Validation

A `WLS-SRC-CHAR/1` map is emitted as comment-only WavelengthScript lines:

```text
// WLS-SRC-CHAR/1 base=ce-utf8-coordinate-v1 chars=4 bytes=6 lines=2
// nm = 380 + wdm × 3.125 · ^ = high-bit byte · . joins bytes of one character · comment-only, not executed
// L1 72 105
// L2 ^100.^56.^45
```

**Normative invariants:**
- **Strict parsing (fail closed):** Wrong profile identifier, altered legend, mismatched `chars`/`bytes`/`lines` counts, missing/extra/renumbered `// L<n>` lines, non-canonical or out-of-range coordinate tokens, tokens not decoding to exactly one Unicode scalar, unpaired surrogates, or invalid UTF-8 sequences are all rejected.
- **Separation from averaged labels:** Legacy averaged identifiers (`vm-printable-ascii-average-v1`) are non-injective (`ab`, `BA`, and `Ab` collide) and remain untouched for backward compatibility with legacy labels; `WLS-SRC-CHAR/1` provides the exact lossless representation.
- **Non-executable boundary:** `WLS-SRC-CHAR/1` maps are comment-only and never grant execution or signing authority.

---

## 3.2 Channel Addressing Grammar (`wnsp://Ψ`)

Logical communication endpoints share one deterministic URI grammar over a 51,200-channel coordinate space (`256 WDM × 50 OAM × 2 polarisations × 2 propagation directions`):

```ebnf
wnsp-uri   ::= "wnsp://" psi-coord [ "/" path-seg { "/" path-seg } ]
psi-coord  ::= "Ψ(" wdm "," oam "," pol ")"
wdm        ::= integer  (* 0 .. 255 *)
oam        ::= integer  (* 0 .. 49  *)
pol        ::= "H" | "V"
```

Channel coordinates identify logical routes and local VM registers (`observe` / `absorb` / `entangle`). Naming a channel in source code never confers live account privileges, wallet ownership, or network permission outside explicitly granted host capabilities.

---

## 3.3 Core Executable Language (`WLS-CORE/1` & `WLS-CORE-LAUNCH/2`)

### 3.3.1 Profile Selection and Lexical Rules

- **Profile headers:** Extended launch source requires the exact `WLS-CORE-LAUNCH/2` header at byte 0 followed by `LF` or `CRLF`. Ordinary core strips a matching whole-line `WLS-CORE/1` marker.
- **Identifiers:** Start with a Unicode Letter or `_`, followed by Unicode Letter, Number, or `_`. **No Unicode normalization** is performed (precomposed and decomposed sequences are distinct). The names `__proto__`, `constructor`, and `prototype` are **lexically forbidden** everywhere, including record member keys.
- **Numeric literals:** `digits ["." digits] | "." digits`, optional exponent `[eE]["+"|"-"]digits`, optional cosmetic suffix `nm` or `Hz`. Values must be finite IEEE-754 binary64 numbers; integer literals must be exact safe integers ($|n| \le 2^{53}-1$). Suffixes do not create physical unit types.
- **String literals:** Single- or double-quoted, no literal `LF`; escapes are `\\`, escaped quotes, `\n`, `\r`, `\t`, and `\uXXXX`.
- **Comments & boundaries:** `//`, `#`, `;`, and `∿` start line comments outside strings through the next `LF`. A semicolon is **never** a statement separator; `LF` (or `}` / `EOF`) terminates statements.

### 3.3.2 Formal EBNF Grammar

```ebnf
program      ::= { NL } { statement { NL } }
block        ::= { NL } "{" { NL } { statement { NL } } "}"

statement    ::= definition
               | assignment
               | condition
               | loop
               | output
               | return
               | expression

definition   ::= ("field" | "fn") name "(" parameters ")" [ "→" annotation ] block
parameters   ::= { NL } [ parameter { { NL } "," { NL } parameter } ] { NL }
parameter    ::= [ "channel" ] name [ ":" annotation ]
annotation   ::= name | "@" number

assignment   ::= "channel" name [ ":=" expression ]
               | "@" number [ "let" ] name [ ":=" expression ]
               | name ":=" expression

condition    ::= ("resonate" "when" | "?λ") expression block
               | ("resonate" "when" | "?λ") expression ":" { NL } { statement { NL } } "}"

loop         ::= "propagate" "over" expression block
output       ::= "emit" expression
return       ::= "collapse" expression

expression   ::= or
or           ::= and      { ("||" | "or")  and }
and          ::= equality { ("&&" | "and") equality }
equality     ::= ordering { ("==" | "!=")  ordering }
ordering     ::= additive { ("<" | "<=" | ">" | ">=") additive }
additive     ::= multiply { ("+" | "-")    multiply }
multiply     ::= unary    { ("*" | "/" | "%") unary }
unary        ::= ("+" | "-" | "!") unary | primary
primary      ::= ["@"] primary-base { "." name | "(" arguments ")" }
primary-base ::= number | string | "true" | "false" | "null" | name
               | "(" { NL } expression { NL } ")" | record
arguments    ::= { NL } [ argument { { NL } "," { NL } argument } ] { NL }
argument     ::= expression | name (":=" | "=") expression
record       ::= "{" { NL } [ member { separator member } [ separator ] ] "}"
member       ::= ["channel"] ["@" number] name [ (":=" | ":") expression ]
separator    ::= "," { NL } | NL { NL }
```

*(Note: The parser recognises Fock syntax `| expression ⟩`, which reviewed effect-free launch profiles reject prior to execution.)*

---

## 3.4 Deterministic Operational Semantics

### 3.4.1 Value Domain

Core runtime values are drawn from:

$$V ::= \text{null} \mid \text{bool} \mid \text{num}_{64} \mid \text{str} \mid \{ k_1 \mapsto v_1, \dots, k_m \mapsto v_m \}$$

(with bounded arrays admitted only as local-VM inputs).

- **Truthiness:** Only `null`, `false`, `0`, and `""` are falsy; all records and non-empty values are truthy.
- **Short-circuiting:** `&&`/`and` and `||`/`or` evaluate left-to-right, short-circuit, and return the deciding operand without boolean coercion.
- **Strict equality & arithmetic:** `==` and `!=` enforce strict type/reference equality (records compare by identity). Arithmetic requires finite numeric operands (booleans are never coerced to integers); string concatenation (`+`) requires both operands to be strings. `/` is binary64 division; `%` is truncating remainder; division by zero, `NaN`, `±Infinity`, or unsafe integer results fail closed.
- **Records:** Duplicate member keys fail on evaluation; member reads inspect own-data properties only; forbidden prototype keys cannot be constructed or accessed.

### 3.4.2 Scoping, Calls, and Control Flow

- **Definitions (`field` / `fn`):** Evaluating a definition registers the function in module scope without executing its body and logs a deterministic registration event. Parameter names must be unique (at most 64) and are local to the call frame with module-global fallback. Calls enforce exact arity and share the caller's execution budget. Implicit return is `null`; `collapse e` exits the active call frame (or terminates top-level execution).
- **Conditionals (`resonate when` / `?λ`) and iteration (`propagate over`):** `propagate over` requires a finite collection, binds `item` (and singular alias for plural collection names) for each element, and restores prior bindings upon exit.
- **Zero foreign-language boundary:** No external interpreter (such as Python) is embedded inside the WLS core runtime; any separate legacy entry subset (`WLS-PY/1`) remains isolated behind its own explicit profile route.

---

## 3.5 Normative Resource Bounds & Fail-Closed Guarantees

Every `WLS-CORE/1` execution enforces hard static and dynamic ceilings so termination and memory safety are guaranteed on commodity devices:

| Resource | Hard Limit | Failure Mode |
|---|---|---|
| Source program size | `64 KB` (`65,536` UTF-8 bytes) | Rejected before parse |
| Compiled instructions & shared execution budget | `2,048` operations / cycles | Halts with budget error |
| Function parameters per definition | `64` | Rejected at parse |
| Call stack depth | `32` frames | Halts with depth error |
| Parser nesting depth | `64` levels | Rejected at parse |
| Value / record nesting depth | `32` levels | Halts with depth error |
| Collections / local ledger / bindings | `256` entries | Halts with bound error |
| Record members per object | `128` keys | Halts with bound error |
| Rendered value text & total emitted output | `64 KB` each | Halts with output error |

---

## 3.6 Pure VM vs. Host-Effect Authority Separation

WavelengthScript treats **lexical validity, parsing, pure-capability admission, execution, and portable import** as five strictly separate gates:

1. Parsing or compiling a module **never** executes side effects and **never** automatically invokes defined fields.
2. Any call touching external services (storage, identity, messaging, governance, signing, or finance) requires an explicitly injected host capability. Disconnected or unknown capabilities halt execution immediately with the capability's name rather than succeeding silently.
3. Public source code, wavelength annotations (`nm`, `Hz`, `@`), and channel names (`Ψ(...)`) confer **zero** execution authority over live accounts, private files, or financial balances.
