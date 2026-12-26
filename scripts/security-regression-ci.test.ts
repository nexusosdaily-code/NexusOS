import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { parse } from "yaml";
import ts from "typescript";
import { buildTestArgs } from "../script/build-test-plan";

const root = fileURLToPath(new URL("../", import.meta.url));
const suites = [
  "scripts/minimatch-security.test.ts",
  "scripts/check-disclosure-export.test.ts",
  "scripts/check-export-imports.test.ts",
  "server/founder-access.test.ts",
  "scripts/seal-retry-glob.test.ts",
];
const processSuites = [
  "scripts/private-revocation-browser-version-process.test.ts",
  "scripts/fast-xml-parser.security.test.ts",
];
const auditSuites = [
  "scripts/publish-test-isolation.test.ts",
  "server/browser-session-policy.test.ts",
  "server/monetary-policy.test.ts",
];

it("declares and locks the YAML parser instead of relying on the local install", () => {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
  const declared = { ...manifest.dependencies, ...manifest.devDependencies }.yaml;
  expect(typeof declared).toBe("string");
  expect(declared.length).toBeGreaterThan(0);
  const locked = { ...lock.packages[""].dependencies, ...lock.packages[""].devDependencies };
  expect(locked.yaml).toBe(declared);
  expect(lock.packages["node_modules/yaml"].integrity).toMatch(/^sha512-/);
});

it("discovers every reviewed security suite in the projects run by the required build", () => {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  expect(manifest.scripts.build).toContain("script/build.ts");
  const build = readFileSync(new URL("../script/build.ts", import.meta.url), "utf8");
  const source = ts.createSourceFile("build.ts", build, ts.ScriptTarget.Latest, true);
  const calls: ts.CallExpression[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
        node.expression.text === "execFileSync") calls.push(node);
    ts.forEachChild(node, visit);
  }
  visit(source);
  expect(calls).toHaveLength(1);
  expect(calls[0].arguments[0].getText(source)).toBe("process.execPath");
  expect(calls[0].arguments[1].getText(source)).toBe("buildTestArgs(profile)");
  expect(buildTestArgs("full")).toEqual([
    "node_modules/vitest/vitest.mjs", "run", "--project", "server",
    "--project", "client", "--project", "process-controls", "--project", "source-audits", "--maxWorkers=4",
  ]);
  expect(buildTestArgs("publish").slice(0, buildTestArgs("full").length)).toEqual(buildTestArgs("full"));
  const child = spawnSync(process.execPath, [
    "node_modules/vitest/vitest.mjs", "list", ...suites, ...processSuites, ...auditSuites,
    "--project", "server", "--project", "process-controls", "--project", "source-audits", "--filesOnly", "--json",
  ], {
    cwd: root, encoding: "utf8", timeout: 15_000, maxBuffer: 65_536,
    env: {
      PATH: process.env.PATH, CI: "true", WNSP_PUBLISH_BUILD: "1",
      DATABASE_URL: "postgresql://isolated_fixture:isolated_fixture@127.0.0.1:1/forbidden",
    },
  });
  expect(child.error).toBeUndefined();
  expect(child.signal).toBeNull();
  expect(child.status).toBe(0);
  const discovered = JSON.parse(child.stdout) as { file: string; projectName: string }[];
  expect(discovered.map(item => ({
    file: item.file.replace(/\\/g, "/").slice(root.replace(/\\/g, "/").length),
    project: item.projectName,
  })).sort((a, b) => a.file.localeCompare(b.file))).toEqual(
    [
      ...suites.map(file => ({ file, project: "server" })),
      ...processSuites.map(file => ({ file, project: "process-controls" })),
      ...auditSuites.map(file => ({ file, project: "source-audits" })),
    ].sort((a, b) => a.file.localeCompare(b.file)),
  );
}, 20_000);

it("keeps the isolated Python privacy regression mandatory and bounded in the required build", () => {
  const workflow = parse(readFileSync(new URL("../.github/workflows/p2p-wave-vault.yml", import.meta.url), "utf8"));
  const job = workflow.jobs.build;
  expect(job.name).toBe("Types and isolated release build");
  expect(job.steps.some((step: { run?: string }) => step.run === "npm run build")).toBe(true);
  const steps = job.steps.filter((step: { name?: string }) =>
    step.name === "Synthetic physics privacy regression");
  expect(steps).toHaveLength(1);
  expect(steps[0].run).toBe("timeout 30s python3 -I tests/test_security_finding_triage.py");
  expect(steps[0].if).toBeUndefined();
  for (const scope of [workflow, job, steps[0]]) {
    expect(scope["continue-on-error"]).toBeUndefined();
  }
  const privacy = spawnSync("python3", [
    "-I", fileURLToPath(new URL("../tests/test_security_finding_triage.py", import.meta.url)),
  ], {
    encoding: "utf8", timeout: 5_000, maxBuffer: 65_536,
    env: { PATH: process.env.PATH },
  });
  expect(privacy.error).toBeUndefined();
  expect(privacy.signal).toBeNull();
  expect(privacy.status).toBe(0);
  expect(privacy.stderr).toMatch(/Ran [1-9]\d* tests?\b/);
  expect(privacy.stderr).toMatch(/\bOK\b/);
});
