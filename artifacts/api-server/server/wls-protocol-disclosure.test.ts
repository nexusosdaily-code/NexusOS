import { afterEach, describe, expect, it, vi } from "vitest";
import { DOMAIN_META, ROUTE_META } from "./seo-meta";
import { WLS_PROTOCOL_DISCLOSURE as disclosure } from "@shared/wls-protocol-disclosure";
import { researchPageMeta } from "@shared/research-page-meta";
import { validateWlsCapabilityBoundaries } from "../../../scripts/check-wls-disclosure-export.mjs";

describe("public WLS disclosure metadata", () => {
  afterEach(() => {
    vi.doUnmock("@shared/wls-protocol-disclosure");
    vi.doUnmock("@shared/research-positioning");
    vi.resetModules();
  });
  it("keeps the shared current evidence inside the capability boundaries", () => {
    expect(() => validateWlsCapabilityBoundaries(disclosure)).not.toThrow();
  });
  it.each([
    ["unrestricted Python", "WLS supports unrestricted Python."],
    ["self-hosting", "WLS is self-hosting."],
    ["native WLS authorship", "The protocol is authored wholly in native WLS."],
    ["physical photonic execution", "WLS provides physical photonic execution."],
  ])("rejects %s even when all public metadata agrees", async (label, claim) => {
    const injected = { ...disclosure, description: `${disclosure.description} ${claim}`, workflow: `${disclosure.workflow} ${claim}` };
    vi.resetModules();
    vi.doMock("@shared/wls-protocol-disclosure", () => ({ WLS_PROTOCOL_DISCLOSURE: injected }));
    vi.doMock("@shared/research-positioning", async importOriginal => ({
      ...await importOriginal<typeof import("@shared/research-positioning")>(),
      WLS_PROTOCOL_DESCRIPTION: injected.description,
    }));
    const { ROUTE_META: routes, DOMAIN_META: domains } = await import("./seo-meta");
    const { researchPageMeta: pageMeta } = await import("@shared/research-page-meta");
    for (const route of ["/research-transparency", "/wavelength-lang"]) {
      const meta = routes[route];
      expect(meta.description).toBe(injected.description);
      expect(pageMeta(route)?.description).toBe(injected.description);
      expect(meta.ogDescription).toBe(injected.description);
      expect(meta.twitterDescription).toBe(injected.description);
      expect(meta.bodyHtml).toContain(injected.workflow);
      expect(JSON.stringify(meta.jsonLd)).toContain(injected.description);
    }
    for (const host of ["wavelengthscript.dev", "www.wavelengthscript.dev"]) {
      expect(domains[host].description).toBe(injected.description);
    }
    expect(() => validateWlsCapabilityBoundaries(injected)).toThrow(`WLS capability overclaim in description: ${label}`);
  });
  it.each([
    "This is not unrestricted Python, a protocol authored wholly in native WLS, WLS self-hosting or physical photonic execution.",
    "WLS self-hosting is not established. Physical photonic execution has not been demonstrated.",
    "There is no evidence of physical photonic execution. WLS does not support unrestricted Python.",
    "Historical quotation (not a current capability claim): “WLS supports unrestricted Python; WLS is self-hosting; the protocol is authored wholly in native WLS and provides physical photonic execution.”",
    'Earlier wording: "WLS is self-hosting." Historical claim: “WLS supports unrestricted Python.”',
  ])("allows qualified boundaries and historical quotations: %s", text => {
    expect(() => validateWlsCapabilityBoundaries({ ...disclosure, publication: text })).not.toThrow();
  });
  it.each([
    "This is not unrestricted Python, but WLS is self-hosting.",
    "WLS self-hosting is not established; WLS provides physical photonic execution.",
    "Historical quotation (not a current capability claim): “WLS is self-hosting.” WLS supports unrestricted Python.",
    "Earlier wording: “WLS is self-hosting.” But WLS provides physical photonic execution.",
    'WLS provides “physical photonic execution”.',
  ])("does not let qualifications excuse a separate overclaim: %s", text => {
    expect(() => validateWlsCapabilityBoundaries({ ...disclosure, publication: text })).toThrow("WLS capability overclaim");
  });
  it.each(["/research-transparency", "/wavelength-lang"])("keeps crawler evidence and page descriptions aligned for %s", route => {
    const meta = ROUTE_META[route];
    expect(meta.description).toBe(disclosure.description);
    expect(researchPageMeta(route)?.description).toBe(disclosure.description);
    expect(meta.ogDescription).toBe(disclosure.description);
    expect(meta.twitterDescription).toBe(disclosure.description);
    for (const value of Object.values(disclosure)) {
      expect(meta.bodyHtml).toContain(value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"));
    }
    expect(JSON.stringify(meta.jsonLd)).toContain(disclosure.description);
  });
  it.each(["wavelengthscript.dev", "www.wavelengthscript.dev"])("does not restore stale domain-root claims for %s", host => {
    expect(DOMAIN_META[host].description).toBe(disclosure.description);
    expect(DOMAIN_META[host].bodyHtml).toBe(ROUTE_META["/wavelength-lang"].bodyHtml);
    expect(DOMAIN_META[host].canonical).toBe("https://wnsp.io/wavelength-lang");
  });
});
