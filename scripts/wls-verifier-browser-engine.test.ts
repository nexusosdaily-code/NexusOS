import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({
  existsSync: vi.fn(),
  statSync: vi.fn(),
  accessSync: vi.fn(),
  execFileSync: vi.fn(),
  chromiumLaunch: vi.fn(),
  webkitLaunch: vi.fn(),
}));

vi.mock("node:fs", () => ({
  existsSync: host.existsSync, statSync: host.statSync, accessSync: host.accessSync,
  constants: { R_OK: 4, X_OK: 1 },
}));
vi.mock("node:child_process", () => ({ execFileSync: host.execFileSync }));
vi.mock("playwright-core", () => ({
  chromium: { launch: host.chromiumLaunch },
  webkit: { launch: host.webkitLaunch },
}));

import { assertWebKitHostReady, openVerifierBrowser, verifierEngines } from "./wls-verifier-browser-engine";

const base = {
  HOME: "/sentinel/home",
  PATH: "/sentinel/bin",
  TMPDIR: "/sentinel/tmp",
  XDG_CACHE_HOME: "/sentinel/cache",
  LANG: "en_NZ.UTF-8",
};
const forbidden = {
  DATABASE_URL: "sentinel-database",
  PGPASSWORD: "sentinel-database-password",
  SESSION_SECRET: "sentinel-session",
  DEV_FOUNDER_PASSWORD: "sentinel-founder-password",
  Blink_API: "sentinel-blink",
  BTCPay: "sentinel-btcpay",
  BTCUSD: "sentinel-btcusd",
  COINOS_TOKEN: "sentinel-coinos",
  BTC_INSCRIPTION_WALLET_WIF: "sentinel-wallet",
  TRUST_EVIDENCE_KEY: "sentinel-trust",
  TWILIO_ACCOUNT_SID: "sentinel-twilio-account",
  TWILIO_AUTH_TOKEN: "sentinel-twilio-token",
  GITHUB_PERSONAL_ACCESS_TOKEN: "sentinel-github",
  REPLIT_EXPO_SESSION_SECRET: "sentinel-expo",
  UNLISTED_FUTURE_CREDENTIAL: "sentinel-future-credential",
  NODE_OPTIONS: "--require=/sentinel/never-load.cjs",
  NODE_PATH: "/sentinel/node-path",
  NIX_CONFIG: "sentinel-host-config",
  NIX_PATH: "/sentinel/nixpkgs",
  PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS: "sentinel-host-override",
  LD_PRELOAD: "/sentinel/unsafe-preload.so",
  LD_LIBRARY_PATH: "/sentinel/unsafe-libs",
  LIBGL_ALWAYS_SOFTWARE: "sentinel-unsafe-renderer",
  EGL_PLATFORM: "sentinel-unsafe-platform",
  __EGL_VENDOR_LIBRARY_FILENAMES: "/sentinel/unsafe-vendor.json",
  LIBGL_DRIVERS_PATH: "/sentinel/unsafe-drivers",
  GIO_EXTRA_MODULES: "/sentinel/unsafe-tls-modules",
  GST_PLUGIN_SYSTEM_PATH_1_0: "/sentinel/unsafe-plugins",
  GST_PLUGIN_SCANNER: "/sentinel/unsafe-scanner",
};
const libraries = {
  libraryPath: "/fixture/libs",
  eglVendor: "/fixture/software-egl.json",
  drivers: "/fixture/drivers",
  tlsModules: "/fixture/tls-modules",
  gstreamerPlugins: "/fixture/plugins",
  gstreamerScanner: "/fixture/scanner",
};
const softwareRenderer = {
  LD_LIBRARY_PATH: libraries.libraryPath,
  LIBGL_ALWAYS_SOFTWARE: "1",
  EGL_PLATFORM: "surfaceless",
  __EGL_VENDOR_LIBRARY_FILENAMES: libraries.eglVendor,
  LIBGL_DRIVERS_PATH: libraries.drivers,
  GIO_EXTRA_MODULES: libraries.tlsModules,
  GST_PLUGIN_SYSTEM_PATH_1_0: libraries.gstreamerPlugins,
  GST_PLUGIN_SCANNER: libraries.gstreamerScanner,
};
const browser = { close: vi.fn() };
let synthetic: Record<string, string | undefined>;
// Disposable in-memory filesystem: never mutate /nix/store, run a native
// browser, realise outputs, or depend on this machine's installed libraries.
let files: Map<string, "file" | "directory" | "denied">;
function availableNixHost() {
  host.existsSync.mockImplementation(path => path === "/nix/store");
}

