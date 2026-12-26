const storeName = "checkpoints";
const storageError = () => new Error("The local trust checkpoint cannot be read or saved. Managed verification is unavailable.");

export async function openTrustStore(channel: string) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("wls-verifier-trust:" + import.meta.env.BASE_URL, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(storageError());
  });
  db.onversionchange = () => db.close();
  return {
    read: () => new Promise<string | undefined>((resolve, reject) => {
      const transaction = db.transaction(storeName, "readonly");
      const request = transaction.objectStore(storeName).get(channel);
      transaction.onabort = () => reject(storageError());
      transaction.oncomplete = () => {
        const value: unknown = request.result;
        if (value !== undefined && typeof value !== "string") reject(storageError());
        else resolve(value);
      };
    }),
    // Keep the read and conditional write in one transaction. Signature checking
    // happens before this transaction, so another tab cannot race a downgrade.
    compareAndSave: (previous: string | undefined, next: string) => new Promise<boolean>((resolve, reject) => {
      const transaction = db.transaction(storeName, "readwrite", {durability: "strict"});
      const store = transaction.objectStore(storeName);
      const request = store.get(channel);
      let won = false;
      request.onsuccess = () => {
        if (request.result !== previous) return;
        store.put(next, channel);
        won = true;
      };
      transaction.onabort = () => reject(storageError());
      transaction.oncomplete = () => resolve(won);
    }),
    close: () => db.close(),
  };
}
