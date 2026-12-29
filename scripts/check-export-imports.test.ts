import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { checkGitHubExportImports, checkLocalExportImports, validateExportImports } from "./check-export-imports.mjs";
import { beforeDisclosurePR } from "./check-disclosure-export.mjs";

const path = "scripts/exported.test.ts";
const baseTree = "b".repeat(40);
const tree = "a".repeat(40);
const selection = { baseTree, paths: [path] };
function fixture(after: string, dependencies = {}, devDependencies = {}, version = "1.0.0") {
  const root = { dependencies, devDependencies };
  const packages = Object.fromEntries(Object.keys({ ...dependencies, ...devDependencies })
    .map(name => [`node_modules/${name}`, { version }]));
  return {
    files: [{ path, before: null as string | null, after }],
    manifest: JSON.stringify(root),
    lockfile: JSON.stringify({ lockfileVersion: 3, packages: { "": root, ...packages } }),
  };
}
function subpathReview(exports: unknown, conditions = ["node", "import"]) {
  return { ownerApproved: true, conditions, packages: [{ name: "yaml", version: "1.0.0", exports }] };
}
function remote(after: string, dependencies = {}, devDependencies = {}, before = "export {};") {
  const data = fixture(after, dependencies, devDependencies);
  const blobs: Record<string, any> = {};
  const makeTree = (sources: Record<string, string>) => Object.entries(sources).map(([path, source]) => {
    const bytes = Buffer.from(source);
    const sha = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    blobs[`git/blobs/${sha}`] = { sha, size: bytes.length, encoding: "base64", content: bytes.toString("base64") };
    return { path, sha, type: "blob", mode: "100644" };
  });
  const proposed = { sha: tree, truncated: false, tree: makeTree({
    [path]: after, "package.json": data.manifest, "package-lock.json": data.lockfile,
    "PRIOR_ART.md": readFileSync("PRIOR_ART.md", "utf8"),
    "server/prior-art-campaign.ts": readFileSync("server/prior-art-campaign.ts", "utf8"),
  }) };
  const base = { sha: baseTree, truncated: false, tree: makeTree({ [path]: before }) };
  const request = vi.fn(async (endpoint: string) => {
    if (endpoint === `git/trees/${tree}?recursive=1`) return proposed;
    if (endpoint === `git/trees/${baseTree}?recursive=1`) return base;
    if (Object.hasOwn(blobs, endpoint)) return blobs[endpoint];
    throw new Error(`Unexpected non-read or unrelated request: ${endpoint}`);
  });
  return { proposed, base, blobs, request };
}

describe("selected export import declarations", () => {
  it("does not trust yaml being present in the local workspace", () => {
    expect(readFileSync("node_modules/yaml/package.json", "utf8")).toContain('"name": "yaml"');
    expect(() => validateExportImports(fixture('import { parse } from "yaml";')))
      .toThrow(/exported.test.ts.*yaml.*undeclared package yaml/);
  });

  it("accepts declared dev-only test dependencies and records exact imports", () => {
    const result = validateExportImports(fixture('import { parse } from "yaml";', {}, { yaml: "^1.0.0" }));
    expect(result.checked).toEqual([{ path, specifier: "yaml", package: "yaml" }]);
  });

  it("handles scoped subpaths, reexports, dynamic literals, require, import-equals and type imports", () => {
    const result = validateExportImports(fixture(`
      export { x } from "@scope/pkg/sub";
      import type { T } from "@scope/pkg/types";
      type U = import("@scope/pkg/other").T;
      import C = require("@scope/pkg/cjs");
      const a = require("yaml/sub");
      const b = import(\`yaml/dynamic\`);
      require.resolve("yaml");
      throw new Error("this source must never execute");
    `, { "@scope/pkg": "^1.0.0" }, { yaml: "^1.0.0" }));
    expect(result.checked.map(item => item.specifier)).toEqual([
      "@scope/pkg/sub", "@scope/pkg/types", "@scope/pkg/other", "@scope/pkg/cjs", "yaml/sub", "yaml/dynamic", "yaml",
    ]);
  });

  it("allows real Node built-ins but not invented node: modules", () => {
    expect(validateExportImports(fixture(`
      import fs from "fs"; import { join } from "node:path";
      import "fs/promises"; import "node:test";
    `)).checked).toEqual([]);
    expect(() => validateExportImports(fixture('import "node:not-a-builtin";'))).toThrow(/Unsupported/);
  });

  it("handles relative sources and only aliases declared by the proposed repository", () => {
    const data = { ...fixture('import "@/ui"; import "@shared/types"; import "./near"; import "../far";'),
      tsconfig: `{// proposed config, not the workspace config
        "compilerOptions":{"baseUrl":".","paths":{"@/*":["./client/src/*"],"@shared/*":["./shared/*"]}}}` };
    expect(validateExportImports(data).checked).toEqual([]);
    expect(() => validateExportImports({ ...data, tsconfig: null })).toThrow();
    expect(() => validateExportImports({ ...data,
      tsconfig: '{"compilerOptions":{"paths":{"@/*":["../outside/*"]}}}' })).toThrow(/alias/);
    expect(() => validateExportImports({ ...data, tsconfig: '{"extends":"./other.json"}' })).toThrow(/Inherited/);
  });

  it("checks only new specifiers in the selected files, not pre-existing debt", () => {
    const data = fixture('import "old-missing"; import "node:fs"; // import "fake";\nconst text = \'require("fake")\';');
    data.files[0].before = 'import "old-missing";';
    expect(validateExportImports(data).checked).toEqual([]);
    data.files[0].after += '\nexport * from "new-missing";';
    expect(() => validateExportImports(data)).toThrow(/new-missing/);
  });

  it("fails closed on new computed imports, invalid syntax and unsupported specifiers", () => {
    for (const source of ['import(name)', 'require(name)', 'require.resolve(name)', 'require()',
      'import("https://example.com/code.js")', 'import "/absolute.js"', 'import "#unknown"',
      'import { from "yaml";']) {
      expect(() => validateExportImports(fixture(source))).toThrow();
    }
    const data = fixture("import(name)");
    data.files[0].before = "import(name)";
    expect(validateExportImports(data).checked).toEqual([]);
  });

  it.each(["missing root", "wrong root spec", "wrong section", "missing package", "no version", "transitive only"])(
    "rejects %s in the proposed lockfile", mode => {
      const data = fixture('import "yaml";', {}, { yaml: "^1.0.0" });
      const lock = JSON.parse(data.lockfile);
      if (mode === "missing root") delete lock.packages[""];
      if (mode === "wrong root spec") lock.packages[""].devDependencies.yaml = "^2.0.0";
      if (mode === "wrong section") {
        lock.packages[""].dependencies.yaml = "^1.0.0";
        delete lock.packages[""].devDependencies.yaml;
      }
      if (mode === "missing package") delete lock.packages["node_modules/yaml"];
      if (mode === "no version") delete lock.packages["node_modules/yaml"].version;
      if (mode === "transitive only") data.manifest = "{}";
      data.lockfile = JSON.stringify(lock);
      expect(() => validateExportImports(data)).toThrow();
    });

  it("requires an explicit valid source selection and valid dependency JSON", () => {
    const data = fixture("export {};");
    for (const files of [[], [data.files[0], data.files[0]], [{ ...data.files[0], path: "../bad.ts" }],
      [{ ...data.files[0], path: "README.md" }]]) {
      expect(() => validateExportImports({ ...data, files })).toThrow();
    }
    expect(() => validateExportImports({ ...data, manifest: "{" })).toThrow(/package.json/);
    expect(() => validateExportImports({ ...data, lockfile: "{}" })).toThrow(/lockfile/);
  });
});