beforeEach(() => {
  vi.resetAllMocks();
  synthetic = { ...base, ...forbidden };
  // Replace env without reading, enumerating or copying the real environment.
  // All process, filesystem and launch boundaries below use sentinels only.
  const realProcess = process;
  vi.stubGlobal("process", new Proxy(realProcess, {
    get(target, key) {
      return key === "env" ? synthetic : Reflect.get(target, key);
    },
  }));
  host.existsSync.mockReturnValue(false);
  files = new Map(Object.entries(libraries).map(([field, path]) =>
    [path, field === "eglVendor" || field === "gstreamerScanner" ? "file" : "directory"],
  ));
  host.statSync.mockImplementation(path => {
    if (!files.has(path)) throw new Error("sentinel-private-filesystem-error");
    return { isFile: () => files.get(path) === "file", isDirectory: () => files.get(path) === "directory" };
  });
  host.accessSync.mockImplementation(path => {
    if (files.get(path) === "denied") throw new Error("sentinel-private-access-error");
  });
  host.execFileSync.mockReturnValue(JSON.stringify(libraries));
  host.chromiumLaunch.mockResolvedValue(browser);
  host.webkitLaunch.mockResolvedValue(browser);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function expectIsolatedOptions(options: unknown, expected: Record<string, unknown>) {
  // Exact equality rejects new inherited variables, not just today's names.
  expect(options).toEqual(expected);
  const serialized = JSON.stringify(options);
  for (const sentinel of Object.values(forbidden)) {
    expect(serialized).not.toContain(sentinel);
  }
}

describe("verifier browser-child launch boundary (not native verification)", () => {
  it("exposes the real readiness gate without launching or changing host validation", () => {
    expect(assertWebKitHostReady()).toEqual(libraries);
    expect(host.execFileSync).toHaveBeenCalledTimes(1);
    expect(host.execFileSync.mock.calls[0][0]).toBe("nix-instantiate");
    expect(host.statSync).toHaveBeenCalledTimes(Object.keys(libraries).length);
    expect(host.accessSync).toHaveBeenCalledTimes(Object.keys(libraries).length);
    expect(host.webkitLaunch).not.toHaveBeenCalled();
    expect(host.chromiumLaunch).not.toHaveBeenCalled();
    expect(synthetic).toEqual({ ...base, ...forbidden });
  });

  it("keeps the required engine matrix explicit", () => {
    expect(verifierEngines).toEqual(["chromium", "webkit"]);
  });

  it.each([true, false])(
    "isolates Chromium credentials with system executable available=%s",
    async available => {
      host.existsSync.mockImplementation(path => path === "/repl/tools/bin/chromium" && available);

      expect(await openVerifierBrowser("chromium")).toBe(browser);

      expect(host.chromiumLaunch).toHaveBeenCalledTimes(1);
      expectIsolatedOptions(host.chromiumLaunch.mock.calls[0][0], {
        env: base,
        timeout: 20_000,
        ...(available ? { executablePath: "/repl/tools/bin/chromium" } : {}),
        args: ["--no-sandbox", "--disable-dev-shm-usage"],
      });
      expect(host.webkitLaunch).not.toHaveBeenCalled();
      expect(host.execFileSync).not.toHaveBeenCalled();
      expect(synthetic).toEqual({ ...base, ...forbidden });
    },
  );

  it.each([true, false])(
    "isolates WebKit credentials with Nix available=%s",
    async nixAvailable => {
      host.existsSync.mockImplementation(path => path === "/nix/store" && nixAvailable);

      expect(await openVerifierBrowser("webkit")).toBe(browser);

      expect(host.webkitLaunch).toHaveBeenCalledTimes(1);
      expectIsolatedOptions(host.webkitLaunch.mock.calls[0][0], {
        env: { ...base, ...(nixAvailable ? softwareRenderer : {}) },
        timeout: 20_000,
      });
      expect(host.chromiumLaunch).not.toHaveBeenCalled();
      if (nixAvailable) {
        expect(host.execFileSync).toHaveBeenCalledExactlyOnceWith(
          "nix-instantiate",
          ["--eval", "--strict", "--json", "scripts/browser-host-libraries.nix"],
          { encoding: "utf8", timeout: 30_000, maxBuffer: 65_536,
            env: { ...base, NIX_CONFIG: forbidden.NIX_CONFIG, NIX_PATH: forbidden.NIX_PATH } },
        );
        expect(host.statSync).toHaveBeenCalledTimes(Object.keys(libraries).length);
        expect(synthetic.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS).toBe("1");
      } else {
        expect(host.execFileSync).not.toHaveBeenCalled();
        expect(host.statSync).not.toHaveBeenCalled();
        expect(host.accessSync).not.toHaveBeenCalled();
        expect(synthetic).toEqual({ ...base, ...forbidden });
      }
    },
  );

  it.each(verifierEngines)("omits absent and empty optional environment values for %s", async engine => {
    synthetic = { HOME: base.HOME, LANG: "" };

    expect(await openVerifierBrowser(engine)).toBe(browser);

    const launch = engine === "chromium" ? host.chromiumLaunch : host.webkitLaunch;
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch.mock.calls[0][0].env).toEqual({ HOME: base.HOME });
  });

  describe.each(verifierEngines)("%s launch failures", engine => {
    it.each(["missing executable", "launch rejected"])("propagates %s instead of skipping", async reason => {
      // Chromium's system executable is absent: failure of the downloaded
      // fallback must still reject. WebKit exercises its Nix setup first.
      host.existsSync.mockImplementation(path => path === "/nix/store");
      const failure = new Error(`sentinel ${engine}: ${reason}`);
      const launch = engine === "chromium" ? host.chromiumLaunch : host.webkitLaunch;
      launch.mockRejectedValueOnce(failure);

      await expect(openVerifierBrowser(engine)).rejects.toBe(failure);

      expect(launch).toHaveBeenCalledTimes(1);
      const otherLaunch = engine === "chromium" ? host.webkitLaunch : host.chromiumLaunch;
      expect(otherLaunch).not.toHaveBeenCalled();
      expect(host.execFileSync).toHaveBeenCalledTimes(engine === "webkit" ? 1 : 0);
    });
  });

  it("propagates WebKit host evaluation failure without attempting a launch", () => {
    host.existsSync.mockImplementation(path => path === "/nix/store");
    const failure = new Error("sentinel Nix evaluation failed");
    host.execFileSync.mockImplementationOnce(() => { throw failure; });

    expect(() => openVerifierBrowser("webkit")).toThrow(failure);
    expect(host.webkitLaunch).not.toHaveBeenCalled();
    expect(host.chromiumLaunch).not.toHaveBeenCalled();
    expect(synthetic).toEqual({ ...base, ...forbidden });
  });

  describe("invalid successful WebKit host evaluation", () => {
    function expectSetupFailure(output: string, reason: string) {
      host.existsSync.mockImplementation(path => path === "/nix/store");
      host.execFileSync.mockReturnValueOnce(output);

      expect(() => openVerifierBrowser("webkit")).toThrow(
        `WebKit host setup failed: scripts/browser-host-libraries.nix ${reason}`,
      );
      expect(host.execFileSync).toHaveBeenCalledTimes(1);
      expect(host.webkitLaunch).not.toHaveBeenCalled();
      expect(host.chromiumLaunch).not.toHaveBeenCalled();
      // Invalid setup must not enable Playwright's host-validation override.
      expect(synthetic).toEqual({ ...base, ...forbidden });
    }

    it.each(["", "not JSON: sentinel-private-output", '{"libraryPath":'])(
      "rejects malformed JSON %j without exposing the output",
      output => {
        expectSetupFailure(output, "returned malformed JSON.");
      },
    );

    it.each(["null", "[]", '"settings"', "42", "true"])(
      "rejects non-object JSON %s",
      output => {
        expectSetupFailure(output, "must return a JSON object.");
      },
    );

    describe.each(Object.keys(libraries))('required field "%s"', field => {
      it("rejects a missing field", () => {
        const settings: Record<string, unknown> = { ...libraries };
        delete settings[field];
        expectSetupFailure(
          JSON.stringify(settings), `requires a non-empty string for "${field}".`,
        );
      });

      it.each(["", " \t\n", null, false, 42, [], {}])(
        "rejects invalid value %j",
        value => {
          expectSetupFailure(
            JSON.stringify({ ...libraries, [field]: value }),
            `requires a non-empty string for "${field}".`,
          );
        },
      );
    });
  });

  describe("bounded WebKit path readiness (not native functionality)", () => {
    function expectPathFailure(field: string, entry = 1) {
      let failure: unknown;
      try { openVerifierBrowser("webkit"); } catch (error) { failure = error; }
      expect(failure).toBeInstanceOf(Error);
      const message = (failure as Error).message;
      expect(message).toContain(`"${field}" entry ${entry}`);
      expect(message).toContain("nix-build scripts/browser-host-libraries-setup.nix --no-out-link");
      expect(message).toContain("No outputs were realised and no browser was launched");
      expect(message).toContain("does not verify native browser, TLS or media functionality");
      expect(message).not.toContain("/fixture/");
      expect(message).not.toContain("sentinel-private");
      expect(host.execFileSync).toHaveBeenCalledTimes(1);
      expect(host.webkitLaunch).not.toHaveBeenCalled();
      expect(host.chromiumLaunch).not.toHaveBeenCalled();
      expect(synthetic).toEqual({ ...base, ...forbidden });
    }

    beforeEach(availableNixHost);

    it.each(Object.keys(libraries))("rejects missing or dangling %s paths before launch", field => {
      files.delete(libraries[field as keyof typeof libraries]);
      expectPathFailure(field);
    });

    it.each(Object.keys(libraries))("rejects wrong filesystem type for %s", field => {
      const path = libraries[field as keyof typeof libraries];
      files.set(path, files.get(path) === "file" ? "directory" : "file");
      expectPathFailure(field);
    });

    it.each(Object.keys(libraries))("rejects inaccessible %s", field => {
      host.accessSync.mockImplementation(path => {
        if (path === libraries[field as keyof typeof libraries]) throw new Error("sentinel-private-access-error");
      });
      expectPathFailure(field);
    });

    it.each(["libraryPath", "gstreamerPlugins"] as const)("checks every %s entry", field => {
      host.execFileSync.mockReturnValue(JSON.stringify({ ...libraries,
        [field]: `${libraries[field]}:/fixture/second:/fixture/unrealised`,
      }));
      files.set("/fixture/second", "directory");
      expectPathFailure(field, 3);
      expect(host.statSync).toHaveBeenCalledWith("/fixture/second");
      expect(host.statSync).toHaveBeenCalledWith("/fixture/unrealised");
    });

    it.each(["libraryPath", "gstreamerPlugins"] as const)("accepts multiple realised %s entries", async field => {
      host.execFileSync.mockReturnValue(JSON.stringify({ ...libraries, [field]: `${libraries[field]}:/fixture/second` }));
      files.set("/fixture/second", "directory");
      expect(await openVerifierBrowser("webkit")).toBe(browser);
      expect(host.statSync).toHaveBeenCalledWith("/fixture/second");
    });

    it.each(["", "relative", " ", "/fixture/\0bad", `/${"a".repeat(4096)}`])(
      "rejects invalid path-list component %j", path => {
        host.execFileSync.mockReturnValue(JSON.stringify({ ...libraries, libraryPath: `${libraries.libraryPath}:${path}` }));
        expectPathFailure("libraryPath", 2);
      },
    );

    it("bounds list length before any filesystem inspection", () => {
      host.execFileSync.mockReturnValue(JSON.stringify({ ...libraries, libraryPath: Array(129).fill("/f").join(":") }));
      expect(() => openVerifierBrowser("webkit")).toThrow('"libraryPath" exceeds 128 paths');
      expect(host.statSync).not.toHaveBeenCalled();
      expect(host.webkitLaunch).not.toHaveBeenCalled();
      expect(synthetic).toEqual({ ...base, ...forbidden });
    });

    it("accepts the maximum list length without scanning unrelated paths", async () => {
      host.execFileSync.mockReturnValue(JSON.stringify({ ...libraries,
        libraryPath: Array(128).fill(libraries.libraryPath).join(":"),
      }));
      await openVerifierBrowser("webkit");
      expect(host.statSync).toHaveBeenCalledTimes(128 + Object.keys(libraries).length - 1);
    });

    it("keeps certificate and evaluator settings out of the browser environment", async () => {
      synthetic.NIX_SSL_CERT_FILE = "/sentinel/nix-ca.pem";
      synthetic.SSL_CERT_FILE = "/sentinel/ca.pem";
      synthetic.SSL_CERT_DIR = "/sentinel/certificates";
      await openVerifierBrowser("webkit");
      const options = host.execFileSync.mock.calls[0][2];
      expect(options.env).toEqual({ ...base,
        NIX_CONFIG: forbidden.NIX_CONFIG, NIX_PATH: forbidden.NIX_PATH,
        NIX_SSL_CERT_FILE: synthetic.NIX_SSL_CERT_FILE,
        SSL_CERT_FILE: synthetic.SSL_CERT_FILE, SSL_CERT_DIR: synthetic.SSL_CERT_DIR,
      });
      expectIsolatedOptions(host.webkitLaunch.mock.calls[0][0], {
        env: { ...base, ...softwareRenderer }, timeout: 20_000,
      });
    });

    it("bounds successful evaluator output before parsing", () => {
      host.execFileSync.mockReturnValue(" ".repeat(65_537));
      expect(() => openVerifierBrowser("webkit")).toThrow("64 KiB settings limit");
      expect(host.statSync).not.toHaveBeenCalled();
      expect(host.webkitLaunch).not.toHaveBeenCalled();
    });

    it("requires an executable scanner and searchable directories", async () => {
      await openVerifierBrowser("webkit");
      expect(host.accessSync).toHaveBeenCalledWith(libraries.gstreamerScanner, 5);
      expect(host.accessSync).toHaveBeenCalledWith(libraries.eglVendor, 4);
      expect(host.accessSync).toHaveBeenCalledWith(libraries.drivers, 5);
    });

    it("does not cache readiness across launches", async () => {
      await openVerifierBrowser("webkit");
      files.delete(libraries.drivers);
      expect(() => openVerifierBrowser("webkit")).toThrow('"drivers" entry 1 is unavailable');
      expect(host.webkitLaunch).toHaveBeenCalledTimes(1);
    });
  });
});
