import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { exportDevicePqV2PublicBundle } from "@shared/wave-vault-pq-v2";
import { useAuth } from "@/hooks/use-auth";
import { waveVaultRequest, type VaultIndex } from "@/hooks/use-wave-vault";
import { loadDeviceKeyBackupMarker } from "@/lib/device-key-backup-marker";
import {
  createAndStoreDeviceIdentity, ensureStoredPairedDeviceIdentity, exportDevicePqPublicBundle,
  loadStoredDeviceIdentity, verifyDevicePqPublicBundle,
} from "@/lib/private-vault-crypto";
import { autoKeyMarkerMatches, loadVaultAutoKeyMarker, saveVaultAutoKeyMarker } from "@/lib/vault-auto-key";

/**
 * The one-time automatic key setup Wave Vault already performs, run at sign-in so
 * people have a key before they first need one. Only an account the server says
 * has never published qualifies, so a deliberate unpublish is never undone.
 * Failures are silent here: Wave Vault retries and explains them.
 */
export async function setUpEncryptionKey(userId: string, signal: AbortSignal): Promise<boolean> {
  const index = await waveVaultRequest<VaultIndex>("/api/wave-vault", { signal });
  if (index.publishedPqBundle || index.pqPublishHistory?.everPublished !== false || signal.aborted) return false;
  const stored = loadStoredDeviceIdentity();
  if (!stored) {
    // Someone who backed a key up here should restore it, not receive a new one.
    if (loadDeviceKeyBackupMarker()) return false;
    const created = await createAndStoreDeviceIdentity();
    // Never publish a key this browser did not keep.
    if (loadStoredDeviceIdentity()?.address !== created.address || signal.aborted) return false;
    saveVaultAutoKeyMarker({ userId, address: created.address, createdAt: new Date().toISOString(), noticeDismissed: false });
  } else if (!autoKeyMarkerMatches(loadVaultAutoKeyMarker(), userId, stored.address)) {
    // Another account's key, or one the person made: never publish it for them.
    return false;
  }
  const paired = await ensureStoredPairedDeviceIdentity();
  if (!paired || signal.aborted) return false;
  const { bundle } = await verifyDevicePqPublicBundle(exportDevicePqPublicBundle(paired));
  const bundleV2 = await exportDevicePqV2PublicBundle(paired);
  if (signal.aborted) return false;
  await waveVaultRequest("/api/wave-vault/pq-bundle", {
    method: "POST", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bundle, bundleV2, automatic: true }),
  });
  return true;
}

export default function AutoEncryptionKey() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [path] = useLocation();
  const userId = user?.id;
  // Wave Vault runs the same setup itself, including device linking.
  const onVault = path.startsWith("/wave-vault");

  useEffect(() => {
    if (!userId || onVault) return;
    const lifetime = new AbortController();
    setUpEncryptionKey(userId, lifetime.signal).then(published => {
      if (!published) return;
      void queryClient.invalidateQueries({ queryKey: ["wave-vault"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/messages/thread"] });
    }).catch(() => {});
    return () => lifetime.abort();
    // onVault is read once per account: navigating between pages must not rerun setup.
  }, [userId, queryClient]);
  return null;
}
