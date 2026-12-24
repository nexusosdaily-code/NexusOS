import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import fs from "node:fs";
import { request, type Server } from "node:http";
import { join } from "node:path";
import { isPublicSpaPath, serveStatic } from "./static";
import { ROUTE_META } from "./seo-meta";
import { LIVE_DEVICE_FIELD_TESTS as fieldTests } from "@shared/live-device-field-tests";
import { LIVE_BROADCAST_HISTORY as broadcastHistory } from "@shared/live-broadcast-history";

// Exercise only the static HTTP layer; never initialise application workers or a DB.
vi.mock("./storage", () => ({ storage: {} }));

const servers: Server[] = [];
const shell = '<!doctype html><html><head><title>Fixture</title></head><body><div id="root"></div></body></html>';

async function probe(path: string, host = "wnsp.io") {
  const distPath = join(__dirname, "public");
  const exists = fs.existsSync.bind(fs);
  const read = fs.readFileSync.bind(fs);
  vi.spyOn(fs, "existsSync").mockImplementation(file =>
    String(file) === distPath || exists(file));
  vi.spyOn(fs, "readFileSync").mockImplementation(((file: fs.PathOrFileDescriptor, options: unknown) =>
    String(file) === join(distPath, "index.html") ? shell : read(file, options as never)
  ) as typeof fs.readFileSync);
  const app = express();
  serveStatic(app);
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  return new Promise<{ status: number; body: string; headers: import("node:http").IncomingHttpHeaders }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, headers: { Host: host } }, res => {
      let body = "";
      res.on("data", chunk => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode!, body, headers: res.headers }));
    });
    req.on("error", reject);
    req.end();
  });
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve()));
  }
  vi.restoreAllMocks();
});

