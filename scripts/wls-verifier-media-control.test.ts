import { mkdtempSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertNativeMediaResult, withoutWavDecoder } from "./fixtures/wls-verifier-media-control";

let root: string | undefined;
afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }); root = undefined; });

describe("disposable decoder discovery (filesystem controls, not native coverage)", () => {
  it("keeps existing searchable directories and source plugins unchanged, excluding decoder fallbacks", () => {
    root = mkdtempSync(join(tmpdir(), "media-discovery-test-"));
    const sources = ["core", "good", "libav"].map(name => {
      const path = join(root!, name); mkdirSync(path); return path;
    });
    const names = ["libgstcoreelements.so", "libgstmulaw.so", "libgstlibav.so"];
    sources.forEach((path, index) => writeFileSync(join(path, names[index]), `source-${index}`));
    writeFileSync(join(sources[1], "libgstautodetect.so"), "sink");
    const target = join(root, "broken"); mkdirSync(target);
    const paths = withoutWavDecoder(sources.join(":"), target).split(":");
    expect(paths).toHaveLength(3);
    paths.forEach(path => expect(statSync(path).isDirectory()).toBe(true));
    expect(readdirSync(paths[0])).toEqual(["libgstcoreelements.so"]);
    expect(readdirSync(paths[1])).toEqual(["libgstautodetect.so"]);
    expect(readdirSync(paths[2])).toEqual([]);
    expect(readlinkSync(join(paths[0], names[0]))).toBe(join(sources[0], names[0]));
    sources.forEach((path, index) =>
      expect(readFileSync(join(path, names[index]), "utf8")).toBe(`source-${index}`));
  });

  it("refuses a sensitivity control when the source WAV decoder was already absent", () => {
    root = mkdtempSync(join(tmpdir(), "media-no-decoder-test-"));
    expect(() => withoutWavDecoder(root!, root!)).toThrow("requires an installed mu-law decoder");
    expect(readdirSync(root)).toEqual([]);
  });
});

describe("native media verdicts (not mocked browser evidence)", () => {
  it("requires explicit unsupported-source error for the fault and progress for the baseline", () => {
    expect(() => assertNativeMediaResult({ kind: "media-error", code: 4 }, true)).not.toThrow();
    expect(() => assertNativeMediaResult({ kind: "decoded", time: 0.21 }, false)).not.toThrow();
  });

  it.each([
    { kind: "decoded", time: 0.5 }, { kind: "launched" }, { kind: "paths-exist" },
    { kind: "version" }, { kind: "deadline" }, { kind: "crashed" },
    { kind: "play-rejected", name: "NotAllowedError" },
    { kind: "media-error", code: 1 }, { kind: "media-error", code: 2 },
    { kind: "media-error", code: 3 },
  ])("rejects unrelated negative-control result %j", result => {
    expect(() => assertNativeMediaResult(result, true)).toThrow();
  });

  it.each([
    { kind: "media-error", code: 4 }, { kind: "deadline" }, { kind: "launched" },
    { kind: "decoded" }, { kind: "decoded", time: 0 }, { kind: "decoded", time: NaN },
    { kind: "decoded", time: Infinity },
  ])("refuses a nonworking positive control %j", result => {
    expect(() => assertNativeMediaResult(result, false)).toThrow();
  });
});
