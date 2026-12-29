import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { checkPackage, digest, inventory, releaseProfile } from "./check.mjs";

const tools = { node: "22.23.4", pnpm: "10.26.1", platform: "linux-x64" };
const release = "scripts/wls-verifier-release";
const app = "artifacts/wls-verifier";
const pins = `${app}/src/samples/pins.json`;
// Public halves of founder-approved NexusOS live issuer keys (contract signatures and financial transfer proofs only).
const livePinFile = "shared/wls-live-issuer-pins.json";
// Review changes to this list as release-boundary changes. No website inputs,
// generated pilot material, workspace lock/config, or inherited .env files.
// The live pin file holds public keys only; adding a key is a verifier release change.
const inputs = [
  ...["build.mjs", "check.mjs", "Caddyfile", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"].map(file => `${release}/${file}`),
  ...[
    "index.html", "vite.config.ts", "public/favicon.svg", "public/robots.txt",
    "src/App.tsx", "src/BlockLinkFilePicker.tsx", "src/BuildBlockLinkCheck.tsx", "src/ContractBlockLinkCheck.tsx", "src/FinanceBlockLinkCheck.tsx",
    "src/FinancialEvidenceCheck.tsx", "src/ForkReportInspector.tsx", "src/HistoryCheck.tsx", "src/KeyTransparencyCheck.tsx", "src/MirrorSelfVerify.tsx", "src/ReceiptBlockLinkCheck.tsx", "src/RelayProofCheck.tsx", "src/SplitViewCheck.tsx", "src/components/error-boundary.tsx", "src/index.css", "src/main.tsx",
    "src/history-check.ts", "src/history-checkpoint-store.ts", "src/offline-sw.js", "src/replay.worker.ts", "src/verifier-client.ts", "src/verifier-trust-client.ts",
    "src/trust-checkpoint-store.ts", "src/verification-job.ts", "src/verification.worker.ts",
    "src/samples/build.wlsproof", "src/samples/file.wlsproof", "src/samples/pins.json",
  ].map(file => `${app}/${file}`),
  ...[
    "adapter-finance", "external-funding", "internal-finance", "receipt-observation", "transaction-integration",
    "transaction-reconciliation", "transaction-reconciliation-example", "vm-security", "wave-vault-pq-v2", "wavelength-python",
    "wavelength-python-expression", "wavelength-python-vm", "wls-build-contract", "wls-build-link", "wls-chain-receipt",
    "wls-contract-signature", "wls-core-parser", "wls-core-runtime", "wls-core-text", "wls-family-receipt", "wls-fin-exact", "wls-finance-link",
    "wls-key-transparency", "wls-ml-dsa-native", "wls-portable-proof", "wls-portable-replay", "wls-pq-envelope", "wls-pq-envelope-v2", "wls-self-custodial-tx",
    "wls-spectral-gap", "wls-spectral-swatches", "wls-verifier-handoff", "wls-verifier-trust", "wnsp-model",
  ].map(file => `shared/${file}.ts`),
  "shared/TransactionReconciliation.tsx", "shared/transaction-reconciliation.css", livePinFile,
].sort();

const [revision, output, offline] = process.argv.slice(2);
if (!revision || !output || (offline && offline !== "--offline") || process.argv.length > 5)
  throw new Error("Usage: node scripts/wls-verifier-release/build.mjs <git-revision> <new-output.tar> [--offline]");
const destination = resolve(output);
if (!destination.endsWith(".tar") || existsSync(destination)) throw new Error("Provide a new .tar path.");
if (process.versions.node !== tools.node || `${process.platform}-${process.arch}` !== tools.platform)
  throw new Error(`Use Node ${tools.node} on ${tools.platform}.`);

const git = (...args) => execFileSync("git", args, { maxBuffer: 8 * 1024 * 1024 });
const commit = git("rev-parse", "--verify", "--end-of-options", `${revision}^{commit}`).toString().trim();
const store = resolve(process.env.WLS_RELEASE_PNPM_STORE ?? join(homedir(), ".cache/wls-verifier/pnpm-store"));
const temporary = mkdtempSync(join(tmpdir(), "wls-release-"));
try {
  const build = join(temporary, "build");
  const home = join(temporary, "home");
  const pack = join(temporary, "package");
  const env = {
    PATH: process.env.PATH, HOME: home, LANG: "C", LC_ALL: "C", TZ: "UTC",
    CI: "true", NPM_CONFIG_REGISTRY: "https://registry.npmjs.org/",
  };
  const run = (command, args, cwd, extraEnv = {}) => execFileSync(command, args, { cwd, env: { ...env, ...extraEnv } });
  for (const dir of [build, home, pack]) mkdirSync(dir);
  if (run("pnpm", ["--version"], build).toString().trim() !== tools.pnpm) throw new Error(`Use pnpm ${tools.pnpm}.`);
  if (!run("tar", ["--version"], build).toString().startsWith("tar (GNU tar)")) throw new Error("Use GNU tar.");
  const source = {};
  for (const file of inputs) {
    const bytes = git("show", `${commit}:${file}`);
    if (file === `${release}/build.mjs` || file === `${release}/check.mjs`) {
      if (!bytes.equals(readFileSync(new URL(`./${file.split("/").at(-1)}`, import.meta.url))))
        throw new Error(`Run the reviewer tooling from the selected revision: ${file}`);
    }
    source[file] = digest(bytes);
    if (file.endsWith(".mjs")) continue;
    const target = file === `${release}/Caddyfile` ? join(pack, "Caddyfile")
      : join(build, file.startsWith(`${release}/`) ? file.slice(release.length + 1) : file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  const issuerPins = JSON.parse(readFileSync(join(build, pins), "utf8"));
  if (!Object.keys(issuerPins).length || Object.values(issuerPins).some(pin => pin.kind !== "synthetic"))
    throw new Error("The bundled sample pins may only be synthetic.");
  const livePins = JSON.parse(readFileSync(join(build, livePinFile), "utf8"));
  if (livePins.version !== 1 || typeof livePins.issuers !== "object" || Array.isArray(livePins.issuers))
    throw new Error("Unexpected live issuer pin file.");
  const liveIssuerPins = livePins.issuers;
  console.log(run("pnpm", ["install", "--frozen-lockfile", "--ignore-scripts", "--store-dir", store,
    ...(offline ? ["--offline"] : [])], build).toString().trim());
  console.log(run(process.execPath, [join(build, "node_modules/vite/bin/vite.js"), "build",
    "--mode", "verifier-release", "--config", "vite.config.ts"], join(build, app),
  { NODE_ENV: "production", BROWSERSLIST_IGNORE_OLD_DATA: "true" }).toString().trim());
  renameSync(join(build, app, "dist/release"), join(pack, "site"));
  const manifest = {
    profile: releaseProfile, tools, source, issuerPins, liveIssuerPins, files: inventory(join(pack, "site")),
  };
  writeFileSync(join(pack, "release.json"), JSON.stringify(manifest, null, 2) + "\n");
  checkPackage(pack);
  mkdirSync(dirname(destination), { recursive: true });
  // No timestamps, absolute paths, checked-out commit IDs, or filesystem metadata in the package.
  const tar = run("tar", ["--create", "--file=-", "--format=ustar", "--sort=name", "--mtime=@0",
    "--owner=0", "--group=0", "--numeric-owner", "--mode=u=rwX,go=rX", "Caddyfile", "release.json", "site"], pack);
  writeFileSync(destination, tar, { flag: "wx" });
  console.log(`SHA-256 ${digest(tar)}  ${destination}\nReviewed source candidate: ${commit}`);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
