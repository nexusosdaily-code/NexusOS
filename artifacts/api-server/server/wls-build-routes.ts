import express, { type ErrorRequestHandler, type Express, type Request, type RequestHandler } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { BUILD_ASSET_BYTES, BUILD_ASSET_COUNT, BUILD_BODY_LIMIT, BUILD_DIGEST, BUILD_ID,
  hasValidBuildAssets, sourceBytesForBuild } from "@shared/wls-build-contract";
import { WlsBuildError, WlsBuildRecords } from "./wls-build-records";
import { WlsBuildAssets } from "./wls-build-assets";
import type { VaultBlobStore } from "./wave-vault-storage";
import { sessionLifecycle } from "./session-lifecycle";
import { ExportPortableWlsBuildBody, ExportWlsBuildBlockLinkBody, ExportWlsBuildBlockLinkResponse,
  LaunchReviewedWlsBuildBody, LaunchReviewedWlsBuildResponse } from "@workspace/api-zod";
import { localPortableIssuer } from "./wls-portable-issuer";
import { portableCanonical, PORTABLE_PROGRAM_BYTES } from "@shared/wls-portable-proof";
import type { BuildProofCheck } from "@shared/coordinator-proof-integrity";
import type { CoordinatorJob } from "./coordinator-jobs";

const root = "/api/wls/builds";
const noStore: RequestHandler = (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); };
const sameOrigin: RequestHandler = (req, res, next) => {
  if (req.method !== "POST" && req.method !== "PUT") return next();
  try {
    const origin = new URL(req.get("origin") ?? "");
    // TLS terminates at the proxy. Do not trust caller-controlled forwarding headers.
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
    if (origin.origin !== req.get("origin") || origin.host !== req.get("host") ||
        (origin.protocol !== "https:" && !(loopback && origin.protocol === "http:"))) throw new Error();
  } catch { res.status(403).json({ error: "A same-origin build action is required" }); return; }
  if (req.method === "POST" ? !req.is("application/json") :
      !req.is("application/octet-stream") || !["", "identity"].includes(req.get("content-encoding")?.toLowerCase() ?? "")) {
    res.status(415).json({ error: "Unsupported build request media type or encoding" }); return;
  }
  next();
};
const badBody: ErrorRequestHandler = (err, _req, res, _next) => {
  const status = err.status === 413 ? 413 : err.status === 415 ? 415 : 400;
  res.status(status).json({ error: status === 413 ? "Build request is too large" : "Invalid build request body" });
};

/** Mount before the global parser so build bodies use a strict, small limit. */
export const buildInputBoundary = [noStore, sameOrigin, express.json({ limit: BUILD_BODY_LIMIT, inflate: false }), badBody] as const;

const id = z.string().regex(BUILD_ID);
const binding = z.object({ id, size:z.number().int().positive().max(BUILD_ASSET_BYTES), digest:z.string().regex(BUILD_DIGEST) }).strict();
const manifest = z.array(binding).max(BUILD_ASSET_COUNT).refine(hasValidBuildAssets);
const launch = LaunchReviewedWlsBuildBody.strict().refine(input => hasValidBuildAssets(input.assets ?? []));
const inclusion = z.object({ consent: z.literal(true) }).strict();

/** Coordinator hooks: fire-and-forget, so they never delay or fail the person's request. */
export interface BuildEvents {
  buildLaunched?: (receiptId: string, program: string) => void;
  buildIncluded?: (receiptId: string) => void;
  proofDownloaded?: (part: "build" | "block_link", receiptId: string) => void;
  proofChecks?: (receiptIds: string[]) => Promise<Map<string, CoordinatorJob>>;
}

