import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateWlsDisclosureExport } from "./check-wls-disclosure-export.mjs";

const read = (path: string) => readFileSync(path, "utf8");
describe("WLS disclosure candidate content", () => {
  it("includes current evidence, historical boundaries, links and shared public copy", () => {
    expect(validateWlsDisclosureExport(read).documents).toContain("README.md");
  });
  // Consumers still import the same shared object/summary in these candidates:
  // page/metadata agreement and every existing evidence token remain intact.
  it.each([
    ["unrestricted Python", "WLS now supports unrestricted Python."],
    ["self-hosting", "WLS is self-hosting."],
    ["native WLS authorship", "The protocol is authored wholly in native WLS."],
    ["physical photonic execution", "WLS provides physical photonic execution."],
  ])("rejects a consistent shared %s overclaim in every field", (label, claim) => {
    const target = "shared/wls-protocol-disclosure.ts";
    const source = read(target);
    for (const field of ["title", "description", "workflow", "dependencies", "limits", "evidence", "release", "scans", "correction", "publication"]) {
      expect(() => validateWlsDisclosureExport(path => path === target
        ? source.replace(new RegExp(`(  ${field}: )([^\\n]+),`),
          (_line, prefix, value) => `${prefix}${value === "WLS_PROTOCOL_DESCRIPTION" ? JSON.stringify(claim) : `${value.slice(0, -1)} ${claim}"`},`)
        : read(path))).toThrow(`WLS capability overclaim in ${field}: ${label}`);
    }
  });
  it.each([
    "WLS supports unrestricted Python.",
    "WLS is self-hosting.",
    "The protocol is written entirely in native WLS.",
    "WLS runs directly on photonic hardware.",
  ])("rejects an overclaim in the common page and crawler summary: %s", claim => {
    expect(() => validateWlsDisclosureExport(path => path === "shared/research-positioning.ts"
      ? `${read(path).replace(/(export const WLS_PROTOCOL_DESCRIPTION =\s*)"([^"]*)";/,
        (_match, prefix, text) => `${prefix}${JSON.stringify(`${text} ${claim}`)};`)}`
      : read(path))).toThrow("WLS capability overclaim");
  });
  it("preserves scoped historical quotations and negated current boundaries", () => {
    expect(() => validateWlsDisclosureExport(path => path === "shared/wls-protocol-disclosure.ts"
      ? read(path).replace('  publication: "', '  publication: "Historical quotation (not a current capability claim): “WLS supports unrestricted Python and physical photonic execution; WLS is self-hosting and the protocol is authored wholly in native WLS.” This is not unrestricted Python. WLS self-hosting is not established. ')
      : read(path))).not.toThrow();
  });
  it("does not mistake comments or expressions for validated disclosure data", () => {
    expect(() => validateWlsDisclosureExport(path => path === "shared/wls-protocol-disclosure.ts"
      ? read(path).replace('title: "Verified protocol-to-WLS browser workflow"', 'title: String("WLS supports unrestricted Python.")')
      : read(path))).toThrow("Non-literal WLS disclosure field: title");
  });
  it.each([
    ["README.md", "12,726"],
    ["docs/wavelengthscript-dependencies.md", "WLS-PY/2"],
    ["reports/wls-protocol-dependency-coverage.md", "Historical pre-implementation audit"],
    ["client/src/components/wls-protocol-disclosure.tsx", "{disclosure.scans}"],
    ["client/src/pages/research-transparency.tsx", "<WlsProtocolDisclosure />"],
    ["server/seo-meta.ts", "Object.entries(WLS_PROTOCOL_DISCLOSURE)"],
  ])("rejects missing evidence in %s", (target, phrase) => {
    expect(() => validateWlsDisclosureExport(path => {
      const source = read(path);
      return path === target ? source.replaceAll(phrase, "") : source;
    })).toThrow();
  });
  it("rejects a linked report missing from the candidate even when present locally", () => {
    expect(() => validateWlsDisclosureExport(path => {
      if (path === "reports/wls-protocol-execution.md") throw new Error("Candidate omitted report");
      return read(path);
    })).toThrow("Candidate omitted report");
  });
  it("rejects an omitted generated public guide", () => {
    expect(() => validateWlsDisclosureExport(path => {
      if (path === "public/wavelengthscript-dependencies.html") throw new Error("Candidate omitted webpage");
      return read(path);
    })).toThrow("Candidate omitted webpage");
  });
});
