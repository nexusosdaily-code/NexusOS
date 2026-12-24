import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { ROUTE_META } from "./seo-meta";
import { WHITEPAPER_CONTENT } from "./whitepaper-content";

// Public wording must not claim that physics replaces cryptography or PKI
// (corrected 2 December 2026, founder-approved). Original papers keep their
// text but carry a dated correction note.
const OVERCLAIM = /(?<!not )replaces? (cryptographic|traditional PKI|PKI)|(?<!not )replace PKI|no cryptographic hashing|cryptographically-free/i;

describe("public cryptography claims", () => {
  it("search and social previews do not claim physics replaces cryptography or PKI", () => {
    const offenders = Object.entries(ROUTE_META).filter(([, m]) => OVERCLAIM.test(JSON.stringify(m))).map(([r]) => r);
    expect(offenders).toEqual([]);
    expect(JSON.stringify(ROUTE_META["/spectral-contracts"])).toContain("ML-DSA-65");
  });

  it("visible pages state the corrected wording", () => {
    for (const f of ["stewards.tsx", "domain-landings.tsx", "pipeline.tsx"]) {
      expect(readFileSync(new URL(`../../nexusos/src/pages/${f}`, import.meta.url), "utf8")).not.toMatch(OVERCLAIM);
    }
  });

  it("original papers carry a dated correction note", () => {
    expect(WHITEPAPER_CONTENT.split("\n---")[0]).toContain("Correction note (2 December 2026)");
    const paper = readFileSync(new URL("../../nexusos/src/pages/wnsp-paper.tsx", import.meta.url), "utf8");
    expect(paper).toContain("Correction note · 2 December 2026");
  });
});
