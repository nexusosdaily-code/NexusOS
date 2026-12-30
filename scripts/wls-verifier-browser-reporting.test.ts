import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it.each([
  {
    failure: "invalid successful evaluator output",
    evaluatorBody: `console.log(JSON.stringify({
  libraryPath: " ", eglVendor: "/synthetic/egl", drivers: "/synthetic/drivers",
  tlsModules: "/synthetic/tls",
  gstreamerPlugins: "/synthetic/plugins", gstreamerScanner: "/synthetic/scanner"
}));`,
    diagnostics: [
      'WebKit host setup failed: scripts/browser-host-libraries.nix requires a non-empty string for "libraryPath".',
    ],
  },
  {
    failure: "a nonzero host evaluator exit",
    evaluatorBody: `console.error("Synthetic WebKit host setup failure: evaluator exited before returning settings.");
process.exit(23);`,
    diagnostics: [
      "Command failed: nix-instantiate --eval --strict --json scripts/browser-host-libraries.nix",
      "Synthetic WebKit host setup failure: evaluator exited before returning settings.",
      "status: 23",
    ],
  },
])("reports $failure without success and closes both real loopback servers", async ({ evaluatorBody, diagnostics }) => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const scratch = mkdtempSync(join(tmpdir(), "wls-webkit-setup-"));
  const evidencePath = join(scratch, "events.jsonl");
  try {
    // A real executable replaces only the host evaluator, not the launcher.
    // The explicit environment below never inherits application credentials.
    // Embed the fixture path: the evaluator's narrow environment deliberately
    // excludes observer-only variables such as WLS_SETUP_EVIDENCE.
    writeFileSync(join(scratch, "nix-instantiate"), `#!${process.execPath}
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(evidencePath)}, JSON.stringify({
  event: "evaluated", args: process.argv.slice(2)
}) + "\\n");
${evaluatorBody}
`, { mode: 0o700 });
    const result = spawnSync(process.execPath, [
      "--require", join(root, "scripts/fixtures/wls-verifier-setup-observer.cjs"),
      "--import", "tsx",
      join(root, "scripts/check-wls-verifier-browser.ts"),
      "webkit", scratch, // Candidate mode starts both loopback origins before setup.
    ], {
      cwd: root,
      env: {
        HOME: scratch, TMPDIR: scratch, XDG_CACHE_HOME: scratch,
        PATH: scratch, LANG: "C.UTF-8", WLS_SETUP_EVIDENCE: evidencePath,
      },
      encoding: "utf8",
      timeout: 15_000,
      killSignal: "SIGKILL",
      maxBuffer: 64 * 1024,
    });
    const diagnostic = `${result.stdout}\n${result.stderr}`;
    expect(result.error, diagnostic).toBeUndefined();
    expect(result.signal, diagnostic).toBeNull(); // Forced termination is not cleanup evidence.
    expect(result.status, diagnostic).toBe(1);
    for (const expected of diagnostics) expect(result.stderr).toContain(expected);
    expect(result.stdout).toBe(""); // No per-engine success report.
    expect(diagnostic).not.toMatch(/"engine"\s*:\s*"webkit"|PASS|controls|isolated cache served/);

    const events = readFileSync(evidencePath, "utf8").trim().split("\n").map(line => JSON.parse(line));
    expect(events.filter(event => event.event === "evaluated")).toEqual([{
      event: "evaluated",
      args: ["--eval", "--strict", "--json", "scripts/browser-host-libraries.nix"],
    }]);
    const listeners = events.filter(event => event.event === "listening");
    expect(listeners.map(event => event.address.address)).toEqual(["127.0.0.1", "127.0.0.2"]);
    expect(events.at(-1)).toEqual({ event: "exit", code: 1, listening: [false, false] });
    for (const listener of listeners) {
      const lifecycle = events.filter(event => event.id === listener.id).map(event => event.event);
      // A fatal top-level-await error can exit before deferred "close" events.
      // Require actual cleanup calls and non-listening state before exit instead.
      expect(lifecycle).toEqual(["listening", "close", "closeAllConnections"]);
      // Confirm the exact ports can be reused, in addition to observing explicit cleanup.
      const probe = createServer();
      try {
        await new Promise<void>((resolve, reject) => {
          probe.once("error", reject);
          probe.listen(listener.address.port, listener.address.address, resolve);
        });
      } finally {
        if (probe.listening) await new Promise<void>((resolve, reject) =>
          probe.close(error => error ? reject(error) : resolve()));
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}, 25_000);
