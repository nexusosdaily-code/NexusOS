import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Only synthetic values enter these scripts. Every process, browser, file and
// HTTP boundary is intercepted; neither the app nor a database is imported.
const host = vi.hoisted(() => ({
  spawnSync: vi.fn(),
  execFileSync: vi.fn(),
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  writeFileSync: vi.fn(),
  writeFile: vi.fn(),
  launch: vi.fn(),
  close: vi.fn(),
  rmSync: vi.fn(),
}));
vi.mock("node:child_process", () => ({
  spawnSync: host.spawnSync, execFileSync: host.execFileSync,
}));
vi.mock("node:fs", () => ({
  mkdirSync: vi.fn(), copyFileSync: vi.fn(), symlinkSync: vi.fn(),
  mkdtempSync: () => "/fixture/controls", rmSync: host.rmSync,
  existsSync: host.existsSync, readFileSync: host.readFileSync,
  writeFileSync: host.writeFileSync,
}));
vi.mock("node:fs/promises", () => ({ mkdir: vi.fn(), writeFile: host.writeFile }));
// This suite isolates environment propagation; real evidence validation is
// exercised by the gate/lifecycle suites and the native browser audit.
vi.mock("./verify-wls-locked-binary-report.mjs", () => ({
  verifyLockedBinaryReport: vi.fn(), verifyLockedStreamingEvidence: vi.fn(),
}));
vi.mock("esbuild", () => ({ build: async () => ({ outputFiles: [{ text: "// synthetic" }] }) }));
vi.mock("node:http", () => ({
  createServer: () => ({
    listen: (_port: number, _host: string, done: () => void) => done(),
    address: () => ({ port: 12345 }),
    close: (done: () => void) => done(),
    listening: false,
  }),
}));
vi.mock("playwright-core", () => ({
  chromium: { launch: (options: unknown) => host.launch("chromium", options) },
  firefox: { launch: (options: unknown) => host.launch("firefox", options) },
  webkit: { launch: (options: unknown) => host.launch("webkit", options) },
}));

const base = {
  PATH: "/invented/bin", HOME: "/invented/home", TMPDIR: "/invented/tmp",
  LANG: "en_NZ.UTF-8", XDG_CACHE_HOME: "/invented/cache",
  PLAYWRIGHT_BROWSERS_PATH: "/invented/browsers",
};
const nix = { NIX_CONFIG: "invented nix configuration", NIX_PATH: "/invented/nixpkgs" };
const forbidden = {
  DATABASE_URL: "invented-database-canary", PGHOST: "invented-pg-host",
  PGPASSWORD: "invented-pg-password", SESSION_SECRET: "invented-session-canary",
  Blink_API: "invented-payment-canary", BTCPay: "invented-btcpay-canary",
  COINOS_TOKEN: "invented-coinos-canary", BTC_INSCRIPTION_WALLET_WIF: "invented-wallet-canary",
  TWILIO_AUTH_TOKEN: "invented-twilio-canary", TRUST_EVIDENCE_KEY: "invented-trust-canary",
  GITHUB_PERSONAL_ACCESS_TOKEN: "invented-github-canary",
  NODE_OPTIONS: "--require=/invented/never-load.cjs",
  NODE_PATH: "/invented/node-path", NODE_ENV: "invented-app-mode",
  UNLISTED_APPLICATION_CANARY: "invented-unlisted-canary",
  LD_PRELOAD: "/invented/preload.so", LD_LIBRARY_PATH: "/invented/unsafe-libs",
  LIBGL_ALWAYS_SOFTWARE: "invented-unsafe-renderer",
  EGL_PLATFORM: "invented-unsafe-platform",
  __EGL_VENDOR_LIBRARY_FILENAMES: "/invented/unsafe-vendor",
  LIBGL_DRIVERS_PATH: "/invented/unsafe-drivers",
};
const graphics = {
  LD_LIBRARY_PATH: "/fixture/lib-a:/fixture/lib-b", LIBGL_ALWAYS_SOFTWARE: "1",
  EGL_PLATFORM: "surfaceless", __EGL_VENDOR_LIBRARY_FILENAMES: "/fixture/vendor.json",
  LIBGL_DRIVERS_PATH: "/fixture/drivers",
};

function expectEnvironment(actual: unknown, expected: Record<string, string>) {
  // Exact equality also catches future unknown settings, not just named secrets.
  expect(actual).toEqual(expected);
  for (const key of Object.keys(forbidden)) {
    if (!(key in expected)) expect(actual).not.toHaveProperty(key);
  }
}

function fixtureResult() {
  return {
    status: "PASS", profile: "WLS-BINARY/1", verified: true, rejections: 6,
    vectors: [0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048448].map(size => {
      const bytes = Uint8Array.from({ length: size }, (_, i) => i % 251);
      return { size, digest: createHash("sha256").update(bytes).digest("hex") };
    }),
  };
}

