import { describe, expect, it, vi } from "vitest";
import { createCachedUnicodeNameSearch } from "./unicode-name-search-cache";
import { collectUnicodeNameMatches, searchUnicodeNames, UNICODE_NAMES_VERSION } from "@shared/unicode-character-names";

describe("bounded Unicode scalar-match cache", () => {
  it("scans once across normalized query pages, returns isolated arrays and evicts least-recently-used queries", () => {
    const collect = vi.fn(() => Uint32Array.from({ length: 130 }, (_, i) => i));
    const search = createCachedUnicodeNameSearch(collect);
    const first = search(" cjk ", 0);
    first.points[0] = -1;
    expect(search("CJK", 64)).toEqual({ points: Array.from({ length: 64 }, (_, i) => i + 64), total: 130 });
    expect(search("cjk").points[0]).toBe(0);
    expect(collect).toHaveBeenCalledTimes(1);
    search("b"); search("cjk"); search("c"); search("cjk");
    expect(collect).toHaveBeenCalledTimes(3);
    search("b");
    expect(collect).toHaveBeenCalledTimes(4);
  });
  it("bounds total cached scalars as well as query count; oversized results are never cached", () => {
    const collect = vi.fn((q: string) => new Uint32Array(q === "oversize" ? 200_001 : 100_001));
    const search = createCachedUnicodeNameSearch(collect);
    search("a"); search("b"); search("a");
    expect(collect).toHaveBeenCalledTimes(3);
    search("oversize"); search("oversize");
    expect(collect).toHaveBeenCalledTimes(5);
    search("a");
    expect(collect).toHaveBeenCalledTimes(5);
  });
  it("does not scan empty queries, caches misses, and validates before using cached pages", () => {
    const collect = vi.fn(() => new Uint32Array());
    const search = createCachedUnicodeNameSearch(collect);
    expect(search(" ")).toEqual({ points: [], total: 0 });
    search("none"); search(" NONE ");
    expect(collect).toHaveBeenCalledTimes(1);
    for (const offset of [-1, 0.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) expect(() => search("none", offset)).toThrow();
    for (const limit of [0, 65, 1.2]) expect(() => search("none", 0, limit)).toThrow();
    expect(() => search("x".repeat(121))).toThrow("120");
  });
  it("preserves exact Unicode 17 substring/alias semantics, ordering, totals and page boundaries", () => {
    expect(UNICODE_NAMES_VERSION).toBe("17.0.0");
    const search = createCachedUnicodeNameSearch();
    for (const query of [
      "CUNEIFORM", " Cjk Unified Ideograph ", "hangul syllable hih", "line feed",
      "PRESENTATION FORM FOR VERTICAL RIGHT WHITE LENTICULAR BRACKET",
      "EGYPTIAN HIEROGLYPH A001", "TANGUT IDEOGRAPH-17000", "SNOWMAN",
      "NUL", "LATIN SMALL LETTER A", "é", "e\u0301", "𓀀", "א", "ß".repeat(120), "not a name",
    ]) {
      const expected = searchUnicodeNames(query);
      expect(search(query)).toEqual(expected);
      for (const offset of [64, Math.max(0, expected.total - 1), expected.total, Number.MAX_SAFE_INTEGER]) {
        expect(search(query, offset)).toEqual(searchUnicodeNames(query, offset));
      }
      const all = collectUnicodeNameMatches(query);
      expect(all.length).toBe(expected.total);
      expect([...all].every((point, i) => i === 0 || point > all[i - 1])).toBe(true);
      expect([...all].every(point => point < 0xD800 || point > 0xDFFF)).toBe(true);
    }
    expect(search("line feed").points).toContain(10);
    expect(search("EGYPTIAN HIEROGLYPH A001").points).toContain(0x13000);
    expect(search("hangul syllable hih").points).toContain(0xD7A3);
  }, 15_000);
});
