import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { outsidePreviewSources } from "./vite";

describe("development watcher scope", () => {
  const root = mkdtempSync(path.join(tmpdir(), "watch-scope-"));
  for (const dir of [".cache/.bun/x", ".pythonlibs/lib", "docs", "artifacts/nexusos/src", "shared", "lib/db"]) {
    mkdirSync(path.join(root, dir), { recursive: true });
  }
  writeFileSync(path.join(root, "tsconfig.json"), "{}");
  const ignored = (rel: string) => outsidePreviewSources(path.join(root, rel), root);

  it("never crawls workspace-root tool caches or unrelated trees", () => {
    for (const rel of [".cache", ".cache/.bun/x", ".pythonlibs", ".pythonlibs/lib", "docs", "brand-new-dir/a.ts"]) {
      expect(ignored(rel), rel).toBe(true);
    }
  });

  it("keeps client source trees, root files and the root itself watchable", () => {
    for (const rel of ["", "tsconfig.json", "artifacts", "artifacts/nexusos/src/main.tsx", "shared", "shared/x.ts", "lib/db"]) {
      expect(ignored(rel), rel).toBe(false);
    }
  });

  it("never crawls directories outside the workspace root, including ancestors", () => {
    for (const dir of ["/", path.dirname(root), tmpdir()]) {
      expect(outsidePreviewSources(dir, root), dir).toBe(true);
    }
  });

  it("keeps individual files outside the workspace root watchable", () => {
    const outside = mkdtempSync(path.join(tmpdir(), "watch-outside-"));
    writeFileSync(path.join(outside, "x.ts"), "");
    expect(outsidePreviewSources(path.join(outside, "x.ts"), root)).toBe(false);
    expect(outsidePreviewSources("/nix/store/missing-file", root)).toBe(false);
  });
});
