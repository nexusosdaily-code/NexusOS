import { describe, expect, it } from "vitest";
import {
  BROWSER_ENGINE_TOKENS, looksLikeRealBrowserEngine, trafficLogUserAgent,
  TRAFFIC_UA_ENGINE_PRESENT, TRAFFIC_UA_ENGINE_ABSENT,
} from "./traffic-user-agent";

describe("finite routine User-Agent classifications", () => {
  it.each(["Chrome/", "CriOS/", "FxiOS/", "Firefox/", "Safari/", "Edg/", "Edge/", "EdgA/", "EdgiOS/", "Gecko/", "OPR/"])(
    "retains engine presence but no %s family/version or hostile suffix", token => {
      const ua = "😀".repeat(300) + token.toUpperCase() + "999 credential=FixtureSecret https://private.test/file";
      expect(looksLikeRealBrowserEngine(ua)).toBe(true);
      expect(trafficLogUserAgent(ua)).toBe(TRAFFIC_UA_ENGINE_PRESENT);
      expect(trafficLogUserAgent(ua)).not.toMatch(/FixtureSecret|private\.test|999|😀/);
    },
  );

  it.each(["", "  ", "FixtureScript/1", "Chrome", "credential=FixtureSecret", TRAFFIC_UA_ENGINE_ABSENT])(
    "stores only absence for non-engine fixture %#", ua => {
      expect(looksLikeRealBrowserEngine(ua)).toBe(false);
      expect(trafficLogUserAgent(ua)).toBe(TRAFFIC_UA_ENGINE_ABSENT);
    },
  );

  it("is compatible with the pre-minimisation GeoIP regex, without special-casing input prefixes", () => {
    const oldRegex = /(Chrome\/|CriOS\/|FxiOS\/|Firefox\/|Safari\/|Edg(e|A|iOS)?\/|Gecko\/|OPR\/)/i;
    expect(BROWSER_ENGINE_TOKENS.source).toBe(oldRegex.source);
    expect(oldRegex.test(TRAFFIC_UA_ENGINE_PRESENT)).toBe(true);
    expect(oldRegex.test(TRAFFIC_UA_ENGINE_ABSENT)).toBe(false);
    // Caller-supplied marker-looking text receives the same raw regex policy.
    expect(trafficLogUserAgent("ua:v1:engine-present")).toBe(TRAFFIC_UA_ENGINE_ABSENT);
    expect(trafficLogUserAgent(TRAFFIC_UA_ENGINE_PRESENT)).toBe(TRAFFIC_UA_ENGINE_PRESENT);
  });
});
