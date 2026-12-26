import express from "express";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { DemoStore, Rejected } from "./store";

/** Standalone fixture only. Never imported by server/index or production routes. */
export async function startDemo(pool: Pool, assets: Map<string, string | Uint8Array>, port = 0, visible = false) {
  const store = new DemoStore(pool);
  await store.initialize();
  const sessions = new Map<string, string>();
  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'self'");
    res.setHeader("X-Content-Type-Options", "nosniff"); next();
  });
  app.use(express.json({ limit: "32kb", strict: true }));
  const server = createServer(app);
  let base = "";
  const actorFor = (req: express.Request) => {
    const token = req.headers.cookie?.split(";").map(x => x.trim()).find(x => x.startsWith("demo_session="))?.slice(13);
    return token ? sessions.get(token) ?? "" : "";
  };
  app.use("/demo-api", async (req, res) => {
    try {
      // Externally proxied requests are for visual inspection only; mutations
      // deliberately require the exact local origin of this disposable service.
      if (req.method === "POST" && req.headers.origin !== base) throw new Rejected("Same-origin local fixture action required", 403);
      if (req.path === "/session") {
        if (req.method === "POST") {
          if (!["alice", "bob", "mallory"].includes(req.body.actor)) throw new Rejected("Unknown synthetic identity", 400);
          const old = req.headers.cookie?.split(";").map(x => x.trim()).find(x => x.startsWith("demo_session="))?.slice(13);
          if (old) sessions.delete(old);
          const token = randomBytes(32).toString("hex"); sessions.set(token, req.body.actor);
          res.setHeader("Set-Cookie", `demo_session=${token}; HttpOnly; SameSite=Strict; Path=/`);
          res.json({ actor: req.body.actor }); return;
        }
        if (req.method === "GET") { res.json({ actor: actorFor(req) }); return; }
      }
      if (visible && req.method !== "GET") throw new Rejected("Read-only visual inspection; use the isolated native runner for transfers", 403);
      if (req.method === "GET" && req.path === "/blocks") { res.json(await store.publicBlocks()); return; }
      const actor = actorFor(req);
      if (!actor) throw new Rejected("Choose a synthetic session", 401);
      if (req.headers["x-demo-owner"] !== actor) throw new Rejected("Expected account changed", 409);
      if (req.method === "GET" && req.path === "/operations") { res.json(await store.list(actor)); return; }
      if (req.method === "POST" && req.path === "/admit") {
        if (Object.keys(req.body).sort().join(",") !== "permission,selection,source" ||
            typeof req.body.source !== "string" || !req.body.selection || req.body.permission !== true ||
            Object.keys(req.body.selection).sort().join(",") !== "digest,id,name,recipient,size")
          throw new Rejected("Invalid admission or unsupported supplied bytecode; compile source under the named profile", 400);
        res.json(await store.admit(actor, req.body.source, req.body.selection, req.body.permission)); return;
      }
      if (req.method === "POST" && req.path === "/fault") {
        if (actor !== "alice" || !["none", "receipt", "inclusion"].includes(req.body.fault)) throw new Rejected("Fixture fault unavailable", 403);
        store.fault = req.body.fault; res.json({ fault: store.fault }); return;
      }
      const match = req.path.match(/^\/(accept|verify|ack|recover|cancel|signal|signals)\/([a-f0-9-]{36})$/);
      if (!match) throw new Rejected("Unknown fixture route", 404);
      const [, action, id] = match;
      if (req.method === "GET" && action === "signals") {
        const after = Number(req.query.after ?? 0);
        if (!Number.isSafeInteger(after) || after < 0) throw new Rejected("Invalid signal cursor", 400);
        res.json(await store.signals(actor, id, after)); return;
      }
      if (req.method !== "POST") throw new Rejected("Method not allowed", 405);
      let result: unknown;
      switch (action) {
        case "accept": result = await store.accept(actor, id); break;
        case "verify": result = await store.verify(actor, id, req.body.size, req.body.digest); break;
        case "ack": result = await store.acknowledge(actor, id, req.body.token); break;
        case "recover": result = await store.recover(actor, id); break;
        case "cancel": result = await store.cancel(actor, id); break;
        case "signal": {
          validateLocalSignal(req.body);
          await store.signal(actor, id, req.body); result = { accepted: true }; break;
        }
        default: throw new Rejected("Method not allowed", 405);
      }
      res.json(result);
    } catch (error) {
      res.status(error instanceof Rejected ? error.status : 400).json({
        error: error instanceof Rejected ? error.message : "Compiler, validation or persistence rejected this fixture action",
      });
    }
  });
  app.use((req, res) => {
    const file = assets.get(req.path === "/" ? "/index.html" : req.path);
    if (req.method !== "GET" || !file) { res.status(404).end(); return; }
    const output = visible && req.path === "/" ? Buffer.from(file).toString("utf8").replace("<body>", '<body data-read-only="true">') : file;
    res.type(req.path === "/" ? "html" : req.path.endsWith(".css") ? "css" : "js").send(Buffer.from(output));
  });
  server.on("upgrade", (_req, socket) => socket.destroy());
  await new Promise<void>(resolve => server.listen(port, visible ? "0.0.0.0" : "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { server, store, base, close: async () => { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); } };
}

export function validateLocalSignal(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Rejected("Invalid signal", 400);
  const signal = value as Record<string, unknown>;
  const local = (candidate: string) => {
    if (candidate === "") return;
    const parts = candidate.replace(/^a=/, "").trim().split(/\s+/);
    if (!parts[0].startsWith("candidate:") || !["127.0.0.1", "::1"].includes(parts[4]) ||
        parts[6] !== "typ" || parts[7] !== "host" || parts.includes("raddr")) throw new Rejected("Only loopback host ICE is permitted", 403);
  };
  if (typeof signal.sdp === "string" && ["offer", "answer"].includes(String(signal.type))) {
    if (signal.sdp.length > 16384 || /\b(?:stun|turn):/i.test(signal.sdp)) throw new Rejected("Invalid local SDP", 400);
    for (const line of signal.sdp.split(/\r?\n/)) if (line.startsWith("a=candidate:")) local(line);
  } else if (typeof signal.candidate === "string") local(signal.candidate);
  else throw new Rejected("Unsupported signal shape", 400);
}
