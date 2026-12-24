import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, it } from "vitest";

it("verifies development ingress using disposable backend and ingress processes", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [
    "--import", "tsx", "--test", "scripts/site-ingress.test.mjs",
  ], {
    cwd: process.cwd(),
    env: { PATH: process.env.PATH, NODE_ENV: "test" },
    timeout: 30000,
  });
  expect(stdout).toMatch(/(?:pass 3|"tests":3)/);
}, 35000);