export function registerWlsBuildRoutes(app: Express, pool: () => Promise<Pool>, authenticate: RequestHandler,
    blobStore?: VaultBlobStore, pilot = localPortableIssuer, events: BuildEvents = {}) {
  let assets: WlsBuildAssets | undefined;
  const assetStore = async () => {
    if (!blobStore) throw new WlsBuildError("Verified private attachment storage is unavailable.",503);
    const database = await pool();
    return assets ??= new WlsBuildAssets(database,blobStore);
  };
  const cleanup = blobStore && setInterval(() => { void assetStore().then(store => store.sweep()).catch(() => {}); },60_000);
  cleanup?.unref();
  let pending = 0;
  const windows = new Map<string, { until: number; count: number }>();
  const owner: RequestHandler = (req, res, next) => {
    if (!req.user?.id || req.get("X-WLS-Build-Owner") !== req.user.id) {
      res.status(409).json({ error: "Account changed. Confirm your sign-in before continuing." }); return;
    }
    next();
  };
  const handle = (run: (records: WlsBuildRecords, req: Request) => Promise<unknown>): RequestHandler => async (req, res) => {
    const writing = req.method === "POST";
    if (writing) {
      if (pending >= 4) { res.status(503).json({ error: "Build service is busy. Retry the same action shortly." }); return; }
      const now = Date.now(), actor = req.user!.id;
      if (windows.size >= 4096) for (const [key, window] of windows) if (window.until <= now) windows.delete(key);
      let window = windows.get(actor);
      if (!window || window.until <= now) {
        if (!window && windows.size >= 4096) { res.status(503).json({ error: "Build service is busy" }); return; }
        window = { until: now + 60_000, count: 0 }; windows.set(actor, window);
      }
      if (++window.count > 24) { res.status(429).json({ error: "Build action limit reached. Retry after one minute." }); return; }
      pending++;
    }
    try { res.json(await run(new WlsBuildRecords(await pool(),blobStore), req)); }
    catch (error) {
      if (error instanceof WlsBuildError) res.status(error.status).json({ error: error.message });
      else if (error instanceof z.ZodError) res.status(400).json({ error: "Invalid reviewed build action" });
      else res.status(503).json({ error: "Build evidence is unavailable. Retry the same action to check its saved result." });
    } finally { if (writing) pending--; }
  };
  app.post(root + "/launch", noStore, sameOrigin, authenticate, owner, handle(async (records, req) => {
    const input = launch.parse(req.body);
    if (Buffer.byteLength(input.source,"utf8") > sourceBytesForBuild(input.profile))
      throw new WlsBuildError("Source exceeds the selected profile's UTF-8 byte limit",422);
    return LaunchReviewedWlsBuildResponse.parse({ receipt: await records.launch(req.user!.id,input,events.buildLaunched) });
  }));
  app.post(root + "/assets/reserve", noStore, sameOrigin, authenticate, owner, handle(async (_records, req) => {
    const body = z.object({ requestId:id,assets:manifest,consent:z.literal(true) }).strict().parse(req.body);
    return (await assetStore()).reserve(req.user!.id,body.requestId,body.assets);
  }));
  app.put(root + "/assets/:requestId/:id", noStore, sameOrigin, authenticate, owner, async (req,res) => {
    const controller = new AbortController();
    const userId = req.user!.id, sessionId = req.session?.id;
    const cancelSession = (cancelled:string) => { if (cancelled === sessionId) controller.abort(); };
    const cancelUser = (cancelled:string) => { if (cancelled === userId) controller.abort(); };
    const disconnect = () => { if (!res.writableFinished) controller.abort(); };
    const timer = sessionId && setTimeout(() => controller.abort(),
      Math.min(120_000, Math.max(0, new Date(req.session!.expiresAt).getTime()-Date.now())));
    req.once("aborted",disconnect); res.once("close",disconnect);
    sessionLifecycle.on("session",cancelSession); sessionLifecycle.on("user",cancelUser);
    try {
      const ids = z.object({ requestId:id,id }).parse(req.params);
      const raw = req.get("content-length") ?? "";
      if (!/^[1-9][0-9]{0,7}$/.test(raw) || Number(raw) > BUILD_ASSET_BYTES)
        throw new WlsBuildError("A bounded attachment length is required (up to 16 MiB).",413);
      if (req.destroyed || res.destroyed) controller.abort();
      await (await assetStore()).upload(userId,ids.requestId,ids.id,Number(raw),req,controller.signal);
      if (!res.destroyed) res.json({ ready:true });
    } catch (error) {
      if (res.destroyed) return;
      if (error instanceof WlsBuildError) res.status(error.status).json({ error:error.message });
      else if (error instanceof z.ZodError) res.status(400).json({ error:"Invalid build attachment" });
      else res.status(503).json({ error:"Attachment could not be confirmed. Retry the same build." });
    } finally {
      if (timer) clearTimeout(timer);
      req.off("aborted",disconnect); res.off("close",disconnect);
      sessionLifecycle.off("session",cancelSession); sessionLifecycle.off("user",cancelUser);
      if (!req.complete && !req.destroyed) req.resume();
    }
  });
  app.post(root + "/:id/include", noStore, sameOrigin, authenticate, owner, handle(async (records, req) => {
    inclusion.parse(req.body);
    const receipt = await records.include(req.user!.id, id.parse(req.params.id), pilot()?.pin.notBefore);
    if (receipt.blockLinkAvailable) events.buildIncluded?.(receipt.id);
    return { receipt };
  }));
  app.post(root + "/:id/block-link", noStore, sameOrigin, authenticate, owner, handle(async (records, req) => {
    const issuer = pilot();
    if (!issuer) throw new WlsBuildError("Preview block-link export is not configured", 404);
    ExportWlsBuildBlockLinkBody.strict().parse(req.body);
    const receiptId = id.parse(req.params.id);
    const link = await records.exportBlockLink(req.user!.id, receiptId, issuer.pin.notBefore);
    const response = ExportWlsBuildBlockLinkResponse.parse({ link:portableCanonical(link) });
    events.proofDownloaded?.("block_link", receiptId);
    return response;
  }));
  app.post(root + "/:id/portable-proof", noStore, sameOrigin, authenticate, owner, handle(async (records, req) => {
    const issuer = pilot();
    if (!issuer) throw new WlsBuildError("Preview proof export is not configured", 404);
    const {program} = ExportPortableWlsBuildBody.strict().parse(req.body);
    if (Buffer.byteLength(program, "utf8") > PORTABLE_PROGRAM_BYTES)
      throw new WlsBuildError("The compiled program exceeds the portable proof budget", 413);
    const receipt = await records.portableBuild(req.user!.id, id.parse(req.params.id), program, issuer.pin.notBefore);
    // Signed here, at the person's own download request; the proof agent never signs.
    const proof = issuer.seal({version: 2, kind: "build", keyId: issuer.keyId, issuedAt: new Date().toISOString(),
      claim: {profile: receipt.profile, inputs: [], programDigest: receipt.programDigest, resultDigest: receipt.resultDigest,
        cycles: receipt.cycles, recordedAt: receipt.recordedAt, receiptTag: receipt.receiptTag}, payload: {program}});
    events.proofDownloaded?.("build", receipt.id);
    return {proof};
  }));
  app.get("/api/explorer/owned-builds", noStore, authenticate, owner, handle(async (records, req) => {
    const owned = await records.owned(req.user!.id, id.optional().parse(req.query.id));
    // The owner's own proof pre-check status, read after ownership was established. References only.
    let checks = new Map<string, CoordinatorJob>();
    try { checks = await events.proofChecks?.(owned.receipts.map(r => r.id)) ?? checks; } catch { /* status is optional */ }
    return { ...owned, receipts: owned.receipts.map(r => {
      const job = checks.get(r.id);
      if (!job) return r;
      const proofCheck: BuildProofCheck = { status: job.status, prompt: job.personPrompt, errorCode: job.errorCode,
        durationMs: job.durationMs, updatedAt: job.updatedAt };
      return { ...r, proofCheck };
    }) };
  }));
  return () => { if (cleanup) clearInterval(cleanup); };
}
