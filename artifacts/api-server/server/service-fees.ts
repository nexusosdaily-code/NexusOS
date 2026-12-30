import type { Express, Request, RequestHandler, Response } from "express";
import { SERVICE_FEE_KINDS, PUBLIC_RESERVE_ADDRESS, decimalUnits, type ServiceFeeKind, type PaidReadKind } from "@shared/internal-finance";
import { calcFee } from "./physics";
import { createInternalFinance, nxtFeeToSats, serviceFeeReference, type ServiceFeeOutcome } from "./internal-finance";

/** Files up to this size upload without a fee (unchanged legacy threshold). */
export const FREE_UPLOAD_BYTES = 5 * 1024 * 1024;
/** Unchanged flat API-key fee, already denominated in sats. */
export const API_KEY_FEE_SATS = 5000n;

/**
 * Current fee for a service, expressed in internal sats (1 NXT = 1,000 sats).
 * This only re-expresses the existing NXT formula; it does not re-price it.
 * Returns 0n when the action is free.
 */
export function serviceFeeSats(service: ServiceFeeKind, wdm: number, opts: { sizeBytes?: number } = {}): bigint {
  if (service === "api_key") return API_KEY_FEE_SATS;
  if (service === "file_upload") {
    const size = opts.sizeBytes ?? 0;
    if (size <= FREE_UPLOAD_BYTES) return 0n;
    return nxtFeeToSats(calcFee("upload_mb", wdm, { fileSizeBytes: size }).feeNxt);
  }
  return nxtFeeToSats(calcFee("document_create", wdm).feeNxt);
}

/**
 * Current price of reading someone else's secure document, in internal sats.
 * Unchanged legacy formula: 30% of the reader's document-create fee, expressed
 * at 1 NXT = 1,000 sats and rounded up to a whole sat. Split 90/10 on posting.
 */
export function documentReadSats(readerWdm: number): bigint {
  const units = decimalUnits(calcFee("document_create", readerWdm).feeNxt);
  if (units <= 0n) throw Object.assign(new Error("Invalid read price"), { status: 400 });
  return (units * 3n + 999_999n) / 1_000_000n;
}

export function serviceFeeRequestId(req: Request): unknown {
  return req.get("Idempotency-Key") ?? req.body?.requestId;
}

/**
 * Charges `amountSats` through the internal finance workflow atomically with
 * `action`. Sends the error response itself and returns null when nothing ran.
 * A replayed request ID returns 409 with the existing receipt; it never runs
 * the action or charges again.
 */
export async function withServiceFee<T>(req: Request, res: Response, fee: {
  service: ServiceFeeKind; amountSats: bigint; action: unknown;
}, run: () => Promise<T>): Promise<{ result: T; fee: ServiceFeeOutcome } | null> {
  return settle(res, fee.service, async () => {
    const { pool } = await import("./db");
    return createInternalFinance(pool).chargeServiceFee(req.user!.id, {
      service: fee.service, amountSats: fee.amountSats, expectedSats: req.body?.expectedFeeSats,
      requestId: serviceFeeRequestId(req) as string, reference: serviceFeeReference({ service: fee.service, action: fee.action }),
    }, run);
  }, "This request already completed and its fee was already recorded. Nothing was charged again.");
}

/** Public commitment binding a paid read to the document it unlocks. */
export function paidReadReference(service: PaidReadKind, docId: string) {
  return serviceFeeReference({ service, action: { docId } });
}

/**
 * Charges a paid read (reader -> creator 90%, public reserve 10%) through the
 * internal finance workflow atomically with `run`. Same refusal and recovery
 * contract as `withServiceFee`; a replay answers 409 with the existing receipt.
 */
export async function withPaidRead<T>(req: Request, res: Response, read: {
  service: PaidReadKind; amountSats: bigint; seller: string; reference: string;
}, run: () => Promise<T>): Promise<{ result: T; fee: ServiceFeeOutcome } | null> {
  return settle(res, read.service, async () => {
    const { pool } = await import("./db");
    return createInternalFinance(pool).chargePaidRead(req.user!.id, {
      service: read.service, amountSats: read.amountSats, seller: read.seller, expectedSats: req.body?.expectedSats,
      requestId: serviceFeeRequestId(req) as string, reference: read.reference,
    }, run);
  }, "This read was already paid and recorded. Nothing was charged again.", read.reference);
}

async function settle<T>(res: Response, label: string,
  charge: () => Promise<{ replayed: false; result: T; fee: ServiceFeeOutcome } | { replayed: true; fee: ServiceFeeOutcome }>,
  replayMessage: string, expectedReference?: string): Promise<{ result: T; fee: ServiceFeeOutcome } | null> {
  try {
    const out = await charge();
    if (out.replayed) {
      res.setHeader("Cache-Control", "no-store");
      const terms = (out.fee.evidence.record as any).terms;
      if (expectedReference && terms?.paidRead?.reference !== expectedReference) {
        res.status(409).json({ error: "This request ID already paid for a different document. Nothing was charged; start a new request.", outcome: "conflict" });
        return null;
      }
      res.status(409).json({ error: replayMessage, outcome: "already_posted", fee: out.fee });
      return null;
    }
    return out;
  } catch (error: any) {
    res.setHeader("Cache-Control", "no-store");
    // Every refusal below is decided after the replay lookup (or rejects the ID
    // itself), so the server can state authoritatively that this request ID has
    // no posting. The browser may then discard it; any other response is not proof.
    if (error?.status === 409 && error.quote) { res.status(409).json({ error: error.message, quote: error.quote, outcome: "not_posted" }); return null; }
    if ([400, 403, 409, 423].includes(error?.status) && !/Duplicate posting evidence/.test(error.message ?? "")) {
      res.status(error.status === 423 && /Insufficient/.test(error.message) ? 402 : error.status).json({
        error: error.message, outcome: "not_posted", workflow: { label: "Wallet › Swap (Convert)", url: "/lightning?tab=swap" },
      });
      return null;
    }
    console.error(`[ServiceFee] ${label} failed:`, error?.message);
    res.status(503).json({ error: "The paid action could not be confirmed. Nothing is assumed charged; retry with the same request ID to recover the outcome.", outcome: "unknown" });
    return null;
  }
}

/** Exact current quote for a paid action. Read-only. */
export function registerServiceFeeQuote(app: Express, authenticate: RequestHandler) {
  app.get("/api/service-fees/quote", authenticate, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const service = String(req.query.service ?? "") as ServiceFeeKind;
    if (!(SERVICE_FEE_KINDS as readonly string[]).includes(service)) return res.status(400).json({ error: "Unknown service" });
    const size = req.query.size === undefined ? undefined : Number(req.query.size);
    if (size !== undefined && (!Number.isSafeInteger(size) || size <= 0)) return res.status(400).json({ error: "Invalid size" });
    const amountSats = serviceFeeSats(service, req.user!.spectralWdm ?? 200, { sizeBytes: size });
    res.json({ service, amountSats: amountSats.toString(), payTo: PUBLIC_RESERVE_ADDRESS, asset: "SATS",
      notice: amountSats === 0n ? "This action is free; nothing will be charged."
        : "Paid from your internal sats to the public reserve. Recorded publicly by wallet address in Explorer with a downloadable .wlsproof and block link." });
  });
}
