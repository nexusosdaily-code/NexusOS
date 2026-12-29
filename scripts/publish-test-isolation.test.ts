import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { databaseTestFiles } from "../vitest.database";
import config, { processControlTestFiles } from "../vitest.config";
import { execFileSync } from "node:child_process";
import { buildProfile, buildTestArgs, buildTestEnvironment, preflightToolingTests } from "../script/build-test-plan";

function testFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? testFiles(path) : path.endsWith(".test.ts") ? [path] : [];
  });
}
describe("publish test database isolation", () => {
  it("keeps database-writing suites out of the publish projects", () => {
    const build = readFileSync("script/build.ts", "utf8");
    expect(build).toContain("execFileSync(process.execPath, buildTestArgs(profile),");
    expect(build).toContain("env: buildTestEnvironment()");
    expect(buildTestEnvironment()).toMatchObject({
      NODE_ENV: "test",
      WNSP_PUBLISH_BUILD: "1",
      DATABASE_URL: "postgresql://build_test:build_test@127.0.0.1:1/build_tests",
    });
    expect(config.test?.projects).toEqual(expect.arrayContaining([
      expect.objectContaining({
        test: expect.objectContaining({
          name: "server",
          exclude: expect.arrayContaining(databaseTestFiles),
        }),
      }),
      expect.objectContaining({
        test: expect.objectContaining({
          name: "database",
          include: databaseTestFiles,
          setupFiles: ["scripts/database-test-setup.ts"],
        }),
      }),
      expect.objectContaining({
        test: expect.objectContaining({
          name: "process-controls",
          include: processControlTestFiles,
          sequence: { groupOrder: 1 },
          maxWorkers: 1,
        }),
      }),
    ]));
  });
  it("retains every other suite in the hosted build and all suites in the full build", () => {
    expect(buildProfile([])).toBe("full");
    expect(buildProfile(["--publish"])).toBe("publish");
    expect(() => buildProfile(["--skip-tests"])).toThrow();

    const discover = (profile: "full" | "publish") => {
      const [entry, , ...args] = buildTestArgs(profile);
      const output = execFileSync(process.execPath, [entry, "list", ...args, "--filesOnly", "--json"], {
        encoding: "utf8", env: buildTestEnvironment(), timeout: 20_000,
      });
      return (JSON.parse(output) as { file: string }[]).map(entry =>
        entry.file.replaceAll("\\", "/").slice(process.cwd().replaceAll("\\", "/").length + 1)).sort();
    };
    const full = discover("full");
    const hosted = discover("publish");
    expect(full.filter(path => !hosted.includes(path))).toEqual([...preflightToolingTests].sort());
    expect(hosted.filter(path => !full.includes(path))).toEqual([]);
    expect(full.length).toBeGreaterThan(100);
  }, 45_000);
  it("requires every real pg pool test to be classified as a database suite", () => {
    const writesDatabase = testFiles("server").filter(path =>
      /new\s+pg\.Pool\s*\(/.test(readFileSync(path, "utf8")));
    expect(writesDatabase.length).toBeGreaterThan(0);
    for (const path of writesDatabase) {
      expect(path.endsWith(".integration.test.ts") || databaseTestFiles.includes(path), path).toBe(true);
    }
  });
  it("refuses database test execution in production or publishing", () => {
    const setup = readFileSync("scripts/database-test-setup.ts", "utf8");
    expect(setup).toContain('process.env.NODE_ENV === "production"');
    expect(setup).toContain('process.env.WNSP_PUBLISH_BUILD === "1"');
    expect(setup).toContain("throw new Error");
  });
});
