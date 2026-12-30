import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { checkGitHubExportImports, checkLocalExportImports, validateExportImports } from "./check-export-imports.mjs";
import { fileExtensions } from "./export-file-resolution.mjs";

const path = "src/exported.ts";
const tree = "a".repeat(40);
const baseTree = "b".repeat(40);
const config = JSON.stringify({ compilerOptions: { baseUrl: ".", paths: {
  "@/*": ["src/*"], "@shared/*": ["shared/*"], "exact": ["shared/exact"],
} } });
function data(source: string, targets: string[] = [], tsconfig = config) {
  return {
    files: [{ path, before: source, after: source }],
    manifest: "{}",
    lockfile: '{"lockfileVersion":3,"packages":{"":{}}}',
    tsconfig,
    treeEntries: targets.map(path => ({ path, mode: "100644", type: "blob", sha: "c".repeat(40) })),
  };
}
function remote(source: string, extras: Record<string, string> = {}) {
  const input = data(source);
  const sources = { [path]: source, "package.json": input.manifest,
    "package-lock.json": input.lockfile, "tsconfig.json": config, ...extras };
  const blobs: Record<string, any> = {};
  const entries = Object.entries(sources).map(([path, content]) => {
    const bytes = Buffer.from(content);
    const sha = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    blobs[`git/blobs/${sha}`] = { sha, size: bytes.length, encoding: "base64", content: bytes.toString("base64") };
    return { path, sha, type: "blob", mode: "100644" };
  });
  const request = vi.fn(async (endpoint: string) => {
    if (endpoint === `git/trees/${tree}?recursive=1`) return { sha: tree, truncated: false, tree: entries };
    if (endpoint === `git/trees/${baseTree}?recursive=1`) return { sha: baseTree, truncated: false, tree: [] };
    if (blobs[endpoint]) return blobs[endpoint];
    throw new Error(`Unexpected request: ${endpoint}`);
  });
  return { request, entries };
}

