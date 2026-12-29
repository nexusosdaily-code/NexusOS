import { execFileSync } from "node:child_process";
import { buildTestEnvironment, preflightToolingTests } from "./build-test-plan.js";

execFileSync(process.execPath, [
  "node_modules/vitest/vitest.mjs", "run", "--project", "server",
  "--maxWorkers=2", ...preflightToolingTests,
], { stdio: "inherit", env: buildTestEnvironment() });
