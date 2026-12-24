import { describe, it, expect } from "vitest";
import { assertResults, engineNames, requestAllowed, runMatrix } from "./test-browser-wls-stage1.mjs";

// Harness controls only: fake launches are never native conformance evidence.
const pins = {
  positive: [{ id: "synthetic", sourceDigest: "source", program: '{"op":"HALT"}',
    programDigest: "program", cycles: 1, result: { output: ["é"], returned: null }, resultDigest: "result" }],
  negative: [{ id: "denial", phase: "prepare", error: "synthetic rejection" }],
};
function evidence() {
  const v = pins.positive[0], actual = { cycles: v.cycles, result: v.result };
  return { positive: [{ ...v, actual, replayed: structuredClone(actual),
    resultBytes: JSON.stringify(v.result), replayBytes: JSON.stringify(v.result), replayDigest: v.resultDigest }],
  negative: structuredClone(pins.negative) };
}

describe("Stage 1 browser harness controls (not native evidence)", () => {
  it("accepts exact evidence and rejects each changed assertion independently", () => {
    expect(() => assertResults(evidence(), pins)).not.toThrow();
    const changes = [
      (r: any) => { r.positive[0].id = "wrong"; },
      (r: any) => { r.positive[0].program += " "; },
      (r: any) => { r.positive[0].actual.cycles++; },
      (r: any) => { r.positive[0].actual.result = {}; },
      (r: any) => { r.positive[0].replayed.cycles++; },
      (r: any) => { r.positive[0].resultBytes = '{"returned":null,"output":["é"]}'; },
      (r: any) => { r.positive[0].replayBytes += " "; },
      ...["sourceDigest", "programDigest", "resultDigest", "replayDigest"]
        .map(key => (r: any) => { r.positive[0][key] = "wrong"; }),
      (r: any) => { r.negative[0].phase = "run"; },
      (r: any) => { r.negative[0].error += "wrong"; },
      (r: any) => { r.positive.pop(); },
      (r: any) => { r.negative.push(r.negative[0]); },
    ];
    for (const change of changes) {
      const result = structuredClone(evidence());
      change(result);
      expect(() => assertResults(result, pins)).toThrow();
    }
  });

  it("denies API, external, mutation and non-fixture requests", () => {
    const origin = "http://127.0.0.1:1234";
    for (const path of ["/__stage1", "/shared/wls-build-launch.ts?t=123"])
      expect(requestAllowed(origin + path, "GET", origin)).toBe(true);
    for (const path of ["/api", "/api/test", "/api%2ftest", "/shared/../api/test", "/.env",
      "/shared/private.json", "/shared/%2e%2e/api/test", "/@fs/etc/passwd", "/__stage1/extra"])
      expect(requestAllowed(origin + path, "GET", origin)).toBe(false);
    expect(requestAllowed("https://example.invalid/shared/test.ts", "GET", origin)).toBe(false);
    expect(requestAllowed("http://127.0.0.1:4321/__stage1", "GET", origin)).toBe(false);
    for (const method of ["POST", "PUT", "DELETE", "HEAD", "OPTIONS"])
      expect(requestAllowed(origin + "/__stage1", method, origin)).toBe(false);
  });

  it("attempts every engine and records missing launches as unavailable, never passed", async () => {
    const attempted: string[] = [], closed: string[] = [];
    const report = await runMatrix({ pins,
      launch: async (name: string) => {
        attempted.push(name);
        if (name === "firefox") throw new Error("synthetic missing engine");
        return { version: () => "synthetic", close: async () => { closed.push(name); } };
      },
      check: async () => {},
    });
    expect(attempted).toEqual(engineNames);
    expect(closed).toEqual(["chromium", "webkit"]);
    expect(report.status).toBe("failed");
    expect(report.results.map((r: any) => r.status)).toEqual(["passed", "unavailable", "passed"]);
  });

  it("keeps assertion/page failures distinct from unavailable engines and closes them", async () => {
    let closed = 0, checked = 0;
    const report = await runMatrix({ pins,
      launch: async () => ({ version: () => "synthetic", close: async () => { closed++; } }),
      check: async () => { if (++checked === 1) throw new Error("synthetic mismatch"); },
    });
    expect(checked).toBe(3);
    expect(closed).toBe(3);
    expect(report.results.map((r: any) => r.status)).toEqual(["failed", "passed", "passed"]);
    expect(report.status).toBe("failed");
  });

  it("requires all three passes and treats cleanup failure as failure", async () => {
    const options = { pins, check: async () => {},
      launch: async () => ({ version: () => "synthetic", close: async () => {} }) };
    expect((await runMatrix(options)).status).toBe("passed");
    const report = await runMatrix({ ...options, launch: async () => ({
      version: () => "synthetic", close: async () => { throw new Error("synthetic cleanup failure"); },
    }) });
    expect(report.status).toBe("failed");
    expect(report.results.every((r: any) => r.status === "failed")).toBe(true);
  });
});
