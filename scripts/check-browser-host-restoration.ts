/**
 * Explicit Linux/Nix disposable-host integration check. No native browser.
 * Refuses to build unless --realise-disposable is supplied.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, chmodSync, constants, lstatSync, mkdtempSync, readdirSync, readFileSync,
  readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertWebKitHostReady } from "./wls-verifier-browser-engine";

const flag = process.argv[2];
assert(["--realise-disposable", "--inside-disposable"].includes(flag),
  "Explicit opt-in required: --realise-disposable. No outputs were realised.");
const allowed = ["HOME", "PATH", "TMPDIR", "XDG_CACHE_HOME", "LANG", "NIX_PATH", "NIX_CONFIG",
  "NIX_SSL_CERT_FILE", "SSL_CERT_FILE", "SSL_CERT_DIR"];
const env = Object.fromEntries(allowed.filter(key => process.env[key]).map(key => [key, process.env[key]!]));

function run(file: string, args: string[], timeout = 30_000) {
  const result = spawnSync(file, args, { env, encoding: "utf8", timeout, maxBuffer: 4 * 1024 * 1024 });
  if (result.error || result.signal || result.status !== 0) {
    writeFileSync(`generated-artifacts/browser-host-setup-${file.split("/").at(-1)}-diagnostic.log`,
      (result.stderr ?? "") + (result.stdout ?? ""), { mode: 0o600 });
  }
  // Do not include subprocess output in errors: evaluators may emit private data.
  assert(!result.error && !result.signal && result.status === 0,
    `${file} failed (status ${result.status}, signal ${result.signal}); output withheld.`);
  return result.stdout;
}
function evaluate() {
  return JSON.parse(run("nix-instantiate",
    ["--eval", "--strict", "--json", "scripts/browser-host-libraries.nix"])) as Record<string, string>;
}
function inventory(settings: Record<string, string>) {
  return Object.entries(settings).flatMap(([field, value]) => value.split(":").map((path, index) => {
    const file = field === "eglVendor" || field === "gstreamerScanner";
    let ready = false;
    try {
      const info = statSync(path);
      assert(file ? info.isFile() : info.isDirectory());
      accessSync(path, field === "gstreamerScanner" || !file ? constants.R_OK | constants.X_OK : constants.R_OK);
      ready = true;
    } catch { /* Report only field/index, never host paths. */ }
    return { field, entry: index + 1, ready };
  }));
}
function removeScratch(path: string) {
  // Called only after unshare exits and its bind mounts disappear. Nix makes
  // newly realised directories read-only. Never follow store-entry symlinks.
  if (!lstatSync(path).isDirectory()) return;
  chmodSync(path, 0o700);
  for (const entry of readdirSync(path)) {
    const child = join(path, entry);
    if (lstatSync(child).isDirectory()) removeScratch(child);
  }
}
if (flag === "--inside-disposable") {
  // This marker is only a guard against accidental invocation; isolation is
  // established and verified by the Python namespace helper, not by this flag.
  assert.equal(readFileSync("/nix/var/nix-local/disposable-browser-setup", "utf8"), "isolated\n");
  const before = evaluate();
  const paths = inventory(before);
  assert(paths.some(path => !path.ready), "Host must naturally have at least one unrealised path.");
  assert.throws(() => assertWebKitHostReady(), /WebKit host setup failed:/);
  // The namespace helper has made all existing store entries read-only and
  // replaced both writable store views and registration state with scratch.
  // UID 0 here is the namespace's single mapped user, not host root. There are
  // no mapped nixbld users; keep pinned evaluator settings and change only this
  // build's user selection, not the managed configuration.
  run("nix-build", ["scripts/browser-host-libraries-setup.nix", "--no-out-link",
    "--option", "build-users-group", ""], 15 * 60_000);
  const after = assertWebKitHostReady();
  assert.deepEqual(after, before, "Pinned settings changed during realisation.");
  const ready = inventory(after);
  assert(ready.every(path => path.ready), "Not every declared path became usable.");
  console.log(JSON.stringify({
    kind: "disposable-host-setup", before: paths, after: ready,
    readinessGate: "passed", nativeBrowser: "not tested", tls: "not tested", media: "not tested",
  }, null, 2));
} else {
  // Credential-free namespace manager; no application variables are inherited.
  const original = evaluate();
  const before = inventory(original);
  const storeEntries = readdirSync("/nix/store").sort();
  const scratch = mkdtempSync(join(process.cwd(), "generated-artifacts/browser-setup-"));
  try {
    const output = run("/usr/bin/unshare", ["--user", "--map-root-user", "--mount", "--fork", "--kill-child=KILL",
      "python3", "-I", "scripts/check-browser-host-setup-isolation.py", scratch,
      process.execPath, readlinkSync("/proc/self/ns/mnt"), readlinkSync("/proc/self/ns/user")], 20 * 60_000);
    assert.deepEqual(evaluate(), original, "Managed evaluator settings changed.");
    assert.deepEqual(inventory(original), before, "Managed store readiness changed.");
    assert.deepEqual(readdirSync("/nix/store").sort(), storeEntries, "Managed store entries changed.");
    console.log(output.trim());
    console.log(JSON.stringify({
      managedStore: "unchanged", pinnedEvaluator: "preserved",
      sources: Object.fromEntries(["scripts/browser-host-libraries.nix", "scripts/browser-host-libraries-setup.nix"]
        .map(path => [path, createHash("sha256").update(readFileSync(path)).digest("hex")])),
    }, null, 2));
  } finally {
    removeScratch(scratch);
    rmSync(scratch, { recursive: true, force: true });
  }
}
