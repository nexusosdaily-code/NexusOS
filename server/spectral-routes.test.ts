// The video and agent-bus routes against the in-process spectral service.
import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import multer from "multer";
import path from "node:path";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { createSpectralService } from "./spectral-service";
import type { KernelStore } from "./spectral-kernel";
import { z } from "zod";
import { spectralEncodeSchema } from "../shared/schema";

vi.spyOn(console, "log").mockImplementation(() => {});
const quietStore: KernelStore = {
  async bootstrap() {}, async saveAgent() {}, async deleteAgent() {}, async loadAgents() { return []; },
  async saveBusRoute() {}, async loadBusLog() { return []; }, async logEvent() {}, async loadEvents() { return []; },
};

const source = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
function section(start: string, end: string) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  if (first < 0 || last <= first) throw new Error(`Missing real route section: ${start}`);
  return source.slice(first, last);
}
// Compile actual route registrations, not a hand-written copy. Importing all of
// routes.ts would start unrelated live services. Dynamic imports become a strict
// allowlisted require so no application database module can ever be loaded.
const routeSource = section('const VIDEO_EXTENSIONS = ', "// ── Live mempool cache") +
  section('  app.post("/api/agent-bus/send"', "  // Dispatch the next queued message") +
  section('  app.post("/api/spectral-workspace/video"', '  app.get("/api/spectral-workspace/video/:id"');
const javascript = ts.transpileModule(routeSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const builtinRequire = createRequire(import.meta.url);
const bytes = Buffer.from("synthetic-video-fixture-not-personal-media");
const tables = { videoUploads: "videoUploads", spectralRecords: "spectralRecords" };
let server: Server | undefined;

afterEach(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise<void>(resolve => server!.close(() => resolve()));
  }
  server = undefined;
});

async function listen(server: Server) {
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as { port: number }).port;
}
async function fixture() {
  // The real service, with the calls it receives recorded and a switchable failure.
  const service = createSpectralService(quietStore, undefined, false);
  const calls: Array<{ path: string; body: unknown }> = [];
  const state = { failing: false };
  const spectralJson = async (path: string, init: { method?: string; body?: string } = {}) => {
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    calls.push({ path, body });
    if (state.failing) return { status: 500, data: { error: "Fixture spectral failure" } };
    return service.handle(init.method ?? "GET", path, body);
  };
  const videos: any[] = [];
  const records: any[] = [];
  const messages: any[] = [];
  const db: any = {
    insert(table: string) {
      if (!Object.values(tables).includes(table)) throw new Error("Unexpected fixture table");
      return {
        values(row: any) {
          (table === tables.videoUploads ? videos : records).push(structuredClone(row));
          return { returning: async () => [row] };
        },
      };
    },
    execute: vi.fn(async (query: any) => { messages.push(query); }),
  };
  const ordinal = vi.fn(async () => null); // No treasury/wallet effects.
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join("?"), values });
  const fixtureRequire = (name: string) => {
    if (name === "./db") return { db };
    if (name === "@shared/schema") return tables;
    if (name === "drizzle-orm") return { sql };
    if (name === "crypto") return builtinRequire("node:crypto");
    throw new Error(`Forbidden application import: ${name}`);
  };
  const app = express();
  app.use(express.json());
  const authenticate: express.RequestHandler = (req, res, next) => {
    if (req.headers.authorization !== "Bearer restart-fixture") {
      res.status(401).json({ error: "Fixture authentication required" });
      return;
    }
    (req as any).user = { id: "fixture-user", username: "restart-fixture" };
    next();
  };
  new Function("app", "authenticate", "multer", "path", "spectralJson",
    "depositOrdinalForInput", "require", javascript)(
    app, authenticate, multer, path, spectralJson, ordinal, fixtureRequire,
  );
  server = createServer(app);
  const base = `http://127.0.0.1:${await listen(server)}`;

  async function request(kind: "video" | "message", authenticated = true) {
    const headers: Record<string, string> = authenticated ? { Authorization: "Bearer restart-fixture" } : {};
    const form = new FormData();
    form.set("title", "Restart fixture");
    form.set("description", "Synthetic description");
    form.set("file", new Blob([bytes], { type: "video/mp4" }), "fixture.mp4");
    const response = await fetch(base + (kind === "video" ? "/api/spectral-workspace/video" : "/api/agent-bus/send"), {
      method: "POST", headers: kind === "video" ? headers : { ...headers, "Content-Type": "application/json" },
      body: kind === "video" ? form : JSON.stringify({
        src: "os_kernel", dst: "fixture-dst", payload: "Synthetic message", priority: 3,
      }),
      signal: AbortSignal.timeout(40_000),
    });
    return { status: response.status, body: await response.json() as any };
  }
  return { request, videos, records, messages, ordinal, db, calls, state };
}
async function assertSuccess(f: Awaited<ReturnType<typeof fixture>>, count: number) {
  const [video, message] = await Promise.all([f.request("video"), f.request("message")]);
  const psi = video.body.spectral?.psi_channel as string;
  const [, wdm, oam, pol] = /Ψ\((\d+), (\d+), ([HV])\)/.exec(psi)!;
  expect(video).toMatchObject({
    status: 200, body: { success: true, spectral: { psi_channel: psi }, ordinal: null },
  });
  expect(video.body.videoId).toEqual(expect.any(String));
  expect(message).toMatchObject({ status: 200, body: { success: true, status: "dispatched", authority: "SYSTEM" } });
  expect(f.videos).toHaveLength(count);
  expect(f.records).toHaveLength(count);
  expect(f.messages).toHaveLength(count);
  expect(f.ordinal).toHaveBeenCalledTimes(count * 2);
  expect(f.videos.at(-1)).toMatchObject({
    id: video.body.videoId, uploaderId: "fixture-user", uploaderName: "restart-fixture",
    filename: "fixture.mp4", mimeType: "video/mp4", fileSize: bytes.length,
    videoData: bytes.toString("base64"), status: "ready",
  });
  expect(f.records.at(-1)).toMatchObject({
    id: video.body.record.id, label: "Restart fixture", content: "Synthetic description",
    psiChannel: psi, wdm: Number(wdm), oam: Number(oam), polarisation: pol,
    data: { type: "video", videoId: video.body.videoId },
  });
  const [srcPsi, dstPsi] = message.body.route.match(/Ψ\([^)]+\)/g)!;
  expect(f.messages.at(-1).values).toEqual([
    "os_kernel", "fixture-dst", srcPsi, dstPsi, "SYSTEM",
    "Synthetic message", "MESSAGE", 3, "dispatched", message.body.route,
  ]);
}

