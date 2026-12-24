# Stage 3 migration ledger — application logic moved to WavelengthScript

(Stage 4 step 1 status is also recorded here; see the end of this file.)

This ledger records which NexusOS application logic is authored in
WavelengthScript (WLS), which is translated compatibility code, and which
remains TypeScript or native host code. A WLS wrapper that only calls existing
host logic does not count as migrated. The machine-readable copy is
`shared/wls-stage3-migrations.json`.

## Status

Stage 3 began on 2 December 2026 at the founder's direction, after the
independent verifier (wls-verify.live) was confirmed to serve the pinned
release byte-for-byte. Stage 2 is recorded as scoped acceptance only: the
verifier is separately hosted and reproducible from the pinned release. Two
independently controlled builders, an independently maintained checker, a
disposable key-compromise and recovery rehearsal, and independent release and
security reviewers remain open and are not claimed.

Stage 4 step 1 (a scoped whole-history check for Photonic Ledger
demonstration blocks) started on 2 December 2026; see the final section. It is
not finality, consensus or independent review.

Whole-project WLS is not reached. Almost all application logic remains
TypeScript/JavaScript, React, Node.js, PostgreSQL and native host code.

## Migration 1 — spectral band name and colour (2 December 2026)

- **Approved by:** founder, 2 December 2026 ("Yes, start with bands").
- **What moved:** the rule mapping a wavelength (nm) to its display band name
  (SYSTEM, AUTH, STREAM, CORE, UI, EVENT, STORAGE) and colour.
- **WLS-authored:** the thresholds, names, colours and branching, as the
  `band(nm)` field in profile WLS-CORE/1 (`shared/wls-band-rule.ts`,
  `BAND_RULE_SOURCE`).
- **Host adapter (TypeScript):** compiles the source once, invokes the field,
  checks the returned shape and keeps a 512-entry result cache. Non-finite
  input (NaN or infinity) is outside WLS numbers and stays on the previous rule.
- **Host runtime (still trusted):** the WLS-CORE/1 parser, compiler and bounded
  VM are TypeScript; browser and Node.js JavaScript engines run them.
- **Used by:** the Photonic Ledger and P2P Sync Simulator pages and the band
  label of their locally simulated blocks (`getBandName` / `getBandColor`).
- **Not affected:** the server's account authority bands, fees, identity,
  wallets, stored records and proofs. Those use separate code and are protected.
- **Rollback:** set `BAND_RULE_IMPLEMENTATION` to `"typescript"`; the previous
  rule is retained unchanged as `legacyBand`. No data or saved records depend
  on which path ran.

### Evidence

- Differential parity: 60,001 points on a 0.01 nm grid from 300 to 900 nm,
  every threshold exactly and one floating-point step either side, all 128 CE
  table wavelengths and extreme out-of-range values. Zero differences.
- Real execution: an edited copy of the WLS source changes the result, so the
  answer comes from the WLS program, not a host shortcut.
- Capability denial: the program compiles with no effect or output
  instructions, uses no native physics, ledger, channel or broadcast calls,
  and runs with an empty capability set. Wrong argument types (text, null,
  true, lists) are refused with an error rather than guessed.
- Limits (as first published): at most 30 VM cycles per call; see migration 2
  for the current figures after the rule began reading the shared table. Node.js 22.23.4: about 0.02 ms per
  uncached call; steady-state memory growth of 4.4 KiB over 20,000 further
  distinct inputs (cache capped).
- Browser: headless desktop Chromium 155 (Linux) reproduced the full 60,001-point
  parity with zero differences, about 0.005 ms per call. Firefox, WebKit/Safari,
  Android and older affordable phones were **not tested** for this migration.
- Tests: `server/wls-band-rule.test.ts` (10 tests at the time).

## Migration 2 — Hardware Spec band reference table (2 December 2026)

- **Approved by:** founder, 2 December 2026.
- **What moved:** the seven-band reference table shown on the Hardware Spec
  page (name, wavelength range, colour and WDM index label). It was a separate
  hand-typed copy labelled "exactly as in lambda-state.ts", with nothing
  checking that claim.
- **WLS-authored:** the table is now written once as data in the same
  WLS-CORE/1 source as migration 1 and returned by the `table()` field. The
  band rule now reads its cut-offs, names and colours from that data, so the
  published table and the working rule cannot drift apart.
- **Host adapter (TypeScript):** invokes `table()` once, checks every row's
  shape and freezes the result for display.
