/**
 * WLS-SRC-CHAR/1 — exact, reversible character-to-wavelength map of program
 * source text, written as WavelengthScript comment lines.
 *
 * Built on the existing reversible `ce-utf8-coordinate-v1` profile: each UTF-8
 * byte of a character is one coordinate (wdm 0–127 = CE128 wavelength bin,
 * oam = the byte's high bit). ASCII characters keep their CE128 wavelength.
 *
 * This is a software encoding. It does not replace or change the older
 * averaged name labels (`vm-printable-ascii-average-v1`), account addresses,
 * ledger mappings or saved proofs, and it is not a claim about physical
 * optical channels. The map is comment-only WLS text: it is not compiled or
 * executed and grants no authority.
 */
import { CE_TABLE } from "./wnsp-model";
import { encodeUnicodeCE, decodeUnicodeCE, UNICODE_CE_PROFILE, UNICODE_CE_MAX_BYTES } from "./unicode-ce";

export const SOURCE_CHAR_PROFILE = "WLS-SRC-CHAR/1";
export const SOURCE_CHAR_BASE_PROFILE = UNICODE_CE_PROFILE;
export const SOURCE_CHAR_MAX_BYTES = UNICODE_CE_MAX_BYTES;
/** Rendered map text limit: header plus at most 5 characters per byte plus line prefixes. */
export const SOURCE_CHAR_MAX_MAP_LENGTH = 8 * SOURCE_CHAR_MAX_BYTES + 1024;

export interface SourceCharacterByte { wdm: number; oam: 0 | 1; nm: number }
export interface SourceCharacter {
  /** Zero-based position in Unicode characters (code points). */
  index: number;
  /** One-based source line and column (column counts code points). */
  line: number;
  column: number;
  char: string;
  codePoint: number;
  bytes: SourceCharacterByte[];
}
export interface SourceCharacterMap {
  profile: typeof SOURCE_CHAR_PROFILE;
  baseProfile: typeof SOURCE_CHAR_BASE_PROFILE;
  characterCount: number;
  byteCount: number;
  lineCount: number;
  characters: SourceCharacter[];
}

export class SourceCharacterError extends Error {
  constructor(message: string) { super(message); this.name = "SourceCharacterError"; }
}
const fail = (message: string): never => { throw new SourceCharacterError(message); };

/** CE128 wavelength (nm) of one coordinate; the same value the base profile uses. */
export function sourceByteWavelength(wdm: number): number {
  if (!Number.isInteger(wdm) || wdm < 0 || wdm > 127) fail("Coordinate wdm must be 0–127");
  return CE_TABLE[wdm];
}

function frames(source: string) {
  if (typeof source !== "string") fail("Source must be text");
  try { return encodeUnicodeCE(source).frames; }
  catch (error) { return fail((error as Error).message); }
}

/** Per-character map with line/column positions. Throws on unpaired surrogates or oversize input. */
export function mapSourceCharacters(source: string): SourceCharacterMap {
  const all = frames(source);
  const characters: SourceCharacter[] = [];
  let offset = 0, line = 1, column = 1, index = 0;
  for (const char of source) {
    const codePoint = char.codePointAt(0)!;
    const width = codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
    const bytes = all.slice(offset, offset + width).map(f => ({ wdm: f.wdm, oam: f.oam as 0 | 1, nm: CE_TABLE[f.wdm] }));
    characters.push({ index: index++, line, column, char, codePoint, bytes });
    offset += width;
    if (char === "\n") { line++; column = 1; } else column++;
  }
  if (offset !== all.length) fail("Internal byte count mismatch");
  return {
    profile: SOURCE_CHAR_PROFILE, baseProfile: SOURCE_CHAR_BASE_PROFILE,
    characterCount: characters.length, byteCount: all.length, lineCount: line, characters,
  };
}

/** `wdm` for oam 0, `^wdm` for oam 1; bytes of one character joined by `.`. */
function characterToken(bytes: readonly { wdm: number; oam: number }[]): string {
  return bytes.map(b => (b.oam ? "^" : "") + b.wdm).join(".");
}

/**
 * Render the map as WLS comment lines. One `// L<n>` line per source line
 * (split on "\n"; the newline itself is implied). Characters are separated by
 * spaces. Carriage returns and tabs appear as their own tokens (13, 9).
 */
