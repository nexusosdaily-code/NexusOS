import { describe, it, expect } from "vitest";
import {
  mapSourceCharacters, renderSourceCharacterWLS, parseSourceCharacterWLS, verifySourceCharacterRoundTrip,
  sourceByteWavelength, SOURCE_CHAR_MAX_BYTES, SOURCE_CHAR_PROFILE,
} from "@shared/wls-source-characters";
import { CE_TABLE, encodeVMName } from "@shared/wnsp-model";
import { encodeUnicodeCE } from "@shared/unicode-ce";

const roundTrip = (s: string) => expect(parseSourceCharacterWLS(renderSourceCharacterWLS(s))).toBe(s);

describe("WLS-SRC-CHAR/1 exact character map", () => {
  it("gives every printable ASCII character its own CE128 wavelength", () => {
    const seen = new Set<number>();
    for (let c = 32; c <= 126; c++) {
      const [entry] = mapSourceCharacters(String.fromCharCode(c)).characters;
      expect(entry.bytes).toEqual([{ wdm: c, oam: 0, nm: CE_TABLE[c] }]);
      expect(entry.bytes[0].nm).toBeCloseTo(380 + c * 3.125, 9);
      seen.add(entry.bytes[0].nm);
    }
    expect(seen.size).toBe(95);
  });

  it("distinguishes names the older averaged label cannot", () => {
    for (const [a, b] of [["ab", "BA"], ["ab", "Ab"], ["total", "TOTAL"]]) {
      expect(encodeVMName(a).psi).toBe(encodeVMName(b).psi);
      expect(renderSourceCharacterWLS(a)).not.toBe(renderSourceCharacterWLS(b));
    }
  });

  it("round-trips programs, Unicode, line endings and edge cases exactly", () => {
    const cases = [
      "", "\n", "\n\n", "x", "def add(a, b):\n    return a + b\n\nprint(add(3, 4))\n",
      "const s = `t${1}`;\r\nconsole.log(s)\r\n", "\tindent\t\r", "\uFEFFbom first", "a\u0000b\u007F",
      "名前 = \"中文\" # Русский", "𓀀 🧪 👩🏽‍💻 é é", "\u0080\u07FF\u0800\uFFFF\u{10000}\u{10FFFF}",
      "line without newline", " lead and trail ",
    ];
    for (const s of cases) roundTrip(s);
  });

  it("round-trips every code point boundary and a sample across all planes", () => {
    const points = [0, 1, 9, 10, 13, 31, 32, 126, 127, 128, 0x7FF, 0x800, 0xD7FF, 0xE000, 0xFFFD, 0xFFFF, 0x10000, 0x10FFFF];
    for (let cp = 0; cp <= 0x10FFFF; cp += 997) if (cp < 0xD800 || cp > 0xDFFF) points.push(cp);
    const text = points.map(cp => String.fromCodePoint(cp)).join("");
    roundTrip(text);
    const map = mapSourceCharacters(text);
    expect(map.byteCount).toBe(encodeUnicodeCE(text).frames.length);
    expect(map.characterCount).toBe([...text].length);
  });

  it("records one-based line and column positions in characters", () => {
    const m = mapSourceCharacters("a𓀀\nb");
    expect(m.characters.map(c => [c.char, c.line, c.column])).toEqual([["a", 1, 1], ["𓀀", 1, 2], ["\n", 1, 3], ["b", 2, 1]]);
    expect(m.lineCount).toBe(2);
    expect(m.characters[1].bytes.every(b => b.oam === 1)).toBe(true);
  });

  it("renders readable comment-only WLS text", () => {
    expect(renderSourceCharacterWLS("Hi\n中")).toBe([
      `// ${SOURCE_CHAR_PROFILE} base=ce-utf8-coordinate-v1 chars=4 bytes=6 lines=2`,
      "// nm = 380 + wdm × 3.125 · ^ = high-bit byte · . joins bytes of one character · comment-only, not executed",
      "// L1 72 105",
      "// L2 ^100.^56.^45",
    ].join("\n"));
  });

  it("is comment-only WLS text", () => {
    const map = renderSourceCharacterWLS("print(1)\n\nx = 2");
    expect(map.split("\n").every(line => line.startsWith("// "))).toBe(true);
  });

  it("handles the maximum size and refuses anything larger", () => {
    const max = "é".repeat(SOURCE_CHAR_MAX_BYTES / 2);
    expect(verifySourceCharacterRoundTrip(max).exact).toBe(true);
    expect(() => renderSourceCharacterWLS(max + "a")).toThrow(/limit/);
  });

  it("refuses unpaired surrogates rather than replacing them", () => {
    expect(() => renderSourceCharacterWLS("a\uD800b")).toThrow(/surrogate/);
    expect(() => renderSourceCharacterWLS("\uDC00")).toThrow(/surrogate/);
  });

  it("refuses changed, reordered, truncated or malformed maps", () => {
    const good = renderSourceCharacterWLS("ab\ncd");
    // Reordering gives a different valid source, never the original.
    expect(parseSourceCharacterWLS(good.replace("L1 97 98", "L1 98 97"))).toBe("ba\ncd");
    const rejects = [
      good.replace("WLS-SRC-CHAR/1", "WLS-SRC-CHAR/2"),
      good.replace("chars=5", "chars=6"),
      good.replace("bytes=5", "bytes=4"),
      good.replace("lines=2", "lines=3"),
      good.split("\n").slice(0, -1).join("\n"),
      good.replace("// L2", "// L3"),
      good.replace("L1 97 98", "L1 97  98"),
      good.replace("L1 97 98", "L1 97 098"),
      good.replace("L1 97 98", "L1 97 128"),
      good.replace("L1 97 98", "L1 97 10"),
      good.replace("L1 97 98", "L1 97.98"),
      good.replace("L1 97 98", "L1 ^100"),
      good.replace("L1 97 98", "L1 ^100.^56.^45.^1"),
      good.replace("L1 97 98", "L1 ^64.^1"),
      good.replace(/nm = .*/, "changed legend"),
      good + "\n// extra",
      "print(1)",
    ];
    for (const r of rejects) expect(() => parseSourceCharacterWLS(r)).toThrow();
  });

  it("validates wavelength lookups", () => {
    expect(sourceByteWavelength(0)).toBe(380);
    expect(sourceByteWavelength(127)).toBeCloseTo(776.875, 9);
    for (const bad of [-1, 128, 1.5, NaN]) expect(() => sourceByteWavelength(bad)).toThrow();
  });
});
