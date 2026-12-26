import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import type { LockedVaultFileDetails, PublishedVaultPqBundle, VaultFile, VaultGrant, VaultPqPublishHistory, WaitingVaultShare } from "@shared/wave-vault";
import type { DevicePqPublicBundle } from "@shared/wls-self-custodial-tx";
import type { AnyPrivateVaultRecipientKeyWrap as PrivateVaultRecipientKeyWrap } from "@shared/wave-vault-pq-v2";
import type { PqV2DevicePublicBundle } from "@shared/wls-pq-envelope-v2";

export type { PublishedVaultPqBundle, VaultGrant, VaultPqPublishHistory, WaitingVaultShare };
export type VaultLimits = { maxFileBytes: number; maxAccountBytes: number; maxFiles: number };
export type VaultIndex = {
  address: string;
  storageReady: boolean;
  limits: VaultLimits;
  usedBytes: string;
  files: VaultFile[];
  publishedPqBundle?: PublishedVaultPqBundle | null;
  /** Absent from older servers; automatic key setup only runs when it says "never published". */
  pqPublishHistory?: VaultPqPublishHistory;
  /** Owner-only locked shares waiting for the recipient's key. */
  waitingShares?: WaitingVaultShare[];
};
export type CreateVaultFile = { name: string; size: number; mediaType: string; folder: string; lockedDetails?: LockedVaultFileDetails };
export type VaultUpgradeGrantWrap = { userId: string; keyWrap: PrivateVaultRecipientKeyWrap; detailsKeyWrap?: PrivateVaultRecipientKeyWrap };
export type VaultUpgradeResult = { file: VaultFile; needsReshare: { userId: string; waveAddress: string }[] };
export type UpdateVaultFile = { name: string; folder: string; lockedDetails?: LockedVaultFileDetails };

export async function waveVaultRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    credentials: "include",
    cache: "no-store",
    headers: init?.headers,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(typeof body?.error === "string" ? body.error : `Request failed (${response.status})`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return body as T;
}

