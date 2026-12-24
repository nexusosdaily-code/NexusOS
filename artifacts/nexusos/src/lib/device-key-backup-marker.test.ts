// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import {
  DEVICE_KEY_BACKUP_MARKER_STORAGE_KEY,
  backupMarkerMatches,
  loadDeviceKeyBackupMarker,
  recordDeviceKeyBackup,
} from "./device-key-backup-marker";

afterEach(() => window.localStorage.clear());

describe("device key backup marker", () => {
  it("records only the key address and encryption key ID, never key material", () => {
    recordDeviceKeyBackup({ address: "wls1abc", kemKeyId: "kem-1", secretKey: "never-store" } as never);
    const raw = window.localStorage.getItem(DEVICE_KEY_BACKUP_MARKER_STORAGE_KEY) ?? "";
    expect(raw).not.toContain("never-store");
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual(["address", "kemKeyId", "recordedAt"]);
  });

  it("matches the same key and rejects a different or replaced key", () => {
    recordDeviceKeyBackup({ address: "wls1abc", kemKeyId: "kem-1" });
    const marker = loadDeviceKeyBackupMarker();
    expect(backupMarkerMatches(marker, { address: "wls1abc", kemKeyId: "kem-1" })).toBe(true);
    expect(backupMarkerMatches(marker, { address: "wls1abc", kemKeyId: "kem-2" })).toBe(false);
    expect(backupMarkerMatches(marker, { address: "wls1other", kemKeyId: "kem-1" })).toBe(false);
    expect(backupMarkerMatches(marker, null)).toBe(false);
  });

  it("ignores malformed stored data", () => {
    window.localStorage.setItem(DEVICE_KEY_BACKUP_MARKER_STORAGE_KEY, "{not json");
    expect(loadDeviceKeyBackupMarker()).toBeNull();
    window.localStorage.setItem(DEVICE_KEY_BACKUP_MARKER_STORAGE_KEY, JSON.stringify({ address: 5 }));
    expect(loadDeviceKeyBackupMarker()).toBeNull();
  });
});
