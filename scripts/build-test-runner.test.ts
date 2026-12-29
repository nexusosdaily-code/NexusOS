import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

function compile(path: string) {
  return ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

describe("production build test runner", () => {
  it.each(["full", "publish"] as const)("runs tests in the %s build or requires the passed audit", async (profile) => {
    const execFileSync = vi.fn();
    const execSync = vi.fn();
    const checkAuditStamp = vi.fn();
    const startup = vi.fn();
    const exit = vi.fn();
    const error = vi.fn();
    const originalEnvironment = {
      NODE_ENV: "production",
      DATABASE_URL: "synthetic-build-database-never-for-tests",
      WNSP_PUBLISH_BUILD: "0",
    };
    const process = {
      execPath: "/synthetic/current-node",
      argv: ["/synthetic/current-node", "script/build.ts", ...(profile === "publish" ? ["--publish"] : [])],
      env: originalEnvironment,
      exit,
    };
    const planExports = {};
    runInNewContext(compile("script/build-test-plan.ts"), { exports: planExports, process });
    const modules: Record<string, unknown> = {
      esbuild: { build: vi.fn().mockResolvedValue(undefined) },
      vite: { build: vi.fn().mockResolvedValue(undefined) },
      "fs/promises": {
        rm: vi.fn().mockResolvedValue(undefined),
        readFile: vi.fn().mockResolvedValue('{"dependencies":{},"devDependencies":{}}'),
      },
      child_process: { execFileSync, execSync },
      "../scripts/check-preloads.js": { checkPreloads: vi.fn() },
      "../scripts/check-startup-corrections.js": { checkProductionStartupArtifact: startup },
      "../scripts/check-wave-vault-artifact.js": { checkWaveVaultArtifact: vi.fn() },
      "./build-test-plan.js": planExports,
      "./audit-stamp.js": { checkAuditStamp },
    };
    runInNewContext(compile("script/build.ts"), {
      exports: {},
      require: (name: string) => {
        if (!Object.prototype.hasOwnProperty.call(modules, name)) throw new Error(`Unexpected build import: ${name}`);
        return modules[name];
      },
      process,
      console: { log: vi.fn(), error },
    });
    await vi.waitFor(() => expect(startup).toHaveBeenCalledOnce());
    expect(error).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
    expect(execSync.mock.calls).toEqual([
      ["npm run postinstall", { stdio: "inherit" }],
      ["npm run check:wls-library", { stdio: "inherit" }],
    ]);
    if (profile === "publish") {
      expect(checkAuditStamp).toHaveBeenCalledOnce();
      expect(execFileSync).not.toHaveBeenCalled();
      return;
    }
    expect(checkAuditStamp).not.toHaveBeenCalled();
    expect(execFileSync).toHaveBeenCalledOnce();
    const [executable, args, options] = execFileSync.mock.calls[0];
    expect(executable).toBe("/synthetic/current-node");
    expect(args).toEqual(["node_modules/vitest/vitest.mjs", "run",
      "--project", "server", "--project", "client", "--project", "process-controls",
      "--project", "source-audits", "--maxWorkers=4"]);
    expect(options.stdio).toBe("inherit");
    expect(options.env).toMatchObject({
      NODE_ENV: "test",
      WNSP_PUBLISH_BUILD: "1",
      DATABASE_URL: "postgresql://build_test:build_test@127.0.0.1:1/build_tests",
    });
    expect(originalEnvironment.DATABASE_URL).toBe("synthetic-build-database-never-for-tests");
    expect(originalEnvironment.WNSP_PUBLISH_BUILD).toBe("0");
    expect(originalEnvironment.NODE_ENV).toBe("production");
  });
});
