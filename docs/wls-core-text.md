# WLS-CORE-TEXT/1 — bounded text reading (8 December 2026)

An opt-in WavelengthScript build profile that adds four text functions to the
pure WLS-CORE/1 build language, so a program can read long text inside a loop
instead of having every character written out as its own step. It was added
so Photonic Ledger proofs can cover full entries (up to 4,096 characters). It is
a language/VM improvement; it involves no money, wallet or fee behaviour.

Implementation: `shared/wls-core-text.ts`. Tests:
`server/wls-core-text.test.ts` (hand-written expected values, refusals, cycle
charges, profile boundaries) and `client/src/lib/photonic-ledger-proof.test.ts`.

## Selecting the profile

- Only the exact header line `WLS-CORE-TEXT/1` (LF or CRLF) at byte zero, together
  with the build profile `WLS-CORE-TEXT/1`, selects it. Nothing is migrated.
- WLS-CORE/1, WLS-CORE-LAUNCH/2, WLS-PY/1 and WLS-CORE/2 keep their exact
  meaning. In WLS-CORE/1 the text function names stay unconnected, and a
  WLS-CORE/1 launch refuses them. Existing receipts and proofs replay as before.
- The pinned WLS-CORE/1 parser, runtime and VM limits are reused unchanged and
  are not edited.

## Language

Everything is WLS-CORE/1 build language (pure: no effects, agents, Fock states
or host capabilities), plus:

| Function | Result | Extra cycles |
|---|---|---|
| `text_length(text)` | number of characters | ⌈characters ÷ 16⌉ |
| `text_codes(text, start, end)` | list of character codes in `start..end` | ⌈(end − start) ÷ 16⌉ |
| `text_code_sum(text, start, end, modulus)` | Σ (code % modulus) over `start..end` | ⌈(end − start) ÷ 16⌉ |
| `text_windows(count, size)` | window start positions `0, size, 2·size, …` below `count` | ⌈windows ÷ 16⌉ |

- A **character** is one Unicode code point; a lone surrogate counts as one.
  No normalisation is applied.
- A character's **code** is its first UTF-16 storage unit: the Unicode number up
  to U+FFFF, the leading surrogate above that. This is the established ledger
  rule `[...text].map(ch => ch.charCodeAt(0))`, so proofs reproduce it exactly.
- One call reads at most 256 characters (`end − start ≤ 256`), and
  `text_windows` gives at most 256 windows with `size` 1..256.
- Every misuse (wrong type or argument count, non-whole or out-of-range
  positions, oversized window, modulus below 1) is refused with an error.
  Nothing is clamped or guessed.

## Limits and accounting

- The 2,048-cycle limit, 256-item collections, 64 KB source (characters and
  UTF-8 bytes) and 256 KiB compiled-program limit all still apply.
- Extra cycles are charged to the same counter before a text read returns, and
  a read that would pass 2,048 cycles stops the run with the normal cycle-limit
  error. A run can therefore examine at most 32,768 characters. Repeating a read
  costs the same each time; an internal cache affects speed only, not charges.

## Build, receipt and Verifier support

- Launch: the server prepares `WLS-CORE-TEXT/1` sources with
  `prepareWlsCoreTextBuild`; the portable-source compatibility option does not
  apply to this profile.
- Recorded program: `{"profile":"WLS-CORE-TEXT/1","instructions":[…]}`, checked
  by its own import validator (canonical bytes, pure instructions, fixed call
  set) before anything runs.
- Portable replay (`executePortableBuild`, used by the WLS Verifier worker)
  dispatches this profile explicitly. A text program claimed as WLS-CORE/1, or
  a WLS-CORE/1 program claimed as text, is refused.
- Signing and trust are unchanged: Photonic Ledger proofs are still signed by
  the Preview pilot key and verify in the Preview copy of WLS Verifier;
  wls-verify.live has not been updated.

## Stage 1 record

Adding the profile required additive edits to two Stage 1-fingerprinted files:
`shared/wls-build-contract.ts` (profile list) and `shared/wls-portable-replay.ts`
(explicit dispatch). Their WLS-CORE/1 behaviour is unchanged. On 8 December 2026
the founder approved a fingerprint-only refresh: the Stage 1 conformance
manifest was recaptured (the 93 positive and 29 rejection vectors, program
bytes and results are unchanged; only source fingerprints moved) and the Stage 0
source catalogue refresh was recorded. The founder-accepted Stage 1 acceptance
record itself was not edited, so the readiness report continues to show Stage 1
acceptance and native three-browser evidence as not current. No re-acceptance
is claimed here.

These are shared-runtime results, not an independently implemented VM.