let synthetic: Record<string, string>;
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  synthetic = { ...base, ...nix, ...forbidden };
  // Do not enumerate or read the real process environment, even for defaults.
  const realProcess = process;
  vi.stubGlobal("process", new Proxy(realProcess, {
    get(target, key) {
      if (key === "env") return synthetic;
      if (key === "cwd") return () => "/fixture";
      return Reflect.get(target, key);
    },
  }));
  host.spawnSync.mockReturnValue({ status: 0, signal: null });
  host.readFileSync.mockReturnValue('{"status":"PASS"}');
  host.existsSync.mockReturnValue(false);
  host.execFileSync.mockImplementation(() => { throw Error("Unexpected host evaluation"); });
  const result = fixtureResult();
  host.launch.mockImplementation(async () => ({
    close: host.close,
    newContext: async () => ({
      route: async () => {}, close: host.close, serviceWorkers: () => [],
      newPage: async () => ({
        on: () => {}, goto: async () => {}, waitForFunction: async () => {},
        evaluate: async () => result, workers: () => [],
      }),
    }),
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("locked binary child environment boundaries (synthetic boundary tests)", () => {
  it("passes cache and Nix configuration, but no application settings, to the audit child", async () => {
    await import("./test-browser-wls-locked-binary.mjs");
    expect(host.spawnSync).toHaveBeenCalledOnce();
    const [executable, args, options] = host.spawnSync.mock.calls[0];
    expect(executable).toBe(process.execPath);
    expect(args).toEqual(["--import", "tsx", "scripts/audit-wls-locked-binary-browser.ts"]);
    expectEnvironment(options.env, { ...base, ...nix });
    expect(synthetic).toEqual({ ...base, ...nix, ...forbidden });
  });

  it("filters both negative-control children and overrides only the missing-engine cache", async () => {
    host.readFileSync.mockImplementation((path: string) =>
      path.endsWith("wls-locked-binary-browser.ts")
        ? 'sha256: "4707ac2dd4042c9a87c5c4f328d7b256168b545f1df855a102f9a91b32933088"'
        : '{"status":"FAIL"}');
    host.spawnSync.mockImplementation((_exe, _args, options) => ({
      status: 1, signal: null, stdout: "",
      stderr: options.cwd.endsWith("corrupt-lock")
        ? "Pinned lock equality" : "Executable doesn't exist",
    }));
    await import("./test-browser-wls-locked-binary-controls.mjs");
    expect(host.spawnSync).toHaveBeenCalledTimes(2);
    for (const [index, [executable, args, options]] of host.spawnSync.mock.calls.entries()) {
      expect(executable).toBe(process.execPath);
      expect(args).toEqual(["scripts/test-browser-wls-locked-binary.mjs"]);
      expectEnvironment(options.env, {
        ...base, ...nix,
        ...(index === 1 ? { PLAYWRIGHT_BROWSERS_PATH: "/fixture/controls/missing-engines/empty-browser-cache" } : {}),
      });
    }
    expect(host.rmSync).toHaveBeenCalledWith("/fixture/controls", { recursive: true, force: true });
    expect(synthetic).toEqual({ ...base, ...nix, ...forbidden });
  });

  it.each([false, true])("keeps host configuration separate from all browser environments (Nix=%s)", async hasNix => {
    host.existsSync.mockImplementation((path: string) =>
      path === "/nix/store" ? hasNix : path.startsWith("/fixture/"));
    host.execFileSync.mockReturnValue(JSON.stringify({
      libraryPath: graphics.LD_LIBRARY_PATH, eglVendor: graphics.__EGL_VENDOR_LIBRARY_FILENAMES,
      drivers: graphics.LIBGL_DRIVERS_PATH,
    }));
    await import("./audit-wls-locked-binary-browser");
    if (hasNix) {
      expect(host.execFileSync).toHaveBeenCalledOnce();
      const [command, args, options] = host.execFileSync.mock.calls[0];
      expect(command).toBe("nix-instantiate");
      expect(args).toEqual(["--eval", "--strict", "--json", "scripts/browser-host-libraries.nix"]);
      expectEnvironment(options.env, { ...base, ...nix });
      expect(options.timeout).toBe(30_000);
    } else expect(host.execFileSync).not.toHaveBeenCalled();
    expect(host.launch.mock.calls.map(([name]) => name)).toEqual(["chromium", "firefox", "webkit"]);
    for (const [name, options] of host.launch.mock.calls) {
      expectEnvironment(options.env, { ...base, ...(hasNix && name !== "chromium" ? graphics : {}) });
      expect(options.env).not.toHaveProperty("NIX_CONFIG");
      expect(options.env).not.toHaveProperty("NIX_PATH");
      expect(options.env).not.toHaveProperty("PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS");
    }
    expect(JSON.parse(host.writeFile.mock.calls.at(-1)![1]).status).toBe("PASS");
  });

  it("does not invent cache or Nix variables absent from the synthetic parent", async () => {
    synthetic = { ...forbidden };
    await import("./test-browser-wls-locked-binary.mjs");
    expectEnvironment(host.spawnSync.mock.calls[0][2].env, {});
    await import("./audit-wls-locked-binary-browser");
    for (const [, options] of host.launch.mock.calls) expectEnvironment(options.env, {});
  });
});
