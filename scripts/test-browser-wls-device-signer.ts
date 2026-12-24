// Native Chromium, Firefox and WebKit UI verification for WlsDeviceSignerPanel:
// 1. Generating a paired ML-DSA-65 + ML-KEM-768 identity shows both fingerprints & Psi coordinate controls.
// 2. Exporting and re-importing a v2 backup (via real download + file-picker restore) and a legacy v1 backup
//    both succeed through the Restore Backup UI.
// 3. Sealing a private vault note (WLS_PQ_ENVELOPE/1), opening it, then tampering with its Psi coordinate
//    surfaces a clear decryption failure banner.
// 4. Negative Restore Backup paths (oversized >1 MiB file, malformed JSON, wrong v2 passphrase,
//    tampered v2 Psi coordinate, and wrong legacy v1 passphrase) fail cleanly and preserve the active key.
// 5. Remembering a restored legacy v1 key in localStorage, sealing a private vault note to auto-attach
//    ML-KEM-768, reloading the browser page, and opening the previously sealed vault note succeeds.
// 6. Remembering a restored legacy v1 key in localStorage, downloading an encrypted v2 backup to auto-attach
//    ML-KEM-768, reloading the browser page, and sealing/opening vault notes with both the reloaded
//    persisted key and the downloaded v2 backup succeeds.
// 7. Remembering a restored legacy v1 key in localStorage, clicking Pair ML-KEM-768 Key to attach
//    ML-KEM-768, reloading the browser page, and sealing/opening a private vault note succeeds.
// All non-fixture / API / cross-origin requests are blocked and asserted empty.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { chromium, firefox, webkit, type Browser } from "playwright-core";
import {
  decryptDeviceKeyBackup,
  generateDeviceIdentity,
  SELF_CUSTODIAL_KEY_BACKUP_SCHEMA,
  SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA,
  SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
  SELF_CUSTODIAL_SCHEME,
} from "../shared/wls-self-custodial-tx";

const root = path.resolve("tests/browser/wls-device-signer");
const buildResult = await build({
  configFile: false,
  envFile: false,
  root,
  plugins: [react(), tailwind()],
  css: { postcss: { plugins: [] } },
  resolve: {
    alias: [
      { find: "@", replacement: path.resolve("client/src") },
      { find: "@shared", replacement: path.resolve("shared") },
    ],
  },
  build: { write: false, minify: false, target: "es2022" },
  logLevel: "warn",
});

assert.ok(!Array.isArray(buildResult) && "output" in buildResult, "Expected single Vite bundle output");
const assets = new Map<string, string | Uint8Array>(
  buildResult.output.map((asset) => [
    "/" + asset.fileName,
    asset.type === "asset" ? asset.source : asset.code,
  ]),
);

const server = createServer((req, res) => {
  const pathname = new URL(req.url ?? "/", "http://fixture.invalid").pathname;
  const key = pathname === "/" ? "/index.html" : pathname;
  if (req.method !== "GET" || !assets.has(key)) {
    res.writeHead(404).end();
    return;
  }
  const contentType = key.endsWith(".html")
    ? "text/html; charset=utf-8"
    : key.endsWith(".css")
      ? "text/css; charset=utf-8"
      : "application/javascript; charset=utf-8";
  res.writeHead(200, { "content-type": contentType });
  res.end(assets.get(key));
});
server.on("upgrade", (_req, socket) => socket.destroy());
server.listen(0, "127.0.0.1");
await once(server, "listening");
const addr = server.address();
assert.ok(addr && typeof addr !== "string");
const origin = `http://127.0.0.1:${addr.port}`;

async function createLegacyV1BackupFixture() {
  const legacy = await generateDeviceIdentity(new Uint8Array(32).fill(29));
  const passphrase = "legacy-v1-browser-passphrase";
  const salt = new Uint8Array(16).fill(5);
  const iv = new Uint8Array(12).fill(6);
  const iterations = 100_000;
  const baseKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const aesKey = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const plaintext = new TextEncoder().encode(
    JSON.stringify({
      publicKey: legacy.publicKey,
      secretKey: legacy.secretKey,
      createdAt: legacy.createdAt,
    }),
  );
  const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, plaintext);
  const toHex = (bytes: Uint8Array) =>
    Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

  return {
    legacy,
    passphrase,
    backup: {
      schema: SELF_CUSTODIAL_KEY_BACKUP_SCHEMA,
      scheme: SELF_CUSTODIAL_SCHEME,
      kdf: "PBKDF2-SHA256" as const,
      iterations,
      cipher: "AES-256-GCM" as const,
      address: legacy.address,
      signerKeyId: legacy.signerKeyId,
      saltHex: toHex(salt),
      ivHex: toHex(iv),
      ciphertextHex: toHex(new Uint8Array(cipherBuf)),
      createdAt: legacy.createdAt,
    },
  };
}

const envFor = (keys: string[]) =>
  Object.fromEntries(keys.filter((k) => process.env[k]).map((k) => [k, process.env[k]!]));
const narrow = envFor([
  "PATH",
  "HOME",
  "TMPDIR",
  "XDG_CACHE_HOME",
  "PLAYWRIGHT_BROWSERS_PATH",
  "LANG",
  "LC_ALL",
  "FONTCONFIG_FILE",
  "FONTCONFIG_PATH",
  "XDG_DATA_DIRS",
]);
let downloadedEnv: Record<string, string> | undefined;

