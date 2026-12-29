import type { Express, Request, RequestHandler } from "express";
import { z } from "zod";
import { offlineAddress, offlineHash, offlineId, offlineKey, offlineRole, offlineSignature } from "@shared/wls-offline";
import { WlsFileError } from "./wls-file-records";
import type { WlsOfflineRecords } from "./wls-offline-records";

export const WLS_OFFLINE_API = "/api/wls/files/offline";
export function wlsOfflinePilotEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.NODE_ENV === "development" && !env.REPLIT_DEPLOYMENT && env.WLS_OFFLINE_PILOT === "1";
}
const pairInput = z.strictObject({
  proof: offlineHash, confirmation: offlineHash, publicKey: offlineKey, role: offlineRole, mode: z.enum(["enrol", "resume"]),
});
const pairExchange = z.strictObject({ id: offlineId, secret: offlineHash, signature: offlineSignature });
const approval = z.strictObject({ confirmation: z.string().regex(/^[0-9a-f]{12}$/) });
const peer = z.strictObject({ device: offlineId, address: offlineAddress });
const failure = (error: unknown) => error instanceof WlsFileError ? [error.status, error.message] as const
  : error instanceof z.ZodError ? [400, "Invalid offline pilot request"] as const
  : [503, "Private offline evidence service unavailable; retry safely"] as const;
export function registerWlsOfflineRoutes(app: Express, records: WlsOfflineRecords, authenticate: RequestHandler) {
  const base = WLS_OFFLINE_API;
  const budgets = new Map<string, { until: number; hits: number }>();
  app.use(base, (req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
    const now = Date.now(), key = req.ip ?? "unknown";
    if (budgets.size >= 2048) for (const [id, limit] of budgets) if (limit.until <= now) budgets.delete(id);
    let limit = budgets.get(key);
    if (!limit || limit.until <= now) {
      if (!limit && budgets.size >= 2048) { res.status(429).json({ error: "Pilot request capacity reached" }); return; }
      limit = { until: now + 60_000, hits: 0 }; budgets.set(key, limit);
    }
    if (++limit.hits > 60) { res.status(429).json({ error: "Pilot request limit reached" }); return; }
    next();
  });
  const json = (run: (req: Request) => Promise<unknown>): RequestHandler => async (req, res) => {
    try { res.json(await run(req)); }
    catch (error) { const [status, message] = failure(error); res.status(status).json({ error: message }); }
  };
  const device = (req: Request) => {
    const token = /^Bearer ([a-f0-9]{64})$/.exec(req.get("Authorization") ?? "")?.[1];
    if (!token) throw new WlsFileError("NexusOS companion sign-in required", 401);
    return records.actor(token);
  };
  app.post(base + "/pair", json(req => records.start(pairInput.parse(req.body))));
  app.get(base + "/approve/:id", (req, res) => {
    const id = offlineId.safeParse(req.params.id);
    if (!id.success) { res.sendStatus(404); return; }
    res.set("Content-Security-Policy", "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.type("html").send(`<!doctype html><html lang="en"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1"><title>NexusOS Offline Sharing</title>
      <main><h1>Approve NexusOS Offline Sharing</h1>
      <p><a href="/auth" target="_blank" rel="noopener noreferrer">Sign in to NexusOS</a> first, then return to this tab.</p>
      <p>Only approve a device you control. Enter the 12-character code shown in the native app.
      This permits offline file evidence and private receipts, not wallet actions.</p>
      <form method="post" action="${base}/approve/${id.data}">
        <label>App pairing code <input name="confirmation" required pattern="[0-9a-f]{12}" maxlength="12"
          autocapitalize="none" autocomplete="off" spellcheck="false"></label>
        <button type="submit">Approve this device</button>
      </form></main></html>`);
  });
  const browserOnly: RequestHandler = (req, res, next) => {
    // Companion tokens and website API keys cannot approve an enrolment.
    if (req.get("Authorization") || !req.cookies?.auth_token) { res.status(401).type("text").send("Sign in to NexusOS first, then return to the approval page."); return; }
    try {
      const origin = new URL(req.get("Origin") ?? "");
      if (origin.host !== req.get("Host") || !["https:", "http:"].includes(origin.protocol) ||
          (req.get("Sec-Fetch-Site") && req.get("Sec-Fetch-Site") !== "same-origin")) throw new Error();
    } catch { res.status(403).type("text").send("Open this approval on the NexusOS site."); return; }
    next();
  };
  app.post(base + "/approve/:id", browserOnly, authenticate, async (req, res) => {
    try {
      if (!req.session || !req.user) throw new WlsFileError("Sign in to NexusOS first", 401);
      await records.approve(offlineId.parse(req.params.id), approval.parse(req.body).confirmation, req.user.id, req.session.id);
      res.type("text").send("Device approved. Return to NexusOS Offline Sharing and tap Finish sign-in.");
    } catch (error) { const [status, message] = failure(error); res.status(status).type("text").send(message); }
  });
  app.post(base + "/exchange", json(req => {
    const { id, secret, signature } = pairExchange.parse(req.body);
    return records.exchange(id, secret, signature);
  }));
  app.post(base + "/peer", json(async req => { const p = peer.parse(req.body); return records.peer(await device(req), p.device, p.address); }));
  app.post(base + "/revoke/:id", json(async req => records.revoke(await device(req), offlineId.parse(req.params.id))));
  app.post(base + "/reconcile", json(async req => records.reconcile(await device(req), req.body)));
  app.get(base + "/receipts", json(async req => records.receipts(await device(req))));
  app.get(base + "/receipts/:id", json(async req => (await records.receipts(await device(req), offlineId.parse(req.params.id)))[0]));
}
