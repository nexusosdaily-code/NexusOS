import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { privateCallRoutesSource } from "../server/fixtures/live-video-browser";
import liveConfig from "../vitest.live-video.config";
import { alias } from "../vitest.shared";

const source = readFileSync("server/routes.ts", "utf8");
const marker = "  // End private-call HTTP routes.";

it("keeps the opt-in media runner on the same application aliases", () => {
  expect(liveConfig.resolve?.alias).toEqual(alias);
});

it("extracts only the actual three private-call routes regardless of the adjacent filing registration", () => {
  const actual = privateCallRoutesSource(source);
  expect(actual).toContain('"/api/call-invitations"');
  expect(actual).not.toContain("registerWaveVaultRoutes");
  expect(privateCallRoutesSource(source.replace("registerWaveVaultRoutes(app)", "aDifferentRegistration(app)"))).toBe(actual);
});

it("rejects a missing or reversed boundary rather than importing unrelated routes", () => {
  expect(() => privateCallRoutesSource(source.replace(marker, ""))).toThrow(/boundaries/);
  expect(() => privateCallRoutesSource(marker + "\n" + source.replace(marker, ""))).toThrow(/boundaries/);
});

it("rejects an extra registration inside the owned section", () => {
  expect(() => privateCallRoutesSource(source.replace(marker, '  app.get("/unrelated", () => {});\n' + marker)))
    .toThrow(/unexpected route registrations/);
});
