# Structured WLS execution: WLS-CORE/1

The language page and standalone browser VM now use the same structured compiler
for `field`, `fn`, `agent`, `channel`, `resonate when`, `propagate over`, records,
and field calls. This is executable instruction IR, not the old logging-only
`EXEC` preview. Legacy spectral instructions keep their existing execution path.
WLS-PY/1 has a separate, explicit route to the existing bounded Python engine.
Other named WLS execution profiles retain their existing profile boundaries.

## Python Transpiler → Compiler → VM

The language page's Python tab uses `translatePython`, not line-by-line text
annotation. Select **Transpiler**, enter supported Python, select **Transpile**,
then **Use output in Compiler →**, **Compile → WNSP Bytecode**, and **Open in VM**.
Nothing executes until **Run All** is selected in the VM.

The Compiler validates WLS-PY/1 instructions with its strict second-stage
compiler. Its assembly view lists those instructions and source lines; its hex
view serializes the instruction records as UTF-8, not native hardware machine
code. The VM executes through the same Python interpreter used by the existing
Translator, with the same 2048-cycle limit, safe-integer semantics and no
network, imports or wallet capabilities. The standalone VM exposes **Run All**
for this profile; it does not pretend to provide instruction-by-instruction
stepping through the synchronous Python interpreter.

The default example is executable and prints `Hello from WLS` and `7`.
Unsupported syntax stops translation and clears old output. Source edits and
language changes invalidate the previous translation. Triple-quoted multiline
strings/docstrings are unsupported in this subset; use Python `#` comments for
documentation. This is not support for arbitrary Python modules.

JavaScript and Rust in this page's older Transpiler remain explicitly marked
encoding previews. They cannot be transferred as an executable Python program,
and copying their marked preview into the Compiler produces an error.

## Defining versus invoking a program

Loading a module compiles **all** field bodies. Running that module registers
its definitions and executes only its top-level statements. It does not
automatically call every field or invent its arguments.

In the VM, select an **Entry point**, supply its ordered arguments as a JSON
array, then use **Step** or **Run All**. An input edit resets execution so that
old bytecode and old parameters cannot silently run together.

For the supplied Wallet v2 example:

* Entry point: `walletBalance`
* Arguments: `[{"psi":"Ψ(42,0,H)"}]`
* Local channel occupations: `{"Ψ(42,0,H)":27}`

This returns a computed record containing occupation `27`, its coordinate,
wavelength, band and photon-energy scalar. The wavelength uses the existing
account-grid mapping; energy uses `h*c/(lambda*1e-9)`. It is **local VM state**,
not an application's live wallet balance.

The original wallet-history field also executes: it queries the execution's
local ledger, iterates matching records, emits their rendered data and returns
the record count. A fresh local VM has no ledger records.

## Semantics

* Function parameters are local; calls check arity and share the caller's
  execution budget. Returning exits the called field, not an unrelated scope.
* Binary arithmetic and comparisons evaluate their operands once. `and`/`&&`
  and `or`/`||` short circuit. Arithmetic uses finite IEEE-754 binary64 values;
  integers must remain within JavaScript's exact safe integer range. This is
  distinct from the Python subset's integer/fixed-point execution contract.
* Records preserve their own named members. Prototype/member injection is
  rejected; source never becomes JavaScript and cannot access browser globals.
* `propagate over` requires a finite collection. Its current element is `item`.
  For a named plural collection, its singular name is also bound (`txs` → `tx`),
  matching the supplied history example. Previous bindings are restored.
* `observe` reads local channel occupation; observing rendered record data
  preserves that data. `absorb` lowers a local occupation without going below
  zero. Local channel names do not grant account privileges.
* `entangle` records an explicit local reference binding. It is not evidence
  of physical quantum entanglement, an on-chain lock or a financial transfer.
* A declaration never executes its body merely because it compiled.

## Services and effects

Language syntax is separate from connected services. Calls to models, storage,
identity, oracles, finance or governance require explicitly supplied runtime
capabilities. Unknown/unconnected calls stop execution with the capability's
name; they are never logged as if they succeeded. Browser compilation cannot
grant authority, move application funds, change governance or read real files.

The page had two independently invalid top-level binding statements referring
to function-local parameters. Escrow's binding now lives inside its field.
Governance's vote binding has explicit parameters in a `bindVote` field.
Their scopes are fixed rather than inventing missing global values.

## Safety and evidence

Source: 64 KB. Instructions and shared execution budget: 2,048.
Parameters: 64. Call depth: 32. Parser nesting: 64. Data depth: 32.
Collections/ledger/bindings: 256. Record members: 128. Value text and total
emitted output: 64 KB each. Source/input edits invalidate prepared execution.
No execution is triggered by compilation or either handoff path.

Tests cover the supplied page programs, actual field invocation, independent
wallet numerical results, local-history iteration, branches, short circuiting,
recursion/cycle/size/precision rejection and disconnected capability failures.
Passing a module-load test is not evidence that every external service used
inside every uncalled function is connected.
