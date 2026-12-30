import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

// Execute the actual CLI, not a replacement selection/launch implementation.
async function rejected(args: string[]) {
  const temp = await mkdtemp(path.join(tmpdir(), "explorer-cli-"));
  await mkdir(path.join(temp, "browsers"));
  const child = spawn(path.resolve("node_modules/.bin/node"),
    [path.resolve("scripts/test-browser-explorer.mjs"), ...args], {
      detached: true,
      env: { PATH: process.env.PATH, HOME: temp, TMPDIR: temp, NO_COLOR: "1",
        PLAYWRIGHT_BROWSERS_PATH: path.join(temp, "browsers") },
      stdio: ["ignore", "pipe", "pipe"],
    });
  let output = "", timedOut = false;
  child.stdout.on("data", data => { output += data; });
  child.stderr.on("data", data => { output += data; });
  const alive = () => {
    try { process.kill(-child.pid!, 0); return true; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
      throw error;
    }
  };
  const kill = () => { if (alive()) process.kill(-child.pid!, "SIGKILL"); };
  const timer = setTimeout(() => { timedOut = true; kill(); }, 90_000);
  try {
    const [code, signal] = await once(child, "close");
    clearTimeout(timer);
    const deadline = Date.now() + 2000;
    while (alive() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    expect(timedOut, output).toBe(false);
    expect(signal, output).toBeNull();
    expect(code, output).not.toBe(0);
    expect(alive(), "Runner or descendant leaked after CLI rejection").toBe(false);
    expect(output).not.toMatch(/PASS complete requested matrix/);
    return output;
  } finally {
    clearTimeout(timer);
    kill();
    if (child.exitCode === null && child.signalCode === null) await once(child, "close");
    await rm(temp, { recursive: true, force: true });
  }
}

it.each(["safari", "Firefox", "--unknown"])("rejects unknown explorer engine %s", async name => {
  const output = await rejected([name]);
  expect(output).toContain(`Unknown browser engine: ${name}`);
  expect(output).not.toContain("Cannot launch requested engine");
}, 105_000);

it("validates the complete list before launching a valid prefix", async () => {
  const output = await rejected(["firefox", "safari"]);
  expect(output).toContain("Unknown browser engine: safari");
  expect(output).not.toContain("Cannot launch requested engine");
}, 105_000);

it.each(["firefox", "webkit"])("fails explicitly when requested %s is missing", async name => {
  const output = await rejected([name]);
  expect(output).toContain(`Cannot launch requested engine ${name}`);
  expect(output).toContain(`node node_modules/playwright-core/cli.js install ${name}`);
  expect(output).toContain("Executable doesn't exist");
  expect(output).not.toMatch(/\bPASS\b/);
}, 105_000);

it("does not skip either requested missing engine", async () => {
  const output = await rejected(["webkit", "firefox"]);
  expect(output).toContain("FAIL webkit: Cannot launch requested engine webkit");
  expect(output).toContain("FAIL firefox: Cannot launch requested engine firefox");
  expect(output.indexOf("FAIL webkit:")).toBeLessThan(output.indexOf("FAIL firefox:"));
}, 105_000);

it.each([["--serve", "firefox"], ["firefox", "firefox"]])("rejects conflicting explorer arguments %j", async (...args) => {
  const output = await rejected(args);
  expect(output).toMatch(/--serve cannot be combined with engines|Duplicate engines are not a matrix/);
  expect(output).not.toContain("Cannot launch requested engine");
}, 105_000);
