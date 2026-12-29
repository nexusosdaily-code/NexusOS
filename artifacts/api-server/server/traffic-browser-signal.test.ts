import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  trafficBrowserSignal, TRAFFIC_UA_ENGINE_PRESENT, TRAFFIC_UA_ENGINE_ABSENT,
} from "@shared/traffic-browser-signal";

describe("stored traffic report browser signals (synthetic only)", () => {
  it.each([
    [TRAFFIC_UA_ENGINE_PRESENT, "engine-present"],
    [TRAFFIC_UA_ENGINE_ABSENT, "engine-absent"],
    ["SyntheticBrowser/1 Gecko/999", "legacy"],
    ["ua:v1:engine-present:Gecko/ extra", "legacy"],
    ["ua:v2:engine-absent", "legacy"],
    ["<img src=x onerror=synthetic()>", "legacy"],
    [null, "unavailable"], [undefined, "unavailable"], ["", "unavailable"], ["Unknown", "unavailable"],
  ])("classifies stored fixture %s without treating samples as identities", (value, kind) => {
    expect(trafficBrowserSignal(value).kind).toBe(kind);
  });

  it("adds metadata to both response lists while retaining original stored samples", () => {
    const routes = readFileSync("server/routes.ts", "utf8");
    const report = routes.slice(routes.indexOf('app.get("/api/analytics/traffic"'));
    for (const list of ["recentHits:", "threats:"]) {
      const mapping = report.slice(report.indexOf(list), report.indexOf(list) + 550);
      expect(mapping).toContain("userAgent: r.user_agent");
      expect(mapping).toContain("browserSignal: trafficBrowserSignal(r.user_agent)");
    }
    expect(report.slice(0, report.indexOf("res.json"))).not.toContain("COALESCE(user_agent");
  });
});
