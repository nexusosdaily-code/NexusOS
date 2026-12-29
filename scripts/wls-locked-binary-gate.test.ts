import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { verifyLockedBinaryReport } from "./verify-wls-locked-binary-report.mjs";

function validReport() {
  const streamingVectors = [0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048577].map(size => ({
    size, digest: createHash("sha256").update(Uint8Array.from({ length: size }, (_, i) => i % 251)).digest("hex"),
    hashedBytes: size, declaredBytes: size, chunks: Math.ceil(size / 65536), peakOwnedBytes: Math.min(size, 65536),
  }));
  const abc = createHash("sha256").update("abc").digest("hex");
  const vectors = [0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048448].map(size => {
    const bytes = Buffer.alloc(size);
    for (let i = 0; i < size; i++) bytes[i] = i % 251;
    return { size, digest: createHash("sha256").update(bytes).digest("hex") };
  });
  return { status: "PASS", results: ["chromium", "firefox", "webkit"].map(engine => ({
    engine, status: "PASS", profile: "WLS-BINARY/1", verified: true, rejections: 6,
    streaming: { status: "PASS", profile: "WLS-BINARY-STREAM/1", verified: true, rejections: 10,
      cancellations: 3, recoverySha256: abc, snapshotSha256: abc, vectors: structuredClone(streamingVectors) },
    vectors: structuredClone(vectors),
  })) };
}

describe("locked binary release evidence", () => {
  it("accepts only complete ordered evidence with independent digests", () => {
    expect(() => verifyLockedBinaryReport(validReport())).not.toThrow();
  });
  it.each(["RUNNING", "FAIL", "SKIP"])("rejects unfinished status %s", status => {
    expect(() => verifyLockedBinaryReport({ ...validReport(), status })).toThrow();
  });
  it.each(["chromium", "firefox", "webkit"])("requires all checks for %s", engine => {
    for (const mutation of [
      (r: any) => { r.results = r.results.filter((result: any) => result.engine !== engine); },
      (r: any) => { r.results.find((result: any) => result.engine === engine).status = "FAIL"; },
      (r: any) => { r.results.find((result: any) => result.engine === engine).verified = false; },
      (r: any) => { r.results.find((result: any) => result.engine === engine).rejections = 5; },
      (r: any) => { r.results.find((result: any) => result.engine === engine).profile = "WLS-BINARY/2"; },
      (r: any) => { r.results.find((result: any) => result.engine === engine).vectors.pop(); },
      (r: any) => { r.results.find((result: any) => result.engine === engine).vectors[3].digest = "0".repeat(64); },
      (r: any) => { delete r.results.find((result: any) => result.engine === engine).streaming; },
      (r: any) => { r.results.find((result: any) => result.engine === engine).streaming.vectors[3].digest = "0".repeat(64); },
      (r: any) => { r.results.find((result: any) => result.engine === engine).streaming.cancellations = 0; },
      (r: any) => { r.results.find((result: any) => result.engine === engine).streaming.rejections = 0; },
      (r: any) => { r.results.find((result: any) => result.engine === engine).streaming.snapshotSha256 = "0".repeat(64); },
      (r: any) => { r.results.find((result: any) => result.engine === engine).streaming.vectors[4].chunks = 100; },
      (r: any) => { r.results.find((result: any) => result.engine === engine).streaming.vectors[4].peakOwnedBytes = 65537; },
    ]) {
      const report = validReport();
      mutation(report);
      expect(() => verifyLockedBinaryReport(report)).toThrow();
    }
  });
  it("rejects repeated/reordered engines and repeated/reordered vectors", () => {
    for (const mutation of [
      (r: any) => { r.results.reverse(); },
      (r: any) => { r.results[2] = r.results[0]; },
      (r: any) => { r.results[1].vectors.reverse(); },
      (r: any) => { r.results[1].vectors[3] = r.results[1].vectors[2]; },
    ]) {
      const report = validReport();
      mutation(report);
      expect(() => verifyLockedBinaryReport(report)).toThrow();
    }
  });
  it.each([null, {}, { status: "PASS" }, { status: "PASS", results: [] }])("rejects malformed evidence %j", report => {
    expect(() => verifyLockedBinaryReport(report)).toThrow();
  });
});

it("keeps the native audit and real negative controls fatal in the isolated CI gate", () => {
  const workflow = parse(readFileSync(".github/workflows/p2p-wave-vault.yml", "utf8"));
  const steps = workflow.jobs.safeguards.steps;
  const install = steps.findIndex((step: any) => step.run?.includes("install --with-deps chromium firefox webkit"));
  for (const command of ["npm run test:browser-locked-binary", "npm run test:browser-locked-binary-controls"]) {
    const index = steps.findIndex((step: any) => step.run === command);
    expect(index).toBeGreaterThan(install);
    expect(steps[index]["continue-on-error"]).toBeUndefined();
    expect(steps[index].if).toBe("${{ !cancelled() }}");
  }
  expect(steps.some((step: any) => step.if === "${{ always() }}" &&
    step.with?.path === "generated-artifacts/wls-locked-binary/*.json" &&
    step.with?.["if-no-files-found"] === "error")).toBe(true);
});