describe("offline sharing and simulator direct links", () => {
  it.each([
    ["/p2p-terminal", "Bluetooth &amp; Offline Sharing"],
    ["/p2p-sync-simulator", "P2P Sync Simulator"],
  ])("serves %s directly without making it indexable", async (path, title) => {
    const result = await probe(path);
    expect(result.status).toBe(200);
    expect(result.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(result.body).toContain(`<title>${title} — NexusOS</title>`);
    expect(result.body).toContain(`rel="canonical" href="https://wnsp.io${path}"`);
    expect((await probe(`${path}/unknown`)).status).toBe(404);
  });
});

describe("public live guide direct links and crawler disclosure", () => {
  it.each(["/live-guide", "/live-guide/", "/live-guide?source=shared-link"])(
    "serves %s with HTTP 200 and the guide canonical", async path => {
      const result = await probe(path);
      expect(result.status).toBe(200);
      // Independent privacy checks: parity with shared text alone would also
      // accept accidentally published evidence. Never use real private fixtures.
      expect(result.body).not.toMatch(/attached_assets|Messenger_creation|Screen_Recording|NXT-NEXS|wnsp:\/\/|Ψ\s*\(/i);
      expect(result.body).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
      expect(result.body).not.toMatch(/mailto:|tel:|data:|blob:/i);
      expect(result.body).not.toMatch(/<\s*(?:img|video|audio|iframe|object|embed|source)\b/i);
      expect(result.body).toContain('rel="canonical" href="https://wnsp.io/live-guide"');
      expect(result.body).toContain('id="seo-prerender"');
      for (const text of [
        broadcastHistory.title, broadcastHistory.sameWifi, broadcastHistory.safari,
        broadcastHistory.crossNetwork, broadcastHistory.compatibility,
      ]) {
        expect(result.body).toContain(text);
      }
      expect(result.body.match(/PASS · live video and audio/g)).toHaveLength(4);
      for (const text of [
        fieldTests.title, fieldTests.displayDate, fieldTests.result.summary,
        fieldTests.limitations, fieldTests.history, fieldTests.privacy,
      ]) {
        expect(result.body).toContain(text);
      }
      expect(result.body).toContain(`datetime="${fieldTests.date}"`);
      for (const test of fieldTests.tests) {
        expect(result.body).toContain(`<li>${fieldTests.result.label}: ${test.setup}. ${test.network} ${test.evidence}</li>`);
      }
    });

  it("does not accidentally expose private screens or unknown guide subpaths as public", () => {
    expect(isPublicSpaPath("/live-guide")).toBe(true);
    for (const path of ["/live-guide/unknown", "/wallet", "/wave-vault", "/settings"]) {
      expect(isPublicSpaPath(path)).toBe(false);
    }
  });

  it("serves the WLS Files sign-in shell on direct visits without indexing or caching it", async () => {
    const result = await probe("/workspace/wls-files");
    expect(result.status).toBe(200);
    expect(isPublicSpaPath("/workspace/wls-files")).toBe(false);
    expect(result.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(result.headers["cache-control"]).toBe("no-store");
    expect(result.headers["referrer-policy"]).toBe("no-referrer");
    expect((await probe("/workspace/wls-files/unknown")).status).toBe(404);
  });

  it("still returns HTTP 404 for unknown guide subpaths", async () => {
    expect((await probe("/live-guide/unknown")).status).toBe(404);
  });

  it("preserves root-only microsite restrictions", async () => {
    expect((await probe("/live-guide", "spectralmirror.io")).status).toBe(404);
  });

  it("keeps non-JavaScript evidence consistent with the participant-confirmed passes", () => {
    const body = ROUTE_META["/live-guide"].bodyHtml!;
    expect(body).toContain("29 October 2026");
    expect(body).toContain("confirmed by the participants");
    for (const [setup, network] of [
      ["Samsung Chrome → iPhone Chrome", "Samsung on mobile data; iPhone on Wi-Fi."],
      ["iPhone Chrome → Samsung Chrome", "iPhone on Wi-Fi; Samsung on mobile data."],
      ["iPhone → iPad", "iPad provided a hotspot to the iPhone."],
      ["iPad → iPhone", "iPad on Wi-Fi; iPhone on mobile data."],
    ]) {
      expect(body).toContain(`${setup}. ${network}`);
    }
    expect(body.match(/Browser pairing was not independently established for this test/g)).toHaveLength(2);
    expect(body).toContain("subsequent retests passed with live video and audio");
    expect(body).not.toContain("failure remains unresolved");
    expect(body).not.toContain("different-network delivery remain unverified");
    expect(body).toContain("not proof of operator-inaccessible confidentiality or zero tracking");
    expect(body).toContain("No guaranteed emergency or background delivery");
  });

  it("keeps crawler summaries free of private contacts and non-navigation links", () => {
    const body = ROUTE_META["/live-guide"].bodyHtml!;
    expect(body).not.toMatch(/attached_assets|Messenger_creation|Screen_Recording|NXT-NEXS|wnsp:\/\/|Ψ\s*\(/i);
    expect(body).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    // Nine digits, not characters: public ISO dates are not phone numbers.
    expect(body).not.toMatch(/\+?(?:\d[ ().-]*){8,}\d/);
    expect(body).not.toMatch(/mailto:|tel:|data:|blob:/i);
    expect(body).not.toMatch(/<\s*(?:img|video|audio|iframe|object|embed|source)\b/i);
    expect(body).not.toMatch(/\.(?:png|jpe?g|gif|webp|mp4|mov|webm|mp3|wav)\b/i);
    // Strip only the approved public destination, so even a plain-text evidence
    // URL (not just an anchor) is rejected. Canonical/OG links live outside bodyHtml.
    expect(body.replaceAll('href="https://wnsp.io/streaming"', "")).not.toMatch(/https?:|www\./i);
    const links = [...body.matchAll(/\bhref\s*=\s*["']([^"']*)["']/gi)];
    expect(links.length).toBeGreaterThan(0);
    for (const [, href] of links) {
      expect(href).toBe("https://wnsp.io/streaming");
    }
  });
});
