// A small, non-secret note that Wave Vault created this browser's encryption key
// automatically for a specific account. It holds no key material. It lets Wave
// Vault (a) try the one-time automatic publish again after a network failure and
// (b) show the "we published your public key" line until the person dismisses it.
// Keys a person created or restored themselves never get this note, so they are
// never published automatically.
export const VAULT_AUTO_KEY_STORAGE_KEY = "nexusos_vault_auto_key_v1";

export type VaultAutoKeyMarker = {
  userId: string;
  address: string;
  createdAt: string;
  noticeDismissed: boolean;
};

export function loadVaultAutoKeyMarker(): VaultAutoKeyMarker | null {
  try {
    const raw = window.localStorage.getItem(VAULT_AUTO_KEY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.userId !== "string" || typeof parsed.address !== "string") return null;
    return {
      userId: parsed.userId,
      address: parsed.address,
      createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : "",
      noticeDismissed: parsed.noticeDismissed === true,
    };
  } catch {
    return null;
  }
}

export function saveVaultAutoKeyMarker(marker: VaultAutoKeyMarker): void {
  try {
    window.localStorage.setItem(VAULT_AUTO_KEY_STORAGE_KEY, JSON.stringify(marker));
  } catch {
    // Storage unavailable: automatic publishing simply won't be retried here.
  }
}

/** True when this exact key was created automatically for this account. */
export function autoKeyMarkerMatches(marker: VaultAutoKeyMarker | null, userId: string | undefined, address: string | undefined): boolean {
  return Boolean(marker && userId && address && marker.userId === userId && marker.address === address);
}
