import { getAuthHeaders } from "@/lib/queryClient";

export type ServiceFeeKind = "api_key" | "file_upload" | "document_create";
/** Paid actions with a retry identity: service fees plus paid reads (reader -> creator). */
export type PaidActionKind = ServiceFeeKind | "document_read";
export type ServiceFeeQuote = { service: ServiceFeeKind; amountSats: string; payTo: string; notice: string };

/** Exact current fee in internal sats for a paid action ("0" when free). */
export async function quoteServiceFee(service: ServiceFeeKind, sizeBytes?: number): Promise<ServiceFeeQuote> {
  const params = new URLSearchParams({ service, ...(sizeBytes ? { size: String(sizeBytes) } : {}) });
  const res = await fetch(`/api/service-fees/quote?${params}`, { headers: getAuthHeaders(), credentials: "include", cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  // Signed-out actions are not charged (only signed-in uploads carry a fee).
  if (res.status === 401) return { service, amountSats: "0", payTo: "", notice: "Signed out: nothing will be charged." };
  if (!res.ok) throw new Error(body.error || "The fee for this action could not be quoted. Nothing was charged.");
  return body as ServiceFeeQuote;
}

/** Ask the user to accept the exact fee. Returns false when they decline. */
export function confirmServiceFee(quote: ServiceFeeQuote, action: string): boolean {
  if (quote.amountSats === "0") return true;
  return window.confirm(`${action} costs exactly ${Number(quote.amountSats).toLocaleString()} sats, paid from your internal sats to the public reserve (${quote.payTo}).\n\nThe payment is recorded publicly by wallet address in Explorer, with a downloadable .wlsproof and block link.`);
}

export type PaidActionResult<T> =
  | { recovered: false; data: T }
  | { recovered: true; fee: unknown; message: string };

type PendingPaidAction = { requestId: string; body: unknown };
const pendingKey = async (service: PaidActionKind, owner: string, actionKey: string) => {
  const bytes = new TextEncoder().encode(`${service}\u0000${owner}\u0000${actionKey}`);
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join("");
  return `paid-action:${digest}`;
};

/** True when an earlier attempt of this exact action has an unknown outcome. */
export async function hasPendingPaidAction(service: PaidActionKind, owner: string, actionKey: string): Promise<boolean> {
  return sessionStorage.getItem(await pendingKey(service, owner, actionKey)) !== null;
}

const UNKNOWN = "The outcome of this paid action is not confirmed yet. Try again (signing in first if needed): the same request will be recovered, never charged twice.";

/**
 * Submits one paid action with a retry identity that survives network errors
 * and page reloads. The request ID and the exact request body are stored
 * (owner-scoped, keyed by a digest of the action) BEFORE sending, and are
 * cleared only after a definitive outcome:
 *  - a readable success that passes `isComplete`;
 *  - a readable recovery of the existing posting (`already_posted` + receipt);
 *  - an authoritative server refusal (`not_posted`), decided after the replay lookup.
 * Anything else (connection loss, truncated or unreadable body, sign-in expiry,
 * rate limits, closed routes, 5xx) keeps the identity, so the next attempt of the
 * same action reuses it without re-quoting and the server recovers instead of
 * charging again. A new identity is only created after a definitive outcome.
 */
export async function submitPaidAction<T>(opts: {
  service: PaidActionKind; owner: string; actionKey: string; url: string;
  headers?: Record<string, string>;
  /** Quote and confirm, then return the body. Not called when recovering. */
  prepare: () => Promise<Record<string, unknown>>;
  /** True only for a complete success payload the caller can use. */
  isComplete: (data: any) => boolean;
  fetchImpl?: typeof fetch;
}): Promise<PaidActionResult<T>> {
  const key = await pendingKey(opts.service, opts.owner, opts.actionKey);
  const stored = sessionStorage.getItem(key);
  let pending: PendingPaidAction;
  if (stored) pending = JSON.parse(stored) as PendingPaidAction;
  else {
    pending = { requestId: crypto.randomUUID(), body: await opts.prepare() };
    // Fail explicitly rather than sending a paid request whose ID cannot survive.
    sessionStorage.setItem(key, JSON.stringify(pending));
  }
  let res: Response, data: any;
  try {
    res = await (opts.fetchImpl ?? fetch)(opts.url, {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json", ...opts.headers, "Idempotency-Key": pending.requestId },
      body: JSON.stringify(pending.body),
    });
    data = JSON.parse(await res.text());
  } catch {
    throw new Error(UNKNOWN); // connection lost before or during the response
  }
  if (res.ok && data && typeof data === "object" && opts.isComplete(data)) {
    sessionStorage.removeItem(key);
    return { recovered: false, data: data as T };
  }
  if (res.status === 409 && data?.outcome === "already_posted" && typeof data.fee?.receiptId === "string") {
    sessionStorage.removeItem(key);
    return { recovered: true, fee: data.fee, message: data.error || "This request already completed. Nothing was charged again." };
  }
  if (res.status >= 400 && res.status < 500 && data?.outcome === "not_posted") {
    sessionStorage.removeItem(key);
    throw new Error(data.error || "The action was refused. Nothing was charged.");
  }
  throw new Error(data?.error ? `${data.error} ${UNKNOWN}` : UNKNOWN);
}

export type DocumentReadQuote =
  | { owner: true; amountSats: "0"; notice: string }
  | { owner: false; service: "document_read"; docId: string; originalName: string; size: number; amountSats: string;
      payTo: string; creatorSats: string; reserve: string; reserveSats: string; accessHours: number; notice: string };

/** Exact current price of reading a secure document someone else created. Charges nothing. */
export async function quoteDocumentRead(docId: string): Promise<DocumentReadQuote> {
  const res = await fetch(`/api/secure-documents/${encodeURIComponent(docId)}/read-quote`, { headers: getAuthHeaders(), credentials: "include", cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "The read price could not be quoted. Nothing was charged.");
  return body as DocumentReadQuote;
}

/** Ask the reader to accept the exact price and split. Returns false when they decline. */
export function confirmDocumentRead(q: Extract<DocumentReadQuote, { owner: false }>): boolean {
  const n = (v: string) => Number(v).toLocaleString();
  return window.confirm(`Reading "${q.originalName}" costs exactly ${n(q.amountSats)} sats from your internal sats:\n` +
    `  • ${n(q.creatorSats)} sats (90%) to the creator's wallet ${q.payTo}\n` +
    `  • ${n(q.reserveSats)} sats (10%) to the public reserve ${q.reserve}\n\n` +
    `The payment is recorded publicly by wallet address in Explorer, with a downloadable .wlsproof and block link. ` +
    `Your receipt lets you download this document for ${q.accessHours} hours.`);
}

// Shareable paid-read link: opening it only pre-fills the "Read a Shared Document"
// card. The reader still sees the exact quote and must confirm before any charge.
export function buildReadLink(docId: string, origin: string = window.location.origin): string {
  return `${origin}${import.meta.env.BASE_URL}secure-docs?read=${encodeURIComponent(docId)}`;
}

export function readIdFromSearch(search: string): string {
  const raw = new URLSearchParams(search).get("read");
  if (!raw) return "";
  const id = raw.trim();
  return id.length > 0 && id.length <= 200 ? id : "";
}
