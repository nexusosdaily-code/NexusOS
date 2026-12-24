import { afterEach, expect, it } from "vitest";
import express from "express";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { startupPreview } from "./startup-preview";

let server: Server | undefined;
afterEach(async () => {
  if (!server) return;
  server.closeAllConnections();
  await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

it("serves a non-cached, automatically retrying browser page then hands off when ready", async () => {
  let ready = false;
  const app = express();
  app.get("/", startupPreview(() => ready));
  app.get("/", (_req, res) => res.send("application ready"));
  server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const loading = await fetch(origin, { headers: { Accept: "text/html" } });
  expect(loading.status).toBe(200);
  expect(loading.headers.get("cache-control")).toBe("no-store");
  expect(loading.headers.get("retry-after")).toBe("2");
  expect(loading.headers.get("content-type")).toContain("text/html");
  const html = await loading.text();
  expect(html).toContain('<meta http-equiv="refresh" content="2">');
  expect(html).toContain("NexusOS is starting");
  expect(html).not.toContain("<script");
  ready = true;
  const loaded = await fetch(origin, { headers: { Accept: "text/html" } });
  expect(await loaded.text()).toBe("application ready");
});

it("preserves plain-text health checks and empty HEAD responses during boot", async () => {
  const app = express();
  app.get("/", startupPreview(() => false));
  server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const probe = await fetch(origin);
  expect(probe.status).toBe(200);
  expect(await probe.text()).toBe("ok");
  expect(probe.headers.get("cache-control")).toBe("no-store");
  const head = await fetch(origin, { method: "HEAD", headers: { Accept: "text/html" } });
  expect(head.status).toBe(200);
  expect(await head.text()).toBe("");
});