export function useWaveVault(authenticated: boolean, userId?: string) {
  const queryClient = useQueryClient();
  const queryKey = ["wave-vault", userId ?? "signed-out"] as const;
  const previousUserId = useRef(userId);
  useEffect(() => {
    if (previousUserId.current === userId) return;
    previousUserId.current = userId;
    const activeKey = userId ?? "signed-out";
    void queryClient.cancelQueries({ predicate: query => query.queryKey[0] === "wave-vault" && query.queryKey[1] !== activeKey });
    queryClient.removeQueries({ predicate: query => query.queryKey[0] === "wave-vault" && query.queryKey[1] !== activeKey });
  }, [queryClient, userId]);

  const files = useQuery({
    queryKey,
    queryFn: ({ signal }) => waveVaultRequest<VaultIndex>("/api/wave-vault", { signal }),
    enabled: authenticated && !!userId,
    retry: 1,
    // Vault grants can change in another account/browser. Do not inherit the
    // application's indefinitely fresh, non-refreshing query defaults.
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    // Pause background polling while the service is returning errors so an outage
    // does not generate a 5xx polling loop; users can recover via Retry, focus, or reconnect.
    refetchInterval: (query) => (query.state.status === "error" ? false : 10_000),
    refetchIntervalInBackground: false,
  });

  useEffect(() => {
    if (!authenticated || !userId) return;
    // iOS may restore a frozen page without a normal React remount.
    const resume = () => {
      void queryClient.invalidateQueries({ queryKey: ["wave-vault", userId], exact: true });
    };
    window.addEventListener("pageshow", resume);
    return () => window.removeEventListener("pageshow", resume);
  }, [authenticated, userId, queryClient]);

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey });
  }, [queryClient, userId]);

  const getGrants = useCallback((id: string) =>
    waveVaultRequest<{ grants: VaultGrant[] }>(`/api/wave-vault/${encodeURIComponent(id)}/grants`), []);
  const createGrant = useCallback((id: string, address: string, keyWrap?: PrivateVaultRecipientKeyWrap, detailsKeyWrap?: PrivateVaultRecipientKeyWrap) =>
    waveVaultRequest<{ ok: true }>(`/api/wave-vault/${encodeURIComponent(id)}/grants`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(keyWrap ? (detailsKeyWrap ? { address, keyWrap, detailsKeyWrap } : { address, keyWrap }) : { address }),
    }), []);
  /** Share a locked file before the recipient has a key; no key wrap is sent. */
  const createWaitingGrant = useCallback((id: string, address: string) =>
    waveVaultRequest<{ ok: true }>(`/api/wave-vault/${encodeURIComponent(id)}/grants`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address, waitForKey: true }),
    }), []);
  const completeWaitingGrant = useCallback((id: string, user: string, keyWrap: PrivateVaultRecipientKeyWrap, detailsKeyWrap?: PrivateVaultRecipientKeyWrap) =>
    waveVaultRequest<{ ok: true }>(`/api/wave-vault/${encodeURIComponent(id)}/grants/${encodeURIComponent(user)}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(detailsKeyWrap ? { keyWrap, detailsKeyWrap } : { keyWrap }),
    }), []);
  const revokeGrant = useCallback((id: string, user: string) =>
    waveVaultRequest<{ ok: true }>(`/api/wave-vault/${encodeURIComponent(id)}/grants/${encodeURIComponent(user)}`, { method: "DELETE" }), []);
  const updateFile = useCallback((id: string, data: UpdateVaultFile) =>
    waveVaultRequest<{ file: VaultFile }>(`/api/wave-vault/${encodeURIComponent(id)}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    }), []);
  const deleteFile = useCallback((id: string, signal?: AbortSignal) =>
    waveVaultRequest<{ ok: true }>(`/api/wave-vault/${encodeURIComponent(id)}`, { method: "DELETE", signal }), []);
  const createFile = useCallback((data: CreateVaultFile, signal?: AbortSignal) =>
    waveVaultRequest<{ file: VaultFile; uploadUrl: string }>("/api/wave-vault", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), signal,
    }), []);
  /** Owner-chosen version 2 upgrade: reserve room for the re-sealed copy. */
  const beginUpgrade = useCallback((id: string, data: { size: number; mediaType: string }, signal?: AbortSignal) =>
    waveVaultRequest<{ replacementId: string; uploadUrl: string }>(`/api/wave-vault/${encodeURIComponent(id)}/upgrade`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), signal,
    }), []);
  /** Switches the file to its confirmed version 2 copy; shares not re-wrapped come back in needsReshare. */
  const commitUpgrade = useCallback((id: string, replacementId: string, grants: VaultUpgradeGrantWrap[], signal?: AbortSignal) =>
    waveVaultRequest<VaultUpgradeResult>(`/api/wave-vault/${encodeURIComponent(id)}/upgrade/${encodeURIComponent(replacementId)}/commit`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ grants }), signal,
    }), []);
  const cancelUpgrade = useCallback((id: string, replacementId: string) =>
    waveVaultRequest<{ ok: true }>(`/api/wave-vault/${encodeURIComponent(id)}/upgrade/${encodeURIComponent(replacementId)}`, { method: "DELETE" }), []);
  /** `bundleV2` is the version 2 (X-Wing) public bundle for the same device key. */
  const publishPqBundle = useCallback((bundle: DevicePqPublicBundle, options?: { automatic?: boolean; bundleV2?: PqV2DevicePublicBundle }) =>
    waveVaultRequest<{ publishedPqBundle: PublishedVaultPqBundle }>("/api/wave-vault/pq-bundle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bundle,
        ...(options?.bundleV2 ? { bundleV2: options.bundleV2 } : {}),
        ...(options?.automatic ? { automatic: true } : {}),
      }),
    }), []);
  const unpublishPqBundle = useCallback(() =>
    waveVaultRequest<{ ok: true }>("/api/wave-vault/pq-bundle", { method: "DELETE" }), []);
  const lookupRecipientPqBundle = useCallback((address: string, signal?: AbortSignal) =>
    waveVaultRequest<{ address: string; publishedPqBundle: PublishedVaultPqBundle | null }>(
      `/api/wave-vault/pq-bundle/lookup?address=${encodeURIComponent(address)}`,
      { signal },
    ), []);

  return {
    files,
    refresh,
    getGrants,
    createGrant,
    createWaitingGrant,
    completeWaitingGrant,
    revokeGrant,
    updateFile,
    deleteFile,
    createFile,
    publishPqBundle,
    unpublishPqBundle,
    lookupRecipientPqBundle,
    beginUpgrade,
    commitUpgrade,
    cancelUpgrade,
  };
}
