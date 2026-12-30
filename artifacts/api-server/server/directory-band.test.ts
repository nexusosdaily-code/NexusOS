import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { resolveAuthorityBand } from "./physics";

describe("resolveAuthorityBand", () => {
  it("preserves valid stored authority bands regardless of WDM", () => {
    expect(resolveAuthorityBand("SYSTEM", 200)).toBe("SYSTEM");
    expect(resolveAuthorityBand("KERNEL", 10)).toBe("KERNEL");
    expect(resolveAuthorityBand("USER", 5)).toBe("USER");
    expect(resolveAuthorityBand("GUEST", 50)).toBe("GUEST");
    expect(resolveAuthorityBand(" system ", 220)).toBe("SYSTEM");
  });

  it("falls back to WDM-derived authority band when stored band is missing or a colour name", () => {
    expect(resolveAuthorityBand("GREEN", 11)).toBe("SYSTEM");
    expect(resolveAuthorityBand("YELLOW", 94)).toBe("KERNEL");
    expect(resolveAuthorityBand("ORANGE", 145)).toBe("USER");
    expect(resolveAuthorityBand("RED", 221)).toBe("GUEST");
    expect(resolveAuthorityBand(null, 52)).toBe("SYSTEM");
    expect(resolveAuthorityBand(undefined, 130)).toBe("USER");
    expect(resolveAuthorityBand("", 200)).toBe("GUEST");
  });
});

describe("GET /api/directory authority band resolution", () => {
  it("overrides ceSe colour band with resolveAuthorityBand in routes.ts", () => {
    const routesSrc = readFileSync(path.resolve(__dirname, "routes.ts"), "utf8");
    const start = routesSrc.indexOf('app.get("/api/directory"');
    const end = routesSrc.indexOf('app.get("/api/profile/:username"', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const handlerSrc = routesSrc.slice(start, end);
    expect(handlerSrc).toContain("resolveAuthorityBand(u.spectralBand");
    expect(handlerSrc).toContain("band: authorityBand");
  });
});
