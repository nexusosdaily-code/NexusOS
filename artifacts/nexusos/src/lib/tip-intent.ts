export interface TipIntent {
  requestId: string;
  recipientUsername: string;
  amountSats: number;
  memo: string;
}

const storageKey = (senderId: string) => `stream-tip-intent:${senderId}`;

export function loadTipIntent(senderId: string): TipIntent | null {
  const saved = sessionStorage.getItem(storageKey(senderId));
  if (!saved) return null;
  const value = JSON.parse(saved);
  if (typeof value.requestId !== "string" || !/^[a-zA-Z0-9_-]{16,128}$/.test(value.requestId) ||
      typeof value.recipientUsername !== "string" || !value.recipientUsername ||
      !Number.isSafeInteger(value.amountSats) || value.amountSats < 1 || value.amountSats > 10_000_000_000 ||
      typeof value.memo !== "string") {
    throw new Error("Saved tip cannot be read safely. Do not send another tip until its outcome is checked.");
  }
  return value;
}

export function saveTipIntent(senderId: string, intent: TipIntent) {
  sessionStorage.setItem(storageKey(senderId), JSON.stringify(intent));
}

export function clearTipIntent(senderId: string, requestId: string) {
  if (loadTipIntent(senderId)?.requestId === requestId) sessionStorage.removeItem(storageKey(senderId));
}

// A parsed, matching receipt is the only success. Headers, a timeout, an HTTP
// error, or a truncated body never prove that no money moved.
export async function confirmTipIntent(senderId: string, intent: TipIntent) {
  const saved = loadTipIntent(senderId);
  if (saved && JSON.stringify(saved) !== JSON.stringify(intent)) {
    throw new Error("Resolve the saved tip before starting another.");
  }
  saveTipIntent(senderId, intent); // Fail closed if persistence is unavailable.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch("/api/lightning/tip", {
      method: "POST", credentials: "include", signal: controller.signal,
      headers: { "Content-Type": "application/json", "Idempotency-Key": intent.requestId },
      body: JSON.stringify(intent),
    });
    const receipt = await response.json();
    if (!response.ok) throw new Error(receipt.error || `HTTP ${response.status}`);
    if (receipt.ok !== true || receipt.requestId !== intent.requestId ||
        receipt.amountSats !== intent.amountSats || receipt.memo !== intent.memo) {
      throw new Error("Matching tip receipt was not received.");
    }
    clearTipIntent(senderId, intent.requestId);
    return receipt;
  } finally {
    clearTimeout(timeout);
  }
}
