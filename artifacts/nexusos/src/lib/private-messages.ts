import { lockPrivateMessage } from "@shared/locked-private-message";
import { deviceIdentityV2 } from "@shared/wave-vault-pq-v2";
import { verifyPqV2PublicBundle, type PqV2DevicePublicBundle } from "@shared/wls-pq-envelope-v2";
import { loadStoredDeviceIdentity } from "@/lib/private-vault-crypto";
import { getAuthHeaders } from "@/lib/queryClient";

export type MessageKeys = { mine: PqV2DevicePublicBundle | null; contact: PqV2DevicePublicBundle | null };

/** This browser's Wave Vault key, or null when there is none here. */
export async function myMessageIdentity() {
  const stored = loadStoredDeviceIdentity();
  return stored ? deviceIdentityV2(stored) : null;
}

/** Locks a message for two published keys, or explains why nothing can be sent. */
export async function lockForContact(text: string, keys: MessageKeys | undefined, name: string): Promise<string> {
  const me = await myMessageIdentity();
  if (!me) throw new Error("There is no encryption key on this device. Open Wave Vault to create it or copy it here. Nothing was sent.");
  if (!keys?.mine) throw new Error("Publish your encryption key in Wave Vault first. Nothing was sent.");
  if (keys.mine.address !== me.address || keys.mine.kemKeyId !== me.kemKeyId) {
    throw new Error("The key on this device is not your published key. Check it in Wave Vault. Nothing was sent.");
  }
  if (!keys.contact) {
    throw new Error(`${name} has no up-to-date encryption key yet, so nothing was sent. Ask them to open Wave Vault and publish their key.`);
  }
  await verifyPqV2PublicBundle(keys.contact);
  return lockPrivateMessage(text, me, keys.contact);
}

export async function lookupMessageKey(address: string): Promise<PqV2DevicePublicBundle | null> {
  const res = await fetch(`/api/wave-vault/pq-bundle/lookup?address=${encodeURIComponent(address)}`,
    { credentials: "include", cache: "no-store", headers: getAuthHeaders() });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not check encryption keys. Nothing was sent.");
  return body.publishedPqBundle?.bundleV2 ?? null;
}
