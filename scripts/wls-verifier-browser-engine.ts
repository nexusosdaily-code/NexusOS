import { execFileSync } from "node:child_process";
import { accessSync, constants, existsSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { chromium, webkit } from "playwright-core";

export const verifierEngines = ["chromium", "webkit"] as const;
export type VerifierEngine = typeof verifierEngines[number];

const requiredHostFields = [
  "libraryPath", "eglVendor", "drivers", "tlsModules", "gstreamerPlugins", "gstreamerScanner",
] as const;
type WebKitHostLibraries = Record<typeof requiredHostFields[number], string>;
const setupPrefix = "WebKit host setup failed: scripts/browser-host-libraries.nix";
const setupAdvice = "No outputs were realised and no browser was launched. " +
  "To explicitly realise the pinned test-only outputs, run " +
  "`nix-build scripts/browser-host-libraries-setup.nix --no-out-link` " +
  "with the host's pinned NIX_PATH/NIX_CONFIG, then rerun the native check. " +
  "Path readiness alone does not verify native browser, TLS or media functionality.";

function parseWebKitHostLibraries(output: string): WebKitHostLibraries {
  const prefix = setupPrefix;
  if (output.length > 65_536) throw new Error(`${prefix} exceeded the 64 KiB settings limit.`);
  let settings: unknown;
  try {
    settings = JSON.parse(output);
  } catch {
    // Do not include evaluator output or parser diagnostics in setup errors.
    throw new Error(`${prefix} returned malformed JSON.`);
  }
  if (settings === null || typeof settings !== "object" || Array.isArray(settings)) {
    throw new Error(`${prefix} must return a JSON object.`);
  }
  for (const field of requiredHostFields) {
    const value = (settings as Record<string, unknown>)[field];
    if (typeof value !== "string" || value.trim().length === 0) {
      throw new Error(`${prefix} requires a non-empty string for "${field}".`);
    }
  }
  // Discard unknown properties rather than carrying evaluator data forward.
  return Object.fromEntries(requiredHostFields.map(field =>
    [field, (settings as Record<string, string>)[field]],
  )) as WebKitHostLibraries;
}

function assertWebKitHostPaths(libs: WebKitHostLibraries) {
  // Only inspect the explicitly configured paths. No store walks, subprocesses,
  // package realisation, dlopen, or browser probes belong in this preflight.
  for (const field of requiredHostFields) {
    const paths = ["libraryPath", "gstreamerPlugins"].includes(field) ? libs[field].split(":") : [libs[field]];
    if (paths.length > 128) {
      throw new Error(`${setupPrefix} "${field}" exceeds 128 paths. ${setupAdvice}`);
    }
    for (const [index, path] of paths.entries()) {
      // Report field/index, not raw settings or filesystem errors (which may
      // contain private evaluator output or host information).
      const label = `"${field}" entry ${index + 1}`;
      if (path.length > 4096 || !isAbsolute(path) || path.includes("\0")) {
        throw new Error(`${setupPrefix} ${label} must be an absolute path of at most 4096 characters. ${setupAdvice}`);
      }
      const file = field === "eglVendor" || field === "gstreamerScanner";
      try {
        const info = statSync(path); // Follows symlinks; dangling links fail.
        if (file ? !info.isFile() : !info.isDirectory()) throw new Error("wrong path type");
        accessSync(path, field === "gstreamerScanner" ? constants.R_OK | constants.X_OK
          : file ? constants.R_OK : constants.R_OK | constants.X_OK);
      } catch {
        throw new Error(`${setupPrefix} ${label} is unavailable, inaccessible or not a ${file ? "file" : "directory"}${
          field === "gstreamerScanner" ? " executable" : ""}. ${setupAdvice}`);
      }
    }
  }
}

// Export the actual launch preflight for setup-only checks. This never realises
// outputs, changes the environment, or starts a browser.
export function assertWebKitHostReady() {
  const libs = parseWebKitHostLibraries(execFileSync("nix-instantiate", ["--eval","--strict","--json","scripts/browser-host-libraries.nix"],
    {encoding:"utf8", timeout:30_000, maxBuffer:65_536,
      // Host evaluator configuration is not browser-child configuration.
      env: Object.fromEntries(["HOME","PATH","TMPDIR","XDG_CACHE_HOME","LANG","NIX_PATH","NIX_CONFIG",
        "NIX_SSL_CERT_FILE","SSL_CERT_FILE","SSL_CERT_DIR"].filter(key => process.env[key])
        .map(key => [key, process.env[key]!]))}));
  assertWebKitHostPaths(libs);
  return libs;
}

export function openVerifierBrowser(engine: VerifierEngine) {
  let env = Object.fromEntries(["HOME","PATH","TMPDIR","XDG_CACHE_HOME","LANG"].filter(key => process.env[key])
    .map(key => [key, process.env[key]!]));
  if (engine === "webkit" && existsSync("/nix/store")) {
    const libs = assertWebKitHostReady();
    process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
    env = {...env, LD_LIBRARY_PATH:libs.libraryPath, LIBGL_ALWAYS_SOFTWARE:"1", EGL_PLATFORM:"surfaceless",
      __EGL_VENDOR_LIBRARY_FILENAMES:libs.eglVendor, LIBGL_DRIVERS_PATH:libs.drivers,
      GIO_EXTRA_MODULES:libs.tlsModules,
      GST_PLUGIN_SYSTEM_PATH_1_0:libs.gstreamerPlugins, GST_PLUGIN_SCANNER:libs.gstreamerScanner};
  }
  return (engine === "chromium" ? chromium : webkit).launch({env, timeout:20_000, ...(engine === "chromium" ? {
    ...(existsSync("/repl/tools/bin/chromium") ? {executablePath:"/repl/tools/bin/chromium"} : {}),
    args:["--no-sandbox","--disable-dev-shm-usage"]} : {})});
}