export function renderSourceCharacterWLS(source: string): string {
  const map = mapSourceCharacters(source);
  const lines: string[][] = [[]];
  for (const c of map.characters) {
    if (c.char === "\n") lines.push([]);
    else lines[lines.length - 1].push(characterToken(c.bytes));
  }
  return [
    `// ${SOURCE_CHAR_PROFILE} base=${SOURCE_CHAR_BASE_PROFILE} chars=${map.characterCount} bytes=${map.byteCount} lines=${lines.length}`,
    `// nm = 380 + wdm × 3.125 · ^ = high-bit byte · . joins bytes of one character · comment-only, not executed`,
    ...lines.map((tokens, i) => `// L${i + 1}${tokens.length ? " " + tokens.join(" ") : ""}`),
  ].join("\n");
}

const HEADER = /^\/\/ WLS-SRC-CHAR\/1 base=ce-utf8-coordinate-v1 chars=(0|[1-9]\d{0,5}) bytes=(0|[1-9]\d{0,5}) lines=([1-9]\d{0,5})$/;
const LEGEND = "// nm = 380 + wdm × 3.125 · ^ = high-bit byte · . joins bytes of one character · comment-only, not executed";
const BYTE = /^(\^?)(0|[1-9]\d{0,2})$/;

/** Strictly parse a rendered map back to the exact original source. Any change, gap or extra text is refused. */
export function parseSourceCharacterWLS(text: string): string {
  if (typeof text !== "string") fail("Character map must be text");
  if (text.length > SOURCE_CHAR_MAX_MAP_LENGTH) fail("Character map is too large");
  const rows = text.split("\n");
  const header = HEADER.exec(rows[0] ?? "");
  if (!header) fail("Missing or unsupported WLS-SRC-CHAR/1 header");
  if (rows[1] !== LEGEND) fail("Missing or changed WLS-SRC-CHAR/1 legend line");
  const [chars, byteCount, lineCount] = [Number(header![1]), Number(header![2]), Number(header![3])];
  if (byteCount > SOURCE_CHAR_MAX_BYTES) fail("Declared byte count exceeds the limit");
  if (rows.length - 2 !== lineCount) fail(`Expected ${lineCount} source lines, found ${rows.length - 2}`);
  const out: { wdm: number; oam: number; pol: "H" }[] = [];
  let characterCount = 0;
  for (let i = 0; i < lineCount; i++) {
    const row = rows[i + 2];
    const prefix = `// L${i + 1}`;
    if (row === prefix) { /* empty line */ }
    else if (row.startsWith(prefix + " ")) {
      for (const token of row.slice(prefix.length + 1).split(" ")) {
        const parts = token.split(".");
        if (!token || parts.length > 4) fail(`Malformed character token on line ${i + 1}`);
        const charBytes = parts.map(part => {
          const m = BYTE.exec(part);
          if (!m || Number(m[2]) > 127) fail(`Malformed byte "${part}" on line ${i + 1}`);
          return { wdm: Number(m![2]), oam: m![1] ? 1 : 0, pol: "H" as const };
        });
        // One token must be exactly one UTF-8 character with no newline.
        const single = decodeOne(charBytes, i + 1);
        if (single === "\n") fail(`Newline token is not allowed inside line ${i + 1}`);
        if (characterToken(charBytes) !== token) fail(`Non-canonical token on line ${i + 1}`);
        out.push(...charBytes);
        characterCount++;
        if (out.length > SOURCE_CHAR_MAX_BYTES) fail("Character map exceeds the byte limit");
      }
    } else fail(`Line ${i + 1} must start with "${prefix}"`);
    if (i < lineCount - 1) { out.push({ wdm: 10, oam: 0, pol: "H" }); characterCount++; }
  }
  if (out.length !== byteCount) fail(`Declared ${byteCount} bytes, found ${out.length}`);
  if (characterCount !== chars) fail(`Declared ${chars} characters, found ${characterCount}`);
  try { return decodeUnicodeCE({ profile: UNICODE_CE_PROFILE, frames: out }); }
  catch (error) { return fail((error as Error).message); }
}

function decodeOne(bytes: { wdm: number; oam: number; pol: "H" }[], line: number): string {
  let decoded: string;
  try { decoded = decodeUnicodeCE({ profile: UNICODE_CE_PROFILE, frames: bytes }); }
  catch { return fail(`Invalid character bytes on line ${line}`); }
  if ([...decoded].length !== 1) fail(`Each token must be exactly one character (line ${line})`);
  return decoded;
}

/** Render, parse back and confirm the exact source is rebuilt. */
export function verifySourceCharacterRoundTrip(source: string): { map: string; exact: boolean } {
  const map = renderSourceCharacterWLS(source);
  return { map, exact: parseSourceCharacterWLS(map) === source };
}
