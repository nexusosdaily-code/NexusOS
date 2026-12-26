import { DEVICE_KEY_BACKUP_MARKER_STORAGE_KEY } from "@/lib/device-key-backup-marker";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WlsDeviceSignerPanel } from "./WlsDeviceSignerPanel";
import { Toaster } from "./ui/toaster";
import {
  decryptDeviceKeyBackup,
  generateDeviceIdentity,
  SELF_CUSTODIAL_KEY_BACKUP_SCHEMA,
  SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA,
  SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
  SELF_CUSTODIAL_SCHEME,
} from "@shared/wls-self-custodial-tx";

async function makeLegacyV1Backup(passphrase: string) {
  const legacy = await generateDeviceIdentity(new Uint8Array(32).fill(31));
  const salt = new Uint8Array(16).fill(7);
  const iv = new Uint8Array(12).fill(8);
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
  const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

  return {
    legacy,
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

function getSiblingValue(labelText: string): string {
  const labelEl = screen.getByText(labelText);
  return labelEl.nextElementSibling?.textContent?.trim() ?? "";
}

describe("WlsDeviceSignerPanel interactive UI", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("generates paired ML-DSA-65 + ML-KEM-768 keys, exports/restores v2 & legacy v1 backups, and rejects tampered Psi vault envelopes", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const downloadedFiles: Array<{ filename: string; blob: Blob }> = [];
    const blobsByUrl = new Map<string, Blob>();
    let urlCounter = 0;

    vi.spyOn(URL, "createObjectURL").mockImplementation((blob: Blob | MediaSource) => {
      const id = `blob:test-${++urlCounter}`;
      blobsByUrl.set(id, blob as Blob);
      return id;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      const blob = blobsByUrl.get(this.href);
      if (blob) downloadedFiles.push({ filename: this.download, blob });
    });

    render(
      <>
        <WlsDeviceSignerPanel />
        <Toaster />
      </>,
    );

    // 1. Generate paired ML-DSA-65 + ML-KEM-768 identity
    fireEvent.click(screen.getByRole("button", { name: /Create my encryption key/i }));

    await waitFor(() => {
      expect(screen.getByText("Device Wallet Address")).toBeTruthy();
    });

    const generatedAddress = getSiblingValue("Device Wallet Address");
    const signingFp = getSiblingValue("ML-DSA-65 Signing Key ID");
    const kemFp = getSiblingValue("ML-KEM-768 Encryption Key ID");
    expect(generatedAddress).toMatch(/^wls1[a-f0-9]{40}$/);
    expect(signingFp).toMatch(/^[a-f0-9]{16}…[a-f0-9]{8}$/);
    expect(kemFp).toMatch(/^[a-f0-9]{16}…[a-f0-9]{8}$/);
    expect(screen.queryByTestId("button-upgrade-device-kem")).toBeNull();

    // Customize Psi coordinate selector
    fireEvent.change(screen.getByTestId("input-psi-wdm"), { target: { value: "108" } });
    fireEvent.change(screen.getByTestId("input-psi-oam"), { target: { value: "17" } });
    fireEvent.change(screen.getByTestId("select-psi-pol"), { target: { value: "V" } });
    fireEvent.change(screen.getByTestId("select-psi-dir"), { target: { value: "-k" } });
    expect(getSiblingValue("Ψ Coordinate Binding (WLS_PQ_ENVELOPE/1)")).toBe("Ψ(108,17,V,-k)");

    // 2a. Export v2 encrypted backup
    const v2Pass = "strong-v2-ui-passphrase";
    fireEvent.change(screen.getByTestId("input-backup-passphrase"), { target: { value: v2Pass } });
    fireEvent.change(screen.getByTestId("input-backup-passphrase-confirm"), { target: { value: v2Pass } });
    fireEvent.click(screen.getByTestId("button-download-encrypted-backup"));

    await waitFor(() => expect(downloadedFiles.length).toBe(1));
    // Plain-language hand-off: backup step done, marker recorded for Wave Vault, link back to publish
    expect(screen.getByTestId("device-signer-step-backup")).toHaveAttribute("data-done", "true");
    expect(screen.getByTestId("device-signer-step-backup").textContent).toMatch(/Backup file ready/);
    expect(screen.getByTestId("link-device-signer-to-wave-vault").getAttribute("href")).toMatch(/\/wave-vault$/);
    expect(screen.getByTestId("device-signer-step-publish").textContent).toMatch(/Publish my key/);
    expect(JSON.parse(window.localStorage.getItem(DEVICE_KEY_BACKUP_MARKER_STORAGE_KEY) ?? "null")?.address).toBe(generatedAddress);
    const v2Text = await downloadedFiles[0].blob.text();
    const v2Parsed = JSON.parse(v2Text);
    expect(v2Parsed.schema).toBe(SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA);
    expect(v2Parsed.envelopeFormat).toBe(SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT);
    expect(v2Parsed.coordinate).toEqual({ wdm: 108, oam: 17, pol: "V", dir: "-k" });

    // Forget key, then restore v2 backup via file picker
    fireEvent.click(screen.getByRole("button", { name: /^Remove key$/i }));
    fireEvent.click(screen.getByTestId("button-confirm-device-action"));
    expect(screen.queryByText("Device Wallet Address")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Restore from backup file/i }));
    const v2File = new File([v2Text], downloadedFiles[0].filename, { type: "application/json" });
    fireEvent.change(screen.getByTestId("input-restore-key-file"), { target: { files: [v2File] } });

    await waitFor(() => {
      const restoreBox = screen.getByPlaceholderText(/WLS_DEVICE_KEY_BACKUP\/2/i) as HTMLTextAreaElement;
      expect(restoreBox.value).toContain(SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA);
    });
    fireEvent.change(screen.getByPlaceholderText("Backup password"), { target: { value: v2Pass } });
    fireEvent.click(screen.getByRole("button", { name: /Unlock & restore/i }));

    await waitFor(() => {
      expect(screen.getByText(generatedAddress)).toBeTruthy();
    });
    expect(getSiblingValue("ML-DSA-65 Signing Key ID")).toBe(signingFp);
    expect(getSiblingValue("ML-KEM-768 Encryption Key ID")).toBe(kemFp);
    expect(getSiblingValue("Ψ Coordinate Binding (WLS_PQ_ENVELOPE/1)")).toBe("Ψ(108,17,V,-k)");

    // 3. Seal private vault note, open cleanly, then tamper with Psi coordinate and verify error banner
    const secretNote = "Private family vault note — on-device only";
    fireEvent.change(screen.getByTestId("input-private-vault-plaintext"), { target: { value: secretNote } });
    fireEvent.click(screen.getByTestId("button-seal-private-vault"));

    const envelopeTextarea = screen.getByTestId("input-private-vault-envelope") as HTMLTextAreaElement;
    await waitFor(() => {
      expect(envelopeTextarea.value).toContain(SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT);
    });
    expect(envelopeTextarea.value).not.toContain(secretNote);

    fireEvent.click(screen.getByTestId("button-open-private-vault"));
    await waitFor(() => {
      const openedHeading = screen.getByText(/Decrypted & Verified Offline \(Ψ\(108,17,V,-k\)\)/);
      expect(openedHeading.nextElementSibling?.textContent?.trim()).toBe(secretNote);
    });

    const sealed = JSON.parse(envelopeTextarea.value);
    const tampered = {
      ...sealed,
      coordinate: { ...sealed.coordinate, wdm: 109 },
      vLane: { ...sealed.vLane, coord: { ...sealed.vLane.coord, wdm: 109 } },
      hLane: { ...sealed.hLane, coord: { ...sealed.hLane.coord, wdm: 109 } },
    };
    fireEvent.change(envelopeTextarea, { target: { value: JSON.stringify(tampered, null, 2) } });
    fireEvent.click(screen.getByTestId("button-open-private-vault"));

    await waitFor(() => {
      expect(screen.getByText(/Vault envelope error:/i)).toBeTruthy();
    });
    expect(screen.queryByText(/Decrypted & Verified Offline/i)).toBeNull();

    // 2b. Restore legacy v1 backup via file picker
    const legacyPass = "legacy-v1-ui-passphrase";
    const { legacy, backup: legacyBackup } = await makeLegacyV1Backup(legacyPass);
    fireEvent.click(screen.getByRole("button", { name: /Restore from backup file/i }));
    const legacyFile = new File([JSON.stringify(legacyBackup)], "legacy.wlskey.json", { type: "application/json" });
    fireEvent.change(screen.getByTestId("input-restore-key-file"), { target: { files: [legacyFile] } });

    await waitFor(() => {
      const restoreBox = screen.getByPlaceholderText(/WLS_DEVICE_KEY_BACKUP\/2/i) as HTMLTextAreaElement;
      expect(restoreBox.value).toContain(SELF_CUSTODIAL_KEY_BACKUP_SCHEMA);
    });
    fireEvent.change(screen.getByPlaceholderText("Backup password"), { target: { value: legacyPass } });
    fireEvent.click(screen.getByRole("button", { name: /Unlock & restore/i }));

    await waitFor(() => {
      expect(screen.getByText(legacy.address)).toBeTruthy();
    });
    expect(screen.getByTestId("button-upgrade-device-kem").textContent).toMatch(/Add encryption to this key/i);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("upgrades a remembered legacy v1 key on vault seal, persists ML-KEM-768 in localStorage, and opens the sealed envelope after remount", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const legacyPass = "legacy-v1-reload-passphrase";
    const { legacy, backup: legacyBackup } = await makeLegacyV1Backup(legacyPass);

    const firstRender = render(
      <>
        <WlsDeviceSignerPanel />
        <Toaster />
      </>,
    );

    // 1. Restore legacy v1 backup
    fireEvent.click(screen.getByRole("button", { name: /Restore from backup file/i }));
    const legacyFile = new File([JSON.stringify(legacyBackup)], "legacy-reload.wlskey.json", {
      type: "application/json",
    });
    fireEvent.change(screen.getByTestId("input-restore-key-file"), { target: { files: [legacyFile] } });

    await waitFor(() => {
      const restoreBox = screen.getByPlaceholderText(/WLS_DEVICE_KEY_BACKUP\/2/i) as HTMLTextAreaElement;
      expect(restoreBox.value).toContain(SELF_CUSTODIAL_KEY_BACKUP_SCHEMA);
    });
    fireEvent.change(screen.getByPlaceholderText("Backup password"), { target: { value: legacyPass } });
    fireEvent.click(screen.getByRole("button", { name: /Unlock & restore/i }));

    await waitFor(() => {
      expect(screen.getByText(legacy.address)).toBeTruthy();
    });
    const signingFp = getSiblingValue("ML-DSA-65 Signing Key ID");
    expect(signingFp).toMatch(/^[a-f0-9]{16}…[a-f0-9]{8}$/);
    expect(screen.getByTestId("button-upgrade-device-kem").textContent).toMatch(/Add encryption to this key/i);

    // 2. Confirm Remember on This Device
    fireEvent.click(screen.getByRole("button", { name: /Remember on this device/i }));
    fireEvent.click(screen.getByTestId("button-confirm-device-action"));
    await waitFor(() => {
      expect(screen.getByText("Kept on this device (browser storage, not password-protected)")).toBeTruthy();
    });

    const storedBeforeSeal = JSON.parse(window.localStorage.getItem("nexusos_device_identity_v1") ?? "null");
    expect(storedBeforeSeal?.address).toBe(legacy.address);
    expect(storedBeforeSeal?.kemPublicKey).toBeUndefined();
    expect(storedBeforeSeal?.kemSecretKey).toBeUndefined();

    // 3. Seal private vault note (auto-attaches ML-KEM-768 and updates localStorage)
    const secretNote = "Legacy v1 note sealed before reload";
    fireEvent.change(screen.getByTestId("input-private-vault-plaintext"), { target: { value: secretNote } });
    fireEvent.click(screen.getByTestId("button-seal-private-vault"));

    const envelopeTextarea = screen.getByTestId("input-private-vault-envelope") as HTMLTextAreaElement;
    await waitFor(() => {
      expect(envelopeTextarea.value).toContain(SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT);
    });
    const sealedEnvelopeJson = envelopeTextarea.value;
    expect(sealedEnvelopeJson).not.toContain(secretNote);

    const upgradedKemFp = getSiblingValue("ML-KEM-768 Encryption Key ID");
    expect(upgradedKemFp).toMatch(/^[a-f0-9]{16}…[a-f0-9]{8}$/);
    expect(screen.queryByTestId("button-upgrade-device-kem")).toBeNull();

    const storedAfterSeal = JSON.parse(window.localStorage.getItem("nexusos_device_identity_v1") ?? "null");
    expect(storedAfterSeal?.address).toBe(legacy.address);
    expect(storedAfterSeal?.signerKeyId).toBe(legacy.signerKeyId);
    expect(typeof storedAfterSeal?.kemKeyId).toBe("string");
    expect(typeof storedAfterSeal?.kemPublicKey).toBe("string");
    expect(typeof storedAfterSeal?.kemSecretKey).toBe("string");

    // 4. Simulate reload via unmount + fresh mount from localStorage
    firstRender.unmount();
    render(
      <>
        <WlsDeviceSignerPanel />
        <Toaster />
      </>,
    );

    await waitFor(() => {
      expect(screen.getByText(legacy.address)).toBeTruthy();
    });
    expect(screen.getByText("Kept on this device (browser storage, not password-protected)")).toBeTruthy();
    expect(getSiblingValue("ML-DSA-65 Signing Key ID")).toBe(signingFp);
    expect(getSiblingValue("ML-KEM-768 Encryption Key ID")).toBe(upgradedKemFp);

    // 5. Open previously sealed vault envelope with persisted upgraded key
    fireEvent.change(screen.getByTestId("input-private-vault-envelope"), { target: { value: sealedEnvelopeJson } });
    fireEvent.click(screen.getByTestId("button-open-private-vault"));

    await waitFor(() => {
      const openedHeading = screen.getByText(/Decrypted & Verified Offline \(/);
      expect(openedHeading.nextElementSibling?.textContent?.trim()).toBe(secretNote);
    });
    expect(screen.queryByText(/Vault envelope error:/i)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("upgrades a remembered legacy v1 key on backup export, persists ML-KEM-768 in localStorage, and keeps the downloaded v2 backup in sync after remount", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const downloadedFiles: Array<{ filename: string; blob: Blob }> = [];
    const blobsByUrl = new Map<string, Blob>();
    let urlCounter = 0;

    vi.spyOn(URL, "createObjectURL").mockImplementation((blob: Blob | MediaSource) => {
      const id = `blob:test-backup-upgrade-${++urlCounter}`;
      blobsByUrl.set(id, blob as Blob);
      return id;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      const blob = blobsByUrl.get(this.href);
      if (blob) downloadedFiles.push({ filename: this.download, blob });
    });

    const legacyPass = "legacy-v1-backup-upgrade-pass";
    const { legacy, backup: legacyBackup } = await makeLegacyV1Backup(legacyPass);

    const firstRender = render(
      <>
        <WlsDeviceSignerPanel />
        <Toaster />
      </>,
    );

    // 1. Restore legacy v1 backup
    fireEvent.click(screen.getByRole("button", { name: /Restore from backup file/i }));
    const legacyFile = new File([JSON.stringify(legacyBackup)], "legacy-backup-upgrade.wlskey.json", {
      type: "application/json",
    });
    fireEvent.change(screen.getByTestId("input-restore-key-file"), { target: { files: [legacyFile] } });

    await waitFor(() => {
      const restoreBox = screen.getByPlaceholderText(/WLS_DEVICE_KEY_BACKUP\/2/i) as HTMLTextAreaElement;
      expect(restoreBox.value).toContain(SELF_CUSTODIAL_KEY_BACKUP_SCHEMA);
    });
    fireEvent.change(screen.getByPlaceholderText("Backup password"), { target: { value: legacyPass } });
    fireEvent.click(screen.getByRole("button", { name: /Unlock & restore/i }));

    await waitFor(() => {
      expect(screen.getByText(legacy.address)).toBeTruthy();
    });
    const signingFp = getSiblingValue("ML-DSA-65 Signing Key ID");
    expect(signingFp).toMatch(/^[a-f0-9]{16}…[a-f0-9]{8}$/);
    expect(screen.getByTestId("button-upgrade-device-kem").textContent).toMatch(/Add encryption to this key/i);

    // 2. Confirm Remember on This Device
    fireEvent.click(screen.getByRole("button", { name: /Remember on this device/i }));
    fireEvent.click(screen.getByTestId("button-confirm-device-action"));
    await waitFor(() => {
      expect(screen.getByText("Kept on this device (browser storage, not password-protected)")).toBeTruthy();
    });

    const storedBeforeBackup = JSON.parse(window.localStorage.getItem("nexusos_device_identity_v1") ?? "null");
    expect(storedBeforeBackup?.address).toBe(legacy.address);
    expect(storedBeforeBackup?.kemPublicKey).toBeUndefined();
    expect(storedBeforeBackup?.kemSecretKey).toBeUndefined();

    // 3. Download encrypted v2 backup (auto-attaches ML-KEM-768 and updates localStorage)
    const v2Pass = "upgraded-v2-backup-passphrase";
    fireEvent.change(screen.getByTestId("input-backup-passphrase"), { target: { value: v2Pass } });
    fireEvent.change(screen.getByTestId("input-backup-passphrase-confirm"), { target: { value: v2Pass } });
    fireEvent.click(screen.getByTestId("button-download-encrypted-backup"));

    await waitFor(() => expect(downloadedFiles.length).toBe(1));
    const v2BackupText = await downloadedFiles[0].blob.text();
    const v2Backup = JSON.parse(v2BackupText);
    expect(v2Backup.schema).toBe(SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA);
    expect(v2Backup.envelopeFormat).toBe(SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT);
    expect(v2Backup.address).toBe(legacy.address);
    expect(v2Backup.signerKeyId).toBe(legacy.signerKeyId);
    expect(typeof v2Backup.kemKeyId).toBe("string");

    const upgradedKemFp = getSiblingValue("ML-KEM-768 Encryption Key ID");
    expect(upgradedKemFp).toMatch(/^[a-f0-9]{16}…[a-f0-9]{8}$/);
    expect(screen.queryByTestId("button-upgrade-device-kem")).toBeNull();

    const storedAfterBackup = JSON.parse(window.localStorage.getItem("nexusos_device_identity_v1") ?? "null");
    expect(storedAfterBackup?.address).toBe(legacy.address);
    expect(storedAfterBackup?.signerKeyId).toBe(legacy.signerKeyId);
    expect(storedAfterBackup?.kemKeyId).toBe(v2Backup.kemKeyId);
    expect(typeof storedAfterBackup?.kemPublicKey).toBe("string");
    expect(typeof storedAfterBackup?.kemSecretKey).toBe("string");

    const decryptedV2 = await decryptDeviceKeyBackup(v2Backup, v2Pass);
    expect(decryptedV2.address).toBe(storedAfterBackup.address);
    expect(decryptedV2.signerKeyId).toBe(storedAfterBackup.signerKeyId);
    expect(decryptedV2.publicKey).toBe(storedAfterBackup.publicKey);
    expect(decryptedV2.secretKey).toBe(storedAfterBackup.secretKey);
    expect(decryptedV2.kemKeyId).toBe(storedAfterBackup.kemKeyId);
    expect(decryptedV2.kemPublicKey).toBe(storedAfterBackup.kemPublicKey);
    expect(decryptedV2.kemSecretKey).toBe(storedAfterBackup.kemSecretKey);

    // 4. Simulate reload via unmount + fresh mount from localStorage
    firstRender.unmount();
    render(
      <>
        <WlsDeviceSignerPanel />
        <Toaster />
      </>,
    );

    await waitFor(() => {
      expect(screen.getByText(legacy.address)).toBeTruthy();
    });
    expect(screen.getByText("Kept on this device (browser storage, not password-protected)")).toBeTruthy();
    expect(getSiblingValue("ML-DSA-65 Signing Key ID")).toBe(signingFp);
    expect(getSiblingValue("ML-KEM-768 Encryption Key ID")).toBe(upgradedKemFp);
    expect(screen.queryByTestId("button-upgrade-device-kem")).toBeNull();

    // 5. Seal and open a private vault note with the reloaded persisted key
    const secretNote = "Backup-upgraded legacy v1 vault note sealed after reload";
    fireEvent.change(screen.getByTestId("input-private-vault-plaintext"), { target: { value: secretNote } });
    fireEvent.click(screen.getByTestId("button-seal-private-vault"));

    const envelopeTextarea = screen.getByTestId("input-private-vault-envelope") as HTMLTextAreaElement;
    await waitFor(() => {
      expect(envelopeTextarea.value).toContain(SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT);
    });
    const sealedEnvelopeJson = envelopeTextarea.value;
    expect(sealedEnvelopeJson).not.toContain(secretNote);

    fireEvent.click(screen.getByTestId("button-open-private-vault"));
    await waitFor(() => {
      const openedHeading = screen.getByText(/Decrypted & Verified Offline \(/);
      expect(openedHeading.nextElementSibling?.textContent?.trim()).toBe(secretNote);
    });
    expect(screen.queryByText(/Vault envelope error:/i)).toBeNull();

    // 6. Forget persisted key, restore the downloaded v2 backup, and open the same vault note
    fireEvent.click(screen.getByRole("button", { name: /^Remove key$/i }));
    fireEvent.click(screen.getByTestId("button-confirm-device-action"));
    expect(screen.queryByText("Device Wallet Address")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Restore from backup file/i }));
    const v2File = new File([v2BackupText], downloadedFiles[0].filename, { type: "application/json" });
    fireEvent.change(screen.getByTestId("input-restore-key-file"), { target: { files: [v2File] } });
    await waitFor(() => {
      const restoreBox = screen.getByPlaceholderText(/WLS_DEVICE_KEY_BACKUP\/2/i) as HTMLTextAreaElement;
      expect(restoreBox.value).toContain(SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA);
    });
    fireEvent.change(screen.getByPlaceholderText("Backup password"), { target: { value: v2Pass } });
    fireEvent.click(screen.getByRole("button", { name: /Unlock & restore/i }));

    await waitFor(() => {
      expect(screen.getByText(legacy.address)).toBeTruthy();
    });
    expect(getSiblingValue("ML-DSA-65 Signing Key ID")).toBe(signingFp);
    expect(getSiblingValue("ML-KEM-768 Encryption Key ID")).toBe(upgradedKemFp);

    fireEvent.change(screen.getByTestId("input-private-vault-envelope"), { target: { value: sealedEnvelopeJson } });
    fireEvent.click(screen.getByTestId("button-open-private-vault"));
    await waitFor(() => {
      const openedHeading = screen.getByText(/Decrypted & Verified Offline \(/);
      expect(openedHeading.nextElementSibling?.textContent?.trim()).toBe(secretNote);
    });
    expect(screen.queryByText(/Vault envelope error:/i)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("fails safely on wrong passphrases (v2 & v1), tampered v2 Psi coordinates, malformed JSON, and >1 MiB files without overwriting the active key", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const downloadedFiles: Array<{ filename: string; blob: Blob }> = [];
    const blobsByUrl = new Map<string, Blob>();
    let urlCounter = 0;

    vi.spyOn(URL, "createObjectURL").mockImplementation((blob: Blob | MediaSource) => {
      const id = `blob:test-neg-${++urlCounter}`;
      blobsByUrl.set(id, blob as Blob);
      return id;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      const blob = blobsByUrl.get(this.href);
      if (blob) downloadedFiles.push({ filename: this.download, blob });
    });

    render(
      <>
        <WlsDeviceSignerPanel />
        <Toaster />
      </>,
    );

    // Generate active paired key and export a valid v2 backup
    fireEvent.click(screen.getByRole("button", { name: /Create my encryption key/i }));
    await waitFor(() => {
      expect(screen.getByText("Device Wallet Address")).toBeTruthy();
    });

    const activeAddress = getSiblingValue("Device Wallet Address");
    const activeSigningFp = getSiblingValue("ML-DSA-65 Signing Key ID");
    const activeKemFp = getSiblingValue("ML-KEM-768 Encryption Key ID");

    fireEvent.change(screen.getByTestId("input-psi-wdm"), { target: { value: "108" } });
    fireEvent.change(screen.getByTestId("input-psi-oam"), { target: { value: "17" } });
    fireEvent.change(screen.getByTestId("select-psi-pol"), { target: { value: "V" } });
    fireEvent.change(screen.getByTestId("select-psi-dir"), { target: { value: "-k" } });

    const v2Pass = "strong-v2-negative-test-pass";
    fireEvent.change(screen.getByTestId("input-backup-passphrase"), { target: { value: v2Pass } });
    fireEvent.change(screen.getByTestId("input-backup-passphrase-confirm"), { target: { value: v2Pass } });
    fireEvent.click(screen.getByTestId("button-download-encrypted-backup"));
    await waitFor(() => expect(downloadedFiles.length).toBe(1));

    const v2Text = await downloadedFiles[0].blob.text();
    const v2Parsed = JSON.parse(v2Text);

    const expectActiveKeyPreserved = () => {
      expect(getSiblingValue("Device Wallet Address")).toBe(activeAddress);
      expect(getSiblingValue("ML-DSA-65 Signing Key ID")).toBe(activeSigningFp);
      expect(getSiblingValue("ML-KEM-768 Encryption Key ID")).toBe(activeKemFp);
      expect(getSiblingValue("Ψ Coordinate Binding (WLS_PQ_ENVELOPE/1)")).toBe("Ψ(108,17,V,-k)");
    };

    fireEvent.click(screen.getByRole("button", { name: /Restore from backup file/i }));
    const fileInput = screen.getByTestId("input-restore-key-file");
    const restoreTextarea = screen.getByPlaceholderText(/WLS_DEVICE_KEY_BACKUP\/2/i) as HTMLTextAreaElement;
    const passInput = screen.getByPlaceholderText("Backup password");
    const restoreBtn = screen.getByRole("button", { name: /Unlock & restore/i });

    // 1. Oversized file (> 1 MiB) is rejected before reading/parsing
    const oversizedFile = new File(["x".repeat(1024 * 1024 + 1)], "huge.wlskey.json", { type: "application/json" });
    const textSpy = vi.spyOn(oversizedFile, "text");
    fireEvent.change(fileInput, { target: { files: [oversizedFile] } });

    await waitFor(() => {
      expect(screen.getByText("This file is too large to be a key backup")).toBeTruthy();
      expect(screen.getByText(/under 1 MiB/i)).toBeTruthy();
    });
    expect(textSpy).not.toHaveBeenCalled();
    expect(restoreTextarea.value).toBe("");
    expectActiveKeyPreserved();

    // 2. Malformed JSON fails cleanly
    const malformedFile = new File(["{not valid json"], "broken.wlskey.json", { type: "application/json" });
    fireEvent.change(fileInput, { target: { files: [malformedFile] } });
    await waitFor(() => expect(restoreTextarea.value).toBe("{not valid json"));
    fireEvent.change(passInput, { target: { value: "any-passphrase" } });
    fireEvent.click(restoreBtn);

    await waitFor(() => {
      const toastTitle = screen.getByText("Could not restore your key");
      expect(toastTitle.nextElementSibling?.textContent ?? "").toMatch(/JSON|Unexpected|Expected|Parse/i);
    });
    expectActiveKeyPreserved();

    // 3. v2 backup with wrong passphrase fails cleanly and preserves active key
    const v2File = new File([v2Text], downloadedFiles[0].filename, { type: "application/json" });
    fireEvent.change(fileInput, { target: { files: [v2File] } });
    await waitFor(() => expect(restoreTextarea.value).toContain(SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA));
    fireEvent.change(passInput, { target: { value: "wrong-v2-passphrase" } });
    fireEvent.click(restoreBtn);

    await waitFor(() => {
      expect(screen.getByText("Could not restore your key")).toBeTruthy();
      expect(
        screen.getByText(/Wrong passphrase, tampered Ψ coordinate, or corrupted key backup file/i),
      ).toBeTruthy();
    });
    expectActiveKeyPreserved();

    // 4. v2 backup with tampered Psi coordinate fails even with the correct passphrase
    const tamperedV2 = {
      ...v2Parsed,
      coordinate: { ...v2Parsed.coordinate, wdm: 109 },
      vLane: { ...v2Parsed.vLane, coord: { ...v2Parsed.vLane.coord, wdm: 109 } },
      hLane: { ...v2Parsed.hLane, coord: { ...v2Parsed.hLane.coord, wdm: 109 } },
    };
    const tamperedV2File = new File([JSON.stringify(tamperedV2)], "tampered-v2.wlskey.json", { type: "application/json" });
    fireEvent.change(fileInput, { target: { files: [tamperedV2File] } });
    await waitFor(() => expect(restoreTextarea.value).toContain('"wdm":109'));
    fireEvent.change(passInput, { target: { value: v2Pass } });
    fireEvent.click(restoreBtn);

    await waitFor(() => {
      expect(screen.getByText("Could not restore your key")).toBeTruthy();
      expect(
        screen.getByText(/Wrong passphrase, tampered Ψ coordinate, or corrupted key backup file/i),
      ).toBeTruthy();
    });
    expectActiveKeyPreserved();

    // 5. Legacy v1 backup with wrong passphrase fails cleanly and preserves active key
    const legacyPass = "legacy-v1-correct-pass";
    const { legacy, backup: legacyBackup } = await makeLegacyV1Backup(legacyPass);
    const legacyFile = new File([JSON.stringify(legacyBackup)], "legacy-v1.wlskey.json", { type: "application/json" });
    fireEvent.change(fileInput, { target: { files: [legacyFile] } });
    await waitFor(() => expect(restoreTextarea.value).toContain(SELF_CUSTODIAL_KEY_BACKUP_SCHEMA));
    fireEvent.change(passInput, { target: { value: "wrong-v1-passphrase" } });
    fireEvent.click(restoreBtn);

    await waitFor(() => {
      expect(screen.getByText("Could not restore your key")).toBeTruthy();
      expect(screen.getByText(/Wrong passphrase or corrupted key backup file/i)).toBeTruthy();
    });
    expectActiveKeyPreserved();

    // Recovery: entering the correct legacy v1 passphrase succeeds cleanly
    fireEvent.change(passInput, { target: { value: legacyPass } });
    fireEvent.click(restoreBtn);
    await waitFor(() => {
      expect(screen.getByText(legacy.address)).toBeTruthy();
    });
    expect(screen.getByText("Your older key is restored")).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("clears the saved badge and warns with a destructive toast if localStorage.setItem throws during legacy v1 vault seal upgrade", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const downloadedFiles: Array<{ filename: string; blob: Blob }> = [];
    const blobsByUrl = new Map<string, Blob>();
    let urlCounter = 0;

    vi.spyOn(URL, "createObjectURL").mockImplementation((blob: Blob | MediaSource) => {
      const id = `blob:test-quota-seal-${++urlCounter}`;
      blobsByUrl.set(id, blob as Blob);
      return id;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      const blob = blobsByUrl.get(this.href);
      if (blob) downloadedFiles.push({ filename: this.download, blob });
    });

    const legacyPass = "legacy-v1-quota-seal-passphrase";
    const { legacy, backup: legacyBackup } = await makeLegacyV1Backup(legacyPass);

    render(
      <>
        <WlsDeviceSignerPanel />
        <Toaster />
      </>,
    );

    // 1. Restore legacy v1 backup and remember it on this device
    fireEvent.click(screen.getByRole("button", { name: /Restore from backup file/i }));
    const legacyFile = new File([JSON.stringify(legacyBackup)], "legacy-quota.wlskey.json", {
      type: "application/json",
    });
    fireEvent.change(screen.getByTestId("input-restore-key-file"), { target: { files: [legacyFile] } });

    await waitFor(() => {
      const restoreBox = screen.getByPlaceholderText(/WLS_DEVICE_KEY_BACKUP\/2/i) as HTMLTextAreaElement;
      expect(restoreBox.value).toContain(SELF_CUSTODIAL_KEY_BACKUP_SCHEMA);
    });
    fireEvent.change(screen.getByPlaceholderText("Backup password"), { target: { value: legacyPass } });
    fireEvent.click(screen.getByRole("button", { name: /Unlock & restore/i }));

    await waitFor(() => {
      expect(screen.getByText(legacy.address)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Remember on this device/i }));
    fireEvent.click(screen.getByTestId("button-confirm-device-action"));
    await waitFor(() => {
      expect(screen.getByText("Kept on this device (browser storage, not password-protected)")).toBeTruthy();
    });

    // 2. Simulate browser storage throwing (e.g. quota exceeded) during the legacy v1 -> ML-KEM-768 upgrade
    const setItemSpy = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });

    try {
      const secretNote = "Note sealed when browser storage write fails";
      fireEvent.change(screen.getByTestId("input-private-vault-plaintext"), { target: { value: secretNote } });
      fireEvent.click(screen.getByTestId("button-seal-private-vault"));

      const envelopeTextarea = screen.getByTestId("input-private-vault-envelope") as HTMLTextAreaElement;
      await waitFor(() => {
        expect(envelopeTextarea.value).toContain(SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT);
      });
      const sealedEnvelopeJson = envelopeTextarea.value;
      expect(setItemSpy).toHaveBeenCalled();

      // Saved-to-device badge is removed and Remember on This Device reappears
      expect(screen.queryByText("Kept on this device (browser storage, not password-protected)")).toBeNull();
      expect(screen.getByRole("button", { name: /Remember on this device/i })).toBeTruthy();

      // Destructive warning toast is shown and not overwritten by a success toast
      const warningTitle = screen.getByText("Your updated key is not saved yet");
      expect(warningTitle).toBeTruthy();
      expect(warningTitle.nextElementSibling?.textContent ?? "").toMatch(
        /This browser.s storage could not be updated\. Press Remember on this device, or download a new backup file \(\.wlskey\.json\), so you do not lose access\./i,
      );
      expect(warningTitle.closest(".destructive")).toBeTruthy();

      // Upgraded ML-KEM-768 key remains active and usable in memory
      const upgradedKemFp = getSiblingValue("ML-KEM-768 Encryption Key ID");
      expect(upgradedKemFp).toMatch(/^[a-f0-9]{16}…[a-f0-9]{8}$/);
      expect(screen.queryByTestId("button-upgrade-device-kem")).toBeNull();

      // Recovery: user can still download an encrypted v2 backup while browser storage is failing
      const recoveryPass = "recovery-v2-after-seal-quota-fail";
      fireEvent.change(screen.getByTestId("input-backup-passphrase"), { target: { value: recoveryPass } });
      fireEvent.change(screen.getByTestId("input-backup-passphrase-confirm"), { target: { value: recoveryPass } });
      fireEvent.click(screen.getByTestId("button-download-encrypted-backup"));

      await waitFor(() => expect(downloadedFiles.length).toBe(1));
      const v2Text = await downloadedFiles[0].blob.text();
      const v2Backup = JSON.parse(v2Text);
      expect(v2Backup.schema).toBe(SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA);
      const decryptedV2 = await decryptDeviceKeyBackup(v2Backup, recoveryPass);
      expect(decryptedV2.address).toBe(legacy.address);
      expect(decryptedV2.signerKeyId).toBe(legacy.signerKeyId);
      expect(`${decryptedV2.kemKeyId!.slice(0, 16)}…${decryptedV2.kemKeyId!.slice(-8)}`).toBe(upgradedKemFp);

      // Forgetting and restoring from the v2 backup opens the envelope sealed during the storage failure
      fireEvent.click(screen.getByRole("button", { name: /^Remove key$/i }));
      fireEvent.click(screen.getByTestId("button-confirm-device-action"));
      expect(screen.queryByText("Device Wallet Address")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: /Restore from backup file/i }));
      const v2File = new File([v2Text], downloadedFiles[0].filename, { type: "application/json" });
      fireEvent.change(screen.getByTestId("input-restore-key-file"), { target: { files: [v2File] } });
      await waitFor(() => {
        const restoreBox = screen.getByPlaceholderText(/WLS_DEVICE_KEY_BACKUP\/2/i) as HTMLTextAreaElement;
        expect(restoreBox.value).toContain(SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA);
      });
      fireEvent.change(screen.getByPlaceholderText("Backup password"), { target: { value: recoveryPass } });
      fireEvent.click(screen.getByRole("button", { name: /Unlock & restore/i }));

      await waitFor(() => {
        expect(screen.getByText(legacy.address)).toBeTruthy();
      });
      expect(getSiblingValue("ML-KEM-768 Encryption Key ID")).toBe(upgradedKemFp);

      fireEvent.change(screen.getByTestId("input-private-vault-envelope"), { target: { value: sealedEnvelopeJson } });
      fireEvent.click(screen.getByTestId("button-open-private-vault"));
      await waitFor(() => {
        const openedHeading = screen.getByText(/Decrypted & Verified Offline \(/);
        expect(openedHeading.nextElementSibling?.textContent?.trim()).toBe(secretNote);
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      setItemSpy.mockRestore();
    }
  });

  it("clears the saved badge and warns with a destructive toast if localStorage.setItem throws during legacy v1 backup export upgrade", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const downloadedFiles: Array<{ filename: string; blob: Blob }> = [];
    const blobsByUrl = new Map<string, Blob>();
    let urlCounter = 0;

    vi.spyOn(URL, "createObjectURL").mockImplementation((blob: Blob | MediaSource) => {
      const id = `blob:test-quota-backup-${++urlCounter}`;
      blobsByUrl.set(id, blob as Blob);
      return id;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      const blob = blobsByUrl.get(this.href);
      if (blob) downloadedFiles.push({ filename: this.download, blob });
    });

    const legacyPass = "legacy-v1-quota-backup-passphrase";
    const { legacy, backup: legacyBackup } = await makeLegacyV1Backup(legacyPass);

    render(
      <>
        <WlsDeviceSignerPanel />
        <Toaster />
      </>,
    );

    // 1. Restore legacy v1 backup and remember it on this device
    fireEvent.click(screen.getByRole("button", { name: /Restore from backup file/i }));
    const legacyFile = new File([JSON.stringify(legacyBackup)], "legacy-quota-backup.wlskey.json", {
      type: "application/json",
    });
    fireEvent.change(screen.getByTestId("input-restore-key-file"), { target: { files: [legacyFile] } });

    await waitFor(() => {
      const restoreBox = screen.getByPlaceholderText(/WLS_DEVICE_KEY_BACKUP\/2/i) as HTMLTextAreaElement;
      expect(restoreBox.value).toContain(SELF_CUSTODIAL_KEY_BACKUP_SCHEMA);
    });
    fireEvent.change(screen.getByPlaceholderText("Backup password"), { target: { value: legacyPass } });
    fireEvent.click(screen.getByRole("button", { name: /Unlock & restore/i }));

    await waitFor(() => {
      expect(screen.getByText(legacy.address)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Remember on this device/i }));
    fireEvent.click(screen.getByTestId("button-confirm-device-action"));
    await waitFor(() => {
      expect(screen.getByText("Kept on this device (browser storage, not password-protected)")).toBeTruthy();
    });

    // 2. Simulate browser storage throwing during backup export's legacy v1 -> ML-KEM-768 upgrade
    const setItemSpy = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });

    try {
      const exportPass = "strong-export-passphrase";
      fireEvent.change(screen.getByTestId("input-backup-passphrase"), { target: { value: exportPass } });
      fireEvent.change(screen.getByTestId("input-backup-passphrase-confirm"), { target: { value: exportPass } });
      fireEvent.click(screen.getByTestId("button-download-encrypted-backup"));

      await waitFor(() => expect(downloadedFiles.length).toBe(1));
      expect(setItemSpy).toHaveBeenCalled();

      // Saved-to-device badge is removed and Remember on This Device reappears
      expect(screen.queryByText("Kept on this device (browser storage, not password-protected)")).toBeNull();
      expect(screen.getByRole("button", { name: /Remember on this device/i })).toBeTruthy();

      // Destructive warning toast is shown and not overwritten by the download success toast
      const warningTitle = screen.getByText("Your updated key is not saved yet");
      expect(warningTitle).toBeTruthy();
      expect(warningTitle.nextElementSibling?.textContent ?? "").toMatch(
        /This browser.s storage could not be updated\. Press Remember on this device, or download a new backup file \(\.wlskey\.json\), so you do not lose access\./i,
      );
      expect(warningTitle.closest(".destructive")).toBeTruthy();

      // Upgraded ML-KEM-768 key remains active in memory and matches the downloaded v2 backup
      const upgradedKemFp = getSiblingValue("ML-KEM-768 Encryption Key ID");
      expect(upgradedKemFp).toMatch(/^[a-f0-9]{16}…[a-f0-9]{8}$/);
      expect(screen.queryByTestId("button-upgrade-device-kem")).toBeNull();

      const v2Backup = JSON.parse(await downloadedFiles[0].blob.text());
      expect(v2Backup.schema).toBe(SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA);
      const decryptedV2 = await decryptDeviceKeyBackup(v2Backup, exportPass);
      expect(decryptedV2.address).toBe(legacy.address);
      expect(decryptedV2.signerKeyId).toBe(legacy.signerKeyId);
      expect(`${decryptedV2.kemKeyId!.slice(0, 16)}…${decryptedV2.kemKeyId!.slice(-8)}`).toBe(upgradedKemFp);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      setItemSpy.mockRestore();
    }
  });

  it("upgrades a remembered legacy v1 key via Pair ML-KEM-768 Key, persists ML-KEM-768 in localStorage, and seals/opens vault notes after remount", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const legacyPass = "legacy-v1-pair-button-pass";
    const { legacy, backup: legacyBackup } = await makeLegacyV1Backup(legacyPass);

    const firstRender = render(
      <>
        <WlsDeviceSignerPanel />
        <Toaster />
      </>,
    );

    // 1. Restore legacy v1 backup
    fireEvent.click(screen.getByRole("button", { name: /Restore from backup file/i }));
    const legacyFile = new File([JSON.stringify(legacyBackup)], "legacy-pair-btn.wlskey.json", {
      type: "application/json",
    });
    fireEvent.change(screen.getByTestId("input-restore-key-file"), { target: { files: [legacyFile] } });

    await waitFor(() => {
      const restoreBox = screen.getByPlaceholderText(/WLS_DEVICE_KEY_BACKUP\/2/i) as HTMLTextAreaElement;
      expect(restoreBox.value).toContain(SELF_CUSTODIAL_KEY_BACKUP_SCHEMA);
    });
    fireEvent.change(screen.getByPlaceholderText("Backup password"), { target: { value: legacyPass } });
    fireEvent.click(screen.getByRole("button", { name: /Unlock & restore/i }));

    await waitFor(() => {
      expect(screen.getByText(legacy.address)).toBeTruthy();
    });
    const signingFp = getSiblingValue("ML-DSA-65 Signing Key ID");
    expect(signingFp).toMatch(/^[a-f0-9]{16}…[a-f0-9]{8}$/);
    expect(screen.getByTestId("button-upgrade-device-kem").textContent).toMatch(/Add encryption to this key/i);

    // 2. Confirm Remember on This Device
    fireEvent.click(screen.getByRole("button", { name: /Remember on this device/i }));
    fireEvent.click(screen.getByTestId("button-confirm-device-action"));
    await waitFor(() => {
      expect(screen.getByText("Kept on this device (browser storage, not password-protected)")).toBeTruthy();
    });

    const storedBeforePair = JSON.parse(window.localStorage.getItem("nexusos_device_identity_v1") ?? "null");
    expect(storedBeforePair?.address).toBe(legacy.address);
    expect(storedBeforePair?.kemPublicKey).toBeUndefined();
    expect(storedBeforePair?.kemSecretKey).toBeUndefined();

    // 3. Click Pair ML-KEM-768 Key button
    fireEvent.click(screen.getByTestId("button-upgrade-device-kem"));

    await waitFor(() => {
      expect(screen.queryByTestId("button-upgrade-device-kem")).toBeNull();
      expect(screen.getByText("ML-KEM-768 Encryption Key ID")).toBeTruthy();
    });

    const upgradedKemFp = getSiblingValue("ML-KEM-768 Encryption Key ID");
    expect(upgradedKemFp).toMatch(/^[a-f0-9]{16}…[a-f0-9]{8}$/);
    expect(screen.getByText("Encryption added to your existing key")).toBeTruthy();

    const storedAfterPair = JSON.parse(window.localStorage.getItem("nexusos_device_identity_v1") ?? "null");
    expect(storedAfterPair?.address).toBe(legacy.address);
    expect(storedAfterPair?.signerKeyId).toBe(legacy.signerKeyId);
    expect(typeof storedAfterPair?.kemKeyId).toBe("string");
    expect(storedAfterPair?.kemKeyId.length).toBeGreaterThan(0);
    expect(typeof storedAfterPair?.kemPublicKey).toBe("string");
    expect(storedAfterPair?.kemPublicKey.length).toBeGreaterThan(0);
    expect(typeof storedAfterPair?.kemSecretKey).toBe("string");
    expect(storedAfterPair?.kemSecretKey.length).toBeGreaterThan(0);
    expect(typeof storedAfterPair?.bundleSignature).toBe("string");
    expect(storedAfterPair?.bundleSignature.length).toBeGreaterThan(0);

    // 4. Simulate reload via unmount + fresh mount from localStorage
    firstRender.unmount();
    render(
      <>
        <WlsDeviceSignerPanel />
        <Toaster />
      </>,
    );

    await waitFor(() => {
      expect(screen.getByText(legacy.address)).toBeTruthy();
    });
    expect(screen.getByText("Kept on this device (browser storage, not password-protected)")).toBeTruthy();
    expect(getSiblingValue("ML-DSA-65 Signing Key ID")).toBe(signingFp);
    expect(getSiblingValue("ML-KEM-768 Encryption Key ID")).toBe(upgradedKemFp);
    expect(screen.queryByTestId("button-upgrade-device-kem")).toBeNull();

    // 5. Seal and open a private vault note after remount using the persisted paired key
    const secretNote = "Pair-button upgraded legacy v1 vault note sealed after reload";
    fireEvent.change(screen.getByTestId("input-private-vault-plaintext"), { target: { value: secretNote } });
    fireEvent.click(screen.getByTestId("button-seal-private-vault"));

    const envelopeTextarea = screen.getByTestId("input-private-vault-envelope") as HTMLTextAreaElement;
    await waitFor(() => {
      expect(envelopeTextarea.value).toContain(SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT);
    });
    expect(envelopeTextarea.value).not.toContain(secretNote);

    fireEvent.click(screen.getByTestId("button-open-private-vault"));
    await waitFor(() => {
      const openedHeading = screen.getByText(/Decrypted & Verified Offline \(/);
      expect(openedHeading.nextElementSibling?.textContent?.trim()).toBe(secretNote);
    });
    expect(screen.queryByText(/Vault envelope error:/i)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("clears the saved badge and warns with a destructive toast if localStorage.setItem throws during manual ML-KEM-768 key pairing", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const legacyPass = "legacy-v1-quota-manual-kem-passphrase";
    const { legacy, backup: legacyBackup } = await makeLegacyV1Backup(legacyPass);

    render(
      <>
        <WlsDeviceSignerPanel />
        <Toaster />
      </>,
    );

    // 1. Restore legacy v1 backup and remember it on this device
    fireEvent.click(screen.getByRole("button", { name: /Restore from backup file/i }));
    const legacyFile = new File([JSON.stringify(legacyBackup)], "legacy-quota-manual.wlskey.json", {
      type: "application/json",
    });
    fireEvent.change(screen.getByTestId("input-restore-key-file"), { target: { files: [legacyFile] } });

    await waitFor(() => {
      const restoreBox = screen.getByPlaceholderText(/WLS_DEVICE_KEY_BACKUP\/2/i) as HTMLTextAreaElement;
      expect(restoreBox.value).toContain(SELF_CUSTODIAL_KEY_BACKUP_SCHEMA);
    });
    fireEvent.change(screen.getByPlaceholderText("Backup password"), { target: { value: legacyPass } });
    fireEvent.click(screen.getByRole("button", { name: /Unlock & restore/i }));

    await waitFor(() => {
      expect(screen.getByText(legacy.address)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Remember on this device/i }));
    fireEvent.click(screen.getByTestId("button-confirm-device-action"));
    await waitFor(() => {
      expect(screen.getByText("Kept on this device (browser storage, not password-protected)")).toBeTruthy();
    });
    expect(screen.getByTestId("button-upgrade-device-kem").textContent).toMatch(/Add encryption to this key/i);

    // 2. Simulate browser storage throwing during manual Pair ML-KEM-768 Key click
    const setItemSpy = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });

    try {
      fireEvent.click(screen.getByTestId("button-upgrade-device-kem"));

      await waitFor(() => {
        expect(screen.queryByTestId("button-upgrade-device-kem")).toBeNull();
      });
      expect(setItemSpy).toHaveBeenCalled();

      // Upgraded ML-KEM-768 key remains active in memory for the existing address
      expect(screen.getByText(legacy.address)).toBeTruthy();
      expect(getSiblingValue("ML-KEM-768 Encryption Key ID")).toMatch(/^[a-f0-9]{16}…[a-f0-9]{8}$/);

      // Saved-to-device badge is removed and Remember on This Device reappears
      expect(screen.queryByText("Kept on this device (browser storage, not password-protected)")).toBeNull();
      expect(screen.getByRole("button", { name: /Remember on this device/i })).toBeTruthy();

      // Destructive warning toast is shown and not overwritten by the pairing success toast
      const warningTitle = screen.getByText("Your updated key is not saved yet");
      expect(warningTitle).toBeTruthy();
      expect(warningTitle.nextElementSibling?.textContent ?? "").toMatch(
        /This browser.s storage could not be updated\. Press Remember on this device, or download a new backup file \(\.wlskey\.json\), so you do not lose access\./i,
      );
      expect(warningTitle.closest(".destructive")).toBeTruthy();
      expect(screen.queryByText("Encryption added to your existing key")).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      setItemSpy.mockRestore();
    }
  });

  it("stays usable without crashing when window.localStorage getter throws SecurityError across keygen, legacy restore, ML-KEM-768 upgrade, vault sealing, and v2 backup download", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const downloadedFiles: Array<{ filename: string; blob: Blob }> = [];
    const blobsByUrl = new Map<string, Blob>();
    let urlCounter = 0;

    vi.spyOn(URL, "createObjectURL").mockImplementation((blob: Blob | MediaSource) => {
      const id = `blob:test-blocked-storage-${++urlCounter}`;
      blobsByUrl.set(id, blob as Blob);
      return id;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      const blob = blobsByUrl.get(this.href);
      if (blob) downloadedFiles.push({ filename: this.download, blob });
    });

    const legacyPass = "legacy-v1-blocked-storage-pass";
    const { legacy, backup: legacyBackup } = await makeLegacyV1Backup(legacyPass);

    // Simulate a strict browser privacy mode where every window.localStorage access throws SecurityError
    const localStorageGetterSpy = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("Access is denied for this document.", "SecurityError");
    });

    try {
      render(
        <>
          <WlsDeviceSignerPanel />
          <Toaster />
        </>,
      );

      // 1. Device key generation works in memory without crashing
      fireEvent.click(screen.getByRole("button", { name: /Create my encryption key/i }));
      await waitFor(() => {
        expect(screen.getByText("Device Wallet Address")).toBeTruthy();
      });
      const generatedAddress = getSiblingValue("Device Wallet Address");
      const generatedKemFp = getSiblingValue("ML-KEM-768 Encryption Key ID");
      expect(generatedAddress).toMatch(/^wls1[a-f0-9]{40}$/);
      expect(generatedKemFp).toMatch(/^[a-f0-9]{16}…[a-f0-9]{8}$/);
      expect(screen.queryByText("Kept on this device (browser storage, not password-protected)")).toBeNull();

      // Attempting to Remember on This Device degrades cleanly with a destructive toast
      fireEvent.click(screen.getByRole("button", { name: /Remember on this device/i }));
      fireEvent.click(screen.getByTestId("button-confirm-device-action"));
      await waitFor(() => {
        const errToast = screen.getByText("Could not access browser storage");
        expect(errToast).toBeTruthy();
        expect(errToast.closest(".destructive")).toBeTruthy();
      });
      expect(screen.queryByText("Kept on this device (browser storage, not password-protected)")).toBeNull();

      // 2. Seal & open a private vault note in memory using the generated key
      const generatedNote = "Sealed in memory while browser storage is completely blocked";
      fireEvent.change(screen.getByTestId("input-private-vault-plaintext"), { target: { value: generatedNote } });
      fireEvent.click(screen.getByTestId("button-seal-private-vault"));

      const envelopeTextarea = screen.getByTestId("input-private-vault-envelope") as HTMLTextAreaElement;
      await waitFor(() => {
        expect(envelopeTextarea.value).toContain(SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT);
      });
      expect(envelopeTextarea.value).not.toContain(generatedNote);

      fireEvent.click(screen.getByTestId("button-open-private-vault"));
      await waitFor(() => {
        const openedHeading = screen.getByText(/Decrypted & Verified Offline \(/);
        expect(openedHeading.nextElementSibling?.textContent?.trim()).toBe(generatedNote);
      });

      // 3. Download an encrypted v2 backup of the in-memory generated key
      const genBackupPass = "blocked-storage-gen-v2-pass";
      fireEvent.change(screen.getByTestId("input-backup-passphrase"), { target: { value: genBackupPass } });
      fireEvent.change(screen.getByTestId("input-backup-passphrase-confirm"), { target: { value: genBackupPass } });
      fireEvent.click(screen.getByTestId("button-download-encrypted-backup"));

      await waitFor(() => expect(downloadedFiles.length).toBe(1));
      const genV2Backup = JSON.parse(await downloadedFiles[0].blob.text());
      expect(genV2Backup.schema).toBe(SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA);
      const decryptedGenV2 = await decryptDeviceKeyBackup(genV2Backup, genBackupPass);
      expect(decryptedGenV2.address).toBe(generatedAddress);
      expect(`${decryptedGenV2.kemKeyId!.slice(0, 16)}…${decryptedGenV2.kemKeyId!.slice(-8)}`).toBe(generatedKemFp);

      // 4. Restore a legacy v1 backup while storage is blocked
      fireEvent.click(screen.getByRole("button", { name: /Restore from backup file/i }));
      const legacyFile = new File([JSON.stringify(legacyBackup)], "legacy-blocked-storage.wlskey.json", {
        type: "application/json",
      });
      fireEvent.change(screen.getByTestId("input-restore-key-file"), { target: { files: [legacyFile] } });

      await waitFor(() => {
        const restoreBox = screen.getByPlaceholderText(/WLS_DEVICE_KEY_BACKUP\/2/i) as HTMLTextAreaElement;
        expect(restoreBox.value).toContain(SELF_CUSTODIAL_KEY_BACKUP_SCHEMA);
      });
      fireEvent.change(screen.getByPlaceholderText("Backup password"), { target: { value: legacyPass } });
      fireEvent.click(screen.getByRole("button", { name: /Unlock & restore/i }));

      await waitFor(() => {
        expect(screen.getByText(legacy.address)).toBeTruthy();
      });
      expect(screen.getByTestId("button-upgrade-device-kem").textContent).toMatch(/Add encryption to this key/i);

      // 5. Pair ML-KEM-768 Key upgrade succeeds in memory without crashing
      fireEvent.click(screen.getByTestId("button-upgrade-device-kem"));
      await waitFor(() => {
        expect(screen.queryByTestId("button-upgrade-device-kem")).toBeNull();
        expect(screen.getByText("ML-KEM-768 Encryption Key ID")).toBeTruthy();
      });
      const upgradedKemFp = getSiblingValue("ML-KEM-768 Encryption Key ID");
      expect(upgradedKemFp).toMatch(/^[a-f0-9]{16}…[a-f0-9]{8}$/);

      // 6. Seal & open a vault note in memory with the upgraded legacy key
      const legacyNote = "Upgraded legacy key vault note sealed under blocked storage";
      fireEvent.change(screen.getByTestId("input-private-vault-plaintext"), { target: { value: legacyNote } });
      fireEvent.click(screen.getByTestId("button-seal-private-vault"));

      await waitFor(() => {
        expect(envelopeTextarea.value).toContain(SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT);
      });
      expect(envelopeTextarea.value).not.toContain(legacyNote);

      fireEvent.click(screen.getByTestId("button-open-private-vault"));
      await waitFor(() => {
        const openedHeading = screen.getByText(/Decrypted & Verified Offline \(/);
        expect(openedHeading.nextElementSibling?.textContent?.trim()).toBe(legacyNote);
      });

      // 7. Download an encrypted v2 backup of the upgraded legacy key
      const upgradedBackupPass = "blocked-storage-upgraded-v2-pass";
      fireEvent.change(screen.getByTestId("input-backup-passphrase"), { target: { value: upgradedBackupPass } });
      fireEvent.change(screen.getByTestId("input-backup-passphrase-confirm"), {
        target: { value: upgradedBackupPass },
      });
      fireEvent.click(screen.getByTestId("button-download-encrypted-backup"));

      await waitFor(() => expect(downloadedFiles.length).toBe(2));
      const upgradedV2Backup = JSON.parse(await downloadedFiles[1].blob.text());
      expect(upgradedV2Backup.schema).toBe(SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA);
      const decryptedUpgradedV2 = await decryptDeviceKeyBackup(upgradedV2Backup, upgradedBackupPass);
      expect(decryptedUpgradedV2.address).toBe(legacy.address);
      expect(decryptedUpgradedV2.signerKeyId).toBe(legacy.signerKeyId);
      expect(`${decryptedUpgradedV2.kemKeyId!.slice(0, 16)}…${decryptedUpgradedV2.kemKeyId!.slice(-8)}`).toBe(
        upgradedKemFp,
      );

      // 8. Forgetting the key also degrades cleanly without crashing
      fireEvent.click(screen.getByRole("button", { name: /^Remove key$/i }));
      fireEvent.click(screen.getByTestId("button-confirm-device-action"));
      expect(screen.queryByText("Device Wallet Address")).toBeNull();
      expect(localStorageGetterSpy).toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      localStorageGetterSpy.mockRestore();
    }
  });

  it("warns with a destructive toast when localStorage.removeItem throws while forgetting a remembered device key", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    render(
      <>
        <WlsDeviceSignerPanel />
        <Toaster />
      </>,
    );

    // 1. Generate a device key and remember it in browser storage
    fireEvent.click(screen.getByRole("button", { name: /Create my encryption key/i }));
    await waitFor(() => {
      expect(screen.getByText("Device Wallet Address")).toBeTruthy();
    });
    const generatedAddress = getSiblingValue("Device Wallet Address");

    fireEvent.click(screen.getByRole("button", { name: /Remember on this device/i }));
    fireEvent.click(screen.getByTestId("button-confirm-device-action"));
    await waitFor(() => {
      expect(screen.getByText("Kept on this device (browser storage, not password-protected)")).toBeTruthy();
    });

    const storedBeforeForget = JSON.parse(window.localStorage.getItem("nexusos_device_identity_v1") ?? "null");
    expect(storedBeforeForget?.address).toBe(generatedAddress);

    // 2. Simulate localStorage.removeItem throwing when the user forgets the remembered key
    const removeItemSpy = vi.spyOn(window.localStorage, "removeItem").mockImplementation(() => {
      throw new DOMException("Access is denied for this document.", "SecurityError");
    });

    try {
      fireEvent.click(screen.getByRole("button", { name: /^Remove key$/i }));
      fireEvent.click(screen.getByTestId("button-confirm-device-action"));

      expect(removeItemSpy).toHaveBeenCalledWith("nexusos_device_identity_v1");
      expect(screen.queryByText("Device Wallet Address")).toBeNull();

      const warningTitle = screen.getByText("Browser storage could not be cleared");
      expect(warningTitle).toBeTruthy();
      expect(warningTitle.nextElementSibling?.textContent ?? "").toMatch(
        /The device key was cleared from this session, but browser storage threw an error — a saved copy may still remain in localStorage until you clear site data\./i,
      );
      expect(warningTitle.closest(".destructive")).toBeTruthy();
      expect(screen.queryByText("Key removed from this browser")).toBeNull();

      // Saved key remains in localStorage because removeItem threw
      const storedAfterForget = JSON.parse(window.localStorage.getItem("nexusos_device_identity_v1") ?? "null");
      expect(storedAfterForget?.address).toBe(generatedAddress);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      removeItemSpy.mockRestore();
    }
  });
});
