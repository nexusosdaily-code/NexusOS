import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("closes the acquired browser and both candidate servers when newContext rejects", async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const scratch = mkdtempSync(join(tmpdir(), "wls-context-cleanup-"));
  const evidencePath = join(scratch, "events.jsonl");
  try {
    const result = spawnSync(process.execPath, [
      "--require", join(root, "scripts/fixtures/wls-verifier-context-failure-observer.cjs"),
      "--import", "tsx",
      join(root, "scripts/check-wls-verifier-browser.ts"),
      "chromium", scratch, // Candidate mode acquires both real loopback servers.
    ], {
      cwd: root,
      // Do not inherit application credentials, Node hooks, or browser settings.
      env: {
        HOME: scratch, TMPDIR: scratch, XDG_CACHE_HOME: scratch,
        PATH: scratch, LANG: "C.UTF-8", WLS_CONTEXT_EVIDENCE: evidencePath,
      },
      encoding: "utf8",
      timeout: 15_000,
      killSignal: "SIGKILL",
      maxBuffer: 64 * 1024,
    });
    const diagnostic = `${result.stdout}\n${result.stderr}`;
    expect(result.error, diagnostic).toBeUndefined();
    expect(result.signal, diagnostic).toBeNull(); // A timeout kill is not cleanup.
    expect(result.status, diagnostic).toBe(1);
    expect(result.stderr).toContain("Error: Synthetic verifier newContext rejection");
    expect(result.stdout).toBe("");
    expect(diagnostic).not.toMatch(/"engine"\s*:|PASS|controls|isolated cache served/);

    const events = readFileSync(evidencePath, "utf8").trim().split("\n").map(line => JSON.parse(line));
    const listeners = events.filter(event => event.event === "listening");
    expect(listeners.map(event => event.address.address)).toEqual(["127.0.0.1", "127.0.0.2"]);
    expect(listeners.map(event => event.id)).toEqual([0, 1]);
    expect(events.map(event => event.event)).toEqual([
      "listening", "listening", "launch", "newContext", "browserClose", "browserClosed",
      "close", "closeAllConnections", "close", "closeAllConnections", "exit",
    ]);
    expect(events.find(event => event.event === "launch")).toEqual({
      event: "launch", listening: [true, true],
    });
    expect(events.find(event => event.event === "newContext")).toEqual({
      event: "newContext",
      options: { viewport: { width: 390, height: 844 }, acceptDownloads: true, serviceWorkers: "allow" },
    });
    expect(events.at(-1)).toEqual({
      event: "exit", code: 1, browserClosed: true, listening: [false, false],
    });
    for (const listener of listeners) {
      expect(events.filter(event => event.id === listener.id).map(event => event.event)).toEqual([
        "listening", "close", "closeAllConnections",
      ]);
      // Observe explicit cleanup and pre-exit state above: process death alone
      // also releases ports, so rebinding is supplementary evidence only.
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
