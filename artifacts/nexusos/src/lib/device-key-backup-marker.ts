// A small, non-secret note that this browser downloaded (or restored from) an
// encrypted backup of a specific device key. It only drives the "Back it up"
// step in Wave Vault's key checklist; it holds no key material and cannot prove
// the backup file still exists.
export const DEVICE_KEY_BACKUP_MARKER_STORAGE_KEY = "nexusos_device_key_backup_marker_v1";

export type DeviceKeyBackupMarker = {
  address: string;
  kemKeyId: string | null;
  recordedAt: string;
};

type KeyLike = { address: string; kemKeyId?: string | null };

export function recordDeviceKeyBackup(identity: KeyLike): void {
  const marker: DeviceKeyBackupMarker = {
    address: identity.address,
    kemKeyId: identity.kemKeyId ?? null,
    recordedAt: new Date().toISOString(),
  };
  try {
    window.localStorage.setItem(DEVICE_KEY_BACKUP_MARKER_STORAGE_KEY, JSON.stringify(marker));
  } catch {
    // Storage unavailable: the checklist simply keeps showing the backup step.
  }
}

export function loadDeviceKeyBackupMarker(): DeviceKeyBackupMarker | null {
  try {
    const raw = window.localStorage.getItem(DEVICE_KEY_BACKUP_MARKER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.address !== "string") return null;
    return {
      address: parsed.address,
      kemKeyId: typeof parsed.kemKeyId === "string" ? parsed.kemKeyId : null,
      recordedAt: typeof parsed.recordedAt === "string" ? parsed.recordedAt : "",
    };
  } catch {
    return null;
  }
}

/** True when the recorded backup covers this exact key (same address and, if paired, same encryption key). */
export function backupMarkerMatches(marker: DeviceKeyBackupMarker | null, identity: KeyLike | null): boolean {
  if (!marker || !identity || marker.address !== identity.address) return false;
  const kem = identity.kemKeyId ?? null;
  if (!kem) return true;
  return marker.kemKeyId === kem;
}
