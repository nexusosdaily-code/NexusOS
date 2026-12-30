import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import config from "../vitest.config";

const remainingProjects = ["server", "client", "database"];

const directories: string[] = [];
afterEach(() => { for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true }); });

function run(exitCode = 0, controls: Record<string, string | undefined> = {}, args: string[] = [], auditExit = 0, processExit = 0) {
  const root = mkdtempSync(join(tmpdir(), "isolated-runner-control-"));
  directories.push(root);
  mkdirSync(join(root, "bin"));
  mkdirSync(join(root, "node_modules/.bin"), { recursive: true });
  const log = join(root, "events");
  const executable = (path: string, body: string) =>
    writeFileSync(path, `#!/bin/bash\nset -eu\n${body}\n`, { mode: 0o700 });
  executable(join(root, "bin/initdb"), `test -z "\${WNSP_TEST_DO_NOT_INHERIT+x}"; echo init >> '${log}'`);
  executable(join(root, "bin/pg_ctl"), `
test -z "\${WNSP_TEST_DO_NOT_INHERIT+x}"
case "\${*: -1}" in
  start) echo start >> '${log}';;
  stop) echo stop >> '${log}';;
  *) exit 2;;
esac`);
  executable(join(root, "node_modules/.bin/node"), `
test "$NODE_ENV" = test
test -z "\${WNSP_TEST_DO_NOT_INHERIT+x}"
if [[ "$*" == "node_modules/vitest/vitest.mjs run --project source-audits" ||
      "$*" == "node_modules/vitest/vitest.mjs run --project process-controls" ]]; then
  test "\${WNSP_PUBLISH_BUILD:-}" = 1
  test -z "\${PGHOST+x}"
  test "$DATABASE_URL" = "postgresql://source_audit:source_audit@127.0.0.1:1/forbidden"
  case "\${*: -1}" in
    source-audits) echo audits >> '${log}'; exit ${auditExit};;
    process-controls) echo process-controls >> '${log}'; exit ${processExit};;
  esac
fi
test "$PGUSER" = fixture
test "$PGDATABASE" = postgres
test "$PGHOST" != ""
test "$DATABASE_URL" = "postgresql://fixture@localhost/postgres?host=$PGHOST&port=55432"
test "$*" = "node_modules/vitest/vitest.mjs run ${args.length ? args.join(" ") : remainingProjects.map(project => `--project ${project}`).join(" ")}"
echo "child:$PGHOST" >> '${log}'
exit ${exitCode}`);
  const result = spawnSync("bash", [resolve("scripts/test-all-isolated.sh"), ...args], {
    cwd: root,
    env: {
      PATH: `${join(root, "bin")}:${process.env.PATH}`,
      NODE_ENV: "test",
      DATABASE_URL: "synthetic-application-url-must-not-reach-tests",
      WNSP_TEST_DO_NOT_INHERIT: "synthetic-canary",
      ...controls,
    },
    encoding: "utf8",
    timeout: 10_000,
  });
  const events = (() => { try { return readFileSync(log, "utf8").trim().split("\n"); } catch { return []; } })();
  return { result, events };
}

describe("full-test disposable database runner", () => {
  it("keeps every chained npm guard executable", () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
    const guards = [...scripts["test:all"].matchAll(/npm run ([\w:-]+)/g)].map(match => match[1]);
    expect(guards.length).toBeGreaterThan(0);
    for (const guard of guards) {
      expect(scripts[guard], `Missing chained test:all script: ${guard}`).toBeTypeOf("string");
    }
  });
  it("covers every Vitest project across the required phases exactly once", () => {
    const projects = (config.test?.projects ?? []).flatMap(project =>
      typeof project === "object" && project !== null && "test" in project ? [project.test?.name] : []);
    expect(projects.sort()).toEqual(["source-audits", "process-controls", ...remainingProjects].sort());
  });
  it.each([0, 42])("isolates credentials and cleans up while preserving test exit %s", code => {
    const { result, events } = run(code);
    expect(result.status, result.stderr).toBe(code);
    expect(events).toEqual(["audits", "process-controls", "init", "start", expect.stringMatching(/^child:\/tmp\/wnsp-test-all\./), "stop"]);
    const socketDirectory = events[4].slice("child:".length);
    expect(() => readFileSync(socketDirectory)).toThrow(/ENOENT/);
  });
  it("stops the full gate on a source-audit failure without opening PostgreSQL", () => {
    const { result, events } = run(0, {}, [], 43);
    expect(result.status, result.stderr).toBe(43);
    expect(events).toEqual(["audits"]);
  });
  it("stops the full gate on a subprocess check failure without opening PostgreSQL", () => {
    const { result, events } = run(0, {}, [], 0, 44);
    expect(result.status, result.stderr).toBe(44);
    expect(events).toEqual(["audits", "process-controls"]);
  });
  it("keeps explicit CLI arguments in the same invocation as before", () => {
    const { result, events } = run(0, {}, ["--maxWorkers=1"]);
    expect(result.status, result.stderr).toBe(0);
    expect(events).toEqual(["init", "start", expect.stringMatching(/^child:\/tmp\/wnsp-test-all\./), "stop"]);
  });
  it.each([{ NODE_ENV: "production" }, { WNSP_PUBLISH_BUILD: "1" }])(
    "rejects forbidden runtime before creating a database: %j", control => {
      const { result, events } = run(0, control);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/forbidden/);
      expect(events).toEqual([]);
    },
  );
});
