# WavelengthScript migration plan (27 December 2026)

## Directive

The founder, 27 December 2026: "My directive lays with wavelengthscript software
engineering. Not foreign language apps. Nexosos primary directive is to build
wls apps software and operating systems upon the complete migration to wls."

**The migration is not complete.** This document is a plan, not a claim that any
later phase works. It does not by itself approve a migration step, a new
dependency, a change to money handling, or publishing.

## Starting point

Counted in the Replit workspace on 27 December 2026: non-blank lines in files
tracked by Git, sorted by file extension. Tests are left out.

| Area | TypeScript lines | WavelengthScript (`.wls`) lines |
| --- | ---: | ---: |
| Web interface | 153,749 | 0 |
| Server | 58,151 | 0 |
| Shared code | 46,873 | 2,728 |
| Scripts and tools | 22,642 | 0 |
| Verifier website | 5,421 | 0 |
| Offline sharing app | 1,513 | 0 |

- In the web, server and shared areas, `.wls` files are about 1% of the lines.
- WavelengthScript written inside TypeScript files (for example the spectral
  and rule programs) is **not counted** above, so this understates it. A
  reliable count of it is the first task below.
- Also tracked: JavaScript, SQL, CSS, HTML, shell, Verilog, Kotlin, Swift, and
  Python (old programs kept as files, plus checkers used by tests).
- The [migration ledger](wls-stage3-migrations.md) records 20 moves of
  application logic so far. The WavelengthScript parser, compiler and virtual
  machine are themselves written in TypeScript.

## Sequence

No dates are given: there is no measured basis for them yet. A phase is done
only when its exit check passes. Phases 1 to 3 can overlap where one does not
depend on another.

| Phase | Work | Exit check |
| --- | --- | --- |
| 0. Measure | Count all WavelengthScript, including programs held inside TypeScript. List every remaining component and dependency. | A repeatable count that any reader can run. |
| 1. Language | Finish the semantics, data structures, iteration, modules, error handling and libraries the later phases need. | Each feature has a written rule and tests, including failure cases. |
| 2. Rules and logic | Move remaining calculations, validation and state rules, one component at a time. | Old and new give the same answers; rollback works; recorded in the ledger. |
| 3. System access | Permission-checked interfaces for storage, network, sign-in and cryptography. Existing cryptography is kept. | Denied permissions are refused in tests; no weakening of any safeguard. |
| 4. Interface | Build screens and user interaction in WavelengthScript. | One existing screen, then the rest, working in real browsers. |
| 5. Server | Move server logic. Money, sign-in and ledger paths go last, each with its own approval. | Same behaviour on test data, with a tested way back. |
| 6. Own tools | Write the compiler, build tools and dependencies in WavelengthScript. | The compiler builds itself and reproduces the same result. |
| 7. Build on it | WavelengthScript apps, software and operating systems. | Decided when phase 6 is complete. |

## Rules for every phase

- No foreign language or dependency inside the WavelengthScript environment.
- A wrapper around old code does not count as migrated.
- Anything still running outside WavelengthScript is disclosed.
- Tests are not skipped, removed or weakened. Results, including failures, are
  disclosed on GitHub.
- Phases 1 to 6 improve the existing applications; they add no new ones.

## Open questions, not verified

- What runs WavelengthScript once it is complete. Today it needs a browser or
  Node.js, and an operating system underneath. An operating system written in
  WavelengthScript needs a native way to run on a device; none exists yet.
- Whether every library NexusOS depends on can reasonably be replaced.
