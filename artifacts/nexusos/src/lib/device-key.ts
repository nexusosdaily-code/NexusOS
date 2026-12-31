/** This device's QR sign-in key: the private half cannot be exported by the page. */
import { deviceSignText } from "@shared/device-sign-in";

export type DeviceKey = { keys: CryptoKeyPair; publicKey: string };

const b64 = (data: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(data)))
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function withStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("wnsp-device-sign-in", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("key");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const transaction = open.result.transaction("key", mode);
      const request = work(transaction.objectStore("key"));
      transaction.oncomplete = () => { open.result.close(); resolve(request.result); };
      transaction.onabort = transaction.onerror = () => { open.result.close(); reject(transaction.error); };
    };
  });
}

export const savedDeviceKey = () => withStore<DeviceKey | undefined>("readonly", store => store.get("this"));

export async function deviceKey(): Promise<DeviceKey> {
  const saved = await savedDeviceKey();
  if (saved) return saved;
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const key = { keys, publicKey: b64(await crypto.subtle.exportKey("raw", keys.publicKey)) };
  await withStore("readwrite", store => store.put(key, "this"));
  return key;
}

export async function signWithDevice(key: DeviceKey, purpose: "approve" | "return", subject: string): Promise<string> {
  return b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key.keys.privateKey,
    deviceSignText(window.location.host, purpose, subject, key.publicKey)));
}