describe("video and agent-bus HTTP routes with the in-process spectral service", () => {
  it("authenticates, then stores what the service answered", async () => {
    const f = await fixture();
    for (const kind of ["video", "message"] as const) {
      expect((await f.request(kind, false)).status).toBe(401);
    }
    expect(f.calls).toHaveLength(0);
    await assertSuccess(f, 1);
    expect(f.calls).toContainEqual({
      path: "/api/nexus/dev/encode",
      body: { instruction: "Restart fixture: Synthetic description", label: "Restart fixture" },
    });
    expect(f.calls).toContainEqual({
      path: "/api/wnsp/bus/send",
      body: { src: "os_kernel", dst: "fixture-dst", payload: "Synthetic message", priority: 3 },
    });
  });

  it("returns explicit failures without writing fixture persistence, then recovers", async () => {
    const f = await fixture();
    f.state.failing = true;
    expect(await f.request("video")).toEqual({ status: 502, body: { error: "Spectral encode failed" } });
    expect(await f.request("message")).toEqual({ status: 500, body: { error: "Fixture spectral failure" } });
    expect(f.videos).toHaveLength(0);
    expect(f.records).toHaveLength(0);
    expect(f.messages).toHaveLength(0);
    expect(f.ordinal).not.toHaveBeenCalled();
    f.state.failing = false;
    await assertSuccess(f, 1);
  });
});

describe("public text transmit route", () => {
  it("sends validated text to the encoder and returns the transmission", async () => {
    const javascript = ts.transpileModule(
      section("function validateRequest<T>", "const VIDEO_EXTENSIONS = ") +
      section('  app.post("/api/wnsp/transmit"', "  // AI/OS Channel Coordination Layer"),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
    ).outputText;
    const service = createSpectralService(quietStore, undefined, false);
    const app = express();
    app.use(express.json());
    const pass: express.RequestHandler = (_req, _res, next) => next();
    new Function("app", "optionalAuth", "z", "spectralEncodeSchema", "spectralJson", "storage", "logAction",
      "RATE_LIMIT_MAX_REQUESTS", "RATE_LIMIT_WINDOW_MS", javascript)(
      app, pass, z, spectralEncodeSchema,
      (path: string, init: { method: string; body: string }) => service.handle(init.method, path, JSON.parse(init.body)),
      { checkRateLimit: async () => true, incrementRateLimit: async () => {} }, async () => {}, 100, 60_000,
    );
    server = createServer(app);
    const url = `http://127.0.0.1:${await listen(server)}/api/wnsp/transmit`;
    const send = async (body: unknown) => {
      const response = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() as any };
    };
    expect(await send({ text: "Hello" })).toMatchObject({
      status: 200,
      body: { spectral_hash: "185f8db32271fe25", summary: { characters: 5 } },
    });
    expect(await send({ text: "a".repeat(10_000) })).toMatchObject({ status: 200, body: { summary: { characters: 10_000 } } });
    for (const body of [{ text: "a".repeat(10_001) }, { text: "" }, { content: "Hello" }]) {
      expect((await send(body)).status).toBe(400);
    }
  }, 60_000);
});
