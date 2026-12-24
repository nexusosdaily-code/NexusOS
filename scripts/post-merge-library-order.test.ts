import { afterEach, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

function runSetup(failLibraries = false, production = false) {
  const directory = mkdtempSync(path.join(tmpdir(), "merge-library-order-"));
  directories.push(directory);
  const log = path.join(directory, "commands");
  const pnpm = path.join(directory, "pnpm");
  // Only record simulated commands. In particular, this fixture must never
  // install packages, run migrations, start workflows or receive credentials.
  writeFileSync(pnpm, '#!/bin/bash\nprintf "%s\\n" "$*" >> "$FIXTURE_LOG"\nif [[ "$*" == "run typecheck:libs" && "$FAIL_LIBRARIES" == 1 ]]; then exit 17; fi\n');
  chmodSync(pnpm, 0o700);
  const result = spawnSync("/bin/bash", [path.resolve("scripts/post-merge.sh")], {
    cwd: directory,
    env: {
      PATH: directory, NODE_ENV: production ? "production" : "development",
      FIXTURE_LOG: log, FAIL_LIBRARIES: failLibraries ? "1" : "0",
    },
    encoding: "utf8",
    timeout: 5_000,
  });
  let commands: string[] = [];
  try { commands = readFileSync(log, "utf8").trim().split("\n"); } catch { /* No commands on production refusal. */ }
  return { result, commands };
}

it("builds shared declarations after installation and before simulated migrations", () => {
  const { result, commands } = runSetup();
  expect(result.status).toBe(0);
  expect(commands.slice(0, 2)).toEqual(["install --frozen-lockfile", "run typecheck:libs"]);
  expect(commands.length).toBeGreaterThan(2);
  expect(commands.slice(2).every(command => command.startsWith("exec tsx scripts/"))).toBe(true);
});

it("stops before simulated migrations when the library build fails", () => {
  const { result, commands } = runSetup(true);
  expect(result.status).toBe(17);
  expect(commands).toEqual(["install --frozen-lockfile", "run typecheck:libs"]);
});

it("continues refusing production reconciliation", () => {
  const { result, commands } = runSetup(false, true);
  expect(result.status).toBe(1);
  expect(commands).toEqual([]);
});
