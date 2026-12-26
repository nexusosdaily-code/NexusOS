import { describe, expect, it } from "vitest";
import { assertZeroSentinelArrivals } from "../tests/browser/locked-packages/native-service-worker-control";
import { LOCKED_PACKAGE_CSP, WORKER_ALLOWED_CSP } from "../tests/browser/locked-packages/policy";

// Unit verdict evidence only; native worker/network evidence comes from
// test:browser-locked-service-workers, never from a mocked browser here.
describe("independent native worker sentinel verdict", () => {
  it("accepts an empty independent ledger", () => {
    expect(() => assertZeroSentinelArrivals([], "positive")).not.toThrow();
  });

  it.each(["GET /sentinel", "UPGRADE /sentinel", "GET /unexpected"])(
    "rejects an independently recorded %s even without a page-route report",
    arrival => {
      expect(() => assertZeroSentinelArrivals([arrival], "positive"))
        .toThrow("positive: zero independent sentinel arrivals");
    },
  );

  it.each(["sentinel-http", "sentinel-websocket"] as const)(
    "does not exempt the intentional %s request from the ordinary verdict",
    control => {
      expect(() => assertZeroSentinelArrivals(["GET /sentinel"], control))
        .toThrow(`${control}: zero independent sentinel arrivals`);
    },
  );

  it("does not consume the ledger when rejecting it", () => {
    const arrivals = Object.freeze(["GET /sentinel", "UPGRADE /sentinel"]);
    expect(() => assertZeroSentinelArrivals(arrivals, "positive")).toThrow();
    expect(arrivals).toEqual(["GET /sentinel", "UPGRADE /sentinel"]);
  });

  it("keeps the real runner connections and workers disabled", () => {
    expect(LOCKED_PACKAGE_CSP).toBe(
      "default-src 'none'; script-src 'self'; connect-src 'none'; worker-src 'none'; base-uri 'none'",
    );
    expect(WORKER_ALLOWED_CSP).toBe(LOCKED_PACKAGE_CSP.replace("worker-src 'none'", "worker-src 'self'"));
  });
});