describe("offline declared-range compatibility", () => {
  it.each([
    ["1.2.3", "1.2.3"], ["=1.2.3", "1.2.3"], ["^1.2.3", "1.9.9"],
    ["^0.2.3", "0.2.9"], ["^0.0.3", "0.0.3"], ["~1.2.3", "1.2.9"],
    ["1", "1.9.0"], ["1.2", "1.2.9"], ["1.2.x", "1.2.8"], ["*", "3.2.1"],
    ["1.2.3 - 2.3.4", "2.3.4"], [">=1.2.3 <2.0.0", "1.8.0"],
    ["^1.0.0 || ^3.0.0", "3.1.0"], ["  ^1.2.0  ", "1.2.3"],
    ["^1.2.3-beta.1", "1.2.3-beta.2"], ["^1.2.3-beta.1", "1.3.0"],
    ["1.2.3+declared", "1.2.3+locked"],
  ])("accepts %s with locked %s", (range, version) => {
    for (const lockfileVersion of [2, 3]) {
      const data = fixture('import "yaml";', { yaml: range }, {}, version);
      const lock = JSON.parse(data.lockfile);
      lock.lockfileVersion = lockfileVersion;
      data.lockfile = JSON.stringify(lock);
      expect(validateExportImports(data).checked).toEqual([{ path, specifier: "yaml", package: "yaml" }]);
    }
  });

  it.each([
    ["1.2.3", "1.2.4"], ["^1.2.3", "1.2.2"], ["^1.2.3", "2.0.0"],
    ["^0.2.3", "0.3.0"], ["^0.0.3", "0.0.4"], ["~1.2.3", "1.3.0"],
    ["1.2.x", "1.3.0"], ["1.2.3 - 2.3.4", "2.3.5"],
    [">=1.2.3 <2.0.0", "2.0.0"], ["^1.0.0 || ^3.0.0", "2.0.0"],
    ["*", "1.2.3-beta.1"], ["^1.2.3", "1.3.0-beta.1"],
    ["^1.2.3-beta.1", "1.2.3-alpha.1"], ["^1.2.3-beta.1", "1.3.0-beta.1"],
  ])("rejects %s with incompatible locked %s despite identical root declarations", (range, version) => {
    const data = fixture('import "@scope/pkg/sub";', {}, { "@scope/pkg": range }, version);
    expect(() => validateExportImports(data))
      .toThrow(/exported.test.ts.*@scope\/pkg\/sub.*devDependencies.*does not satisfy/);
  });

  it("requires compatibility with both dependency sections, not just the first", () => {
    const bad = fixture('import "yaml";', { yaml: "^1.0.0" }, { yaml: "^2.0.0" });
    expect(() => validateExportImports(bad)).toThrow(/devDependencies yaml.*does not satisfy/);
    const reversed = fixture('import "yaml";', { yaml: "^2.0.0" }, { yaml: "^1.0.0" });
    expect(() => validateExportImports(reversed)).toThrow(/dependencies yaml.*does not satisfy/);
    expect(validateExportImports(fixture('import "yaml";', { yaml: "^1.0.0" }, { yaml: ">=1 <2" })).checked)
      .toHaveLength(1);
  });

  it.each([
    ["npm:yaml@^1.0.0", /npm aliases/], ["npm:@scope/pkg@^1", /npm aliases/],
    ["workspace:*", /workspace\/file/], ["workspace:^1.0.0", /workspace\/file/],
    ["file:../yaml", /workspace\/file/], ["file:./yaml.tgz", /workspace\/file/],
    ["link:../yaml", /workspace\/file/], ["../yaml", /workspace\/file/],
    ["/tmp/yaml", /workspace\/file/], ["git+https://example.invalid/repo.git#v1", /git references/],
    ["git+ssh://git@example.invalid/repo.git", /git references/], ["github:owner/repo#v1", /git references/],
    ["owner/repo#v1", /git references/], ["git@example.invalid:repo.git", /git references/],
    ["https://example.invalid/yaml.tgz", /unsupported semver range/],
    ["latest", /unsupported semver range/], ["next", /unsupported semver range/],
    ["   ", /unsupported semver range/], ["^not-a-version", /unsupported semver range/],
    [">=>1.0.0", /unsupported semver range/], ["catalog:default", /unsupported semver range/],
  ])("fails closed on unsupported declaration %s", (range, error) => {
    expect(() => validateExportImports(fixture('import "yaml";', { yaml: range }))).toThrow(error);
  });

  it.each(["latest", "^1.0.0", "1.2", "01.2.3", "file:../yaml", "git+https://example.invalid/repo.git"])(
    "rejects invalid resolved version %s even for wildcard declarations", version => {
      expect(() => validateExportImports(fixture('import "yaml";', { yaml: "*" }, {}, version)))
        .toThrow(/invalid resolved semver version/);
    });

  it("rejects linked lock entries even when a compatible version was supplied", () => {
    const data = fixture('import "yaml";', { yaml: "^1.0.0" });
    const lock = JSON.parse(data.lockfile);
    lock.packages["node_modules/yaml"].link = true;
    data.lockfile = JSON.stringify(lock);
    expect(() => validateExportImports(data)).toThrow(/linked lock entries/);
  });

  it("never includes potentially credential-bearing declaration/version values in errors", () => {
    const sensitive = "https://synthetic-user:synthetic-password@example.invalid/yaml.tgz?token=synthetic-token";
    for (const data of [
      fixture('import "yaml";', { yaml: sensitive }),
      fixture('import "yaml";', { yaml: "*" }, {}, sensitive),
    ]) {
      try {
        validateExportImports(data);
        expect.unreachable("must reject unsupported input");
      } catch (error) {
        const message = (error as Error).message;
        expect(message).toContain("yaml");
        expect(message).not.toMatch(/synthetic|example\.invalid/);
      }
    }
  });

  it("does not audit old or unimported incompatible dependencies", () => {
    const data = fixture('import "yaml"; import "node:fs";', { yaml: "^2.0.0", unused: "workspace:*" });
    data.files[0].before = 'import "yaml";';
    expect(validateExportImports(data).checked).toEqual([]);
    data.files[0].after += '\nimport "yaml/sub";';
    expect(() => validateExportImports(data)).toThrow(/yaml\/sub.*does not satisfy/);
  });
});

