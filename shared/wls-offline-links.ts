// This opens the installed companion's Receipts tab, not an individual record.
// Do not put receipt IDs, account data, or credentials into this link.
export const WLS_OFFLINE_RECEIPTS_LINK = "nexusos-offline:///?tab=receipts";
export const WLS_OFFLINE_DEVICE_LINK = "nexusos-offline:///?tab=device";
export const WLS_NEARBY_RECEIPTS_PATH = "/workspace/wls-files#nearby-receipts";
const receiptPrefix = "#wls-receipt-v1=";
const receiptId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function wlsReceiptPath(id: string | null | undefined): string | undefined {
  return id && receiptId.test(id) ? `/workspace/wls-files${receiptPrefix}${id}` : undefined;
}

export function readWlsReceiptId(hash: string): string | undefined {
  const id = hash.slice(receiptPrefix.length);
  return hash.startsWith(receiptPrefix) && receiptId.test(id) ? id : undefined;
}