function launchEngine(name: "chromium" | "firefox" | "webkit"): Promise<Browser> {
  if (name !== "chromium" && !downloadedEnv) {
    downloadedEnv = { ...narrow };
    if (existsSync("/nix/store")) {
      const host = JSON.parse(
        execFileSync("nix-instantiate", ["--eval", "--strict", "--json", "scripts/browser-host-libraries.nix"], {
          env: envFor(["PATH", "HOME", "NIX_PATH", "NIX_CONFIG", "SSL_CERT_FILE", "NIX_SSL_CERT_FILE"]),
          encoding: "utf8",
          timeout: 30_000,
        }),
      );
      Object.assign(downloadedEnv, {
        LD_LIBRARY_PATH: host.libraryPath,
        LIBGL_ALWAYS_SOFTWARE: "1",
        EGL_PLATFORM: "surfaceless",
        __EGL_VENDOR_LIBRARY_FILENAMES: host.eglVendor,
        LIBGL_DRIVERS_PATH: host.drivers,
        GIO_EXTRA_MODULES: host.tlsModules,
      });
      process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
    }
  }
  const browserType = { chromium, firefox, webkit }[name];
  return browserType.launch({
    headless: true,
    timeout: 30_000,
    env: name === "chromium" ? narrow : downloadedEnv,
    ...(name === "chromium"
      ? {
          ...(existsSync("/repl/tools/bin/chromium")
            ? { executablePath: process.env.WNSP_TEST_CHROMIUM_PATH || "/repl/tools/bin/chromium" }
            : {}),
          args: ["--no-sandbox", "--disable-dev-shm-usage"],
        }
      : {}),
  });
}

const legacyFixture = await createLegacyV1BackupFixture();
const tempFiles: string[] = [];
const enginesArg = process.argv.find((a) => a.startsWith("--engines="));
const engines = (
  enginesArg ? enginesArg.slice("--engines=".length).split(",") : ["chromium", "firefox", "webkit"]
) as Array<"chromium" | "firefox" | "webkit">;

const report: string[] = [];