describe("isolated release-check capabilities", () => {
  const guard = resolve("scripts/fixtures/export-imports-isolation-guard.cjs");
  const checker = resolve("scripts/check-export-imports.mjs");
  const runner = resolve("scripts/fixtures/export-imports-isolation-runner.mjs");
  // Deliberately do not inherit tokens, service connections, NODE_OPTIONS, Git
  // configuration or package-manager settings from the test runner.
  function isolated(cwd: string, input: Record<string, unknown>) {
    const config = join(cwd, "synthetic-fixture.json");
    writeFileSync(config, JSON.stringify({
      checker, checkerURL: pathToFileURL(checker).href, runner, cwd, ...input,
    }));
    const entry = input.cli ? [
      checker, "--tree", String(input.tree), "--base-tree", String(input.baseTree), "--file", path,
    ] : [runner];
    const child = spawnSync(process.execPath, ["--require", guard, ...entry], {
      cwd, encoding: "utf8", timeout: 15_000, maxBuffer: 1024 * 1024,
      env: { HOME: cwd, XDG_CONFIG_HOME: cwd, EXPORT_IMPORTS_FIXTURE: config },
      stdio: ["ignore", "pipe", "pipe", "pipe"],
    });
    expect(child.error).toBeUndefined();
    expect(child.signal).toBeNull();
    const events = String(child.output[3]).trim().split("\n").map(line => JSON.parse(line));
    const status = input.cli && input.error ? 1 : 0;
    expect(child.status, child.stderr).toBe(status);
    expect(events[0]).toEqual({ ready: true });
    expect(events.at(-1)).toMatchObject({ exit: status, drained: true });
    if (status === 0) expect(child.stderr).toBe("");
    else {
      expect(child.stderr).toMatch(new RegExp(String(input.error)));
      expect(child.stderr).not.toMatch(/synthetic-user|synthetic-password|synthetic-token/);
      expect(child.stdout).toBe("");
    }
    return { child, events };
  }

  it("accepts/rejects synthetic declarations without credentials, networking, installers or fallback reads", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "export-capabilities-"));
    // Resolve the executable before entering the guarded runtime. Every child
    // receives only synthetic input and a clean environment.
    const git = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    const gitEnv = {
      PATH: process.env.PATH, HOME: cwd, XDG_CONFIG_HOME: cwd,
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1",
    };
    const gitRun = (...args: string[]) => execFileSync(git, args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    try {
      gitRun("init", "-q");
      mkdirSync(join(cwd, "scripts"));
      writeFileSync(join(cwd, path), "export {};");
      gitRun("add", "--", path);
      const base = gitRun("write-tree");
      // These canaries contain no real credentials and are not staged in Git.
      for (const name of [".npmrc", ".netrc", ".git-credentials", ".env"]) {
        writeFileSync(join(cwd, name), "synthetic credential canary");
      }
      mkdirSync(join(cwd, ".ssh"));
      writeFileSync(join(cwd, ".ssh/id_rsa"), "synthetic ssh canary");
      const cases: [string, string, string | null][] = [
        ["^1.0.0", "1.2.3", null],
        [">=1 <2 || ^3", "3.1.0", null],
        ["^1.2.3-beta.1", "1.2.3-beta.2", null],
        ["^2.0.0", "1.2.3", "does not satisfy"],
        ["*", "1.2.3-beta.1", "does not satisfy"],
        ["npm:yaml@^1", "1.2.3", "npm aliases"],
        ["workspace:*", "1.2.3", "workspace/file"],
        ["file:../yaml", "1.2.3", "workspace/file"],
        ["git+https://synthetic-user:synthetic-password@example.invalid/repo.git", "1.2.3", "git references"],
        ["https://example.invalid/yaml.tgz?token=synthetic-token", "1.2.3", "unsupported semver"],
      ];
      for (const [range, version, error] of cases) {
        const data = fixture('import "yaml"; throw new Error("selected source executed");', { yaml: range }, {}, version);
        writeFileSync(join(cwd, path), data.files[0].after);
        writeFileSync(join(cwd, "package.json"), data.manifest);
        writeFileSync(join(cwd, "package-lock.json"), data.lockfile);
        gitRun("add", "--", path, "package.json", "package-lock.json");
        const proposed = gitRun("write-tree");
        const gitReads = [
          ["rev-parse", "--verify", "--end-of-options", `${proposed}^{tree}`],
          ["rev-parse", "--verify", "--end-of-options", `${base}^{tree}`],
          ["ls-tree", base, "--", path], ["show", `${base}:${path}`],
          ["ls-tree", proposed, "--", path], ["show", `${proposed}:${path}`],
          ["ls-tree", proposed, "--", "package.json"], ["show", `${proposed}:package.json`],
          ["ls-tree", proposed, "--", "package-lock.json"], ["show", `${proposed}:package-lock.json`],
          ["ls-tree", proposed, "--", "tsconfig.json"],
        ];
        for (const mode of ["direct", "remote", "local"]) {
          const { child, events } = isolated(cwd, {
            mode, data, error, path, tree: proposed, baseTree: base,
            git, gitReads: mode === "local" ? gitReads : [],
          });
          expect(child.stdout).toBe(error ? "rejected as expected\n" : "accepted\n");
          expect(events.filter(event => event.violation)).toEqual([]);
          expect(events.filter(event => event.git).map(event => event.git))
            .toEqual(mode === "local" ? gitReads : []);
        }
        const cli = isolated(cwd, { cli: true, tree: proposed, baseTree: base, error, git, gitReads });
        expect(cli.events.filter(event => event.violation)).toEqual([]);
        expect(cli.events.filter(event => event.git).map(event => event.git)).toEqual(gitReads);
        if (!error) expect(JSON.parse(cli.child.stdout).checked).toEqual([
          { path, specifier: "yaml", package: "yaml" },
        ]);
      }
      const { events } = isolated(cwd, {
        mode: "remote", data: fixture('import "yaml";', { yaml: "^1" }),
        path, tree, baseTree, remoteFailure: true, error: "synthetic adapter unavailable",
      });
      expect(events).toEqual([{ ready: true }, { exit: 0, drained: true, gitReads: 0 }]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }, 60_000);

  it("independently records caught forbidden attempts before any operation can run", () => {
    const cwd = mkdtempSync(join(tmpdir(), "export-denial-controls-"));
    try {
      mkdirSync(join(cwd, ".ssh"));
      for (const name of [".npmrc", ".netrc", ".git-credentials", ".env", ".ssh/id_rsa"]) {
        writeFileSync(join(cwd, name), "synthetic credential canary");
        expect(readFileSync(join(cwd, name), "utf8")).toBe("synthetic credential canary");
      }
      const probes = [
        ...[".npmrc", ".netrc", ".git-credentials", ".env", ".ssh/id_rsa"].map(name => ({
          probe: { module: "fs", method: "readFileSync", args: [join(cwd, name), "utf8"] },
        })),
        { probe: { module: "fs", method: "readFile", async: true, args: [join(cwd, ".npmrc")] } },
        { probe: { module: "fs/promises", method: "readFile", args: [join(cwd, ".npmrc")] } },
        { probe: { module: "fs/promises", method: "open", args: [join(cwd, ".npmrc"), "r"] } },
        { probe: { module: "fs", method: "openSync", args: [join(cwd, ".npmrc"), "r"] } },
        { probe: { module: "fs", method: "createReadStream", args: [join(cwd, ".npmrc")] } },
        { fetchProbe: true },
        ...["http", "https"].map(module => ({
          probe: { module, method: "get", args: ["https://example.invalid/never-contact"] },
        })),
        { probe: { module: "net", method: "connect", args: [1, "127.0.0.1"] } },
        { probe: { module: "dns", method: "lookup", args: ["example.invalid"] } },
        ...["exec", "execSync", "spawn", "spawnSync", "execFile", "execFileSync", "fork"].map(method => ({
          probe: { module: "child_process", method, args: ["npm", ["install", "synthetic-never-installed"]] },
        })),
        ...["npx", "pnpm", "yarn", "bun", "pip"].map(command => ({
          probe: { module: "child_process", method: "execFileSync", args: [command, ["install", "synthetic-never-installed"]] },
        })),
        // git is not a blanket exception, even for a read-only-looking command.
        { probe: { module: "child_process", method: "execFileSync", args: ["git", ["config", "--list"]] } },
      ];
      for (const probe of probes) {
        const { events, child } = isolated(cwd, probe);
        expect(child.stdout).toBe("caught probe\n");
        expect(events).toHaveLength(3);
        expect(events[1].violation).toEqual(expect.any(String));
        expect(events.at(-1).gitReads).toBe(0);
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("owner-approved offline exports-map access", () => {
  it("is separate and opt-in, and requires approval even for an empty import selection", () => {
    const data = fixture('import "yaml/private";', { yaml: "^1.0.0" });
    expect(validateExportImports(data)).not.toHaveProperty("subpaths");
    for (const review of [null, {}, { ...subpathReview({}), ownerApproved: false }]) {
      expect(() => validateExportImports({ ...data, subpathReview: review })).toThrow(/ownerApproved/);
      expect(() => validateExportImports({ ...fixture("export {};"), subpathReview: review })).toThrow(/ownerApproved/);
    }
  });

  it("accepts exact scoped subpaths and root exports with supplied, locked metadata", () => {
    const data = fixture('import "yaml"; export * from "@scope/pkg/public";',
      { yaml: "^1.0.0", "@scope/pkg": "^1.0.0" });
    const review = subpathReview("./index.js");
    review.packages.push({ name: "@scope/pkg", version: "1.0.0", exports: { "./public": "./lib/public.js" } });
    const result = validateExportImports({ ...data, subpathReview: review });
    expect(result.subpaths.checked.map(item => item.target)).toEqual(["./index.js", "./lib/public.js"]);
    expect(result.subpaths.conditions).toEqual(["node", "import"]);
    expect(result.subpaths.metadataSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(result.subpaths.scope).toContain("target existence and complete npm resolution not verified");
    expect(validateExportImports({ ...data, subpathReview: structuredClone(review) }).subpaths.metadataSha256)
      .toBe(result.subpaths.metadataSha256);
  });

  it.each([
    [{ "./public": "./public.js" }, /not exported/],
    [{ "./private": null, default: "./fallback.js" }, /unsupported mixed/],
    [{ "./private": null }, /blocked/],
    ["./index.js", /root-only/],
    [{ node: "./index.js" }, /root-only/],
  ])("rejects an unavailable subpath using %j", (exports, problem) => {
    expect(() => validateExportImports({
      ...fixture('import "yaml/private";', { yaml: "^1.0.0" }),
      subpathReview: subpathReview(exports),
    })).toThrow(problem);
  });

  it("uses ordered, nested conditions, implicit default and explicit require/types profiles", () => {
    const run = (exports: unknown, conditions = ["node", "import"]) => validateExportImports({
      ...fixture('import "yaml";', { yaml: "^1.0.0" }), subpathReview: subpathReview(exports, conditions),
    }).subpaths.checked[0].target;
    expect(run({ browser: null, node: { require: null, import: "./esm.js" }, default: "./fallback.js" })).toBe("./esm.js");
    expect(run({ default: "./first.js", import: "./second.js" })).toBe("./first.js");
    expect(run({ node: { browser: "./browser.js" }, default: "./fallback.js" })).toBe("./fallback.js");
    expect(run({ import: "./esm.js", require: "./cjs.cjs" }, ["node", "require"])).toBe("./cjs.cjs");
    expect(run({ types: "./types.d.ts", import: "./esm.js" }, ["types", "import"])).toBe("./types.d.ts");
    expect(run({ custom: "./custom.js", default: null }, ["custom"])).toBe("./custom.js");
    expect(() => run({ node: null, default: "./fallback.js" })).toThrow(/blocked/);
    expect(() => run({ browser: "./browser.js" })).toThrow(/supplied conditions/);
  });

  it.each([
    [], ["default"], ["node", "node"], ["import", "require"], [null], ["bad condition"],
  ])("rejects ambiguous or invalid explicit conditions %j", conditions => {
    expect(() => validateExportImports({
      ...fixture('import "yaml";', { yaml: "^1.0.0" }),
      subpathReview: { ...subpathReview("./index.js"), conditions },
    })).toThrow(/condition/);
  });

  it("requires exact metadata identity and never substitutes installed package metadata", () => {
    for (const packages of [
      [], [{ name: "other", version: "1.0.0", exports: "./index.js" }],
      [{ name: "yaml", version: "1.0.1", exports: "./index.js" }],
      [{ name: "yaml", version: "1.0.0+other", exports: "./index.js" }],
      [{ name: "yaml", exports: "./index.js" }],
      [...subpathReview("./index.js").packages, ...subpathReview("./index.js").packages],
    ]) {
      expect(() => validateExportImports({
        ...fixture('import "yaml";', { yaml: "^1.0.0" }),
        subpathReview: { ...subpathReview("./index.js"), packages },
      })).toThrow(/metadata|version/);
    }
  });

  it.each([
    [{ "./*": "./lib/*.js" }, "yaml/public", /wildcard/],
    [{ "./": "./lib/" }, "yaml/public", /folder/],
    [["./one.js", "./two.js"], "yaml", /fallback arrays/],
    [{ import: ["./one.js"] }, "yaml", /fallback arrays/],
    [{ "./public": 42 }, "yaml/public", /unsupported exports target/],
    [{ "./public": "../outside.js" }, "yaml/public", /unsupported exports target/],
    [{ "./public": "./node_modules/other.js" }, "yaml/public", /unsupported exports target/],
    [{ "./public": "./%2e%2e/out.js" }, "yaml/public", /unsupported exports target/],
    [{ "./public": "./lib/*.js" }, "yaml/public", /unsupported exports target/],
    [{ "./public": { "0": "./bad.js", default: "./ok.js" } }, "yaml/public", /conditional exports keys/],
    [{ "./public": "./ok.js" }, "yaml/../public", /subpath spelling/],
    [{ "./public": "./ok.js" }, "yaml/%70ublic", /subpath spelling/],
  ])("clearly reports unsupported exports cases %j for %s", (exports, specifier, problem) => {
    expect(() => validateExportImports({
      ...fixture(`import "${specifier}";`, { yaml: "^1.0.0" }), subpathReview: subpathReview(exports),
    })).toThrow(problem);
  });

  it("reports legacy metadata as unsupported rather than probing files or main/types", () => {
    expect(() => validateExportImports({
      ...fixture('import "yaml";', { yaml: "^1.0.0" }),
      subpathReview: { ...subpathReview({}), packages: [{ name: "yaml", version: "1.0.0", main: "./index.js" }] },
    })).toThrow(/unsupported package without exports/);
  });

  it("preserves exact-key precedence over patterns without attempting wildcard resolution", () => {
    const result = validateExportImports({
      ...fixture('import "yaml/public";', { yaml: "^1.0.0" }),
      subpathReview: subpathReview({ "./*": null, "./public": "./public.js" }),
    });
    expect(result.subpaths.checked[0].target).toBe("./public.js");
  });

  it("does not inspect old imports or unimported metadata and still checks newly introduced roots", () => {
    const data = fixture('import "yaml/private"; import "yaml/public";', { yaml: "^1.0.0" });
    data.files[0].before = 'import "yaml/private";';
    const review = subpathReview({ "./public": "./public.js", "./private": null });
    review.packages.push({ name: "unused", version: "999.0.0", exports: ["unsupported"] });
    expect(validateExportImports({ ...data, subpathReview: review }).subpaths.checked.map(item => item.specifier))
      .toEqual(["yaml/public"]);
    expect(() => validateExportImports({ ...fixture('import "missing";'), subpathReview: review }))
      .toThrow(/undeclared/);
  });

  it("rejects excessive nesting and does not echo sensitive metadata target or version values", () => {
    let exports: unknown = "./index.js";
    for (let i = 0; i < 34; i++) exports = { default: exports };
    const data = fixture('import "yaml";', { yaml: "^1.0.0" });
    expect(() => validateExportImports({ ...data, subpathReview: subpathReview(exports) })).toThrow(/nesting/);
    const sensitive = "https://synthetic-user:synthetic-password@example.invalid/file?token=synthetic-token";
    for (const review of [
      subpathReview(sensitive),
      { ...subpathReview("./index.js"), packages: [{ name: "yaml", version: sensitive, exports: "./index.js" }] },
    ]) {
      try {
        validateExportImports({ ...data, subpathReview: review });
        expect.unreachable("must reject");
      } catch (error) {
        expect((error as Error).message).not.toMatch(/synthetic|example\.invalid/);
      }
    }
  });
});

describe("immutable pre-PR import gate", () => {
  it("can enforce local-file inclusion and package subpath access together without losing either check", async () => {
    const fixture = remote('import "yaml/public"; import "./helper.ts";', { yaml: "^1.0.0" });
    fixture.proposed.tree.push({ path: "scripts/helper.ts", mode: "100644", type: "blob", sha: "c".repeat(40) });
    const options = { ...selection, resolveFiles: true, subpathReview: subpathReview({ "./public": "./public.js" }) };
    const callback = vi.fn(async evidence => evidence);
    const evidence = await beforeDisclosurePR(tree, fixture.request, callback, options);
    expect(evidence.imports.resolvedFiles[0].target).toBe("scripts/helper.ts");
    expect(evidence.imports.subpaths.checked[0].target).toBe("./public.js");
    callback.mockClear();
    options.subpathReview = subpathReview({ "./public": null });
    await expect(beforeDisclosurePR(tree, fixture.request, callback, options)).rejects.toThrow(/blocked/);
    expect(callback).not.toHaveBeenCalled();
    options.subpathReview = subpathReview({ "./public": "./public.js" });
    fixture.proposed.tree.pop();
    await expect(beforeDisclosurePR(tree, fixture.request, callback, options)).rejects.toThrow(/Missing target/);
    expect(callback).not.toHaveBeenCalled();
  });

  it("uses explicitly supplied review JSON in the offline CLI, not installed or working-tree metadata", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "export-subpaths-"));
    const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    try {
      git("init", "-q");
      mkdirSync(join(cwd, "scripts"));
      writeFileSync(join(cwd, path), "export {};");
      git("add", ".");
      const base = git("write-tree");
      const data = fixture('import "yaml/private";', { yaml: "^1.0.0" });
      writeFileSync(join(cwd, path), data.files[0].after);
      writeFileSync(join(cwd, "package.json"), data.manifest);
      writeFileSync(join(cwd, "package-lock.json"), data.lockfile);
      git("add", ".");
      const proposed = git("write-tree");
      mkdirSync(join(cwd, "node_modules/yaml"), { recursive: true });
      writeFileSync(join(cwd, "node_modules/yaml/package.json"),
        JSON.stringify({ name: "yaml", version: "1.0.0", exports: { "./private": "./installed.js" } }));
      writeFileSync(join(cwd, "package-lock.json"), "{}");
      const reviewFile = join(cwd, "review.json");
      const script = join(process.cwd(), "scripts/check-export-imports.mjs");
      const args = [script, "--tree", proposed, "--base-tree", base, "--file", path,
        "--resolve-files", "--subpath-review", reviewFile];
      const run = () => spawnSync(process.execPath, args, { cwd, encoding: "utf8", env: { PATH: process.env.PATH } });
      writeFileSync(reviewFile, JSON.stringify(subpathReview({ "./private": null })));
      const bad = run();
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain("blocked by exports map");
      expect(bad.stdout).toBe("");
      await expect(checkLocalExportImports(proposed, base, [path], cwd,
        { subpathReview: subpathReview({ "./private": null }) })).rejects.toThrow(/blocked/);
      writeFileSync(reviewFile, JSON.stringify(subpathReview({ "./private": "./approved.js" })));
      const good = run();
      expect(good.status).toBe(0);
      expect(JSON.parse(good.stdout).subpaths.checked[0].target).toBe("./approved.js");
      expect(JSON.parse(good.stdout).resolvedFiles).toEqual([]);
      expect(JSON.parse(good.stdout).tree).toBe(proposed);
      writeFileSync(reviewFile, "{");
      expect(run().status).toBe(1);
      rmSync(reviewFile);
      expect(run().status).toBe(1);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("enforces the optional subpath check before create/update without bypassing disclosure", async () => {
    for (const action of ["create", "update"]) {
      const fixture = remote('import "yaml/private";', { yaml: "^1.0.0" });
      const callback = vi.fn(async evidence => ({ action, evidence }));
      const options = { ...selection, subpathReview: subpathReview({ "./private": null }) };
      await expect(beforeDisclosurePR(tree, fixture.request, callback, options)).rejects.toThrow(/blocked/);
      expect(callback).not.toHaveBeenCalled();
      options.subpathReview = subpathReview({ "./private": "./private.js" });
      const result = await beforeDisclosurePR(tree, fixture.request, callback, options);
      expect(result.evidence.imports.subpaths.checked[0].target).toBe("./private.js");
      expect(callback).toHaveBeenCalledTimes(1);
      expect(fixture.request.mock.calls.every(([url]) => /^git\/(?:trees|blobs)\//.test(url))).toBe(true);
      fixture.proposed.tree = fixture.proposed.tree.filter(entry => entry.path !== "PRIOR_ART.md");
      callback.mockClear();
      await expect(beforeDisclosurePR(tree, fixture.request, callback, options)).rejects.toThrow(/PRIOR_ART/);
      expect(callback).not.toHaveBeenCalled();
    }
  });
  it("blocks create/update for matching declarations with incompatible versions, but retains the disclosure gate", async () => {
    for (const action of ["create", "update"]) {
      const callback = vi.fn(async evidence => ({ action, evidence }));
      const bad = remote('import "yaml";', { yaml: "^2.0.0" });
      await expect(beforeDisclosurePR(tree, bad.request, callback, selection)).rejects.toThrow(/does not satisfy/);
      expect(callback).not.toHaveBeenCalled();
      expect(bad.request.mock.calls.every(([url]) => /^git\/(?:trees|blobs)\//.test(url))).toBe(true);
      const good = remote('import "yaml";', { yaml: "^1.0.0" });
      await beforeDisclosurePR(tree, good.request, callback, selection);
      expect(callback).toHaveBeenCalledTimes(1);
      const undisclosed = remote('import "yaml";', { yaml: "^1.0.0" });
      undisclosed.proposed.tree = undisclosed.proposed.tree.filter(entry => entry.path !== "PRIOR_ART.md");
      callback.mockClear();
      await expect(beforeDisclosurePR(tree, undisclosed.request, callback, selection)).rejects.toThrow(/PRIOR_ART.md/);
      expect(callback).not.toHaveBeenCalled();
    }
  });

  it("blocks create/update continuations on missing local targets when opted in", async () => {
    for (const action of ["create", "update"]) {
      const fixture = remote('import "./left-behind";');
      const callback = vi.fn(async evidence => ({ action, evidence }));
      await expect(beforeDisclosurePR(tree, fixture.request, callback, { ...selection, resolveFiles: true }))
        .rejects.toThrow(/left-behind.*Missing target/);
      expect(callback).not.toHaveBeenCalled();
      fixture.proposed.tree.push({
        path: "scripts/left-behind.ts", sha: "d".repeat(40), type: "blob", mode: "100644",
      });
      const result = await beforeDisclosurePR(tree, fixture.request, callback, { ...selection, resolveFiles: true });
      expect(result.evidence.imports.resolvedFiles).toEqual([
        { path, specifier: "./left-behind", target: "scripts/left-behind.ts" },
      ]);
      expect(callback).toHaveBeenCalledTimes(1);
      expect(fixture.request).not.toHaveBeenCalledWith(`git/blobs/${"d".repeat(40)}`);
    }
  });
  it("blocks both create/update continuations, then permits the exact repaired proposed tree", async () => {
    for (const action of ["create", "update"]) {
      const callback = vi.fn(async evidence => ({ action, evidence }));
      const bad = remote('import "yaml";');
      await expect(beforeDisclosurePR(tree, bad.request, callback, selection)).rejects.toThrow(/undeclared package yaml/);
      expect(callback).not.toHaveBeenCalled();
      const good = remote('import "yaml";', {}, { yaml: "^1.0.0" });
      const result = await beforeDisclosurePR(tree, good.request, callback, selection);
      expect(result.evidence.tree).toBe(tree);
      expect(result.evidence.claims).toBe(39);
      expect(result.evidence.imports.baseTree).toBe(baseTree);
      expect(Object.keys(result.evidence.imports.blobs)).toEqual([path, "package.json", "package-lock.json"]);
      expect(callback).toHaveBeenCalledTimes(1);
      expect(good.request.mock.calls.every(([url]) => /^git\/(?:trees|blobs)\//.test(url))).toBe(true);
    }
  });

  it("checks newly added files and ignores unselected source files", async () => {
    const fixture = remote('import "node:fs";');
    fixture.base.tree = [];
    fixture.proposed.tree.push({ path: "server/unselected.ts", sha: "c".repeat(40), type: "blob", mode: "100644" });
    expect((await checkGitHubExportImports(tree, fixture.request, selection)).checked).toEqual([]);
    expect(fixture.request).not.toHaveBeenCalledWith(`git/blobs/${"c".repeat(40)}`);
  });

  it.each(["truncated", "wrong base", "missing source", "missing manifest", "missing lock",
    "symlink", "corrupt", "unavailable"])("rejects %s before calling the release action", async mode => {
    const fixture = remote('import "yaml";', { yaml: "^1.0.0" });
    if (mode === "truncated") fixture.base.truncated = true;
    if (mode === "wrong base") fixture.base.sha = tree;
    if (mode.startsWith("missing")) {
      const missing = { "missing source": path, "missing manifest": "package.json", "missing lock": "package-lock.json" }[mode];
      fixture.proposed.tree = fixture.proposed.tree.filter(entry => entry.path !== missing);
    }
    if (mode === "symlink") fixture.proposed.tree[0].mode = "120000";
    if (mode === "corrupt") fixture.blobs[`git/blobs/${fixture.proposed.tree[0].sha}`].content = "Y29ycnVwdA==";
    if (mode === "unavailable") fixture.request.mockRejectedValue(new Error("offline"));
    const callback = vi.fn();
    await expect(beforeDisclosurePR(tree, fixture.request, callback, selection)).rejects.toThrow();
    expect(callback).not.toHaveBeenCalled();
  });

  it("rejects mutable or missing baselines before any dependency API read", async () => {
    const fixture = remote("export {};");
    await expect(checkGitHubExportImports(tree, fixture.request, { ...selection, baseTree: "main" })).rejects.toThrow(/immutable/);
    await expect(checkGitHubExportImports(tree, fixture.request)).rejects.toThrow(/Select/);
    expect(fixture.request).not.toHaveBeenCalled();
  });

  it("uses local Git objects, never workspace repairs or installed modules; CLI fails nonzero", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "export-imports-"));
    const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    try {
      git("init", "-q");
      mkdirSync(join(cwd, "scripts"));
      writeFileSync(join(cwd, path), "export {};");
      git("add", ".");
      const base = git("write-tree");
      const data = fixture('import "yaml";');
      writeFileSync(join(cwd, path), data.files[0].after);
      writeFileSync(join(cwd, "package.json"), data.manifest);
      writeFileSync(join(cwd, "package-lock.json"), data.lockfile);
      git("add", ".");
      const proposed = git("write-tree");
      const fixed = fixture('import "yaml";', {}, { yaml: "^1.0.0" });
      writeFileSync(join(cwd, "package.json"), fixed.manifest);
      writeFileSync(join(cwd, "package-lock.json"), fixed.lockfile);
      mkdirSync(join(cwd, "node_modules/yaml"), { recursive: true });
      writeFileSync(join(cwd, "node_modules/yaml/package.json"), '{"name":"yaml","version":"1.0.0"}');
      await expect(checkLocalExportImports(proposed, base, [path], cwd)).rejects.toThrow(/undeclared/);
      const script = join(process.cwd(), "scripts/check-export-imports.mjs");
      const cli = spawnSync(process.execPath, [script, "--tree", proposed, "--base-tree", base, "--file", path],
        { cwd, encoding: "utf8", env: { PATH: process.env.PATH } });
      expect(cli.status).toBe(1);
      expect(cli.stderr).toContain("undeclared package yaml");
      git("add", "package.json", "package-lock.json");
      const fixedTree = git("write-tree");
      const good = spawnSync(process.execPath, [script, "--tree", fixedTree, "--base-tree", base, "--file", path],
        { cwd, encoding: "utf8", env: { PATH: process.env.PATH } });
      expect(good.status).toBe(0);
      expect(JSON.parse(good.stdout).tree).toBe(fixedTree);
      const incompatible = fixture('import "yaml";', {}, { yaml: "^2.0.0" });
      writeFileSync(join(cwd, "package.json"), incompatible.manifest);
      writeFileSync(join(cwd, "package-lock.json"), incompatible.lockfile);
      git("add", "package.json", "package-lock.json");
      const incompatibleTree = git("write-tree");
      // Disk and installed package are compatible again; only Git inputs count.
      writeFileSync(join(cwd, "package.json"), fixed.manifest);
      writeFileSync(join(cwd, "package-lock.json"), fixed.lockfile);
      await expect(checkLocalExportImports(incompatibleTree, base, [path], cwd)).rejects.toThrow(/does not satisfy/);
      const incompatibleCLI = spawnSync(process.execPath,
        [script, "--tree", incompatibleTree, "--base-tree", base, "--file", path],
        { cwd, encoding: "utf8", env: { PATH: process.env.PATH } });
      expect(incompatibleCLI.status).toBe(1);
      expect(incompatibleCLI.stderr).toContain("does not satisfy");
      expect(incompatibleCLI.stdout).toBe("");
      expect(spawnSync(process.execPath, [script, "--tree", fixedTree, "--file", path],
        { cwd, encoding: "utf8", env: { PATH: process.env.PATH } }).status).toBe(1);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
