# WLS-CORE/2 — character functions

Status: implemented locally on 2 December 2026 at the founder's direction
(an authorised bounded language improvement). WLS-CORE/2 is a **new profile**;
WLS-CORE/1 is unchanged. Implementation: `shared/wls-core2.ts`. Vectors:
`shared/wls-core2-vectors.ts`. Tests: `server/wls-core2.test.ts`.

## Why a new profile

WLS-CORE/1 was pinned and accepted at the end of Stage 1. In WLS-CORE/1 the
names below are unconnected and every call fails. Accepting them there would
change the accepted meaning, so they are added under a new version instead.
The pinned WLS-CORE/1 parser, runtime and limits are not edited (the test
checks their Stage 1 fingerprints). WLS-CORE/1 programs, the 93 accepted and
29 rejected Stage 1 vectors, and historical proofs keep their exact meaning.

## Selecting the profile

A WLS-CORE/2 program begins with the exact line `WLS-CORE/2` at byte zero,
followed by LF or CRLF. Leading spaces, trailing text or a missing header are
refused. Any other profile marker line (`WLS-CORE/1`, `WLS-PY/1` and so on)
inside a WLS-CORE/2 program is refused. Line numbers count the header as line 1.

Everything apart from the functions below is WLS-CORE/1: the grammar, values,
operators, limits (2,048 cycles, 256-item collections, 64 KB text) and the
local-only execution model.

## Functions

A *character* is one Unicode code point. An emoji such as 😀 is one character.
A lone surrogate counts as one character. Text is **not normalised**: `é`
written as one code point is one character, but `e` plus a combining accent is
two.

| Function | Result |
|---|---|
| `char_count(text)` | number of characters |
| `char_at(text, i)` | the character at position `i`, counting from 0 |
| `chars(text)` | the characters as a collection, for `propagate over` (at most 256) |
| `slice(text, start, end)` | characters from `start` up to but not including `end` |
| `code(ch)` | the Unicode number of a single character |
| `utf16_unit(text, i)` | the UTF-16 storage unit at position `i` (0–65,535); for exact compatibility with older TypeScript rules |

## Refusals

Every misuse is refused with an error; nothing is clamped, rounded or guessed:

- a non-text argument where text is required;
- a position that is not a whole number (fractions, text, true/false);
- a position outside the text (`char_at`, `utf16_unit`), or a `slice` range
  where `start < 0`, `end < start` or `end` is past the last character;
- `code` given anything other than exactly one character;
- `chars` given more than 256 characters;
- the wrong number of arguments.

The exact error messages are part of the vectors.

## Language, not host, functions

The functions are fixed parts of WLS-CORE/2. A host program cannot replace
them, and a host capability that uses one of their names is refused before the
program runs. They are executed by the same TypeScript runtime that runs
WLS-CORE/1 (the trusted host runtime), like the built-in operators.

## Limits

Each call costs ordinary VM cycles; going through characters one at a time in
a loop costs about seven cycles per character. With the unchanged 2,048-cycle
limit, a single run can work through about 256 characters (the `chars` limit).
Raising limits would be a separate decision.

## Not supported

WLS-CORE/2 runs locally only. Build launch, `.wlsproof` packages, portable
replay and the independent verifier (wls-verify.live) accept only their
existing named profiles and refuse WLS-CORE/2. Supporting it there would need
a later, separately reviewed verifier release.

## Evidence (2 December 2026)

- 48 hand-written vectors (28 accepted, 20 refused), covering every function
  with accepted and refused cases, empty text, emoji, lone surrogates,
  precomposed and decomposed accents, te reo Māori macrons, CRLF headers,
  out-of-range positions, wrong types and the 256/257-character boundary.
  Expected results were written from this specification, not captured from
  the implementation.
- Identical results, errors and cycle counts in Node.js 22.23.4 and native
  headless Chromium 155, Firefox 157 and WebKit 27.2 (48 of 48 in each).
- WLS-CORE/1 Stage 1 source fingerprints unchanged; Stage 1 conformance suite
  passed (132 tests).
- Not tested: physical Android or iOS devices and older affordable phones.

These are shared-runtime results, not an independently implemented VM.
