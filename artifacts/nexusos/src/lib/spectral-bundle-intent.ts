import { apiRequest } from "./queryClient";
import { checkAdapterOutcome } from "@shared/adapter-finance";

/** Keep ambiguous outcomes recoverable across clicks, remounts and reloads. */
export async function submitBundleIntent(userId: string, nxtAmount: string, confirmPublic = false) {
  if (!userId) throw new Error("Sign in before creating a bundle");
  if (!/^\d+(\.\d{1,8})?$/.test(nxtAmount)) throw new Error("Enter a valid NXT decimal");
  const payload = { nxtAmount, runesAmount: 0, satsAmount: 0 };
  const [whole, fraction = ""] = nxtAmount.split(".");
  const nxtUnits = (BigInt(whole) * 100_000_000n + BigInt(fraction.padEnd(8, "0"))).toString();
  const bytes = new TextEncoder().encode(JSON.stringify({ userId, nxtUnits }));
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    b => b.toString(16).padStart(2, "0")).join("");
  const storageKey = `spectral-bundle-intent:${digest}`;
  const existing = sessionStorage.getItem(storageKey);
  if (!existing && !confirmPublic) throw new Error("Confirm public financial disclosure before creating a bundle");
  const idempotencyKey = existing ?? crypto.randomUUID();
  const consentKey = `${storageKey}:public-v2`;
  // An old saved request is recovery-only, never retrospective disclosure.
  if (!existing) sessionStorage.setItem(consentKey, idempotencyKey);
  const disclosed = sessionStorage.getItem(consentKey) === idempotencyKey;
  // Never send if the retry identity cannot be retained.
  sessionStorage.setItem(storageKey, idempotencyKey);
  const response = await apiRequest("POST", "/api/spectral-bundles/create", { ...payload, idempotencyKey, ...(disclosed ? {confirmPublic:true} : {}) });
  const result = await response.json();
  if (!result?.ok || !result.bundle?.id || !result.positionId || !result.receiptId ||
    result.requestId !== idempotencyKey) {
    throw new Error("Bundle confirmation is incomplete. Retry the same amount to recover the original result.");
  }
  if (disclosed) {
    const checked = await checkAdapterOutcome(result.publicEvidence, {requestId:idempotencyKey,nxtUnits}, result.verification?.commitment);
    if (checked.record.operation !== "bundle" || checked.record.amountUnits !== nxtUnits) throw new Error("Bundle public effects do not match");
  }
  // A lost/truncated response must not turn the next click into a new debit.
  if (sessionStorage.getItem(storageKey) === idempotencyKey) {
    sessionStorage.removeItem(storageKey);
    sessionStorage.removeItem(consentKey);
  }
  return result;
}