try {
  const legacyFilePath = path.join(os.tmpdir(), `wls-legacy-v1-${process.pid}.wlskey.json`);
  writeFileSync(legacyFilePath, JSON.stringify(legacyFixture.backup, null, 2) + "\n", "utf8");
  tempFiles.push(legacyFilePath);

  const malformedJsonPath = path.join(os.tmpdir(), `wls-malformed-${process.pid}.wlskey.json`);
  writeFileSync(malformedJsonPath, "{not valid json\n", "utf8");
  tempFiles.push(malformedJsonPath);

  const oversizedFilePath = path.join(os.tmpdir(), `wls-oversized-${process.pid}.wlskey.json`);
  writeFileSync(oversizedFilePath, "x".repeat(1024 * 1024 + 1), "utf8");
  tempFiles.push(oversizedFilePath);

  for (const engine of engines) {
    const browser = await launchEngine(engine);
    try {
      const context = await browser.newContext({
        serviceWorkers: "block",
        acceptDownloads: true,
      });
      const blockedRequests: string[] = [];
      const pageErrors: string[] = [];

      await context.route("**/*", (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin === origin && req.method() === "GET" && assets.has(url.pathname === "/" ? "/index.html" : url.pathname)) {
          return route.continue();
        }
        blockedRequests.push(`${req.method()} ${url.href}`);
        return route.abort();
      });

      const page = await context.newPage();
      page.setDefaultTimeout(20_000);
      page.on("pageerror", (err) => pageErrors.push(err.message));

      const addressValue = page.locator("div", { hasText: /^Device Wallet Address$/ }).locator("+ div span").first();
      const signingFpValue = page.locator("div", { hasText: /^ML-DSA-65 Signing Key ID$/ }).locator("+ div");
      const kemFpValue = page.locator("div", { hasText: /^ML-KEM-768 Encryption Key ID$/ }).locator("+ div");
      const upgradeKemButton = page.getByTestId("button-upgrade-device-kem");
      const psiLabelValue = page.locator("span", { hasText: /^Ψ Coordinate Binding \(WLS_PQ_ENVELOPE\/1\)$/ }).locator("+ span");

      await page.goto(origin + "/");

      // 1. Generate paired ML-DSA-65 + ML-KEM-768 identity and verify fingerprints + Psi selector
      await page.getByRole("button", { name: "Create my encryption key" }).click();

      await addressValue.waitFor();
      const generatedAddress = (await addressValue.textContent())?.trim() ?? "";
      assert.match(generatedAddress, /^wls1[a-f0-9]{40}$/, `${engine}: generated address must be valid wls1 address`);

      const signingFp = (await signingFpValue.textContent())?.trim() ?? "";
      const kemFp = (await kemFpValue.textContent())?.trim() ?? "";
      assert.match(signingFp, /^[a-f0-9]{16}…[a-f0-9]{8}$/, `${engine}: ML-DSA-65 signing key ID must display`);
      assert.match(kemFp, /^[a-f0-9]{16}…[a-f0-9]{8}$/, `${engine}: ML-KEM-768 encryption key ID must display`);
      assert.equal(await upgradeKemButton.count(), 0, `${engine}: newly generated key must be paired with ML-KEM-768`);

      // Verify Psi coordinate selector controls are visible and interactive
      await page.getByTestId("input-psi-wdm").fill("108");
      await page.getByTestId("input-psi-oam").fill("17");
      await page.getByTestId("select-psi-pol").selectOption("V");
      await page.getByTestId("select-psi-dir").selectOption("-k");
      const psiLabel = (await psiLabelValue.textContent())?.trim() ?? "";
      assert.equal(psiLabel, "Ψ(108,17,V,-k)", `${engine}: Psi coordinate display must reflect selector values`);

      // 2a. Export v2 encrypted backup via real browser download
      const v2Passphrase = "pq-v2-browser-passphrase";
      await page.getByTestId("input-backup-passphrase").fill(v2Passphrase);
      await page.getByTestId("input-backup-passphrase-confirm").fill(v2Passphrase);

      const downloadPromise = page.waitForEvent("download");
      await page.getByTestId("button-download-encrypted-backup").click();
      const download = await downloadPromise;
      assert.match(download.suggestedFilename(), /^wls-device-key-wls1[a-f0-9]+\.wlskey\.json$/);
      const v2DownloadPath = path.join(os.tmpdir(), `wls-v2-${engine}-${process.pid}.wlskey.json`);
      await download.saveAs(v2DownloadPath);
      tempFiles.push(v2DownloadPath);

      const v2BackupRaw = readFileSync(v2DownloadPath, "utf8");
      const v2Backup = JSON.parse(v2BackupRaw);
      assert.equal(v2Backup.schema, SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA);
      assert.equal(v2Backup.envelopeFormat, SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT);
      assert.equal(v2Backup.address, generatedAddress);
      assert.deepEqual(v2Backup.coordinate, { wdm: 108, oam: 17, pol: "V", dir: "-k" });

      // Clear device key before restoring
      await page.getByRole("button", { name: "Remove key" }).click();
      await page.getByTestId("button-confirm-device-action").click();
      await page.getByTestId("device-signer-no-key").waitFor();

      // 2b. Re-import v2 backup through Restore Backup file picker
      await page.getByRole("button", { name: "Restore from backup file" }).click();
      await page.getByTestId("input-restore-key-file").setInputFiles(v2DownloadPath);
      await page.getByPlaceholder("Backup password", { exact: true }).fill(v2Passphrase);
      await page.getByRole("button", { name: "Unlock & restore" }).click();

      await addressValue.waitFor();
      assert.equal((await addressValue.textContent())?.trim(), generatedAddress, `${engine}: v2 restored address mismatch`);
      assert.equal((await signingFpValue.textContent())?.trim(), signingFp);
      assert.equal((await kemFpValue.textContent())?.trim(), kemFp);
      assert.equal((await psiLabelValue.textContent())?.trim(), "Ψ(108,17,V,-k)");

      // 3. Seal private vault note, verify open works, tamper with Psi coordinate, verify clear failure banner
      const secretNote = `PQ browser vault note (${engine}) — device-only`;
      await page.getByTestId("input-private-vault-plaintext").fill(secretNote);
      await page.getByTestId("button-seal-private-vault").click();

      const envelopeInput = page.getByTestId("input-private-vault-envelope");
      await page.waitForFunction(
        (selector) => {
          const el = document.querySelector<HTMLTextAreaElement>(selector);
          return Boolean(el && el.value.includes("WLS_PQ_ENVELOPE/1"));
        },
        '[data-testid="input-private-vault-envelope"]',
      );

      const sealedEnvelopeRaw = await envelopeInput.inputValue();
      assert.ok(!sealedEnvelopeRaw.includes(secretNote), `${engine}: sealed envelope must not leak plaintext`);
      const sealedEnvelope = JSON.parse(sealedEnvelopeRaw);
      assert.equal(sealedEnvelope.schema, SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT);
      assert.deepEqual(sealedEnvelope.coordinate, { wdm: 108, oam: 17, pol: "V", dir: "-k" });

      // Untampered open succeeds
      await page.getByTestId("button-open-private-vault").click();
      const openedBanner = page.getByText(/Decrypted & Verified Offline \(Ψ\(108,17,V,-k\)\)/);
      await openedBanner.waitFor();
      const openedPlaintext = await openedBanner.locator("+ div").textContent();
      assert.equal(openedPlaintext?.trim(), secretNote, `${engine}: opened vault banner must display decrypted plaintext`);

      // Tamper with Psi coordinate (wdm 108 -> 109) and attempt to open
      const tamperedEnvelope = {
        ...sealedEnvelope,
        coordinate: { ...sealedEnvelope.coordinate, wdm: 109 },
        vLane: { ...sealedEnvelope.vLane, coord: { ...sealedEnvelope.vLane.coord, wdm: 109 } },
        hLane: { ...sealedEnvelope.hLane, coord: { ...sealedEnvelope.hLane.coord, wdm: 109 } },
      };
      await envelopeInput.fill(JSON.stringify(tamperedEnvelope, null, 2));
      await page.getByTestId("button-open-private-vault").click();

      const errorBanner = page.getByText(/Vault envelope error:/i);
      await errorBanner.waitFor();
      assert.equal(await openedBanner.count(), 0, `${engine}: previous decrypted plaintext must be cleared on failure`);

      // 4. Negative Restore Backup paths: verify clear errors and that the active key is preserved
      const assertActiveV2KeyPreserved = async (step: string) => {
        assert.equal((await addressValue.textContent())?.trim(), generatedAddress, `${engine}: ${step} must preserve active address`);
        assert.equal((await signingFpValue.textContent())?.trim(), signingFp, `${engine}: ${step} must preserve signing fingerprint`);
        assert.equal((await kemFpValue.textContent())?.trim(), kemFp, `${engine}: ${step} must preserve KEM fingerprint`);
        assert.equal((await psiLabelValue.textContent())?.trim(), "Ψ(108,17,V,-k)", `${engine}: ${step} must preserve Psi coordinate`);
      };

      await page.getByRole("button", { name: "Restore from backup file" }).click();
      const restoreFileInput = page.getByTestId("input-restore-key-file");
      const restoreTextarea = page.getByPlaceholder(/WLS_DEVICE_KEY_BACKUP\/2/i);
      const restorePassInput = page.getByPlaceholder("Backup password", { exact: true });
      const restoreSubmitBtn = page.getByRole("button", { name: "Unlock & restore" });

      const restoreFailedDesc = page.getByText("Could not restore your key", { exact: true }).locator("+ div");
      const fileTooLargeDesc = page.getByText("This file is too large to be a key backup", { exact: true }).locator("+ div");

      // 4a. Oversized (> 1 MiB) file is rejected before reading/parsing
      await restoreFileInput.setInputFiles(oversizedFilePath);
      await fileTooLargeDesc.waitFor();
      assert.match(
        (await fileTooLargeDesc.textContent()) ?? "",
        /under 1 MiB/i,
        `${engine}: oversized file must show 1 MiB file-size error`,
      );
      assert.equal(await restoreTextarea.inputValue(), "", `${engine}: oversized file must not be read into restore textarea`);
      await assertActiveV2KeyPreserved("oversized file rejection");

      // 4b. Malformed JSON fails cleanly
      await restoreFileInput.setInputFiles(malformedJsonPath);
      await page.waitForFunction(
        () => {
          const el = document.querySelector<HTMLTextAreaElement>('textarea[placeholder*="WLS_DEVICE_KEY_BACKUP/2"]');
          return Boolean(el && el.value.includes("{not valid json"));
        },
      );
      await restorePassInput.fill("any-passphrase");
      await restoreSubmitBtn.click();
      await restoreFailedDesc.waitFor();
      assert.match(
        (await restoreFailedDesc.textContent()) ?? "",
        /JSON|Unexpected|Expected|Parse/i,
        `${engine}: malformed JSON must surface JSON parse error`,
      );
      await assertActiveV2KeyPreserved("malformed JSON restore");

      // 4c. v2 backup with wrong passphrase fails cleanly and preserves active key
      await restoreFileInput.setInputFiles(v2DownloadPath);
      await page.waitForFunction(
        () => {
          const el = document.querySelector<HTMLTextAreaElement>('textarea[placeholder*="WLS_DEVICE_KEY_BACKUP/2"]');
          return Boolean(el && el.value.includes("WLS_DEVICE_KEY_BACKUP/2"));
        },
      );
      await restorePassInput.fill("wrong-v2-passphrase");
      await restoreSubmitBtn.click();
      await restoreFailedDesc.waitFor();
      assert.match(
        (await restoreFailedDesc.textContent()) ?? "",
        /Wrong passphrase, tampered Ψ coordinate, or corrupted key backup file/i,
        `${engine}: wrong v2 passphrase must surface decryption error`,
      );
      await assertActiveV2KeyPreserved("wrong v2 passphrase restore");

      // 4d. v2 backup with tampered Psi coordinate fails even with the correct passphrase
      const tamperedV2Backup = {
        ...v2Backup,
        coordinate: { ...v2Backup.coordinate, wdm: 109 },
        vLane: { ...v2Backup.vLane, coord: { ...v2Backup.vLane.coord, wdm: 109 } },
        hLane: { ...v2Backup.hLane, coord: { ...v2Backup.hLane.coord, wdm: 109 } },
      };
      const tamperedV2Path = path.join(os.tmpdir(), `wls-tampered-v2-${engine}-${process.pid}.wlskey.json`);
      writeFileSync(tamperedV2Path, JSON.stringify(tamperedV2Backup, null, 2) + "\n", "utf8");
      tempFiles.push(tamperedV2Path);

      await restoreFileInput.setInputFiles(tamperedV2Path);
      await page.waitForFunction(
        () => {
          const el = document.querySelector<HTMLTextAreaElement>('textarea[placeholder*="WLS_DEVICE_KEY_BACKUP/2"]');
          return Boolean(el && el.value.includes('"wdm": 109'));
        },
      );
      await restorePassInput.fill(v2Passphrase);
      await restoreSubmitBtn.click();
      await restoreFailedDesc.waitFor();
      assert.match(
        (await restoreFailedDesc.textContent()) ?? "",
        /Wrong passphrase, tampered Ψ coordinate, or corrupted key backup file/i,
        `${engine}: tampered v2 Psi coordinate must surface decryption error`,
      );
      await assertActiveV2KeyPreserved("tampered v2 Psi coordinate restore");

      // 4e. Legacy v1 backup with wrong passphrase fails cleanly and preserves active key
      await restoreFileInput.setInputFiles(legacyFilePath);
      await page.waitForFunction(
        () => {
          const el = document.querySelector<HTMLTextAreaElement>('textarea[placeholder*="WLS_DEVICE_KEY_BACKUP/2"]');
          return Boolean(el && el.value.includes("WLS_DEVICE_KEY_BACKUP/1"));
        },
      );
      await restorePassInput.fill("wrong-v1-passphrase");
      await restoreSubmitBtn.click();
      await restoreFailedDesc.waitFor();
      assert.match(
        (await restoreFailedDesc.textContent()) ?? "",
        /Wrong passphrase or corrupted key backup file/i,
        `${engine}: wrong v1 passphrase must surface decryption error`,
      );
      await assertActiveV2KeyPreserved("wrong legacy v1 passphrase restore");

      // 2c. Re-import legacy WLS_DEVICE_KEY_BACKUP/1 with the correct passphrase succeeds cleanly
      await restorePassInput.fill(legacyFixture.passphrase);
      await restoreSubmitBtn.click();

      await page.getByText(legacyFixture.legacy.address, { exact: true }).waitFor();
      const legacySigningFp = (await signingFpValue.textContent())?.trim() ?? "";
      assert.match(legacySigningFp, /^[a-f0-9]{16}…[a-f0-9]{8}$/, `${engine}: legacy v1 signing key ID must display`);
      await upgradeKemButton.waitFor();
      assert.match(
        (await upgradeKemButton.textContent()) ?? "",
        /Add encryption to this key/i,
        `${engine}: legacy v1 restore must offer ML-KEM-768 key pairing`,
      );

      // 4. Remember legacy v1 key in localStorage, seal private vault note (auto-attaching ML-KEM-768),
      //    reload browser page, and verify both fingerprints and vault decryption survive reload.
      await page.getByRole("button", { name: "Remember on this device" }).click();
      await page.getByTestId("button-confirm-device-action").click();
      await page.getByText("Kept on this device (browser storage, not password-protected)").waitFor();

      const storedBeforeSealRaw = await page.evaluate(() => window.localStorage.getItem("nexusos_device_identity_v1"));
      assert.ok(storedBeforeSealRaw, `${engine}: legacy v1 key must be persisted in localStorage after confirmation`);
      const storedBeforeSeal = JSON.parse(storedBeforeSealRaw);
      assert.equal(storedBeforeSeal.address, legacyFixture.legacy.address);
      assert.equal(storedBeforeSeal.kemPublicKey, undefined, `${engine}: legacy v1 key should not yet have kemPublicKey before seal`);
      assert.equal(storedBeforeSeal.kemSecretKey, undefined, `${engine}: legacy v1 key should not yet have kemSecretKey before seal`);

      const legacyVaultNote = `Legacy v1 upgraded vault note (${engine}) — survives reload`;
      await page.getByTestId("input-private-vault-plaintext").fill(legacyVaultNote);
      await page.getByTestId("button-seal-private-vault").click();

      await page.waitForFunction(
        (selector) => {
          const el = document.querySelector<HTMLTextAreaElement>(selector);
          return Boolean(el && el.value.includes("WLS_PQ_ENVELOPE/1"));
        },
        '[data-testid="input-private-vault-envelope"]',
      );

      const legacySealedEnvelopeRaw = await envelopeInput.inputValue();
      assert.ok(!legacySealedEnvelopeRaw.includes(legacyVaultNote), `${engine}: upgraded sealed envelope must not leak plaintext`);
      const legacySealedEnvelope = JSON.parse(legacySealedEnvelopeRaw);
      assert.equal(legacySealedEnvelope.schema, SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT);

      const upgradedKemFp = (await kemFpValue.textContent())?.trim() ?? "";
      assert.match(upgradedKemFp, /^[a-f0-9]{16}…[a-f0-9]{8}$/, `${engine}: sealing with legacy v1 key must attach ML-KEM-768 key ID`);
      assert.equal(await upgradeKemButton.count(), 0, `${engine}: pair ML-KEM-768 button must be replaced by KEM key ID`);

      const storedAfterSealRaw = await page.evaluate(() => window.localStorage.getItem("nexusos_device_identity_v1"));
      assert.ok(storedAfterSealRaw, `${engine}: upgraded key must remain in localStorage after vault seal`);
      const storedAfterSeal = JSON.parse(storedAfterSealRaw);
      assert.equal(storedAfterSeal.address, legacyFixture.legacy.address);
      assert.equal(storedAfterSeal.signerKeyId, legacyFixture.legacy.signerKeyId);
      assert.ok(typeof storedAfterSeal.kemKeyId === "string" && storedAfterSeal.kemKeyId.length > 0, `${engine}: localStorage must persist kemKeyId`);
      assert.ok(typeof storedAfterSeal.kemPublicKey === "string" && storedAfterSeal.kemPublicKey.length > 0, `${engine}: localStorage must persist kemPublicKey`);
      assert.ok(typeof storedAfterSeal.kemSecretKey === "string" && storedAfterSeal.kemSecretKey.length > 0, `${engine}: localStorage must persist kemSecretKey`);

      // Reload the real browser page and verify persisted upgraded key & vault recovery
      await page.reload();
      await page.getByText(legacyFixture.legacy.address, { exact: true }).waitFor();
      await page.getByText("Kept on this device (browser storage, not password-protected)").waitFor();
      assert.equal((await signingFpValue.textContent())?.trim(), legacySigningFp, `${engine}: ML-DSA-65 signing fingerprint must survive reload`);
      assert.equal((await kemFpValue.textContent())?.trim(), upgradedKemFp, `${engine}: upgraded ML-KEM-768 vault fingerprint must survive reload`);

      await envelopeInput.fill(legacySealedEnvelopeRaw);
      await page.getByTestId("button-open-private-vault").click();
      const reloadedOpenedBanner = page.getByText(/Decrypted & Verified Offline \(/);
      await reloadedOpenedBanner.waitFor();
      const reloadedOpenedPlaintext = await reloadedOpenedBanner.locator("+ div").textContent();
      assert.equal(reloadedOpenedPlaintext?.trim(), legacyVaultNote, `${engine}: previously sealed vault envelope must open after reload`);
      assert.equal(await page.getByText(/Vault envelope error:/i).count(), 0, `${engine}: no vault error banner expected after reload`);

      // 6. Forget current key, restore legacy v1 key, Remember on This Device, download encrypted v2 backup
      //    (auto-attaching ML-KEM-768 and persisting to localStorage), reload browser page, and verify
      //    both fingerprints, key sync with downloaded v2 backup, and vault seal/open survive reload.
      await page.getByRole("button", { name: "Remove key" }).click();
      await page.getByTestId("button-confirm-device-action").click();
      await page.getByTestId("device-signer-no-key").waitFor();
      assert.equal(
        await page.evaluate(() => window.localStorage.getItem("nexusos_device_identity_v1")),
        null,
        `${engine}: forgetting key must clear localStorage before backup-upgrade check`,
      );

      await page.getByRole("button", { name: "Restore from backup file" }).click();
      await page.getByTestId("input-restore-key-file").setInputFiles(legacyFilePath);
      await page.waitForFunction(
        () => {
          const el = document.querySelector<HTMLTextAreaElement>('textarea[placeholder*="WLS_DEVICE_KEY_BACKUP/2"]');
          return Boolean(el && el.value.includes("WLS_DEVICE_KEY_BACKUP/1"));
        },
      );
      await page.getByPlaceholder("Backup password", { exact: true }).fill(legacyFixture.passphrase);
      await page.getByRole("button", { name: "Unlock & restore" }).click();

      await page.getByText(legacyFixture.legacy.address, { exact: true }).waitFor();
      assert.equal((await signingFpValue.textContent())?.trim(), legacySigningFp, `${engine}: legacy v1 signing key ID must match before backup upgrade`);
      await upgradeKemButton.waitFor();

      await page.getByRole("button", { name: "Remember on this device" }).click();
      await page.getByTestId("button-confirm-device-action").click();
      await page.getByText("Kept on this device (browser storage, not password-protected)").waitFor();

      const storedBeforeBackupRaw = await page.evaluate(() => window.localStorage.getItem("nexusos_device_identity_v1"));
      assert.ok(storedBeforeBackupRaw, `${engine}: legacy v1 key must be persisted in localStorage before backup export`);
      const storedBeforeBackup = JSON.parse(storedBeforeBackupRaw);
      assert.equal(storedBeforeBackup.address, legacyFixture.legacy.address);
      assert.equal(storedBeforeBackup.kemPublicKey, undefined, `${engine}: legacy v1 key must not have kemPublicKey before backup export`);
      assert.equal(storedBeforeBackup.kemSecretKey, undefined, `${engine}: legacy v1 key must not have kemSecretKey before backup export`);

      const backupUpgradePass = "legacy-backup-upgrade-v2-pass";
      await page.getByTestId("input-backup-passphrase").fill(backupUpgradePass);
      await page.getByTestId("input-backup-passphrase-confirm").fill(backupUpgradePass);

      const upgradedDownloadPromise = page.waitForEvent("download");
      await page.getByTestId("button-download-encrypted-backup").click();
      const upgradedDownload = await upgradedDownloadPromise;
      assert.match(upgradedDownload.suggestedFilename(), /^wls-device-key-wls1[a-f0-9]+\.wlskey\.json$/);
      const upgradedV2Path = path.join(os.tmpdir(), `wls-legacy-upgraded-v2-${engine}-${process.pid}.wlskey.json`);
      await upgradedDownload.saveAs(upgradedV2Path);
      tempFiles.push(upgradedV2Path);

      const upgradedV2Raw = readFileSync(upgradedV2Path, "utf8");
      const upgradedV2Backup = JSON.parse(upgradedV2Raw);
      assert.equal(upgradedV2Backup.schema, SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA);
      assert.equal(upgradedV2Backup.envelopeFormat, SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT);
      assert.equal(upgradedV2Backup.address, legacyFixture.legacy.address);
      assert.equal(upgradedV2Backup.signerKeyId, legacyFixture.legacy.signerKeyId);
      assert.ok(typeof upgradedV2Backup.kemKeyId === "string" && upgradedV2Backup.kemKeyId.length > 0, `${engine}: downloaded v2 backup must include kemKeyId`);

      const backupUpgradedKemFp = (await kemFpValue.textContent())?.trim() ?? "";
      assert.match(backupUpgradedKemFp, /^[a-f0-9]{16}…[a-f0-9]{8}$/, `${engine}: backup export from legacy v1 key must attach ML-KEM-768 key ID`);
      assert.equal(await upgradeKemButton.count(), 0, `${engine}: pair ML-KEM-768 button must disappear after backup-triggered upgrade`);

      const storedAfterBackupRaw = await page.evaluate(() => window.localStorage.getItem("nexusos_device_identity_v1"));
      assert.ok(storedAfterBackupRaw, `${engine}: upgraded key must remain in localStorage after backup export`);
      const storedAfterBackup = JSON.parse(storedAfterBackupRaw);
      assert.equal(storedAfterBackup.address, legacyFixture.legacy.address);
      assert.equal(storedAfterBackup.signerKeyId, legacyFixture.legacy.signerKeyId);
      assert.equal(storedAfterBackup.kemKeyId, upgradedV2Backup.kemKeyId, `${engine}: localStorage kemKeyId must match downloaded v2 backup`);
      assert.ok(typeof storedAfterBackup.kemPublicKey === "string" && storedAfterBackup.kemPublicKey.length > 0, `${engine}: localStorage must persist kemPublicKey after backup export`);
      assert.ok(typeof storedAfterBackup.kemSecretKey === "string" && storedAfterBackup.kemSecretKey.length > 0, `${engine}: localStorage must persist kemSecretKey after backup export`);

      const decryptedUpgradedV2 = await decryptDeviceKeyBackup(upgradedV2Backup, backupUpgradePass);
      assert.equal(decryptedUpgradedV2.address, storedAfterBackup.address);
      assert.equal(decryptedUpgradedV2.signerKeyId, storedAfterBackup.signerKeyId);
      assert.equal(decryptedUpgradedV2.publicKey, storedAfterBackup.publicKey);
      assert.equal(decryptedUpgradedV2.secretKey, storedAfterBackup.secretKey);
      assert.equal(decryptedUpgradedV2.kemKeyId, storedAfterBackup.kemKeyId);
      assert.equal(decryptedUpgradedV2.kemPublicKey, storedAfterBackup.kemPublicKey);
      assert.equal(decryptedUpgradedV2.kemSecretKey, storedAfterBackup.kemSecretKey);

      // Reload the real browser page and verify persisted backup-upgraded key survives reload
      await page.reload();
      await page.getByText(legacyFixture.legacy.address, { exact: true }).waitFor();
      await page.getByText("Kept on this device (browser storage, not password-protected)").waitFor();
      assert.equal((await signingFpValue.textContent())?.trim(), legacySigningFp, `${engine}: ML-DSA-65 signing fingerprint must survive reload after backup upgrade`);
      assert.equal((await kemFpValue.textContent())?.trim(), backupUpgradedKemFp, `${engine}: backup-upgraded ML-KEM-768 vault fingerprint must survive reload`);
      assert.equal(await upgradeKemButton.count(), 0, `${engine}: pair ML-KEM-768 button must remain absent after reload`);

      // Seal and open a private vault note after reload using the persisted upgraded key
      const backupUpgradedNote = `Legacy v1 backup-upgraded vault note (${engine}) — sealed after reload`;
      await page.getByTestId("input-private-vault-plaintext").fill(backupUpgradedNote);
      await page.getByTestId("button-seal-private-vault").click();

      await page.waitForFunction(
        (selector) => {
          const el = document.querySelector<HTMLTextAreaElement>(selector);
          return Boolean(el && el.value.includes("WLS_PQ_ENVELOPE/1"));
        },
        '[data-testid="input-private-vault-envelope"]',
      );

      const postReloadEnvelopeRaw = await envelopeInput.inputValue();
      assert.ok(!postReloadEnvelopeRaw.includes(backupUpgradedNote), `${engine}: post-reload sealed envelope must not leak plaintext`);
      await page.getByTestId("button-open-private-vault").click();
      const postReloadOpenedBanner = page.getByText(/Decrypted & Verified Offline \(/);
      await postReloadOpenedBanner.waitFor();
      assert.equal(
        (await postReloadOpenedBanner.locator("+ div").textContent())?.trim(),
        backupUpgradedNote,
        `${engine}: persisted backup-upgraded key must open vault note sealed after reload`,
      );
      assert.equal(await page.getByText(/Vault envelope error:/i).count(), 0, `${engine}: no vault error banner expected after post-reload open`);

      // Forget persisted key, restore downloaded v2 backup, and confirm it opens the post-reload vault note
      await page.getByRole("button", { name: "Remove key" }).click();
      await page.getByTestId("button-confirm-device-action").click();
      await page.getByTestId("device-signer-no-key").waitFor();

      await page.getByRole("button", { name: "Restore from backup file" }).click();
      await page.getByTestId("input-restore-key-file").setInputFiles(upgradedV2Path);
      await page.waitForFunction(
        () => {
          const el = document.querySelector<HTMLTextAreaElement>('textarea[placeholder*="WLS_DEVICE_KEY_BACKUP/2"]');
          return Boolean(el && el.value.includes("WLS_DEVICE_KEY_BACKUP/2"));
        },
      );
      await page.getByPlaceholder("Backup password", { exact: true }).fill(backupUpgradePass);
      await page.getByRole("button", { name: "Unlock & restore" }).click();

      await page.getByText(legacyFixture.legacy.address, { exact: true }).waitFor();
      assert.equal((await signingFpValue.textContent())?.trim(), legacySigningFp, `${engine}: restored v2 backup signing fingerprint must match`);
      assert.equal((await kemFpValue.textContent())?.trim(), backupUpgradedKemFp, `${engine}: restored v2 backup ML-KEM-768 fingerprint must match`);

      await envelopeInput.fill(postReloadEnvelopeRaw);
      await page.getByTestId("button-open-private-vault").click();
      const backupRestoredOpenedBanner = page.getByText(/Decrypted & Verified Offline \(/);
      await backupRestoredOpenedBanner.waitFor();
      assert.equal(
        (await backupRestoredOpenedBanner.locator("+ div").textContent())?.trim(),
        backupUpgradedNote,
        `${engine}: downloaded v2 backup must open vault note sealed by the reloaded persisted key`,
      );
      assert.equal(await page.getByText(/Vault envelope error:/i).count(), 0, `${engine}: no vault error banner expected after restoring downloaded v2 backup`);

      // 7. Forget current key, restore legacy v1 key, Remember on This Device, click Pair ML-KEM-768 Key,
      //    verify ML-KEM-768 is persisted in localStorage, reload browser page, and confirm both
      //    fingerprints and vault seal/open succeed after reload.
      await page.getByRole("button", { name: "Remove key" }).click();
      await page.getByTestId("button-confirm-device-action").click();
      await page.getByTestId("device-signer-no-key").waitFor();
      assert.equal(
        await page.evaluate(() => window.localStorage.getItem("nexusos_device_identity_v1")),
        null,
        `${engine}: forgetting key must clear localStorage before Pair ML-KEM-768 Key check`,
      );

      await page.getByRole("button", { name: "Restore from backup file" }).click();
      await page.getByTestId("input-restore-key-file").setInputFiles(legacyFilePath);
      await page.waitForFunction(
        () => {
          const el = document.querySelector<HTMLTextAreaElement>('textarea[placeholder*="WLS_DEVICE_KEY_BACKUP/2"]');
          return Boolean(el && el.value.includes("WLS_DEVICE_KEY_BACKUP/1"));
        },
      );
      await page.getByPlaceholder("Backup password", { exact: true }).fill(legacyFixture.passphrase);
      await page.getByRole("button", { name: "Unlock & restore" }).click();

      await page.getByText(legacyFixture.legacy.address, { exact: true }).waitFor();
      assert.equal((await signingFpValue.textContent())?.trim(), legacySigningFp, `${engine}: legacy v1 signing key ID must match before Pair ML-KEM-768 Key`);
      await upgradeKemButton.waitFor();

      await page.getByRole("button", { name: "Remember on this device" }).click();
      await page.getByTestId("button-confirm-device-action").click();
      await page.getByText("Kept on this device (browser storage, not password-protected)").waitFor();

      const storedBeforePairBtnRaw = await page.evaluate(() => window.localStorage.getItem("nexusos_device_identity_v1"));
      assert.ok(storedBeforePairBtnRaw, `${engine}: legacy v1 key must be persisted in localStorage before clicking Pair ML-KEM-768 Key`);
      const storedBeforePairBtn = JSON.parse(storedBeforePairBtnRaw);
      assert.equal(storedBeforePairBtn.address, legacyFixture.legacy.address);
      assert.equal(storedBeforePairBtn.kemPublicKey, undefined, `${engine}: legacy v1 key must not have kemPublicKey before clicking Pair ML-KEM-768 Key`);
      assert.equal(storedBeforePairBtn.kemSecretKey, undefined, `${engine}: legacy v1 key must not have kemSecretKey before clicking Pair ML-KEM-768 Key`);

      await upgradeKemButton.click();
      await upgradeKemButton.waitFor({ state: "detached" });
      await kemFpValue.waitFor();
      const pairBtnUpgradedKemFp = (await kemFpValue.textContent())?.trim() ?? "";
      assert.match(pairBtnUpgradedKemFp, /^[a-f0-9]{16}…[a-f0-9]{8}$/, `${engine}: clicking Pair ML-KEM-768 Key must display ML-KEM-768 key ID`);
      assert.equal(await upgradeKemButton.count(), 0, `${engine}: Pair ML-KEM-768 Key button must disappear after pairing`);

      const storedAfterPairBtnRaw = await page.evaluate(() => window.localStorage.getItem("nexusos_device_identity_v1"));
      assert.ok(storedAfterPairBtnRaw, `${engine}: upgraded key must remain in localStorage after clicking Pair ML-KEM-768 Key`);
      const storedAfterPairBtn = JSON.parse(storedAfterPairBtnRaw);
      assert.equal(storedAfterPairBtn.address, legacyFixture.legacy.address);
      assert.equal(storedAfterPairBtn.signerKeyId, legacyFixture.legacy.signerKeyId);
      assert.ok(typeof storedAfterPairBtn.kemKeyId === "string" && storedAfterPairBtn.kemKeyId.length > 0, `${engine}: localStorage must persist kemKeyId after Pair ML-KEM-768 Key`);
      assert.ok(typeof storedAfterPairBtn.kemPublicKey === "string" && storedAfterPairBtn.kemPublicKey.length > 0, `${engine}: localStorage must persist kemPublicKey after Pair ML-KEM-768 Key`);
      assert.ok(typeof storedAfterPairBtn.kemSecretKey === "string" && storedAfterPairBtn.kemSecretKey.length > 0, `${engine}: localStorage must persist kemSecretKey after Pair ML-KEM-768 Key`);
      assert.ok(typeof storedAfterPairBtn.bundleSignature === "string" && storedAfterPairBtn.bundleSignature.length > 0, `${engine}: localStorage must persist bundleSignature after Pair ML-KEM-768 Key`);

      // Reload the real browser page and verify persisted Pair-button upgraded key survives reload
      await page.reload();
      await page.getByText(legacyFixture.legacy.address, { exact: true }).waitFor();
      await page.getByText("Kept on this device (browser storage, not password-protected)").waitFor();
      assert.equal((await signingFpValue.textContent())?.trim(), legacySigningFp, `${engine}: ML-DSA-65 signing fingerprint must survive reload after Pair ML-KEM-768 Key`);
      assert.equal((await kemFpValue.textContent())?.trim(), pairBtnUpgradedKemFp, `${engine}: Pair-button ML-KEM-768 vault fingerprint must survive reload`);
      assert.equal(await upgradeKemButton.count(), 0, `${engine}: Pair ML-KEM-768 Key button must remain absent after reload`);

      // Seal and open a private vault note after reload using the persisted paired key
      const pairBtnUpgradedNote = `Legacy v1 Pair-button upgraded vault note (${engine}) — sealed after reload`;
      await page.getByTestId("input-private-vault-plaintext").fill(pairBtnUpgradedNote);
      await page.getByTestId("button-seal-private-vault").click();

      await page.waitForFunction(
        (selector) => {
          const el = document.querySelector<HTMLTextAreaElement>(selector);
          return Boolean(el && el.value.includes("WLS_PQ_ENVELOPE/1"));
        },
        '[data-testid="input-private-vault-envelope"]',
      );

      const pairBtnPostReloadEnvelopeRaw = await envelopeInput.inputValue();
      assert.ok(!pairBtnPostReloadEnvelopeRaw.includes(pairBtnUpgradedNote), `${engine}: Pair-button post-reload sealed envelope must not leak plaintext`);
      await page.getByTestId("button-open-private-vault").click();
      const pairBtnPostReloadOpenedBanner = page.getByText(/Decrypted & Verified Offline \(/);
      await pairBtnPostReloadOpenedBanner.waitFor();
      assert.equal(
        (await pairBtnPostReloadOpenedBanner.locator("+ div").textContent())?.trim(),
        pairBtnUpgradedNote,
        `${engine}: persisted Pair-button upgraded key must open vault note sealed after reload`,
      );
      assert.equal(await page.getByText(/Vault envelope error:/i).count(), 0, `${engine}: no vault error banner expected after Pair-button post-reload open`);

      assert.deepEqual(blockedRequests, [], `${engine}: unexpected network requests attempted`);
      assert.deepEqual(pageErrors, [], `${engine}: uncaught page errors occurred`);

      report.push(
        `${engine} ${browser.version()}: PASS (keygen, v2 download+restore, tampered-Psi vault error, negative restore paths, legacy v1 seal+reload, legacy v1 backup+reload, legacy v1 pair-button+reload)`,
      );
      await context.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  for (const f of tempFiles) {
    try {
      rmSync(f, { force: true });
    } catch {
      // ignore cleanup errors
    }
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

console.log(report.join("\n"));
