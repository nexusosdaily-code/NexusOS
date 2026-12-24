/**
 * Invoked only by test-wls-verifier-browser-environment.mjs in an isolated env.
 * /proc environment reads are restricted to identity-checked owned descendants.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { webkit } from "playwright-core";
import { openVerifierBrowser, verifierEngines } from "./wls-verifier-browser-engine";

const mode = process.argv[2];
assert.ok(["native", "missing", "rejected"].includes(mode), "Use the isolated smoke-test wrapper");
assert.equal(process.platform, "linux", "Native environment inspection requires Linux /proc");

// None of these values come from the application environment.
const sentinels = Object.fromEntries([
  "DATABASE_URL", "PGPASSWORD", "SESSION_SECRET", "DEV_FOUNDER_PASSWORD",
  "Blink_API", "BTCPay", "BTCUSD", "COINOS_TOKEN", "BTC_INSCRIPTION_WALLET_WIF",
  "TRUST_EVIDENCE_KEY", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN",
  "GITHUB_PERSONAL_ACCESS_TOKEN", "REPLIT_EXPO_SESSION_SECRET",
  "UNLISTED_FUTURE_CREDENTIAL", "NODE_PATH",
].map(key => [key, `synthetic-only-${key}`]));
Object.assign(process.env, sentinels);
// Applied after Node startup, so the sentinel cannot load executable code.
sentinels.NODE_OPTIONS = "--require=/synthetic-only-never-load.cjs";
process.env.NODE_OPTIONS = sentinels.NODE_OPTIONS;
const base = Object.fromEntries(["HOME", "PATH", "TMPDIR", "XDG_CACHE_HOME", "LANG"]
  .filter(key => process.env[key]).map(key => [key, process.env[key]!]));

type Identity = { pid: number; ppid: number; start: string };
function identity(pid: number): Identity | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return { pid, ppid: Number(fields[1]), start: fields[19] };
  } catch (error) {
    if (["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code!)) return;
    throw error;
  }
}
const owner = identity(process.pid)!;
function assertSame(expected: Identity) {
  const current = identity(expected.pid);
  assert.ok(current && current.start === expected.start && current.ppid === expected.ppid,
    "Owned process disappeared or changed identity during inspection");
}
function ownedProcesses() {
  const processes = readdirSync("/proc").filter(name => /^\d+$/.test(name))
    .map(name => identity(Number(name))).filter((value): value is Identity => !!value);
  const owned = new Map<number, Identity>([[owner.pid, owner]]);
  let added = true;
  while (added) {
    added = false;
    for (const child of processes) {
      if (owned.has(child.ppid) && !owned.has(child.pid)) {
        owned.set(child.pid, child);
        added = true;
      }
    }
  }
  // Establish every ancestor's identity before any environ read.
  for (const process of owned.values()) assertSame(process);
  return [...owned.values()].filter(child => child.pid !== owner.pid);
}

if (mode !== "native") {
  const executable = webkit.executablePath();
  assert.ok(executable.startsWith(process.env.PLAYWRIGHT_BROWSERS_PATH! + "/"),
    "Failure control must use only its disposable executable cache");
  if (mode === "rejected") {
    mkdirSync(dirname(executable), { recursive: true });
    writeFileSync(executable, "#!/bin/sh\necho synthetic-launch-rejected >&2\nexit 73\n", { mode: 0o755 });
  }
  await assert.rejects(async () => openVerifierBrowser("webkit"), error => {
    const message = String(error);
    assert.match(message, mode === "missing" ? /Executable doesn't exist/ : /synthetic-launch-rejected/);
    return true;
  });
  console.log(`PASS: ${mode} executable explicitly rejected, not skipped`);
} else {
  // Independently evaluate expected graphics settings, not mocked launch options.
  const libraries = existsSync("/nix/store") ? JSON.parse(execFileSync("nix-instantiate",
    ["--eval", "--strict", "--json", "scripts/browser-host-libraries.nix"],
    { encoding: "utf8", timeout: 30_000 })) : undefined;
  for (const engine of verifierEngines) {
    const browser = await openVerifierBrowser(engine);
    try {
      const page = await browser.newPage();
      assert.equal(await page.evaluate("Promise.resolve(6 * 7)"), 42);
      const children = ownedProcesses();
      const expectedName = engine === "chromium" ? /(?:chrome|chromium)/i : /(?:MiniBrowser|WebKit)/;
      const native = children.filter(child =>
        expectedName.test(readlinkSync(`/proc/${child.pid}/exe`)));
      assert.ok(native.length > 0, `${engine}: no actual owned native browser process`);
      // WebKit keeps a shell launcher between Node and MiniBrowser.
      const nativePids = new Set(native.map(child => child.pid));
      const roots = native.filter(child => !nativePids.has(child.ppid));
      assert.equal(roots.length, 1, `${engine}: expected one native browser root`);
      const browserPids = new Set([roots[0].pid]);
      let parent = roots[0].ppid;
      while (parent !== owner.pid) {
        const wrapper = children.find(child => child.pid === parent);
        assert.ok(wrapper, "Browser wrapper ancestry was incomplete");
        browserPids.add(wrapper.pid);
        parent = wrapper.ppid;
      }
      let added = true;
      while (added) {
        added = false;
        for (const child of children) {
          if (browserPids.has(child.ppid) && !browserPids.has(child.pid)) {
            browserPids.add(child.pid);
            added = true;
          }
        }
      }
      // Include browser wrappers/helpers, but not sibling compiler processes
      // (tsx's esbuild host helper legitimately retains evaluator settings).
      const browserChildren = children.filter(child => browserPids.has(child.pid));
      for (const child of browserChildren) {
        assertSame(child);
        const raw = readFileSync(`/proc/${child.pid}/environ`, "utf8");
        assertSame(child);
        const env = Object.fromEntries(raw.split("\0").filter(Boolean).map(entry => {
          const separator = entry.indexOf("=");
          return [entry.slice(0, separator), entry.slice(separator + 1)];
        }));
        for (const [key, sentinel] of Object.entries(sentinels)) {
          assert.equal(Object.hasOwn(env, key), false, `${engine}: inherited forbidden key ${key}`);
          assert.ok(!raw.includes(sentinel), `${engine}: inherited synthetic credential value`);
        }
        for (const key of ["NIX_CONFIG", "NIX_PATH", "PLAYWRIGHT_BROWSERS_PATH",
          "PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS"]) {
          assert.equal(Object.hasOwn(env, key), false, `${engine}: leaked setup-only ${key}`);
        }
        // Native engines may clear their helper/zygote environments. Retention
        // is a launch-boundary claim; credential absence applies to every child.
        if (child.pid !== roots[0].pid) continue;
        for (const [key, value] of Object.entries(base)) {
          if (key === "PATH") {
            // The Nix Chromium wrapper appends its packaged xdg-utils.
            assert.ok(env.PATH === value || env.PATH?.startsWith(value + ":"),
              `${engine}: required PATH was not retained`);
          } else {
            assert.equal(env[key], value, `${engine}: required ${key} was not retained`);
          }
        }
        if (engine === "webkit" && libraries) {
          for (const [key, value] of Object.entries({
            LIBGL_ALWAYS_SOFTWARE: "1", EGL_PLATFORM: "surfaceless",
            __EGL_VENDOR_LIBRARY_FILENAMES: libraries.eglVendor,
            LIBGL_DRIVERS_PATH: libraries.drivers,
            GST_PLUGIN_SYSTEM_PATH_1_0: libraries.gstreamerPlugins,
            GST_PLUGIN_SCANNER: libraries.gstreamerScanner,
          })) assert.equal(env[key], value, `${engine}: missing renderer setting ${key}`);
          // The native MiniBrowser wrapper may prepend its bundled sys/lib.
          for (const path of libraries.libraryPath.split(":")) {
            assert.ok(env.LD_LIBRARY_PATH?.split(":").includes(path),
              "WebKit: evaluated host library directory was discarded");
          }
        }
      }
      console.log(`PASS: ${engine}: page executed; ${browserChildren.length} owned browser process environments inspected`);
    } finally {
      await browser.close();
    }
  }
}