describe("optional immutable-tree file resolution", () => {
  it("leaves the old dependency-only behavior unchanged unless explicitly enabled", () => {
    const input = data('import "./missing"; import "@shared/missing";');
    const { treeEntries, ...oldInput } = input;
    expect(validateExportImports(oldInput)).not.toHaveProperty("resolvedFiles");
    expect(() => validateExportImports(input)).toThrow(/Missing target in proposed tree/);
  });

  it.each(fileExtensions)("supports %s files and directory indexes", ext => {
    const input = data(`import "./direct${ext}"; export * from "./inferred"; import "@shared/directory";`, [
      `src/direct${ext}`, `src/inferred${ext}`, `shared/directory/index${ext}`,
    ]);
    expect(validateExportImports(input).resolvedFiles.map(item => item.target)).toEqual([
      `src/direct${ext}`, `src/inferred${ext}`, `shared/directory/index${ext}`,
    ]);
  });

  it("checks every literal syntax, including unchanged imports, but only selected sources", () => {
    const input = data(`
      import type { T } from "@shared/types";
      type U = import("./near").T;
      import C = require("./near");
      require("./near"); require.resolve("./near"); import(\`./near\`);
      throw new Error("selected application source must not execute");
    `, ["shared/types.ts", "src/near.ts", "unselected.ts"]);
    expect(validateExportImports(input).resolvedFiles).toHaveLength(2);
    input.treeEntries = input.treeEntries.filter(entry => entry.path !== "shared/types.ts");
    expect(() => validateExportImports(input)).toThrow(/@shared\/types/);
  });

  it("uses deterministic extension-before-index and alias fallback ordering", () => {
    const tsconfig = JSON.stringify({ compilerOptions: { baseUrl: "root", paths: {
      "local/*": ["missing/*", "files/*"],
    } } });
    expect(validateExportImports(data('import "local/a";', [
      "root/files/a.js", "root/files/a.ts", "root/files/a/index.ts",
    ], tsconfig)).resolvedFiles[0].target).toBe("root/files/a.ts");
    expect(validateExportImports(data('import "exact";', ["shared/exact.ts"])).resolvedFiles[0].target)
      .toBe("shared/exact.ts");
  });

  it("resolves parent-relative files without a tsconfig and supports wildcard suffix aliases", () => {
    expect(validateExportImports({ ...data('import "../shared/types";', ["shared/types.ts"]),
      tsconfig: null }).resolvedFiles[0].target).toBe("shared/types.ts");
    const tsconfig = JSON.stringify({ compilerOptions: { baseUrl: "./root", paths: {
      "local/*/suffix": ["missing/*", "files/*/entry"], "constant/*": ["constant"],
    } } });
    expect(validateExportImports(data('import "local/deep/nested/suffix"; import "constant/any";', [
      "root/files/deep/nested/entry/index.ts", "root/constant.ts",
    ], tsconfig)).resolvedFiles.map(item => item.target)).toEqual([
      "root/files/deep/nested/entry/index.ts", "root/constant.ts",
    ]);
  });

  it("rejects query/fragment aliases even if an exact paths mapping exists", () => {
    const tsconfig = '{"compilerOptions":{"paths":{"local?raw":["src/near"]}}}';
    expect(() => validateExportImports(data('import "local?raw";', ["src/near.ts"], tsconfig)))
      .toThrow(/Unsupported local alias specifier/);
  });

  it("prefers exact aliases and the longest wildcard prefix without falling back to broader aliases", () => {
    const tsconfig = JSON.stringify({ compilerOptions: { paths: {
      "alias/*": ["broad/*"], "alias/deep/*": ["specific/*"], "alias/deep/exact": ["exact"],
    } } });
    expect(validateExportImports(data('import "alias/deep/exact"; import "alias/deep/item";', [
      "exact.ts", "specific/item.ts", "broad/deep/item.ts",
    ], tsconfig)).resolvedFiles.map(item => item.target)).toEqual(["exact.ts", "specific/item.ts"]);
    expect(() => validateExportImports(data('import "alias/deep/item";', ["broad/deep/item.ts"], tsconfig)))
      .toThrow(/Missing target/);
  });

  it.each([
    ['./near.js', ["src/near.ts"]],
    ['./near', ["src/near"]],
    ['./near.css', ["src/near.css"]],
    ['./near?raw', ["src/near.ts"]],
    ['./near#fragment', ["src/near.ts"]],
    ['../../outside', ["outside.ts"]],
    ['../node_modules/pkg/index.js', ["node_modules/pkg/index.js"]],
    ['@shared/../secret', ["secret.ts"]],
    ['./UPPER', ["src/upper.ts"]],
    ['./missing', ["src/other/index.ts"]],
  ])("rejects unsupported or missing target %s without workspace fallback", (specifier, targets) => {
    expect(() => validateExportImports(data(`import ${JSON.stringify(specifier)};`, targets))).toThrow();
  });

  it.each(["120000", "160000"])("rejects symlink/submodule target mode %s", mode => {
    const input = data('import "./near";', ["src/near.ts"]);
    input.treeEntries[0].mode = mode;
    expect(() => validateExportImports(input)).toThrow(/regular Git blob/);
  });

  it("accepts executable regular blobs, but rejects invalid SHAs and duplicate target entries", () => {
    const input = data('import "./near";', ["src/near.ts"]);
    input.treeEntries[0].mode = "100755";
    expect(validateExportImports(input).resolvedFiles[0].target).toBe("src/near.ts");
    input.treeEntries[0].sha = "main";
    expect(() => validateExportImports(input)).toThrow(/regular Git blob/);
    input.treeEntries.push(input.treeEntries[0]);
    expect(() => validateExportImports(input)).toThrow(/Duplicate/);
  });

  it.each([
    '{"extends":"./base.json"}',
    '{"compilerOptions":{"baseUrl":"../outside"}}',
    '{"compilerOptions":{"paths":{"alias/*":["../outside/*"]}}}',
    '{"compilerOptions":{"paths":{"alias/*":["src/*/*"]}}}',
    '{"compilerOptions":{"paths":{"exact":["src/*"]}}}',
    '{"compilerOptions":{"paths":{"alias/*":["node_modules/pkg/*"]}}}',
  ])("fails closed on unsupported alias configuration %s", tsconfig => {
    expect(() => validateExportImports(data("export {};", [], tsconfig))).toThrow();
  });

  it("checks package declarations as before, while skipping builtins and declared bare packages for file resolution", () => {
    const input = data('import "node:fs"; import "yaml";');
    input.files[0].before = "";
    input.manifest = '{"devDependencies":{"yaml":"1"}}';
    input.lockfile = '{"lockfileVersion":3,"packages":{"":{"devDependencies":{"yaml":"1"}},"node_modules/yaml":{"version":"1.0.0"}}}';
    expect(validateExportImports(input).resolvedFiles).toEqual([]);
    input.manifest = "{}";
    expect(() => validateExportImports(input)).toThrow(/undeclared/);
  });

  it("keeps locked-version checks active when local file resolution is enabled", () => {
    const input = data('import "yaml"; import "./near";', ["src/near.ts"]);
    input.files[0].before = "";
    input.manifest = '{"dependencies":{"yaml":"^2.0.0"}}';
    input.lockfile = '{"lockfileVersion":3,"packages":{"":{"dependencies":{"yaml":"^2.0.0"}},"node_modules/yaml":{"version":"1.0.0"}}}';
    expect(() => validateExportImports(input)).toThrow(/does not satisfy/);
    input.lockfile = input.lockfile.replace('"version":"1.0.0"', '"version":"2.0.0"');
    expect(validateExportImports(input).resolvedFiles).toEqual([
      { path, specifier: "./near", target: "src/near.ts" },
    ]);
  });

  it("uses remote tree membership without fetching target/unselected blobs or executing their bytes", async () => {
    const fixture = remote('import "@shared/present"; import "./dir";', {
      "shared/present.ts": "this is not even valid syntax",
      "src/dir/index.ts": 'throw new Error("must not run");',
      "unselected.ts": 'import "./missing";',
    });
    const result = await checkGitHubExportImports(tree, fixture.request, { baseTree, paths: [path], resolveFiles: true });
    expect(result.resolvedFiles.map(item => item.target)).toEqual(["shared/present.ts", "src/dir/index.ts"]);
    expect(Object.keys(result.blobs)).toEqual([path, "package.json", "package-lock.json", "tsconfig.json"]);
    expect(fixture.request.mock.calls).toHaveLength(6); // two listings + four selected/config blobs
    fixture.entries.splice(fixture.entries.findIndex(entry => entry.path === "shared/present.ts"), 1);
    await expect(checkGitHubExportImports(tree, fixture.request, { baseTree, paths: [path], resolveFiles: true }))
      .rejects.toThrow(/@shared\/present.*Missing target/);
    expect(fixture.request.mock.calls.every(([url]) => /^git\/(?:trees|blobs)\//.test(url))).toBe(true);
  });

  it("ignores workspace-only repairs and does not require included targets to exist in the workspace", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "export-files-"));
    const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    const put = (path: string, source: string) => {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), source);
    };
    try {
      git("init", "-q");
      put(path, "export {};");
      git("add", ".");
      const base = git("write-tree");
      const input = data('import "@shared/present"; import "./dir";');
      put(path, input.files[0].after);
      put("package.json", input.manifest);
      put("package-lock.json", input.lockfile);
      put("tsconfig.json", input.tsconfig);
      git("add", ".");
      const missingTree = git("write-tree");
      put("shared/present.ts", 'throw new Error("must never load");');
      put("src/dir/index.ts", 'import "./missing-transitive";');
      // Both untracked and staged repairs must remain invisible to the old tree.
      const options = { resolveFiles: true };
      await expect(checkLocalExportImports(missingTree, base, [path], cwd, options)).rejects.toThrow(/Missing target/);
      git("add", ".");
      await expect(checkLocalExportImports(missingTree, base, [path], cwd, options)).rejects.toThrow(/Missing target/);
      const fixedTree = git("write-tree");
      rmSync(join(cwd, "shared"), { recursive: true });
      rmSync(join(cwd, "src/dir"), { recursive: true });
      put("tsconfig.json", '{"compilerOptions":{"paths":{"@shared/*":["wrong/*"]}}}');
      const fixed = await checkLocalExportImports(fixedTree, base, [path], cwd, options);
      expect(fixed.resolvedFiles).toHaveLength(2);
      const script = join(process.cwd(), "scripts/check-export-imports.mjs");
      const cli = (tree: string, args: string[] = []) => spawnSync(process.execPath, [
        script, "--tree", tree, "--base-tree", base, "--file", path, ...args,
      ], { cwd, encoding: "utf8", env: { PATH: process.env.PATH } });
      expect(cli(missingTree).status).toBe(0);
      const bad = cli(missingTree, ["--resolve-files"]);
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain("Missing target in proposed tree");
      const good = cli(fixedTree, ["--resolve-files"]);
      expect(good.status).toBe(0);
      expect(JSON.parse(good.stdout).resolvedFiles).toHaveLength(2);
      expect(cli(fixedTree, ["--resolve-files", "--resolve-files"]).status).toBe(1);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  // Spawns 7 git and 4 node child processes; allow headroom under 4-worker concurrency.
  }, 15_000);
});