- **Used by:** the band table on `/hardware-spec` (a protected page; only the
  table's data source changed).
- **Rollback:** the same `BAND_RULE_IMPLEMENTATION` switch; the previous table
  is retained unchanged as `LEGACY_BAND_TABLE`.
- **Not affected:** the WDM index labels are carried as the same display text,
  not recomputed; account authority bands, fees, identity, wallets, stored
  records and proofs are unchanged.

### Evidence

- The WLS table equals the previous hand-typed table exactly (all seven rows,
  all five fields), in Node.js and in headless desktop Chromium 155.
- The rule and table agree: each row's range starts where the previous ends,
  and the rule returns that row's name and colour at its start, middle and
  just below its end.
- Editing one cut-off in the WLS data changes both the table and the rule.
- The 60,001-point parity check against the previous rule was repeated after
  the change, with zero differences in Node.js and Chromium.
- Limits now: at most 94 VM cycles per call (the test bound is 100). Node.js
  22.23.4: about 0.04 ms per uncached call; Chromium: about 0.02 ms;
  steady-state memory growth 6.0 KiB over 20,000 further distinct inputs.
- The Hardware Spec page loads in the development preview. Firefox,
  WebKit/Safari, Android and older affordable phones were **not tested**.
- Tests: `server/wls-band-rule.test.ts` (13 tests in total).

These are shared-runtime results, not an independently implemented VM.

## Migration 3 — WLS Files delivery status messages (2 December 2026)

- **Approved by:** founder, 2 December 2026.
- **What moved:** the rule that chooses the status shown for a WLS Files request
  (for example "Waiting for acceptance", "Transferring · Not yet verified",
  "Recipient acknowledged", "Cancelled before delivery was verified") and the
  advice shown to the sender. This is the first everyday application workflow
  rule to move; migrations 1 and 2 were physics display rules.
- **WLS-authored:** every status decision, its order of precedence and all the
  status and advice wording, as the `activity(f)` and `sender(f)` fields in
  WLS-CORE/1 (`shared/wls-file-status-rule.ts`, `FILE_STATUS_RULE_SOURCE`).
- **Host adapter (TypeScript):** reduces a request to nine plain status facts
  (state word, whether accepted/verified/acknowledged times exist, local status
  text and four local flags), invokes the field and checks the returned shape.
  A non-text state or status, or text over 4,096 characters, stays on the
  previous rule.
- **Privacy:** file names, contents, digests, wave addresses, account and
  receipt identifiers and wallet details do not enter the program.
- **Not affected:** sending, acceptance, byte verification, acknowledgement,
  receipts, invitations and the Explorer. Only the displayed message is chosen
  by WLS.
- **Used by:** WLS Files (request list and sender status).
- **Rollback:** set `FILE_STATUS_RULE_IMPLEMENTATION` to `"typescript"`; the
  previous rule is retained unchanged as `legacyFileActivity` and
  `legacySenderRequestStatus`.

### Evidence

- Exhaustive parity: 105,192 combinations (8 request states including an
  unexpected one, three values for each of the three timestamps, no local state
  or 486 local-state combinations), comparing both the status and the sender
  advice, wording included. Zero differences in Node.js and in headless desktop
  Chromium 155.
- The existing WLS Files status and workspace tests pass unchanged.
- Real execution: editing one message in the WLS source changes the shown text.
- Capability denial: no effect or output instructions; no file, physics, ledger,
  channel or broadcast calls; runs with an empty capability set. A test checks
  that identifying request fields never reach the program.
- Limits: at most 110 VM cycles per call (the test bound is 120). Node.js
  22.23.4: about 0.03 ms per call; Chromium: about 0.013 ms per combination;
  no measurable memory growth over 20,000 calls.
- Firefox, WebKit/Safari, Android and older affordable phones were **not
  tested**. Signed-in end-to-end file transfers were not repeated for this
  change; the rule's output was compared directly instead.
- Tests: `server/wls-file-status-rule.test.ts` (7 tests).

These are shared-runtime results, not an independently implemented VM.

## Language support — WLS-CORE/2 character functions (2 December 2026)

Not a migration. On 2 December 2026 the founder approved a new profile,
WLS-CORE/2, adding character functions (`char_count`, `char_at`, `chars`,
`slice`, `code`, `utf16_unit`) so later migrations can move text rules. It is
WLS-CORE/1 plus those functions; WLS-CORE/1 and its pinned sources are
unchanged. It runs locally only; build, proof and verifier paths refuse it.
See `docs/wls-core2.md` for the specification and evidence (48 vectors,
identical in Node.js, Chromium, Firefox and WebKit).

## Migration 4 — Photonic Ledger OAM channel number (2 December 2026)

- **Approved by:** founder, 2 December 2026.
- **What moved:** the rule for the OAM number in the `Ψ(wdm,oam,H)` label of
  locally simulated transactions: the sum of the first UTF-16 unit of each
  character of the payload, modulo 50. This is the first rule written in
  WLS-CORE/2 and the first to go through text character by character.
- **WLS-authored:** the character loop, summing and modulo, as the `oam(t)`
  field (`shared/wls-oam-rule.ts`, `OAM_RULE_SOURCE`).
- **Still TypeScript:** the WDM number (frozen wavelength table) and the label
  text format. WLS-CORE has no number-to-text conversion, so formatting is not
  claimed as migrated.
- **Host adapter (TypeScript):** checks the input is text of at most 256
  characters, invokes the field and checks the result is a whole number 0–49.
  Longer payloads stay on the previous rule.
- **Used by:** the Photonic Ledger and P2P Sync Simulator pages (simulated
  blocks, display only).
- **Not affected:** transaction IDs, block fingerprints, chain checks, accounts,
  fees, stored records and proofs. The label does not feed any of them.
- **Rollback:** set `OAM_RULE_IMPLEMENTATION` to `"typescript"`; the previous
  rule is retained unchanged as `legacyOam`.

### Evidence

- Every Unicode code point as a single character (1,114,112, including lone
  surrogates): zero differences in Node.js.
- In Node.js tests and in native Chromium 155, Firefox 157 and WebKit 27.2:
  every single UTF-16 unit (65,536), astral characters sampled across all
  planes, and mixed text (te reo Māori macrons, accents, combining marks, CJK,
  emoji, lone surrogates) of every length from 0 to 256 characters. 77,375
  cases per browser engine, zero differences, identical cycle counts.
- Text over 256 characters stays on the previous rule and gives the same answer.
- Real execution: editing the modulo in the WLS source changes the result.
- Capability denial: no effect or output instructions; no physics, ledger,
  channel or broadcast calls; runs with an empty capability set.
- Limits: at most 1,803 VM cycles at 256 characters (the VM limit is 2,048; the
  test bound is 1,900). Node.js 22.23.4: about 0.05 ms for a short payload and
  0.5 ms at 256 characters; browsers about 0.01–0.03 ms for a short payload.
  Memory after warm-up stayed within a few KiB per 20,000 calls (GC noise).
- The page is behind sign-in and was not visually re-checked; the Photonic
  Ledger engine itself was tested directly (genesis and a new transaction).
  Physical Android/iOS devices and older affordable phones were **not tested**.
- Tests: `server/wls-oam-rule.test.ts` (8 tests).

These are shared-runtime results, not an independently implemented VM.

## Migration 5 — Photonic Ledger coherence check (2 December 2026)

- **Approved by:** founder, 2 December 2026.
- **What moved:** the ±2.000 nm coherence rule. It decides whether a new
  simulated block's anchor wavelength is close enough to the previous block's,
  and whether a manually entered hardware reading is close enough to a block's
  anchor.
- **WLS-authored (WLS-CORE/1):** the tolerance (2.0 nm), the difference, sign
  removal and the at-most comparison, as the `check(a, b)` field, plus
  `toleranceNm()` (`shared/wls-coherence-rule.ts`, `COHERENCE_RULE_SOURCE`).
- **Still TypeScript:** the status messages (they need 3-decimal number
  formatting), the anchor averaging, and the 380–780 nm reading check that
  happens before the rule runs.
- **Host adapter (TypeScript):** checks both inputs are finite and within
  ±1,000,000,000 nm (WLS whole numbers must stay exact), invokes the field and
  checks the result shape. Other inputs stay on the previous rule.
- **Used by:** the Photonic Ledger and P2P Sync Simulator pages, on ledgers
  simulated in the visitor's browser.
- **Not affected:** "coherent"/"valid" is a label on demonstration blocks only.
  It does not approve, store or authorise anything and does not feed fees,
  accounts, saved records or proofs. The frozen wavelength table is unused.
- **Rollback:** set `COHERENCE_RULE_IMPLEMENTATION` to `"typescript"`; the
  previous rule is retained unchanged as `legacyCoherence`.

### Evidence

- Identical drift (bit-for-bit, including signed zero) and identical decisions,
  with identical 3-decimal messages, against the previous rule:
  - every half-nanometre across 380–780 nm, at 11 distances on both sides,
    including exactly 2 nm and floating-point near-misses;
  - anchors rounded to 3 decimals across 380–780 nm at ±2 nm, as stored;
  - 100,000 random values across many scales, plus zeros, tiny and
    limit-sized values (Node.js tests).
- Native Chromium 155, Firefox 157 and WebKit 27.2: 246,242 cases each, zero
  differences, identical cycle counts.
- Non-finite and out-of-range inputs stay on the previous rule with the same
  answer. Real execution: editing the tolerance in the WLS source changes the
  result. No effects, output or capabilities.
- Limits: at most 23 VM cycles (test bound 30). About 0.004–0.009 ms per call.
- The page is behind sign-in and was not visually re-checked; the ledger engine
  was tested directly (block commit and hardware checks). Physical phones were
  **not tested**.
- Tests: `server/wls-coherence-rule.test.ts` (8 tests).

These are shared-runtime results, not an independently implemented VM.


## Migration 6 — Photonic Ledger WDM channel number (2 December 2026)

- **Approved by:** founder, 2 December 2026 ("WDM channel number").
- **What moved:** the rule for the WDM number in the `Ψ(wdm,oam,H)` label of
  locally simulated transactions: subtract 380 nm from the mean wavelength,
  divide by the 3.125 nm table step, round down and keep the result within
  0–255. With migration 4, both numbers in the label now come from WLS.
- **WLS-authored (WLS-CORE/1):** the 380 nm origin, 3.125 nm step, 256-channel
  limit, both clamps and the rounding down, as the `wdm(nm)` field
  (`shared/wls-wdm-rule.ts`, `WDM_RULE_SOURCE`). WLS-CORE has no round-down
  function; the source removes the fractional part (`x - x % 1`), which is
  exact for the non-negative values it is applied to.
- **Still TypeScript:** the label text format and the mean-wavelength
  calculation.
- **Host adapter (TypeScript):** checks the input is a finite number within
  ±1,000,000,000 nm (WLS whole numbers must stay exact), invokes the field and
  checks the result is a whole number 0–255. Other input stays on the previous
  rule, which still refuses non-finite values as before.
- **Used by:** the Photonic Ledger and P2P Sync Simulator pages, on ledgers
  simulated in the visitor's browser.
- **Not affected:** the shared ledger mapping `ledgerWdm` in
  `shared/wnsp-model.ts` is unchanged and is not replaced for any other caller.
  The label does not feed transaction IDs, block fingerprints, accounts, fees,
  saved records or proofs.
- **Rollback:** set `WDM_RULE_IMPLEMENTATION` to `"typescript"`; the previous
  rule is `ledgerWdm`, retained unchanged as `legacyWdm`.

### Evidence

- Identical results against the previous rule (Node.js tests):
  - every 0.001 nm from 370 to 1,190 nm (820,001 values), covering both clamps;
  - every grid boundary from k = −2 to 258 and its nearest neighbours
    (±1e-9, ±1e-13 nm and a few units in the last place), plus all 128 table
    wavelengths;
  - 100,000 random values across many scales, plus zeros, tiny and
    limit-sized values.
- Native Chromium 155, Firefox 157 and WebKit 27.2: 275,168 cases each, zero
  differences, identical cycle counts.
- Non-finite and out-of-range inputs stay on the previous rule with the same
  answer or refusal. Real execution: editing the step in the WLS source changes
  the result. No effects, output or capabilities.
- Limits: at most 28 VM cycles (test bound 40). About 0.008 ms per call in
  Node.js 22.23.4; no measurable memory growth over 20,000 calls.
- The pages are behind sign-in and were not visually re-checked; the ledger
  engine was tested directly. Physical phones and older affordable phones were
  not tested.
- Tests: `server/wls-wdm-rule.test.ts` (8 tests).

These are shared-runtime results, not an independently implemented VM.

## Migration 7 — Photonic Ledger block wavelength anchor (2 December 2026)

- **Approved by:** founder, 2 December 2026 (migration 7, Photonic Ledger
  workflow).
- **What moved:** the rule for a simulated block's wavelength anchor: add the
  mean wavelengths of the block's transactions in order, then divide by how
  many there are.
- **WLS-authored (WLS-CORE/1):** the in-order sum, the count and the division,
  as the `anchor(values)` field (`shared/wls-anchor-rule.ts`,
  `ANCHOR_RULE_SOURCE`). The adding order is the same as before, so results are
  bit-for-bit equal.
- **Still TypeScript:** rounding the anchor to 3 decimals for the stored block
  and display, and the block fingerprint that reads the rounded anchor.
- **Host adapter (TypeScript):** accepts 1–200 finite numbers, each within
  ±1,000,000,000 nm, invokes the field and checks the result is a finite
  number. The loop costs 9 VM cycles per value, so 200 values use 1,812 of the
  2,048-cycle limit. Empty, longer, non-finite or out-of-range input stays on
  the previous rule with the same answer.
- **Used by:** the Photonic Ledger and P2P Sync Simulator pages, on ledgers
  simulated in the visitor's browser.
- **Not affected:** transaction IDs, block fingerprints, fees, accounts and
  stored server records.
- **Rollback:** set `ANCHOR_RULE_IMPLEMENTATION` to `"typescript"`; the
  previous rule is retained unchanged as `legacyAnchor`.

### Evidence

- Identical results against the previous rule (Node.js tests):
  - every single-transaction anchor at 0.001 nm from 380 to 780 nm (400,001
    values);
  - 3,001 random blocks of 1–200 stored (3-decimal) wavelengths, including a
    200-value block;
  - 20,000 random blocks across many scales, plus signed zeros, tiny values and
    rounding-sensitive sums such as 0.1 + 0.2.
- Native Chromium 155, Firefox 157 and WebKit 27.2: 136,345 cases each, zero
  differences, identical cycle counts.
- Real execution: editing the division in the WLS source changes the result.
  No effects or capabilities.
- Limits: at most 1,812 VM cycles (test bound 1,900). About 0.003 ms per
  two-value call in Node.js 22.23.4; about 0.5 MB heap difference after 20,000
  calls of each new rule, with no growth trend observed.
- The pages are behind sign-in and were not visually re-checked; the ledger
  engine was tested directly. Physical phones and older affordable phones were
  not tested.
- Tests: `server/wls-anchor-rule.test.ts` (8 tests).

## Migration 8 — Photonic Ledger 380–780 nm reading-range check (2 December 2026)

- **Approved by:** founder, 2 December 2026 (migration 8, Photonic Ledger
  workflow).
- **What moved:** the check that a manually entered spectrometer reading is a
  visible-light wavelength (at least 380 nm and at most 780 nm) before it is
  compared with a block's anchor.
- **WLS-authored (WLS-CORE/1):** both limits and the comparison, as the
  `inRange(nm)` field (`shared/wls-reading-range-rule.ts`,
  `READING_RANGE_RULE_SOURCE`).
- **Host adapter (TypeScript):** accepts a finite number within
  ±1,000,000,000 nm, invokes the field and checks the result is true or false.
  NaN, infinity, non-numbers and larger values stay on the previous rule, which
  refuses them as before.
- **Used by:** the reading check of the Photonic Ledger engine
  (`verifyHardwareAnchor`). The check labels locally simulated blocks only; it
  does not certify hardware or authorise anything.
- **Rollback:** set `READING_RANGE_RULE_IMPLEMENTATION` to `"typescript"`; the
  previous rule is retained unchanged as `legacyReadingInRange`.

### Evidence

- Identical results against the previous rule (Node.js tests): every 0.001 nm
  from 370 to 790 nm (420,001 values); both limits and their 8 nearest
  floating-point neighbours on each side; 100,000 random values across many
  scales, plus signed zeros and tiny values.
- Native Chromium 155, Firefox 157 and WebKit 27.2: 240,044 cases each, zero
  differences, identical cycle counts.
- Real execution: editing the upper limit in the WLS source changes the
  result. No effects or capabilities.
- Limits: at most 14 VM cycles (test bound 20). About 0.0015 ms per call in
  Node.js 22.23.4.
- Physical phones, older affordable phones and the signed-in page were not
  tested.
- Tests: `server/wls-reading-range-rule.test.ts` (8 tests).

## Migration 9 — Compression Explorer colour and band label (3 December 2026)

- **Approved by:** founder, 3 December 2026 ("Compression Explorer labels").
- **What moved:** the two rules the Compression Explorer
  (`/compression-explorer`) uses to label a wavelength: its spectrum colour
  (nine ranges) and its band name.
- **WLS-authored (WLS-CORE/1):** every cut-off, colour, band name and the
  branching, as the `color(nm)` and `band(nm)` fields
  (`shared/wls-explorer-label-rule.ts`, `EXPLORER_LABEL_RULE_SOURCE`).
- **Band names kept as they were:** this page uses its own seven names (SYSTEM,
  AUTH, STREAM, LOGIC, INTERFACE, EVENT, STORAGE). They differ from the
  Photonic Ledger bands of migration 1 (CORE, UI) and are moved exactly, not
  merged; making them the same would be a separate decision.
- **Host adapter (TypeScript):** accepts a finite number within
  ±1,000,000,000 nm, invokes the field, checks the result is non-empty text
  of at most 16 characters and keeps a 1,024-entry cache. NaN, infinity,
  non-numbers and larger values stay on the previous rules.
- **Not moved:** the Λ mass and energy figures and the Boltzmann entropy
  (it needs a logarithm, which WLS-CORE/1 does not have), and the page's band
  range table. Fees, authority, accounts and stored records are not affected.
- **Protected page:** `/compression-explorer` is a protected feature; only the
  bodies of its two label helpers changed, to call the adapter.
- **Rollback:** set `EXPLORER_LABEL_RULE_IMPLEMENTATION` to `"typescript"`; the
  previous rules are retained unchanged as `legacyExplorerColor` and
  `legacyExplorerBand`.

### Evidence

- Identical results against the previous rules (Node.js tests): every
  0.01 nm from 300 to 900 nm (60,001 values, both fields); all eight cut-offs
  and their 8 nearest floating-point neighbours on each side; 50,009 random
  and extreme values, including signed zeros and tiny values.
- Native Chromium 155, Firefox 157 and WebKit 27.2: 60,142 cases each, zero
  differences, identical cycle counts (an ad-hoc page run, loopback only).
- Real execution: editing a band name in the WLS source changes the result.
  No effects, output or capabilities; wrong argument types are refused.
- Limits: at most 37 VM cycles per call (test bound 40). About 0.005 ms per
  uncached call in Node.js 22.23.4.
- The page renders in the development preview with the same labels. Physical
  phones and older affordable phones were not tested.
- Tests: `server/wls-explorer-label-rule.test.ts` (10 tests).

These are shared-runtime results, not an independently implemented VM.

## Migration 10 — Contract App band label and register colour (3 December 2026)

- **Approved by:** founder, 3 December 2026 ("Go ahead with Migration 10").
- **What moved:** the two label rules on Contract App pages (`/app/:slug`):
  the band name shown for TUNE, PUSH, EMIT and GATE lines and registers, and
  the colour of each register dot.
- **One shared band source:** the page used its own copy of the same seven band
  names and cut-offs as the Compression Explorer. It now calls the migration 9
  WLS `band(nm)` field, so the rule is written once for both pages.
- **WLS-authored (WLS-CORE/1):** the page's own seven-range colour palette as
  the `color(nm)` field (`shared/wls-contract-app-label-rule.ts`,
  `CONTRACT_APP_COLOR_RULE_SOURCE`). These colours differ from the Compression
  Explorer's and are moved exactly, not merged.
- **Host adapter (TypeScript):** accepts a finite number within
  ±1,000,000,000 nm, invokes the field, checks the result is a `#rrggbb`
  colour and keeps a 1,024-entry cache. NaN (including text that is not a
  number), infinity and larger values stay on the previous rules.
- **Not moved:** contract parsing, the page's simulated VM and contract
  execution. The legacy WNSP-SIG format check has a third copy of the band rule;
  it is signature-related and was deliberately left unchanged. Fees, authority,
  accounts and stored records are not affected.
- **Rollback:** set `CONTRACT_APP_LABEL_RULE_IMPLEMENTATION` to `"typescript"`;
  the previous rules are retained unchanged as `legacyContractAppBand` and
  `legacyContractAppColor`.

### Evidence

- Identical results against the previous rules (Node.js tests): every
  0.01 nm from 300 to 900 nm (60,001 values, both rules); all six cut-offs and
  their 8 nearest floating-point neighbours on each side; 50,009 random and
  extreme values, including signed zeros and tiny values.
- Native Chromium 155, Firefox 157 and WebKit 27.2: 60,142 cases each, zero
  differences, identical cycle counts (an ad-hoc page run, loopback only).
- Real execution: editing a colour in the WLS source changes the result. No
  effects, output or capabilities; wrong argument types are refused.
- Limits: at most 29 VM cycles per call (test bound 40). About 0.003–0.008 ms
  per colour and band pair in the three browser engines.
- The page module loads in the development preview. No public deployed
  contract exists in development, so a filled-in page was not visually checked.
  Physical phones and older affordable phones were not tested.
- Tests: `server/wls-contract-app-label-rule.test.ts` (9 tests).

These are shared-runtime results, not an independently implemented VM.

## Migration 11 — Encoding Lab wavelength description (3 December 2026)

- **Approved by:** founder, 3 December 2026 ("Proceed while it republishes",
  continuing Stage 3 after migration 10; this rule was selected by us as the
  next small display rule).
- **What moved:** the Encoding Lab (`/encoding-lab`) description of a
  wavelength: colour-band name, swatch colour, plain-language meaning and a
  display authority word.
- **WLS-authored (WLS-CORE/1):** every cut-off, name, colour, meaning and
  authority word, returned as one record by the `describe(nm)` field
  (`shared/wls-encoding-lab-description-rule.ts`,
  `ENCODING_LAB_DESCRIPTION_RULE_SOURCE`).
- **Kept separate:** this page splits Blue from Cyan-Green at 490 nm, where the
  Compression Explorer and Contract App use 495 nm. It is moved exactly and not
  merged; making them the same would be a separate decision.
- **Display only:** the authority words (System, Kernel, User, Guest) are text
  on this page. They do not read or set server authority bands, permissions or
  fees.
- **Host adapter (TypeScript):** accepts a finite number within
  ±1,000,000,000 nm, invokes the field, checks the record has exactly the four
  text fields (non-empty, at most 128 characters, `#rrggbb` colour) and keeps a
  1,024-entry cache that hands out fresh copies. NaN, infinity, non-numbers and
  larger values stay on the previous rule.
- **Not moved:** the page's visible-spectrum gradient colour and its encoding
  requests. Accounts and stored records are not affected.
- **Rollback:** set `ENCODING_LAB_DESCRIPTION_RULE_IMPLEMENTATION` to
  `"typescript"`; the previous rule is retained unchanged as
  `legacyDescribeWavelength`.

### Evidence

- Identical results against the previous rule, all four fields (Node.js
  tests): every 0.01 nm from 300 to 900 nm (60,001 values); all six cut-offs
  and their 8 nearest floating-point neighbours on each side; 50,008 random and
  extreme values, including signed zeros and tiny values.
- Native Chromium 155, Firefox 157 and WebKit 27.2: 60,108 cases each, zero
  differences, identical cycle counts (an ad-hoc page run, loopback only).
- Real execution: editing a band name in the WLS source changes the result. No
  effects, output or capabilities; wrong argument types are refused.
- Limits: at most 32 VM cycles per call (test bound 40). About 0.006–0.009 ms
  per call in the three browser engines.
- The page and rule modules compile in the development server. The page needs
  sign-in, so it was not visually checked; physical phones and older affordable
  phones were not tested.
- Tests: `server/wls-encoding-lab-description-rule.test.ts` (8 tests).

These are shared-runtime results, not an independently implemented VM.

## Migration 12 — Element Catalogue wavelength and colour (3 December 2026)

- **Approved by:** founder, 3 December 2026 (chose "Element Catalogue wavelength and colour" for Migration 12 and its fingerprint-only Stage 0 refresh).
- **What moved:** the Element Catalogue (`/element-catalogue`) WDM-to-wavelength formula (`380 + (wdm / 255) * 400`) and smooth six-range RGB spectrum colour rule (cut-offs at 380, 440, 490, 510, 580 and 645 nm, scaled 0–200).
- **WLS-authored (WLS-CORE/1):** both formulas and all six spectrum ranges live in `wdmToNm(wdm)` and `colorRgb(nm)` (`shared/wls-element-catalogue-rule.ts`, `ELEMENT_CATALOGUE_RULE_SOURCE`).
- **Host adapter (TypeScript):** accepts finite numbers within ±1,000,000,000, invokes the WLS field, checks the returned number or `{ r, g, b }` record (each finite in 0–200), formats `rgb(r,g,b)` with `Math.round`, and caches up to 1,024 entries per function. NaN, infinity, non-numbers and larger values stay on the previous rules.
- **Not moved:** atomic masses, octave logarithms, energy deltas and page layout. Accounts, routes, proofs and stored records are not affected.
- **Rollback:** set `ELEMENT_CATALOGUE_RULE_IMPLEMENTATION` to `"typescript"`; the previous rules are retained unchanged as `legacyElementWdmToNm` and `legacyElementColor`.

### Evidence

- Identical results against the previous rules (Node.js tests): all 256 integer WDM channels (0–255) plus extremes and 50,000 random values; every 0.01 nm from 300 to 900 nm (60,001 values); all six colour cut-offs and their 8 nearest floating-point neighbours on each side; 50,008 random and extreme colour values, including signed zeros and tiny values.
- Real execution: editing the WLS source for either `wdmToNm` or `colorRgb` changes the result. No effects, output or capabilities; wrong argument types are refused.
- Limits: at most 11 VM cycles for `wdmToNm` and 38 VM cycles for `colorRgb` (test bound 40).
- The public `/element-catalogue` page compiles and renders in the development server. Physical phones and older affordable phones were not tested.
- Tests: `server/wls-element-catalogue-rule.test.ts` (9 tests).

These are shared-runtime results, not an independently implemented VM.

## Migration 13 — Hardware Lab RGB colour, band label and GPIO PWM rules (3 December 2026)

- **Approved by:** founder, 3 December 2026 (chose "Hardware Lab RGB and GPIO rules" for Migration 13 and its fingerprint-only Stage 0 refresh).
- **What moved:** three pure display rules on `/hardware-lab` (a protected page; only the bodies of its three helper functions changed): `wlToRgb` (UV, visible-spectrum and near-IR RGB colour), `bandOf` (nine-range spectrum band label and hex swatch colour), and `wlToGPIO` (3-LED RGB laser PWM duty-cycle 0–255 channels).
- **WLS-authored (WLS-CORE/1):** every cut-off, channel formula, band name and hex colour lives in `rgb(nm)`, `band(nm)` and `gpio(nm)` (`shared/wls-hardware-lab-rule.ts`, `HARDWARE_LAB_RULE_SOURCE`).
- **Host adapter (TypeScript):** accepts finite numbers within ±1,000,000,000, invokes the WLS field, validates the returned `{ r, g, b }` (channels in 0–255) or `{ label, color }` record, rounds/formats for CSS or GPIO, and caches up to 1,024 entries per function (returning fresh copies for object results). NaN, infinity, non-numbers and larger values stay on the previous rules.
- **Not moved:** calibration requests, spectrometer inputs, Pi script generation, accounts, routes, proofs and stored records.
- **Rollback:** set `HARDWARE_LAB_RULE_IMPLEMENTATION` to `"typescript"`; the previous rules are retained unchanged as `legacyHardwareLabRgb`, `legacyHardwareLabBand` and `legacyHardwareLabGpio`.

### Evidence

- Identical results against the previous rules across all three fields (Node.js tests): every 0.01 nm from 300 to 900 nm (60,001 values); all 13 cut-offs (350, 380, 440, 450, 490, 510, 520, 565, 580, 590, 625, 645 and 780 nm) and their 8 nearest floating-point neighbours on each side; 50,008 random and extreme values, including signed zeros and tiny values.
- Real execution: editing the WLS source for `rgb`, `band` or `gpio` changes the result. No effects, output or capabilities; wrong argument types are refused.
- Limits: at most 43 VM cycles for `rgb`, 40 for `band` and 35 for `gpio` (test bound 50).
- The public `/hardware-lab` page compiles and renders in the development server. Physical phones and older affordable phones were not tested.
- Tests: `server/wls-hardware-lab-rule.test.ts` (8 tests).

These are shared-runtime results, not an independently implemented VM.

## Migration 14 — CE Code Writer RGB colour, band card and acoustic bridge (3 December 2026)

- **Approved by:** founder, 3 December 2026 ("Keep going with migration 14", continuing Stage 3 from the candidate list presented before Migration 13).
- **What moved:** three pure display rules on `/ce-code-writer` (a protected page; only the bodies of its three helper functions changed): `wlToRgb` (visible-spectrum RGB colour, 380–780 nm), `getBand` (seven-range code-domain name, emoji, hex colour and description), and `nmToAcousticHz` (40-octave optical-to-acoustic frequency conversion `(2.998e8 / (nm * 1e-9)) / 2^40`).
- **WLS-authored (WLS-CORE/1):** every cut-off, channel formula, band name, emoji, hex colour, description and acoustic conversion formula lives in `rgb(nm)`, `band(nm)` and `acousticHz(nm)` (`shared/wls-ce-code-writer-rule.ts`, `CE_CODE_WRITER_RULE_SOURCE`).
- **Host adapter (TypeScript):** accepts finite numbers within ±1,000,000,000 (and `|nm| >= 40` for `acousticHz` so intermediate optical frequency `c / λ` stays within WLS's exact safe integer range), invokes the WLS field, validates the returned `{ r, g, b }`, `{ name, emoji, color, desc }` or finite number, formats `rgb(r,g,b)` with `Math.round`, and caches up to 1,024 entries per function (returning fresh copies for object results). NaN, infinity, non-numbers, values beyond ±1,000,000,000 and `<40 nm` acoustic inputs stay on the previous rules.
- **Not moved:** CE table encoding, source character maps, Web Audio synthesis, accounts, routes, proofs and stored records.
- **Rollback:** set `CE_CODE_WRITER_RULE_IMPLEMENTATION` to `"typescript"`; the previous rules are retained unchanged as `legacyCeCodeWriterRgb`, `legacyCeCodeWriterBand` and `legacyCeCodeWriterAcousticHz`.

### Evidence

- Identical results against the previous rules across all three fields (Node.js tests): every 0.01 nm from 300 to 900 nm (60,001 values); all 12 cut-offs (380, 440, 450, 490, 510, 520, 565, 580, 590, 625, 645 and 780 nm) and their 8 nearest floating-point neighbours on each side; 50,008 random and extreme values, including signed zeros and tiny values.
- Real execution: editing the WLS source for `rgb`, `band` or `acousticHz` changes the result. No effects, output or capabilities; wrong argument types are refused.
- Limits: at most 39 VM cycles for `rgb`, 34 for `band` and 14 for `acousticHz` (test bound 45).
- The public `/ce-code-writer` page compiles and renders in the development server. Physical phones and older affordable phones were not tested.
- Tests: `server/wls-ce-code-writer-rule.test.ts` (8 tests).

These are shared-runtime results, not an independently implemented VM.

## Migration 15 — Shared seven-band label and colour consumers (3 December 2026)

- **Approved by:** founder, 3 December 2026 (agreed to complete Stage 3 migrations before starting Stage 4 mobile work).
- **What moved:** duplicate hand-typed `nmToBand` and `nmToColor` display helpers on three pages — `/wavelength-lang` (protected page; only the two helper bodies changed), `/mobile-sdk` and `/divergence-test` — now call `contractAppBand` and `contractAppColor` (`shared/wls-contract-app-label-rule.ts`), reusing the existing WLS-CORE/1 `band(nm)` (Migration 9) and `color(nm)` (Migration 10) rules without adding a second copy.
- **WLS-authored (WLS-CORE/1):** unchanged Migration 9 `band(nm)` (`SYSTEM`, `AUTH`, `STREAM`, `LOGIC`, `INTERFACE`, `EVENT`, `STORAGE`, cut-offs at 450, 495, 520, 565, 590 and 625 nm) and Migration 10 `color(nm)` (`#8b00ff`, `#2563eb`, `#06b6d4`, `#16a34a`, `#ca8a04`, `#ea580c`, `#dc2626`).
- **Host adapter (TypeScript):** unchanged `contractAppBand` and `contractAppColor` adapters (finite ±1,000,000,000 nm range check, return-value validation, 1,024-entry cache; out-of-range inputs stay on the retained previous rules).
- **Not moved:** transpiler/compiler logic, SDK snippets, dynamical-system routing simulation, accounts, routes, proofs and stored records.
- **Rollback:** set `CONTRACT_APP_LABEL_RULE_IMPLEMENTATION` to `"typescript"` (or restore the previous inline helper bodies); `legacyContractAppBand` and `legacyContractAppColor` remain unchanged.

### Evidence

- Full differential parity for `contractAppBand` and `contractAppColor` (60,001 grid values, all 6 cut-offs and their 8 nearest floating-point neighbours on each side, 50,009 random/extreme values, cache parity, real WLS execution, zero capabilities/effects, and consumer wiring checks for all three pages): `server/wls-contract-app-label-rule.test.ts` (12 tests).
- The public `/wavelength-lang`, `/mobile-sdk` and `/divergence-test` pages compile and render in the development server. Physical phones and older affordable phones were not tested.

These are shared-runtime results, not an independently implemented VM.

## Migration 16 — Shared seven-band label and colour consumers (core pipeline, VM & IDE) (3 December 2026)

- **Approved by:** founder, 3 December 2026 ("Yes" to continue straight into Migration 16).
- **What moved:** the remaining three duplicate hand-typed `nmToBand` and `nmToColor` display helpers — on `/ce-se-pipeline` (`client/src/pages/learn.tsx`, protected page; only the two helper bodies changed), `/wnsp-vm` (`client/src/pages/wnsp-vm.tsx`, protected page; only the two helper bodies changed) and `/spectral-ide` (`client/src/pages/spectral-ide.tsx`) — now call `contractAppBand` and `contractAppColor` (`shared/wls-contract-app-label-rule.ts`), reusing Migration 9 `band(nm)` and Migration 10 `color(nm)` without adding a second copy.
- **WLS-authored (WLS-CORE/1):** unchanged Migration 9 `band(nm)` (`SYSTEM`, `AUTH`, `STREAM`, `LOGIC`, `INTERFACE`, `EVENT`, `STORAGE`, cut-offs at 450, 495, 520, 565, 590 and 625 nm) and Migration 10 `color(nm)` (`#8b00ff`, `#2563eb`, `#06b6d4`, `#16a34a`, `#ca8a04`, `#ea580c`, `#dc2626`).
- **Host adapter (TypeScript):** unchanged `contractAppBand` and `contractAppColor` adapters (finite ±1,000,000,000 nm range check, return-value validation, 1,024-entry cache; out-of-range inputs stay on the retained previous rules).
- **Not moved:** CE–SE pipeline transpilation, WNSP VM bytecode execution, IDE project persistence, accounts, routes, proofs and stored records.
- **Rollback:** set `CONTRACT_APP_LABEL_RULE_IMPLEMENTATION` to `"typescript"` (or restore the previous inline helper bodies); `legacyContractAppBand` and `legacyContractAppColor` remain unchanged.

### Evidence

- Full differential parity for `contractAppBand` and `contractAppColor` plus consumer wiring checks covering all six shared consumer pages (Migrations 15 and 16): `server/wls-contract-app-label-rule.test.ts` (15 tests).
- The public `/ce-se-pipeline`, `/wnsp-vm` and `/spectral-ide` pages compile and render in the development server. Physical phones and older affordable phones were not tested.

These are shared-runtime results, not an independently implemented VM.

## Migration 17 — Shared visible-spectrum RGB consumers (3 December 2026)

- **Approved by:** founder, 3 December 2026 ("Yes proceed" to continue into Migration 17).
- **What moved:** duplicate hand-typed `wlToRgb` display helpers on `/nexus-command` (`client/src/pages/nexus-command.tsx`) and `/encoding-lab` (`client/src/pages/encoding-lab.tsx`) now call `ceCodeWriterRgb` (`shared/wls-ce-code-writer-rule.ts`), reusing Migration 14's WLS-CORE/1 `rgb(nm)` rule without adding a second copy.
- **WLS-authored (WLS-CORE/1):** unchanged Migration 14 `rgb(nm)` (visible-spectrum RGB colour across 380–780 nm, cut-offs at 380, 440, 490, 510, 580, 645 and 780 nm).
- **Host adapter (TypeScript):** unchanged `ceCodeWriterRgb` adapter (finite ±1,000,000,000 nm check, `{ r, g, b }` validation, `Math.round` formatting, 1,024-entry cache; out-of-range inputs stay on `legacyCeCodeWriterRgb`).
- **Not moved:** constitution status polling, command controls, encoding lab description/encoding tools, accounts, routes, proofs and stored records.
- **Rollback:** set `CE_CODE_WRITER_RULE_IMPLEMENTATION` to `"typescript"` (or restore the previous inline helper bodies); `legacyCeCodeWriterRgb` remains unchanged.

### Evidence

- Full differential parity for `ceCodeWriterRgb` (60,001 grid values, all cut-offs and 8 nearest floating-point neighbours on each side, 50,008 random/extreme values, cache parity, real WLS execution, zero capabilities/effects) plus consumer wiring checks for `/nexus-command` and `/encoding-lab`: `server/wls-ce-code-writer-rule.test.ts` (10 tests).
- The public `/nexus-command` and `/encoding-lab` pages compile and render in the development server. Physical phones and older affordable phones were not tested.

These are shared-runtime results, not an independently implemented VM.

## Migration 18 — Shared seven-band label consumers (router, search & SOP) (3 December 2026)

- **Approved by:** founder, 3 December 2026 ("Proceed" to continue into Migration 18).
- **What moved:** duplicate hand-typed `nmToBand` display helpers on `/spectral-router` (`client/src/pages/spectral-router.tsx`), `/spectral-search` (`client/src/pages/spectral-search.tsx`) and `/sop` (`client/src/pages/sop.tsx`) now call `contractAppBand` (`shared/wls-contract-app-label-rule.ts`), reusing Migration 9's WLS-CORE/1 `band(nm)` rule without adding a second copy. Their separate page-specific colour palettes (`nmToColor`) remain unchanged.
- **WLS-authored (WLS-CORE/1):** unchanged Migration 9 `band(nm)` (`SYSTEM`, `AUTH`, `STREAM`, `LOGIC`, `INTERFACE`, `EVENT`, `STORAGE`, cut-offs at 450, 495, 520, 565, 590 and 625 nm).
- **Host adapter (TypeScript):** unchanged `contractAppBand` adapter (finite ±1,000,000,000 nm range check, return-value validation, 1,024-entry cache; out-of-range inputs stay on `legacyContractAppBand`).
- **Not moved:** page-specific `nmToColor` palettes, packet routing simulation, search ranking, SOP negotiation API calls, accounts, routes, proofs and stored records.
- **Rollback:** set `CONTRACT_APP_LABEL_RULE_IMPLEMENTATION` to `"typescript"` (or restore the previous inline `nmToBand` bodies); `legacyContractAppBand` remains unchanged.

### Evidence

- Full differential parity for `contractAppBand` plus consumer wiring checks covering all three pages: `server/wls-contract-app-label-rule.test.ts` (18 tests).
- The public `/spectral-router`, `/spectral-search` and `/sop` pages compile and render in the development server. Physical phones and older affordable phones were not tested.

These are shared-runtime results, not an independently implemented VM.

## Migration 19 — Shared SpectralVisuals RGB colour rule (4 December 2026)

- **Approved by:** founder, 4 December 2026 (chose "Continue Stage 3 Migration 19 (recommended)").
- **What moved:** the shared `nmToRgb(nm)` helper in `client/src/components/spectral-visuals.tsx` (`SpectralPanel`, `RhythmGrid`, `CharTable`, used across `/encoding-lab`, `/wnsp-vm`, `/ce-code-writer` and `/spectral-workspace`).
- **WLS-authored (WLS-CORE/1):** every cut-off (0, 380, 440, 490, 510, 580, 645 and 780 nm), neutral dark swatch (`rgb(40,44,52)`), 0.85 boost and 10% ambient lift lives in `rgb(nm)` (`shared/wls-spectral-visuals-rule.ts`, `SPECTRAL_VISUALS_RGB_RULE_SOURCE`).
- **Host adapter (TypeScript):** accepts finite numbers within ±1,000,000,000, invokes `rgb(nm)`, validates the returned `{ r, g, b }` channels, formats `rgb(r,g,b)` with `Math.round`, and caches up to 1,024 entries. NaN, Infinity, non-numbers and values beyond ±1,000,000,000 stay on `legacySpectralVisualsRgb`.
- **Not moved:** CE table lookup, scientific-notation formatting, React rendering, accounts, routes, proofs and stored records.
- **Rollback:** set `SPECTRAL_VISUALS_RGB_RULE_IMPLEMENTATION` to `"typescript"`; the previous rule is retained unchanged as `legacySpectralVisualsRgb`.

### Evidence

- Identical results against the previous rule (Node.js tests): every 0.01 nm from 300 to 900 nm (60,001 values); all 8 cut-offs (0, 380, 440, 490, 510, 580, 645 and 780 nm) and their 8 nearest floating-point neighbours on each side; 50,009 random/extreme/signed-zero values; fallback checks; cache parity; real WLS execution; zero capabilities/effects; and component wiring check: `server/wls-spectral-visuals-rule.test.ts` (9 tests).
- Pages using `SpectralVisuals` (`/wnsp-vm` and `/ce-code-writer`) compile and render in the development server. Physical phones and older affordable phones were not tested.

These are shared-runtime results, not an independently implemented VM.

## Migration 20 — Shared dimmed-edge visible-spectrum RGB colour rule (4 December 2026)

- **Approved by:** founder, 4 December 2026 ("build migration 20 and publish 12-20 then proceed to build local saved checkpoint in wls-verify.live next").
- **What moved:** the shared dimmed-edge visible-spectrum RGB helpers on `/start` (`nmToRgb` in `client/src/pages/start.tsx`) and `/protocol` (`wlToRgb` in `client/src/pages/protocol.tsx`).
- **WLS-authored (WLS-CORE/1):** every cut-off (380, 420, 440, 490, 510, 580, 645, 700 and 780 nm), channel formula and 0.6 edge dimming factor below 420 nm and above 700 nm lives in `rgb(nm)` (`shared/wls-dimmed-spectrum-rgb-rule.ts`, `DIMMED_SPECTRUM_RGB_RULE_SOURCE`).
- **Host adapter (TypeScript):** accepts finite numbers within ±1,000,000,000, invokes `rgb(nm)`, validates the returned `{ r, g, b }` channels, formats `rgb(r,g,b)` with `Math.round`, and caches up to 1,024 entries. NaN, Infinity, non-numbers and values beyond ±1,000,000,000 stay on `legacyDimmedSpectrumRgb`.
- **Not moved:** CE table lookup, physics frequency/energy/mass calculations, React rendering, accounts, routes, proofs and stored records.
- **Rollback:** set `DIMMED_SPECTRUM_RGB_RULE_IMPLEMENTATION` to `"typescript"`; the previous rule is retained unchanged as `legacyDimmedSpectrumRgb`.

### Evidence

- Identical results against the previous rule (Node.js tests): every 0.01 nm from 300 to 900 nm (60,001 values); all 9 cut-offs (380, 420, 440, 490, 510, 580, 645, 700 and 780 nm) and their 8 nearest floating-point neighbours on each side; 50,009 random/extreme/signed-zero values; fallback checks; cache parity; real WLS execution; zero capabilities/effects; and consumer wiring checks for `/start` and `/protocol`: `server/wls-dimmed-spectrum-rgb-rule.test.ts` (9 tests).
- Public `/start` and `/protocol` pages compile and render in the development server. Physical phones and older affordable phones were not tested.

These are shared-runtime results, not an independently implemented VM.

## Photonic Ledger blocks in the shared workflow (2 December 2026)

Not a rule migration. Each Photonic Ledger block (except the fixed genesis
block) now has an **Export proof** action that uses the existing shared build
workflow: launch → private receipt → consented proof export → WLS Verifier
replay. No second proof system was added and no public block is created.

- **Program:** generated on the visitor's device
  (`client/src/lib/photonic-ledger-proof.ts`). It includes the band, WDM and
  coherence rule sources from migrations 1, 6 and 5 unchanged, and states the
  remaining block arithmetic in WLS: the character-table wavelength sum and
  mean, the OAM sum (written in WLS-CORE/1 here, because the migration 4
  source is WLS-CORE/2, which builds do not accept), and the anchor average.
  WLS-CORE/1 builds have no literal lists or character reading, so each
  character code is written out as its own program line.
- **What it proves:** this payload, under these rules, gives exactly this
  block's mean wavelength, Ψ channel numbers, band, anchor and coherence with
  the stated previous anchor. The page runs the exact program locally and
  offers no proof unless every value matches the block shown.
- **What it does not prove:** acceptance by any network or device; the real
  time (the device clock sets it); the previous anchor (taken as given); the
  text-to-character-code conversion; 3-decimal rounding (checked to within
  0.0005 nm); and the transaction ID and block fingerprint, which are still
  computed by host code. Demonstration blocks only; no money, wallet or fee.
- **Privacy:** nothing leaves the device until the signed-in visitor approves
  the compiled program and selects Launch build; that sends the payload, as a
  program, to NexusOS for a private receipt.
- **Signing:** Preview pilot key only, as approved by the founder. These proofs
  verify in the Preview copy of WLS Verifier; wls-verify.live does not accept
  them yet.
- **Limits:** about 129 characters per block (2,048-cycle VM limit). Longer
  payloads are refused with a plain message. *Superseded 8 December 2026: see
  "Photonic Ledger proofs of full-length entries" below.*
- **Evidence:** a block rebuilt from saved payloads and times was launched
  through the real build routes, exported, verified with a pinned fixture key
  and replayed to the same result; no public block or wallet row changed
  (`server/wls-build-launch.postgres.integration.test.ts`). Local tests:
  `client/src/lib/photonic-ledger-proof.test.ts` (4 tests) and
  `client/src/components/photonic-ledger-proof-panel.test.tsx` (wording, no
  request before sign-in and launch). The signed-in page was not visually
  checked in a browser.

These are shared-runtime results, not an independently implemented VM.

## Photonic Ledger proofs of full-length entries (8 December 2026)

Not a rule migration. Ledger proof programs now use the opt-in
`WLS-CORE-TEXT/1` build profile (`docs/wls-core-text.md`): WLS reads the
payload itself, 256 characters at a time inside a loop, instead of having each
character code written out by the host.

- **Limits:** any single entry up to the 4,096-character ledger limit can be
  proven within the unchanged 2,048-cycle limit (a full 4,096-character entry
  uses about 1,430 cycles; a short entry about 300). A block with several long entries can still pass
  the limit and is refused; nothing is truncated.
- **What it proves now also includes** the conversion of text to character
  codes, which WLS performs under the documented code rule.
- **Equivalence:** for short payloads (ASCII, escapes, emoji, lone surrogates,
  decomposed accents) the looped program gives exactly the values of the
  previous one-line-per-character WLS-CORE/1 program
  (`client/src/lib/photonic-ledger-proof.test.ts`).
- **Evidence:** a reloaded block with a 4,096-character entry was launched
  through the real build routes, exported, verified with a pinned fixture key
  and replayed to the same result
  (`server/wls-build-launch.postgres.integration.test.ts`). Signing remains the
  Preview pilot key; wls-verify.live does not accept these proofs yet. The
  signed-in page was not visually checked in a browser.

## Stage 4 — step 1, scoped: Photonic Ledger history check (2 December 2026)

Not a rule migration and not Stage 3 completion; Stage 3 continues in parallel
and is not recorded as concluded.

- **Approved by:** founder, 2 December 2026 (start Stage 4 with the Photonic
  Ledger demonstration blocks).
- **What was added:** a versioned whole-history export,
  PHOTONIC-LEDGER-HISTORY/1 (`docs/photonic-ledger-history.md`). **Export history**
  on the Photonic Ledger page saves a `.wlshistory` file built on the device from
  the saved payloads and times: record domain, canonical genesis bytes and
  SHA-256 fingerprint, numbered version-1 blocks with commitments and
  previous-block links, the declared head, and an optional checkpoint signed with
  a disposable P-256 key created for that export (also saved separately as a
  `.wlscheckpoint`). Nothing is uploaded.
- **Separate checker:** **Check history** in WLS Verifier
  (`artifacts/wls-verifier/src/history-check.ts`) runs offline, has its own
  canonical encoding and pinned genesis, and imports no NexusOS code. It
  recomputes every link and commitment and gives pass or fail with a reason. It
  can compare two histories and says plainly that two consistent histories
  sharing the genesis are not automatically authoritative.
- **Rejected:** deletion, reordering, a changed block (including a fully
  re-linked one against a checkpoint), a substituted domain or genesis,
  truncation presented as complete, a fork that disagrees with a supplied
  checkpoint, an edited or key-swapped checkpoint, unknown versions and
  non-canonical encoding.
- **Not proven:** who may write history; finality or consensus; the real time
  (device clock); network acceptance; Bitcoin settlement. Checkpoint keys are
  disposable and not trusted by the verifier; no live issuer key is used.
- **Not decided (needs founder approval plus independent and governance
  reviews):** who writes history, who witnesses checkpoints, quorum, fork choice
  and finality. The transaction ID and block fingerprint stay in host code.
- **Release:** published on 3 December 2026. Release `38c4b9cc…` (rebuilt
  from the merged source and byte-identical to the candidate) serves
  wls-verify.live, and wnsp.io serves Export history. Live checks: the hosted
  bytes and headers match, and exported histories were checked in headless
  Chromium, on desktop Chrome and on an Android phone (see
  `docs/wls-verifier-mirrors.md`).
- **Rollback:** remove the Export history button and the Check history section;
  no saved ledger data, account, server record or proof depends on them.

### Evidence

- 29 committed disposable vectors (6 pass, 23 fail with a stated reason) and 2
  history pairs (same-genesis fork; prefix extension):
  `tests/fixtures/photonic-ledger-history-vectors.json`.
- Node.js: `scripts/photonic-ledger-history.test.ts` (43 tests, including maximum-size 500-block round trips with escaped and multibyte payloads, oversized-file refusal,
  exporter → checker round trips, a new key per export, refusal of unsavable
  commits, and a check that the checker has no imports).
- Page wording and local saving with no request:
  `client/src/components/photonic-ledger-history-export.test.tsx`.
- Native Chromium 155, Firefox 157 and WebKit 27.2, loopback only, all other
  requests refused: every vector and pair gave the expected verdict and reason
  (`npm run test:browser-photonic-ledger-history`).
- The Verifier's Check history section was exercised in the Preview build with
  saved files (consistent pair reported as a fork with neither authoritative;
  fork against a supplied checkpoint refused). The ledger page is behind sign-in
  and was not visually checked. Physical phones and older affordable phones were
  not tested.

This is shared-origin Preview evidence and a checker written in the same
repository, not an independently maintained checker, independent review,
finality or consensus.
