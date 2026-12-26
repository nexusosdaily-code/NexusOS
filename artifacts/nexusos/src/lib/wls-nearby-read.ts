import { useSyncExternalStore } from "react";
import { nearbyReceiptSchema, type NearbyReceipt } from "@shared/wls-nearby-receipt";

function subscribe(change: () => void) {
  window.addEventListener("offline", change);
  window.addEventListener("online", change);
  return () => {
    window.removeEventListener("offline", change);
    window.removeEventListener("online", change);
  };
}
export function useWlsOnline() {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => false);
}
export function readNearbyReceipt(value: unknown, owner: string, receiptId?: string): NearbyReceipt {
  const result = nearbyReceiptSchema.parse(value);
  if (![result.offline.senderId, result.offline.recipientId].includes(owner) ||
      (receiptId && result.offline.receiptId !== receiptId)) {
    throw new Error("The returned evidence does not match this account and receipt");
  }
  return result;
}
