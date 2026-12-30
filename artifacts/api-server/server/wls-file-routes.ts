import type { Express, Request, RequestHandler } from "express";
import { z } from "zod";
import { WlsFileError, type WlsFileRecords } from "./wls-file-records";
import { WLS_FILE_MAX_BYTES } from "@shared/wls-file-execution";
import { FILE_PROOF_DOMAIN } from "@shared/wls-portable-proof";
import { localPortableIssuer } from "./wls-portable-issuer";
import { IncludeWlsNearbyReceiptBody } from "@workspace/api-zod";
import { nearbyReceiptSchema } from "@shared/wls-nearby-receipt";

const uuid = z.string().uuid();
const invite = z.string().regex(/^[a-f0-9]{64}$/);
const selection = z.object({
  id: uuid, recipient: z.string().trim().min(1).max(600), name: z.string().min(1).max(128),
  size: z.number().int().min(1).max(WLS_FILE_MAX_BYTES), digest: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
const signal = z.union([
  z.object({ type: z.enum(["offer", "answer"]), sdp: z.string().max(60000) }).strict(),
  z.object({ candidate: z.string().max(4096), sdpMid: z.string().max(64).nullable().optional(),
    sdpMLineIndex: z.number().int().min(0).max(100).nullable().optional(),
    usernameFragment: z.string().max(256).nullable().optional() }).strict(),
]);
type Resolver = (address: string) => Promise<{ userId: string; address: string }>;
export function registerWlsFileRoutes(app: Express, records: WlsFileRecords, authenticate: RequestHandler, resolve: Resolver,
  pilot = localPortableIssuer, nearbyEnabled = false) {
  const base = "/api/wls/files";
  let proofWindow = 0, proofHits = 0, pendingProofs = 0;
  const windows = new Map<string, { start: number; hits: number; issues: number; resolves: number }>();
  const owner: RequestHandler = (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (!req.user || req.headers["x-wls-owner"] !== req.user.id) {
      res.status(409).json({ error: "Account changed; reload your WLS file workspace" }); return;
    }
    if (req.method !== "GET") {
      const origin = req.headers.origin;
      try {
        if (!origin || new URL(origin).host !== req.get("host") || !["https:", "http:"].includes(new URL(origin).protocol))
          throw new Error("Invalid origin");
      } catch { res.status(403).json({ error: "Same-origin WLS action required" }); return; }
      const now = Date.now();
      if (windows.size >= 4096) for (const [key, value] of windows)
        if (now - value.start >= 60000) windows.delete(key);
      let window = windows.get(req.user.id);
      if (!window || now - window.start >= 60000) {
        if (!window && windows.size >= 4096) { res.status(503).json({ error: "WLS request capacity unavailable" }); return; }
        window = { start: now, hits: 0, issues: 0, resolves: 0 }; windows.set(req.user.id, window);
      }
      if (++window.hits > 120) { res.status(429).json({ error: "WLS action limit reached; retry after one minute" }); return; }
      if ((req.path === base + "/invites/issue" && ++window.issues > 10) ||
          (req.path === base + "/invites/resolve" && ++window.resolves > 30)) {
        res.status(429).json({ error: "WLS invitation limit reached; retry after one minute" }); return;
      }
    }
    next();
  };
  // All error bodies are bounded and omit database/provider details.
  const handler = (run: (req: Request) => Promise<unknown>): RequestHandler => async (req, res) => {
    try { res.json((await run(req)) ?? { ok: true }); }
    catch (error) {
      if (error instanceof WlsFileError) res.status(error.status).json({ error: error.message });
      else if (error instanceof z.ZodError) res.status(400).json({ error: "Invalid WLS file request" });
      else res.status(503).json({ error: "WLS file evidence is unavailable; no successful action is implied" });
    }
  };
  const nearbyBrowser: RequestHandler = (req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
    if (!nearbyEnabled) { res.status(404).json({ error: "Nearby receipts are unavailable on this service" }); return; }
    if (req.get("Authorization") || !req.cookies?.auth_token) {
      res.status(401).json({ error: "Sign in to NexusOS to open nearby receipts" }); return;
    }
    next();
  };
  app.get(base + "/public-proof/:id", (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET") {res.sendStatus(405); return;}
    next();
  }, handler(async req => {
    const issuer = pilot();
    if (!issuer) throw new WlsFileError("Preview proof export is not configured", 404);
    const now = Date.now();
    if (now >= proofWindow) {proofWindow = now + 60_000; proofHits = 0;}
    if (pendingProofs >= 2 || ++proofHits > 30) throw new WlsFileError("Public proof export is busy", 429);
    pendingProofs++;
    try {
      const chain = await records.portableFileSuffix(uuid.parse(req.params.id), issuer.pin.notBefore);
      const tip = chain.at(-1)!;
      return {proof: issuer.seal({version: 1, kind: "file", keyId: issuer.keyId, issuedAt: new Date().toISOString(),
        claim: {domain: FILE_PROOF_DOMAIN, targetHash: chain[0].hash, checkpointHash: tip.hash, checkpointNumber: tip.number},
        payload: {chain}})};
    } finally {pendingProofs--;}
  }));
  app.get(base + "/operations", authenticate, owner, handler(req => records.list(req.user!.id)));
  app.get(base + "/incoming/:id", authenticate, owner,
    handler(req => records.incoming(req.user!.id, uuid.parse(req.params.id))));
  app.get(base + "/receipts/:id", authenticate, owner,
    handler(async req => {
      const receiptId = uuid.parse(req.params.id);
      if (nearbyEnabled && !req.get("Authorization") && req.cookies?.auth_token) {
        const [nearby] = await records.nearbyReceipts(req.user!.id, receiptId);
        if (nearby) return nearbyReceiptSchema.parse(nearby);
      }
      return records.includedReceipt(req.user!.id, receiptId);
    }));
  app.get(base + "/nearby-receipts", nearbyBrowser, authenticate, owner,
    handler(async req => z.array(nearbyReceiptSchema).max(32).parse(await records.nearbyReceipts(req.user!.id))));
  app.post(base + "/nearby-receipts/:id/include", nearbyBrowser, authenticate, owner,
    handler(async req => {
      IncludeWlsNearbyReceiptBody.strict().parse(req.body);
      return nearbyReceiptSchema.parse(await records.includeNearby(req.user!.id, uuid.parse(req.params.id)));
    }));
  app.get(base + "/blocks", (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); },
    handler(async () => (await records.publicBlocks()).reverse().slice(0, 50)));
  app.post(base + "/admit", authenticate, owner, handler(async req => {
    const input = z.object({ source: z.string().max(8000), selection, permission: z.literal(true), invite: invite.optional() }).strict().parse(req.body);
    const recipient = await resolve(input.selection.recipient);
    if (recipient.address !== input.selection.recipient) throw new WlsFileError("Use the exact canonical recipient wave address");
    return records.admit(req.user!.id, recipient.userId, input.source, input.selection, input.permission, input.invite);
  }));
  const id = (req: Request) => uuid.parse(req.params.id);
  const empty = (req: Request) => { z.object({}).strict().parse(req.body); };
  app.post(base + "/invites/issue", authenticate, owner, handler(req => {
    empty(req); return records.issueInvite(req.user!.id);
  }));
  for (const action of ["revoke", "resolve"] as const) {
    app.post(`${base}/invites/${action}`, authenticate, owner, handler(req => {
      const { token } = z.object({ token: invite }).strict().parse(req.body);
      return action === "resolve" ? records.resolveInvite(req.user!.id, token) : records.revokeInvite(req.user!.id, token);
    }));
  }
  for (const action of ["accept", "cancel", "recover"] as const) {
    app.post(`${base}/${action}/:id`, authenticate, owner, handler(req => {
      empty(req); return records[action](req.user!.id, id(req));
    }));
  }
  // Acceptance and signaling never issue relay credentials. The pilot policy
  // is offline only; do not mount a relay endpoint or accept client relay claims here.
  app.post(base + "/verify/:id", authenticate, owner, handler(req => {
    const input = z.object({ digest: z.string().regex(/^[a-f0-9]{64}$/), size: z.number().int().min(1).max(WLS_FILE_MAX_BYTES) }).strict().parse(req.body);
    return records.verify(req.user!.id, id(req), input.digest, input.size);
  }));
  app.post(base + "/ack/:id", authenticate, owner, handler(req => {
    const input = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(req.body);
    return records.acknowledge(req.user!.id, id(req), input.token);
  }));
  app.get(base + "/signals/:id", authenticate, owner, handler(req => {
    const after = req.query.after ?? "0";
    if (typeof after !== "string" || !/^\d{1,15}$/.test(after) || !Number.isSafeInteger(Number(after)))
      throw new WlsFileError("Invalid signaling cursor", 400);
    return records.signals(req.user!.id, id(req), Number(after));
  }));
  app.post(base + "/signal/:id", authenticate, owner, handler(req => records.signal(req.user!.id, id(req), signal.parse(req.body))));
}
