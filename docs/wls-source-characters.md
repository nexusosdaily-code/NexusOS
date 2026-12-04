# WLS-SRC-CHAR/1 — exact character-to-wavelength map of program source

Added 3 December 2026 at the founder's direction ("A. But the new function must
work throughout the project's pages that build or encode programs or software").

## What it does

Every character of a program's source (any language, symbol or writing system)
gets its own coordinates and wavelengths, and the map is written as
WavelengthScript comment lines. The exact original source can be rebuilt from
the map. Module: `shared/wls-source-characters.ts`.

It builds on the existing reversible profile `ce-utf8-coordinate-v1`
(`shared/unicode-ce.ts`): each UTF-8 byte is one coordinate, `wdm` 0–127 picks
the CE128 wavelength bin (nm = 380 + wdm × 3.125) and `oam` stores the byte's
high bit. Printable ASCII characters therefore keep their CE128 wavelength and
use one coordinate; other characters use 2–4.

```
// WLS-SRC-CHAR/1 base=ce-utf8-coordinate-v1 chars=4 bytes=6 lines=2
// nm = 380 + wdm × 3.125 · ^ = high-bit byte · . joins bytes of one character · comment-only, not executed
// L1 72 105
// L2 ^100.^56.^45
```

That is `Hi`, a new line, then `中`. One `// L<n>` line per source line;
characters are separated by spaces; tabs and carriage returns appear as their
own tokens (9, 13).

## Why it was needed

Names in translated programs are labelled by the older
`vm-printable-ascii-average-v1` rule, which averages the characters after
upper-casing them. Different names can get the same label (`ab`, `BA` and `Ab`
all do), so source cannot be rebuilt from those labels. That rule and its
outputs are unchanged; account addresses, ledger mappings and saved proofs are
not affected.

## Where it appears

A collapsible **Character → wavelength map** panel
(`client/src/components/source-character-map-panel.tsx`) on every page that
builds or encodes programs or text:

- CE-SE pipeline (`/ce-se-pipeline`) — the source being translated
- Spectral IDE — imported source and the editor source
- WNSP VM (`/wnsp-vm`) — the VM source
- WavelengthScript language page (`/wavelength-lang`) — transpiler and compiler sources
- Contract App (`/app/:slug`) — the contract source
- CE Code Writer (`/ce-code-writer`) — live text, generated code and the lint source
- Encode (`/encode`) — the input

The panel is computed only when opened, on the device; nothing is sent. It
shows each character's line and column, code point, coordinates and
wavelengths (first 200 in the table; the map covers all), an exact rebuild
check, Copy and Download (`.wlschars`), and a **Rebuild** box that parses a
pasted map back to source.

## Rules and limits

- Up to 65,536 UTF-8 bytes (the base profile limit).
- Unpaired UTF-16 surrogates are refused rather than replaced.
- Parsing is strict: wrong profile, changed legend, wrong counts, missing,
  extra or renumbered lines, non-canonical or out-of-range tokens, a token that
  is not exactly one character, and invalid UTF-8 are all refused.
- A rearranged but well-formed map rebuilds a *different* source; the map
  proves exact reversibility, not authorship. It carries no signature.
- The map is comment-only text. It is not compiled or executed, is not given to
  the VM, and grants no authority. It does not change how any translator or
  compiler works. It is a software encoding, not a claim about physical
  optical channels.
- Server translation API responses (`POST /api/dev/transpile` and
  `POST /api/ide/transpile`) also return `character_map` (`profile`,
  `base_profile`, `character_count`, `byte_count`, `line_count`, `wls`)
  alongside `wavelength_script`, leaving `wavelength_script`, auth and rate
  limits unchanged. Inputs with unpaired surrogates or more than 65,536 UTF-8
  bytes are refused with HTTP 400.

## Evidence

- `server/wls-source-characters.test.ts` (11 tests): every printable ASCII
  character has its own wavelength; names the averaged rule merges are
  distinguished; exact round trips for programs, Unicode, emoji sequences,
  BOM, control characters, CRLF and trailing newlines; every UTF-8 width
  boundary and a sample across all Unicode planes; maximum size and refusal
  above it; refusal of surrogates and of 17 kinds of changed or malformed map.
- `server/conversion-route-safety.test.ts`: verifies `character_map` on both
  `POST /api/dev/transpile` and `POST /api/ide/transpile` across Python,
  JavaScript and encoding-preview languages, exact rebuild via
  `parseSourceCharacterWLS`, separation from `wavelength_script`, and HTTP 400
  refusal for unpaired surrogates and >65,536-byte UTF-8 inputs.
- `client/src/components/source-character-map-panel.test.tsx` (4 tests): no
  work until opened, no network request, exact check shown, paste-rebuild and
  refusal, and presence on every listed page.
