import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, request, type Server } from "node:http";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, open, readFile, rm, stat } from "node:fs/promises";
import { createConnection, type Socket } from "node:net";
import { join, resolve } from "node:path";
import type { Duplex } from "node:stream";
import express from "express";
import cookieParser from "cookie-parser";
import { build } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { chromium, type Browser } from "playwright-core";
import { SessionSockets } from "./session-sockets";
import { registerP2PFileChannel } from "./p2p-file-channel";
import { P2P_MAX_FILE_BYTES } from "@shared/p2p-files";

const signalingPath = "/ws/p2p-files";

// A loopback-only reverse proxy. Keep the native handshake (including Host,
// Origin and the synthetic cookie) and tunnel bytes without decoding frames.
async function startSignalingProxy(appOrigin: string) {
  const target = { host: "127.0.0.1", port: Number(new URL(appOrigin).port) };
  const waiting = new Map<Duplex, () => void>();
  const tunnels = new Map<Duplex, Socket>();
  let dropFirst = true;
  let forwarding = false;
  const proxy = createServer((req, res) => {
    const upstream = request({ ...target, method: req.method, path: req.url, headers: req.headers, agent: false }, reply => {
      res.writeHead(reply.statusCode!, reply.headers);
      reply.pipe(res);
    });
    upstream.on("error", () => res.destroy());
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  });
  proxy.on("upgrade", (req, client, head) => {
    client.on("error", () => client.destroy());
    client.once("close", () => {
      waiting.delete(client);
      tunnels.get(client)?.destroy();
      tunnels.delete(client);
    });
    if (req.url !== signalingPath) { client.destroy(); return; }
    if (dropFirst) {
      dropFirst = false;
      client.destroy(); // No upstream socket or upgrade was sent.
      return;
    }
    const forward = () => {
      if (client.destroyed) return;
      const upstream = createConnection(target);
      tunnels.set(client, upstream);
      upstream.on("error", () => upstream.destroy());
      upstream.once("close", () => client.destroy());
      const headers = [];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        headers.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      }
      upstream.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${headers.join("\r\n")}\r\n\r\n`);
      if (head.length) upstream.write(head);
      client.pipe(upstream).pipe(client);
    };
    if (forwarding) forward();
    else waiting.set(client, forward);
  });
  proxy.listen(0, target.host);
  await once(proxy, "listening");
  const bound = proxy.address();
  if (!bound || typeof bound === "string") throw new Error("Expected a loopback TCP proxy");
  return {
    origin: `http://${target.host}:${bound.port}`,
    firstUpgradeDropped: () => !dropFirst,
    resumeUpgrades() {
      forwarding = true;
      for (const forward of waiting.values()) forward();
      waiting.clear();
    },
    dropReadyTunnel() {
      expect(tunnels.size).toBe(1);
      forwarding = false;
      for (const [client, upstream] of tunnels) { client.destroy(); upstream.destroy(); }
    },
    async close() {
      const closed = new Promise<void>((done, reject) => proxy.close(error => error ? reject(error) : done()));
      proxy.closeAllConnections(); // Node's HTTP cleanup does not include upgraded sockets.
      for (const client of waiting.keys()) client.destroy();
      for (const [client, upstream] of tunnels) { client.destroy(); upstream.destroy(); }
      await closed;
    },
  };
}

describe.skipIf(process.env.WNSP_P2P_BROWSER_TEST !== "1")("isolated real WebRTC UI", () => {
  let browser: Browser, server: Server, registry: SessionSockets;
  let channel: ReturnType<typeof registerP2PFileChannel>, origin: string;
  const muted = new Map<string, boolean>();
  const records = ["a", "b", "c"].map(id => ({ id, userId: id, expiresAt: new Date(Date.now() + 600_000) }));
  const address = (id: string) => `wnsp://Ψ(12,3,H)/${id}`;
  beforeAll(async () => {
    // Bundle the actual component, hook and byte-transfer engine. Only the auth
    // provider is replaced, in this ephemeral fixture; no app bypass is added.
    // The "legacy" bundle stands in for a device from before content channels:
    // its hook neither advertises them nor hands a channel mode to the connection.
    const bundleFixture = async (base: string, legacy: boolean) => {
      const bundle = await build({
        configFile: false, publicDir: false, logLevel: "warn", base, esbuild: { jsx: "automatic" },
        // Tailwind runs through its Vite plugin below; skip the workspace PostCSS file.
        css: { postcss: { plugins: [] } },
        resolve: { alias: { "@": resolve("client/src"), "@shared": resolve("shared") } },
        build: { write: false, minify: false, target: "es2022",
          rollupOptions: { input: "fixture:p2p-ui", output: { entryFileNames: "fixture.js" } } },
        plugins: [{ name: "synthetic-auth-only", enforce: "pre",
          resolveId(id) {
            if (id === "fixture:p2p-ui") return "\0p2p-ui";
            if (/(?:^|[\\/])use-auth(?:\.tsx?)?$/.test(id)) return "\0synthetic-auth";
          },
          load(id) {
            if (id === "\0synthetic-auth") return `export const useAuth=()=>({user:{id:window.fixtureUser},isAuthenticated:true,isLoading:false});`;
            // The app stylesheet is emitted as a separate asset and linked only by
            // pages that opt in (?styled=1), so layout checks see the real classes.
            if (id === "\0p2p-ui") return `import ${JSON.stringify(resolve("client/src/index.css"))};
              import React from "react"; import {createRoot} from "react-dom/client";
              import Panel from ${JSON.stringify(resolve("client/src/components/p2p-file-exchange.tsx"))};
              window.fixtureUser=document.getElementById("root").dataset.user;
              const NativePeer=window.RTCPeerConnection;
              window.RTCPeerConnection=class extends NativePeer {constructor(){super({iceServers:[]})}};
              createRoot(document.getElementById("root")).render(React.createElement(Panel));`;
          },
          transform(code, id) {
            if (!legacy || !/[\\/]hooks[\\/]use-p2p-files\.ts$/.test(id)) return;
            // Fail loudly if the hook changes shape, rather than silently testing an up-to-date device.
            const adverts = code.match(/\n\s*contentChannels: P2P_CONTENT_CHANNELS_VERSION,?/g) ?? [];
            const mode = "...(pq && contentChannels ? { contentChannels } : {}),";
            if (adverts.length !== 4 || code.split(mode).length !== 2) {
              throw new Error(`Legacy fixture transform no longer matches use-p2p-files.ts (${adverts.length} adverts)`);
            }
            return code.replace(/\n\s*contentChannels: P2P_CONTENT_CHANNELS_VERSION,?/g, "").replace(mode, "");
          },
        }, tailwindcss()],
      });
      if (Array.isArray(bundle) || !("output" in bundle)) throw new Error("Unexpected fixture build output");
      return bundle.output.map(item => [base + item.fileName, item.type === "chunk" ? item.code : item.source] as const);
    };
    const current = await bundleFixture("/", false);
    const legacy = await bundleFixture("/legacy/", true);
    const assets = new Map([...current, ...legacy]);
    expect(current.filter(([path]) => /p2p-integrity\.worker-.*\.js$/.test(path))).toHaveLength(1);
    expect(legacy.filter(([path]) => /p2p-integrity\.worker-.*\.js$/.test(path))).toHaveLength(1);
    // The legacy hook must really omit the advertisement and the channel mode.
    const legacyCode = legacy.map(([, code]) => typeof code === "string" ? code : "").join("\n");
    expect(legacyCode).not.toMatch(/contentChannels: P2P_CONTENT_CHANNELS_VERSION/);
    expect(current.map(([, code]) => typeof code === "string" ? code : "").join("\n")).toMatch(/contentChannels: P2P_CONTENT_CHANNELS_VERSION/);
    const stylesheets = current.map(([path]) => path).filter(path => path.endsWith(".css"));
    expect(stylesheets).toHaveLength(1);
    const app = express(); app.use(express.json(), cookieParser());
    app.get("/fixture/:id", (req, res) => {
      if (!["a", "b", "c"].includes(req.params.id)) { res.sendStatus(404); return; }
      const styled = req.query.styled === "1";
      res.setHeader("Content-Security-Policy", `default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src ${styled ? "'self' " : ""}'unsafe-inline'`);
      res.cookie("auth_token", req.params.id, { httpOnly: true, sameSite: "lax" });
      res.send(`<html><head>${styled ? `<link rel="stylesheet" href="${stylesheets[0]}">` : ""}</head>
        <body style="background:#0f172a;color:white"><div id="root" data-user="${req.params.id}"></div>
        <script type="module" src="${req.query.legacy === "1" ? "/legacy/" : "/"}fixture.js"></script></body></html>`);
    });
    app.use((req, res, next) => {
      const asset = assets.get(req.path);
      if (asset === undefined) { next(); return; }
      res.type(req.path.endsWith(".css") ? "text/css" : "application/javascript").send(typeof asset === "string" ? asset : Buffer.from(asset));
    });
    app.put("/api/p2p/files/settings", (req, res) => {
      const id = req.cookies.auth_token;
      muted.set(id, req.body.muted);
      channel.settingsChanged(id, req.body.muted);
      res.json({ muted: req.body.muted });
    });
    server = createServer(app);
    registry = new SessionSockets(async ids => records.filter(row => ids.includes(row.id)));
    channel = registerP2PFileChannel(server, registry, {
      session: async token => records.find(row => row.id === token),
      settings: async id => ({ address: address(id), muted: muted.get(id) ?? false }),
      resolve: async value => {
        const row = records.find(row => address(row.id) === value);
        if (!row) throw new Error("Unknown address");
        return { userId: row.id, address: value };
      },
    });
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    origin = `http://127.0.0.1:${(server.address() as any).port}`;
    browser = await chromium.launch({ executablePath: "/repl/tools/bin/chromium", headless: true,
      env: Object.fromEntries(["HOME", "PATH", "TMPDIR", "XDG_CACHE_HOME", "LANG"]
        .filter(key => process.env[key]).map(key => [key, process.env[key]!])),
      args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  }, 30_000);
  afterAll(async () => {
    await browser?.close(); registry?.dispose(); channel?.close();
    if (server) {
      for (const ws of channel.wss.clients) ws.terminate();
      server.closeAllConnections();
      await new Promise<void>(done => server.close(() => done()));
    }
  });

  it("distinguishes proxy drops before upgrade and after ready, counting only the app-observed lifecycle", async () => {
    const context = await browser.newContext({ serviceWorkers: "block" });
    let proxy: Awaited<ReturnType<typeof startSignalingProxy>> | undefined;
    let appUpgrades = 0;
    const observeUpgrade = () => { appUpgrades++; };
    server.on("upgrade", observeUpgrade);
    try {
      const fixture = proxy = await startSignalingProxy(origin);
      const page = await context.newPage();
      const errors: string[] = [];
      let offOriginRequests = 0;
      const socketUrls = new Set<string>();
      await context.route("**/*", route => {
        if (new URL(route.request().url()).origin === fixture.origin) return route.continue();
        offOriginRequests++;
        return route.abort();
      });
      page.on("pageerror", error => errors.push(error.message));
      page.on("websocket", socket => socketUrls.add(socket.url()));
      const connected = page.getByRole("status").filter({ hasText: /^Peer network connected$/ });
      const beforeReady = page.getByRole("alert").filter({ hasText: /^P2P signaling did not become ready\. Trying to reconnect…$/ });
      const afterReady = page.getByRole("alert").filter({ hasText: /^P2P signaling disconnected\. Trying to reconnect…$/ });
      const baseline = channel.signalingHealth().counts;

      await page.goto(fixture.origin + "/fixture/a");
      await beforeReady.waitFor({ timeout: 5_000 });
      expect(fixture.firstUpgradeDropped()).toBe(true);
      expect(appUpgrades).toBe(0);
      expect(channel.wss.clients.size).toBe(0);
      expect(channel.signalingHealth().counts).toEqual(baseline);
      expect(await connected.isVisible()).toBe(false);
      expect(await afterReady.isVisible()).toBe(false);

      fixture.resumeUpgrades();
      await connected.waitFor({ timeout: 5_000 });
      expect(appUpgrades).toBe(1);
      const readyCounts = { ...baseline, ready_sent: baseline.ready_sent + 1 };
      await expect.poll(() => channel.signalingHealth().counts).toEqual(readyCounts);
      expect(await beforeReady.isVisible()).toBe(false);

      fixture.dropReadyTunnel();
      await afterReady.waitFor({ timeout: 5_000 });
      expect(await connected.isVisible()).toBe(false);
      expect(await beforeReady.isVisible()).toBe(false);
      expect(appUpgrades).toBe(1);
      const droppedCounts = { ...readyCounts, transport_disconnected: baseline.transport_disconnected + 1 };
      await expect.poll(() => channel.wss.clients.size).toBe(0);
      await expect.poll(() => channel.signalingHealth().counts).toEqual(droppedCounts);

      fixture.resumeUpgrades();
      await connected.waitFor({ timeout: 5_000 });
      expect(appUpgrades).toBe(2);
      await expect.poll(() => channel.signalingHealth().counts).toEqual({
        ...droppedCounts, ready_sent: baseline.ready_sent + 2,
      });
      expect(await afterReady.isVisible()).toBe(false);
      expect([...socketUrls]).toEqual([`${fixture.origin.replace(/^http/, "ws")}${signalingPath}`]);
      expect(offOriginRequests).toBe(0);
      expect(errors).toEqual([]);
    } finally {
      server.off("upgrade", observeUpgrade);
      try { await context.close(); }
      finally { await proxy?.close(); }
    }
  }, 30_000);

  it("transfers an 8 MiB MP4-named binary file, verifies exact downloaded bytes, then tests broadcast mute", async () => {
    const senderContext = await browser.newContext();
    const receiverContext = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
    const thirdContext = await browser.newContext();
    const sender = await senderContext.newPage(), receiver = await receiverContext.newPage(), third = await thirdContext.newPage();
    const external: string[] = [], errors: string[] = [];
    for (const context of [senderContext, receiverContext, thirdContext]) await context.route("**/*", route => {
      if (new URL(route.request().url()).origin !== origin) { external.push(route.request().url()); return route.abort(); }
      return route.continue();
    });
    for (const page of [sender, receiver, third]) page.on("pageerror", error => errors.push(error.message));
    await Promise.all([sender.goto(origin + "/fixture/a"), receiver.goto(origin + "/fixture/b"), third.goto(origin + "/fixture/c")]);
    const bytes = Buffer.alloc(8 * 1024 * 1024);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 17) % 256;
    await sender.getByTestId("p2p-file-input").setInputFiles({ name: "synthetic-video.mp4", mimeType: "video/mp4", buffer: bytes });
    await sender.getByTestId("p2p-recipient").fill(address("b"));
    await sender.waitForSelector('[data-testid="p2p-send"]:not([disabled])');
    await sender.getByTestId("p2p-send").click();
    await receiver.getByTestId("p2p-receive-tab").click();
    await receiver.getByRole("button", { name: /^Accept/ }).click();
    await receiver.getByRole("link", { name: "Download received file" }).waitFor({ timeout: 60_000 });
    await sender.getByText("Receiver confirmed completion", { exact: true }).waitFor({ timeout: 10_000 });
    await receiver.getByText("Integrity verified: SHA-256 + Merkle", { exact: true }).waitFor();
    await receiver.getByRole("spinbutton", { name: "Chunk index for synthetic-video.mp4" }).fill("64");
    await receiver.getByRole("button", { name: "Verify chunk", exact: true }).click();
    await receiver.getByRole("status").filter({ hasText: "Chunk 64: verified" }).waitFor();
    await mkdir("generated-artifacts/p2p-integrity-ui", { recursive: true });
    await receiver.screenshot({ path: "generated-artifacts/p2p-integrity-ui/verified-download.png", fullPage: true });
    const downloaded = receiver.waitForEvent("download");
    await receiver.getByRole("link", { name: "Download received file" }).click();
    const download = await downloaded;
    const path = await download.path();
    expect(path).not.toBeNull();
    const actual = await readFile(path!);
    expect(actual.length).toBe(bytes.length);
    expect(createHash("sha256").update(actual).digest("hex")).toBe(createHash("sha256").update(bytes).digest("hex"));

    await receiver.getByTestId("p2p-mute").click();
    await receiver.waitForFunction(() => document.querySelector('[data-testid="p2p-mute"]')?.getAttribute("aria-checked") === "false");
    expect(external).toEqual([]); expect(errors).toEqual([]);
    await sender.getByTestId("p2p-file-input").setInputFiles({ name: "music.any-format", mimeType: "", buffer: Buffer.from("broadcast sample") });
    await sender.getByTestId("p2p-broadcast-mode").click();
    await sender.getByTestId("p2p-send").click();
    await third.getByTestId("p2p-receive-tab").click();
    await third.getByRole("button", { name: /^Accept/ }).waitFor();
    expect(await receiver.getByRole("button", { name: /^Accept/ }).count()).toBe(0);
    await third.getByRole("button", { name: /^Decline/ }).click();
    await sender.getByText("Declined", { exact: true }).waitFor();
    await receiver.reload();
    await receiver.getByTestId("p2p-receive-tab").click();
    await receiver.waitForFunction(() => document.querySelector('[data-testid="p2p-mute"]')?.getAttribute("aria-checked") === "false");
    await Promise.all([senderContext.close(), receiverContext.close(), thirdContext.close()]);
  }, 90_000);

  it("shows the separate sealed channels line on both devices after a transfer with a mid-transfer note, without overflow at 360px", async () => {
    const senderContext = await browser.newContext({ serviceWorkers: "block" });
    const receiverContext = await browser.newContext({ serviceWorkers: "block", viewport: { width: 360, height: 740 }, acceptDownloads: true });
    const fixtures = resolve("generated-artifacts/p2p-integrity-ui");
    await mkdir(fixtures, { recursive: true });
    const dir = await mkdtemp(join(fixtures, "content-channels-"));
    try {
      // Large enough that the live note is sent while chunks are still moving.
      // A long title with spaces once made the whole page wider than a phone screen.
      const name = "The Synthetic Movie Rap Music Video Remix Extended Edition With A Very Long Title (1080p).bin";
      const sourcePath = join(dir, name);
      const source = await open(sourcePath, "wx");
      const size = 48 * 1024 * 1024;
      try {
        const chunk = Buffer.alloc(64 * 1024, 0x3c);
        for (let i = 0; i < size / chunk.length; i++) { chunk.writeUInt32LE(i); await source.writeFile(chunk); }
      } finally { await source.close(); }

      const external: string[] = [], errors: string[] = [];
      for (const context of [senderContext, receiverContext]) await context.route("**/*", route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        external.push(route.request().url());
        return route.abort();
      });
      const sender = await senderContext.newPage(), receiver = await receiverContext.newPage();
      for (const page of [sender, receiver]) page.on("pageerror", error => errors.push(error.message));
      await Promise.all([sender.goto(origin + "/fixture/a"), receiver.goto(origin + "/fixture/b?p2p=receive&styled=1")]);
      await Promise.all([sender, receiver].map(page => page.getByText("Peer network connected", { exact: true }).waitFor()));
      await sender.getByTestId("p2p-file-input").setInputFiles(sourcePath);
      await sender.getByTestId("p2p-recipient").fill(address("b"));
      await sender.getByTestId("p2p-send").click();
      await receiver.getByRole("button", { name: /^Accept/ }).click();

      // Live note from the sender while the transfer is still open.
      const noteText = "Mid-transfer note on the sealed notes channel";
      const noteInput = sender.getByRole("textbox", { name: `Encrypted note for ${name}`, exact: true });
      // The fixture has no stylesheet, so the empty bar is zero-height; wait on its value instead.
      await sender.waitForFunction(label => {
        const value = Number(document.querySelector(`[role="progressbar"][aria-label="${label}"]`)?.getAttribute("aria-valuenow"));
        return value > 0 && value < 50;
      }, `Transfer progress for ${name}`, { timeout: 20_000 });
      await noteInput.fill(noteText);
      await sender.getByRole("button", { name: "Send note", exact: true }).click();
      const receivedNotes = receiver.getByLabel(`Encrypted notes for ${name}`, { exact: true });
      await receivedNotes.getByText(noteText, { exact: true }).waitFor({ timeout: 30_000 });
      await receivedNotes.getByText("Received note", { exact: true }).waitFor();
      await sender.getByText(/^Verified −k receipt/).first().waitFor({ timeout: 30_000 });
      // The note really was delivered mid-transfer: the file had not completed yet.
      expect(await receiver.getByRole("link", { name: "Download received file" }).count()).toBe(0);

      await receiver.getByRole("link", { name: "Download received file" }).waitFor({ timeout: 90_000 });
      await sender.getByText("Receiver confirmed completion", { exact: true }).waitFor({ timeout: 10_000 });

      const expected = "Separate sealed channels: file, notes, control";
      const lineIds: string[] = [];
      for (const page of [sender, receiver]) {
        const line = page.locator('[data-testid^="p2p-content-channels-"]');
        expect(await line.count()).toBe(1);
        expect((await line.textContent())?.trim()).toBe(expected);
        expect(await line.isVisible()).toBe(true);
        lineIds.push((await line.getAttribute("data-testid"))!);
        expect(await page.getByText("Separate sealed channels not used", { exact: false }).count()).toBe(0);
      }
      expect(lineIds[0]).toMatch(/^p2p-content-channels-.+/);
      expect(lineIds[1]).toMatch(/^p2p-content-channels-.+/);

      // Small Android width: the line stays inside its card and the page does not scroll sideways.
      const layout = await receiver.getByTestId(lineIds[1]).evaluate(element => {
        const rect = element.getBoundingClientRect();
        const card = element.parentElement!.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          left: rect.left, right: rect.right, cardLeft: card.left, cardRight: card.right,
          scrollWidth: element.scrollWidth, clientWidth: element.clientWidth,
          docScrollWidth: document.documentElement.scrollWidth, viewport: window.innerWidth,
          whiteSpace: style.whiteSpace, overflowWrap: style.overflowWrap,
          lines: Math.round(rect.height / parseFloat(style.lineHeight)),
        };
      });
      expect(layout.viewport).toBe(360);
      expect(layout.docScrollWidth).toBeLessThanOrEqual(360);
      expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);
      expect(layout.left).toBeGreaterThanOrEqual(layout.cardLeft);
      expect(layout.right).toBeLessThanOrEqual(layout.cardRight + 0.5);
      expect(layout.right).toBeLessThanOrEqual(360);
      expect(layout.whiteSpace).toBe("normal");
      expect(layout.overflowWrap).toBe("break-word");
      expect(layout.lines).toBeGreaterThanOrEqual(1);
      console.info("content-channels line at 360px", layout);
      await receiver.screenshot({ path: join(fixtures, "content-channels-360.png"), fullPage: true });
      // Rotating the phone, or any screen width, never needs sideways scrolling.
      for (const size of [{ width: 412, height: 915 }, { width: 915, height: 412 }, { width: 740, height: 360 }, { width: 320, height: 640 }]) {
        await receiver.setViewportSize(size);
        const widest = await receiver.evaluate(() => Math.max(document.documentElement.scrollWidth,
          ...[...document.querySelectorAll("article, [role=tablist], aside")].map(e => e.getBoundingClientRect().right)));
        expect(widest, size.width + "px wide").toBeLessThanOrEqual(size.width + 0.5);
      }
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await Promise.allSettled([senderContext.close(), receiverContext.close()]);
      await rm(dir, { force: true, recursive: true });
    }
  }, 150_000);

  it("shows only the notes and control sealed channels on both devices for a standalone encrypted note", async () => {
    const senderContext = await browser.newContext({ serviceWorkers: "block" });
    const receiverContext = await browser.newContext({ serviceWorkers: "block" });
    try {
      const external: string[] = [], errors: string[] = [];
      for (const context of [senderContext, receiverContext]) await context.route("**/*", route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        external.push(route.request().url());
        return route.abort();
      });
      const sender = await senderContext.newPage(), receiver = await receiverContext.newPage();
      for (const page of [sender, receiver]) page.on("pageerror", error => errors.push(error.message));
      await Promise.all([sender.goto(origin + "/fixture/a"), receiver.goto(origin + "/fixture/b?p2p=receive")]);
      await Promise.all([sender, receiver].map(page => page.getByText("Peer network connected", { exact: true }).waitFor()));

      // No file selected: the note alone is the transfer.
      const noteText = "Standalone note on the sealed notes channel";
      expect(await sender.getByTestId("p2p-file-input").evaluate(input => (input as HTMLInputElement).files?.length ?? 0)).toBe(0);
      await sender.getByTestId("p2p-initial-note").fill(noteText);
      await sender.getByTestId("p2p-recipient").fill(address("b"));
      await sender.getByRole("button", { name: "Send encrypted note", exact: true }).click();
      await receiver.getByText("Standalone encrypted note · no file attached", { exact: true }).waitFor({ timeout: 20_000 });
      await receiver.getByRole("button", { name: /^Accept/ }).click();

      await receiver.getByText(noteText, { exact: true }).waitFor({ timeout: 30_000 });
      await receiver.getByText("Received note", { exact: true }).waitFor();
      await sender.getByText(/^Verified −k receipt/).first().waitFor({ timeout: 30_000 });

      const expected = "Separate sealed channels: notes, control";
      const lineIds: string[] = [];
      for (const page of [sender, receiver]) {
        const line = page.locator('[data-testid^="p2p-content-channels-"]');
        await expect.poll(async () => (await line.count()) === 1 ? (await line.textContent())?.trim() : null, { timeout: 15_000 }).toBe(expected);
        expect(await line.isVisible()).toBe(true);
        lineIds.push((await line.getAttribute("data-testid"))!);
        expect(await page.getByText("Separate sealed channels not used", { exact: false }).count()).toBe(0);
        expect((await line.textContent())?.split(":")[1]?.split(",").map(name => name.trim())).not.toContain("file");
        // A note-only session never shows a file download.
        expect(await page.getByRole("link", { name: "Download received file" }).count()).toBe(0);
      }
      expect(lineIds[0]).toMatch(/^p2p-content-channels-.+/);
      expect(lineIds[1]).toMatch(/^p2p-content-channels-.+/);
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await Promise.allSettled([senderContext.close(), receiverContext.close()]);
    }
  }, 90_000);

  it("still lists the file channel on both devices when a file is sent together with an initial note", async () => {
    const senderContext = await browser.newContext({ serviceWorkers: "block" });
    const receiverContext = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true });
    try {
      const external: string[] = [], errors: string[] = [];
      for (const context of [senderContext, receiverContext]) await context.route("**/*", route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        external.push(route.request().url());
        return route.abort();
      });
      const sender = await senderContext.newPage(), receiver = await receiverContext.newPage();
      for (const page of [sender, receiver]) page.on("pageerror", error => errors.push(error.message));
      await Promise.all([sender.goto(origin + "/fixture/a"), receiver.goto(origin + "/fixture/b?p2p=receive")]);
      await Promise.all([sender, receiver].map(page => page.getByText("Peer network connected", { exact: true }).waitFor()));

      // A small file plus the initial note field: one transfer, not a note-only session.
      const name = "initial-note-file.txt";
      const bytes = Buffer.from("small file sent together with an initial encrypted note\n".repeat(64));
      const noteText = "Initial note sent with the file";
      await sender.getByTestId("p2p-file-input").setInputFiles({ name, mimeType: "text/plain", buffer: bytes });
      await sender.getByTestId("p2p-initial-note").fill(noteText);
      await sender.getByTestId("p2p-recipient").fill(address("b"));
      const send = sender.getByTestId("p2p-send");
      await expect.poll(async () => (await send.textContent())?.trim()).toBe("Send to recipient");
      await send.click();
      await receiver.getByRole("button", { name: /^Accept/ }).click();

      await receiver.getByRole("link", { name: "Download received file" }).waitFor({ timeout: 60_000 });
      await sender.getByText("Receiver confirmed completion", { exact: true }).waitFor({ timeout: 10_000 });
      await receiver.getByText(noteText, { exact: true }).waitFor({ timeout: 30_000 });
      await receiver.getByText("Received note", { exact: true }).waitFor();

      const expected = "Separate sealed channels: file, notes, control";
      for (const page of [sender, receiver]) {
        const line = page.locator('[data-testid^="p2p-content-channels-"]');
        await expect.poll(async () => (await line.count()) === 1 ? (await line.textContent())?.trim() : null, { timeout: 15_000 }).toBe(expected);
        expect(await line.isVisible()).toBe(true);
        expect(await line.getAttribute("data-testid")).toMatch(/^p2p-content-channels-.+/);
        expect(await page.getByText("Separate sealed channels not used", { exact: false }).count()).toBe(0);
      }

      const downloaded = receiver.waitForEvent("download");
      await receiver.getByRole("link", { name: "Download received file" }).click();
      const path = await (await downloaded).path();
      expect(path).not.toBeNull();
      expect((await readFile(path!)).equals(bytes)).toBe(true);
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await Promise.allSettled([senderContext.close(), receiverContext.close()]);
    }
  }, 90_000);

  it("keeps the fresh initial note on the notes channel when a declined file offer is resent", async () => {
    const senderContext = await browser.newContext({ serviceWorkers: "block" });
    const receiverContext = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true });
    try {
      const external: string[] = [], errors: string[] = [];
      for (const context of [senderContext, receiverContext]) await context.route("**/*", route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        external.push(route.request().url());
        return route.abort();
      });
      const sender = await senderContext.newPage(), receiver = await receiverContext.newPage();
      for (const page of [sender, receiver]) page.on("pageerror", error => errors.push(error.message));
      await Promise.all([sender.goto(origin + "/fixture/a"), receiver.goto(origin + "/fixture/b?p2p=receive")]);
      await Promise.all([sender, receiver].map(page => page.getByText("Peer network connected", { exact: true }).waitFor()));

      const name = "declined-then-resent.txt";
      const bytes = Buffer.from("small file declined once and then resent with a fresh note\n".repeat(64));
      const firstNote = "First note on the declined offer";
      const secondNote = "Fresh note on the resent offer";
      const send = sender.getByTestId("p2p-send");

      // First offer: file plus initial note, declined by the receiver.
      await sender.getByTestId("p2p-file-input").setInputFiles({ name, mimeType: "text/plain", buffer: bytes });
      await sender.getByTestId("p2p-initial-note").fill(firstNote);
      await sender.getByTestId("p2p-recipient").fill(address("b"));
      await expect.poll(async () => (await send.textContent())?.trim()).toBe("Send to recipient");
      await send.click();
      await receiver.getByRole("button", { name: /^Decline/ }).click();
      await sender.getByText("Declined", { exact: true }).waitFor();
      await expect.poll(async () => receiver.getByRole("button", { name: /^Accept/ }).count()).toBe(0);
      expect(await sender.locator('[data-testid^="p2p-content-channels-"]').count()).toBe(0);
      expect(await receiver.getByText(firstNote, { exact: true }).count()).toBe(0);

      // Resend the same file with a fresh note; the receiver accepts.
      await expect.poll(async () => (await sender.getByTestId("p2p-initial-note").inputValue())).toBe("");
      await sender.getByTestId("p2p-file-input").setInputFiles({ name, mimeType: "text/plain", buffer: bytes });
      await sender.getByTestId("p2p-initial-note").fill(secondNote);
      await sender.getByTestId("p2p-recipient").fill(address("b"));
      await expect.poll(async () => (await send.textContent())?.trim()).toBe("Send to recipient");
      await send.click();
      await receiver.getByRole("button", { name: /^Accept/ }).click();

      await receiver.getByRole("link", { name: "Download received file" }).waitFor({ timeout: 60_000 });
      await sender.getByText("Receiver confirmed completion", { exact: true }).waitFor({ timeout: 10_000 });
      await receiver.getByText(secondNote, { exact: true }).waitFor({ timeout: 30_000 });
      await receiver.getByText("Received note", { exact: true }).waitFor();
      await sender.getByText(secondNote, { exact: true }).waitFor({ timeout: 30_000 });

      const expected = "Separate sealed channels: file, notes, control";
      for (const page of [sender, receiver]) {
        const line = page.locator('[data-testid^="p2p-content-channels-"]');
        await expect.poll(async () => (await line.count()) === 1 ? (await line.textContent())?.trim() : null, { timeout: 15_000 }).toBe(expected);
        expect(await line.isVisible()).toBe(true);
        expect(await page.getByText("Separate sealed channels not used", { exact: false }).count()).toBe(0);
        // The accepted transfer card carries only the fresh note, delivered and verified.
        const card = page.locator("article").filter({ has: line });
        expect(await card.count()).toBe(1);
        const notes = card.locator('[aria-label^="Encrypted notes for"] li');
        expect(await notes.count()).toBe(1);
        expect(await notes.first().getByText(secondNote, { exact: true }).count()).toBe(1);
        expect(await notes.first().getByText(/^Verified −k receipt/).count()).toBe(1);
        expect(await card.getByText(firstNote, { exact: true }).count()).toBe(0);
      }
      // The declined note never reached the receiver; on the sender it stays on the
      // declined card only, undelivered.
      expect(await receiver.getByText(firstNote, { exact: true }).count()).toBe(0);
      expect(await receiver.getByText("Received note", { exact: true }).count()).toBe(1);
      const declinedCard = sender.locator("article").filter({ has: sender.getByText("Declined", { exact: true }) });
      expect(await declinedCard.count()).toBe(1);
      expect(await declinedCard.locator('[data-testid^="p2p-content-channels-"]').count()).toBe(0);
      expect(await declinedCard.getByText(secondNote, { exact: true }).count()).toBe(0);
      expect(await declinedCard.getByText(firstNote, { exact: true }).count()).toBe(1);
      expect(await declinedCard.getByText(/^Verified −k receipt/).count()).toBe(0);

      const downloaded = receiver.waitForEvent("download");
      await receiver.getByRole("link", { name: "Download received file" }).click();
      const path = await (await downloaded).path();
      expect(path).not.toBeNull();
      expect((await readFile(path!)).equals(bytes)).toBe(true);
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await Promise.allSettled([senderContext.close(), receiverContext.close()]);
    }
  }, 120_000);

  it("still lists the file channel on both devices when a broadcast file is sent together with an initial note", async () => {
    // Broadcast offers take the null-recipient send path. Make sure the
    // receiver listens for broadcasts regardless of earlier mute tests.
    muted.set("c", false);
    const senderContext = await browser.newContext({ serviceWorkers: "block" });
    const receiverContext = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true });
    try {
      const external: string[] = [], errors: string[] = [];
      for (const context of [senderContext, receiverContext]) await context.route("**/*", route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        external.push(route.request().url());
        return route.abort();
      });
      const sender = await senderContext.newPage(), receiver = await receiverContext.newPage();
      for (const page of [sender, receiver]) page.on("pageerror", error => errors.push(error.message));
      await Promise.all([sender.goto(origin + "/fixture/a"), receiver.goto(origin + "/fixture/c?p2p=receive")]);
      await Promise.all([sender, receiver].map(page => page.getByText("Peer network connected", { exact: true }).waitFor()));
      expect(await receiver.getByTestId("p2p-mute").getAttribute("aria-checked")).toBe("true");

      const name = "broadcast-initial-note-file.txt";
      const bytes = Buffer.from("small broadcast file sent together with an initial encrypted note\n".repeat(64));
      const noteText = "Initial note sent with the broadcast file";
      await sender.getByTestId("p2p-file-input").setInputFiles({ name, mimeType: "text/plain", buffer: bytes });
      await sender.getByTestId("p2p-initial-note").fill(noteText);
      const mode = sender.getByTestId("p2p-broadcast-mode");
      await mode.click();
      expect(await mode.getAttribute("aria-checked")).toBe("true");
      expect(await sender.getByTestId("p2p-recipient").isDisabled()).toBe(true);
      const send = sender.getByTestId("p2p-send");
      await expect.poll(async () => (await send.textContent())?.trim()).toBe("Send broadcast offer");
      await send.click();
      const accept = receiver.getByRole("button", { name: /^Accept/ });
      await accept.waitFor({ timeout: 20_000 });
      expect(await accept.count()).toBe(1);
      await accept.click();

      await receiver.getByRole("link", { name: "Download received file" }).waitFor({ timeout: 60_000 });
      await sender.getByText("Receiver confirmed completion", { exact: true }).waitFor({ timeout: 10_000 });
      await receiver.getByText(noteText, { exact: true }).waitFor({ timeout: 30_000 });
      await receiver.getByText("Received note", { exact: true }).waitFor();

      const expected = "Separate sealed channels: file, notes, control";
      for (const page of [sender, receiver]) {
        const line = page.locator('[data-testid^="p2p-content-channels-"]');
        await expect.poll(async () => (await line.count()) === 1 ? (await line.textContent())?.trim() : null, { timeout: 15_000 }).toBe(expected);
        expect(await line.isVisible()).toBe(true);
        expect(await line.getAttribute("data-testid")).toMatch(/^p2p-content-channels-.+/);
        expect(await page.getByText("Separate sealed channels not used", { exact: false }).count()).toBe(0);
      }

      const downloaded = receiver.waitForEvent("download");
      await receiver.getByRole("link", { name: "Download received file" }).click();
      const path = await (await downloaded).path();
      expect(path).not.toBeNull();
      expect((await readFile(path!)).equals(bytes)).toBe(true);
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await Promise.allSettled([senderContext.close(), receiverContext.close()]);
    }
  }, 90_000);

  it("shows only the notes and control sealed channels on both devices for a reply to a standalone encrypted note", async () => {
    const aContext = await browser.newContext({ serviceWorkers: "block" });
    const bContext = await browser.newContext({ serviceWorkers: "block" });
    try {
      const external: string[] = [], errors: string[] = [];
      for (const context of [aContext, bContext]) await context.route("**/*", route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        external.push(route.request().url());
        return route.abort();
      });
      const a = await aContext.newPage(), b = await bContext.newPage();
      for (const page of [a, b]) page.on("pageerror", error => errors.push(error.message));
      await Promise.all([a.goto(origin + "/fixture/a"), b.goto(origin + "/fixture/b?p2p=receive")]);
      await Promise.all([a, b].map(page => page.getByText("Peer network connected", { exact: true }).waitFor()));
      const expected = "Separate sealed channels: notes, control";
      const lines = (page: typeof a) => page.locator('[data-testid^="p2p-content-channels-"]');
      const idOf = (testId: string) => testId.replace(/^p2p-content-channels-/, "");

      // Original standalone note a -> b.
      const firstText = "Standalone note that will receive a reply";
      await a.getByTestId("p2p-initial-note").fill(firstText);
      await a.getByTestId("p2p-recipient").fill(address("b"));
      await a.getByRole("button", { name: "Send encrypted note", exact: true }).click();
      await b.getByText("Standalone encrypted note · no file attached", { exact: true }).waitFor({ timeout: 20_000 });
      await b.getByRole("button", { name: /^Accept/ }).click();
      await b.getByText(firstText, { exact: true }).waitFor({ timeout: 30_000 });
      await a.getByText(/^Verified −k receipt/).first().waitFor({ timeout: 30_000 });
      const firstIds: string[] = [];
      for (const page of [a, b]) {
        await expect.poll(async () => (await lines(page).count()) === 1 ? (await lines(page).textContent())?.trim() : null, { timeout: 15_000 }).toBe(expected);
        firstIds.push((await lines(page).getAttribute("data-testid"))!);
      }

      // b replies from the completed note-only transfer; the reply goes back to a.
      const reply = b.getByTestId(`p2p-reply-note-${idOf(firstIds[1])}`);
      await reply.waitFor({ timeout: 15_000 });
      await reply.click();
      await expect.poll(() => b.getByTestId("p2p-recipient").inputValue()).toBe(address("a"));
      expect(await b.getByTestId("p2p-file-input").evaluate(input => (input as HTMLInputElement).files?.length ?? 0)).toBe(0);
      const replyText = "Reply note on the sealed notes channel";
      await b.getByTestId("p2p-initial-note").fill(replyText);
      await b.getByRole("button", { name: "Send encrypted note", exact: true }).click();
      await a.getByTestId("p2p-receive-tab").click();
      await a.getByText("Standalone encrypted note · no file attached", { exact: true }).waitFor({ timeout: 20_000 });
      await a.getByRole("button", { name: /^Accept/ }).click();
      await a.getByText(replyText, { exact: true }).waitFor({ timeout: 30_000 });
      // b already shows a receipt for the first note; wait for the reply's own
      // receipt and completion (b was only the receiver before, so this is new).
      await expect.poll(() => b.getByText(/^Verified −k receipt/).count(), { timeout: 30_000 }).toBe(2);
      await b.getByText("Receiver confirmed completion", { exact: true }).waitFor({ timeout: 30_000 });

      for (const [index, page] of [a, b].entries()) {
        const all = lines(page);
        await expect.poll(async () => {
          const ids = await all.evaluateAll(elements => elements.map(element => element.getAttribute("data-testid")));
          return ids.length === 2 ? ids.filter(id => id !== firstIds[index]).length : -1;
        }, { timeout: 15_000 }).toBe(1);
        const ids = await all.evaluateAll(elements => elements.map(element => element.getAttribute("data-testid")!));
        expect(ids).toContain(firstIds[index]);
        const replyLine = page.getByTestId(ids.find(id => id !== firstIds[index])!);
        await expect.poll(async () => (await replyLine.textContent())?.trim(), { timeout: 15_000 }).toBe(expected);
        expect(await replyLine.isVisible()).toBe(true);
        expect((await replyLine.textContent())?.split(":")[1]?.split(",").map(name => name.trim())).not.toContain("file");
        for (const text of await all.allTextContents()) expect(text.trim()).toBe(expected);
        expect(await page.getByText("Separate sealed channels not used", { exact: false }).count()).toBe(0);
        expect(await page.getByRole("link", { name: "Download received file" }).count()).toBe(0);
      }
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await Promise.allSettled([aContext.close(), bContext.close()]);
    }
  }, 120_000);

  it("delivers and verifies a reply note to the original sender after the sender's page reloads", async () => {
    const aContext = await browser.newContext({ serviceWorkers: "block" });
    const bContext = await browser.newContext({ serviceWorkers: "block" });
    try {
      const external: string[] = [], errors: string[] = [];
      for (const context of [aContext, bContext]) await context.route("**/*", route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        external.push(route.request().url());
        return route.abort();
      });
      const a = await aContext.newPage(), b = await bContext.newPage();
      for (const page of [a, b]) page.on("pageerror", error => errors.push(error.message));
      let aSockets = 0;
      a.on("websocket", socket => { if (new URL(socket.url()).pathname === signalingPath) aSockets++; });
      await Promise.all([a.goto(origin + "/fixture/a"), b.goto(origin + "/fixture/b?p2p=receive")]);
      await Promise.all([a, b].map(page => page.getByText("Peer network connected", { exact: true }).waitFor()));
      const expected = "Separate sealed channels: notes, control";
      const lines = (page: typeof a) => page.locator('[data-testid^="p2p-content-channels-"]');
      const idOf = (testId: string) => testId.replace(/^p2p-content-channels-/, "");

      // Original standalone note a -> b, completed while both pages are open.
      const firstText = "Standalone note sent before the sender reloads";
      await a.getByTestId("p2p-initial-note").fill(firstText);
      await a.getByTestId("p2p-recipient").fill(address("b"));
      await a.getByRole("button", { name: "Send encrypted note", exact: true }).click();
      await b.getByText("Standalone encrypted note · no file attached", { exact: true }).waitFor({ timeout: 20_000 });
      await b.getByRole("button", { name: /^Accept/ }).click();
      await b.getByText(firstText, { exact: true }).waitFor({ timeout: 30_000 });
      await a.getByText(/^Verified −k receipt/).first().waitFor({ timeout: 30_000 });
      await expect.poll(async () => (await lines(b).count()) === 1 ? (await lines(b).textContent())?.trim() : null, { timeout: 15_000 }).toBe(expected);
      const firstReceiverId = (await lines(b).getAttribute("data-testid"))!;

      // a reloads before b replies: a's old signaling session and page state are gone.
      const beforeReload = [...channel.wss.clients];
      expect(aSockets).toBe(1);
      await a.reload();
      await a.getByText("Peer network connected", { exact: true }).waitFor({ timeout: 15_000 });
      expect(aSockets).toBe(2);
      // The reloaded page starts clean: no earlier transfer, line or note.
      expect(await lines(a).count()).toBe(0);
      expect(await a.getByText(firstText, { exact: true }).count()).toBe(0);
      // a's reloaded page holds a fresh signaling session on the server.
      expect([...channel.wss.clients].filter(socket => !beforeReload.includes(socket))).toHaveLength(1);

      // b replies from the completed note-only transfer to the reloaded a.
      const reply = b.getByTestId(`p2p-reply-note-${idOf(firstReceiverId)}`);
      await reply.waitFor({ timeout: 15_000 });
      await reply.click();
      await expect.poll(() => b.getByTestId("p2p-recipient").inputValue()).toBe(address("a"));
      expect(await b.getByTestId("p2p-file-input").evaluate(input => (input as HTMLInputElement).files?.length ?? 0)).toBe(0);
      const replyText = "Reply note delivered after the sender reloaded";
      await b.getByTestId("p2p-initial-note").fill(replyText);
      await b.getByRole("button", { name: "Send encrypted note", exact: true }).click();
      await a.getByTestId("p2p-receive-tab").click();
      await a.getByText("Standalone encrypted note · no file attached", { exact: true }).waitFor({ timeout: 20_000 });
      await a.getByRole("button", { name: /^Accept/ }).click();
      await a.getByText(replyText, { exact: true }).waitFor({ timeout: 30_000 });
      await a.getByText("Received note", { exact: true }).waitFor();
      await expect.poll(() => b.getByText(/^Verified −k receipt/).count(), { timeout: 30_000 }).toBe(2);
      await b.getByText("Receiver confirmed completion", { exact: true }).waitFor({ timeout: 30_000 });

      // a (reloaded) shows only the reply; b shows the original and the reply.
      await expect.poll(async () => (await lines(a).count()) === 1 ? (await lines(a).textContent())?.trim() : null, { timeout: 15_000 }).toBe(expected);
      const bAll = lines(b);
      await expect.poll(async () => {
        const ids = await bAll.evaluateAll(elements => elements.map(element => element.getAttribute("data-testid")));
        return ids.length === 2 ? ids.filter(id => id !== firstReceiverId).length : -1;
      }, { timeout: 15_000 }).toBe(1);
      const bIds = await bAll.evaluateAll(elements => elements.map(element => element.getAttribute("data-testid")!));
      const bReplyLine = b.getByTestId(bIds.find(id => id !== firstReceiverId)!);
      await expect.poll(async () => (await bReplyLine.textContent())?.trim(), { timeout: 15_000 }).toBe(expected);
      for (const [page, replyLine] of [[a, lines(a)], [b, bReplyLine]] as const) {
        expect(await replyLine.isVisible()).toBe(true);
        expect((await replyLine.textContent())?.split(":")[1]?.split(",").map(name => name.trim())).not.toContain("file");
        for (const text of await lines(page).allTextContents()) expect(text.trim()).toBe(expected);
        expect(await page.getByText("Separate sealed channels not used", { exact: false }).count()).toBe(0);
        expect(await page.getByText(/downgrade|verification failed|check failed/i).count()).toBe(0);
        expect(await page.getByRole("link", { name: "Download received file" }).count()).toBe(0);
      }
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await Promise.allSettled([aContext.close(), bContext.close()]);
    }
  }, 120_000);

  it("keeps the file channel on the original file transfer only when a later note-only session goes back between the same devices", async () => {
    const aContext = await browser.newContext({ serviceWorkers: "block" });
    const bContext = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true });
    try {
      const external: string[] = [], errors: string[] = [];
      for (const context of [aContext, bContext]) await context.route("**/*", route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        external.push(route.request().url());
        return route.abort();
      });
      const a = await aContext.newPage(), b = await bContext.newPage();
      for (const page of [a, b]) page.on("pageerror", error => errors.push(error.message));
      await Promise.all([a.goto(origin + "/fixture/a"), b.goto(origin + "/fixture/b?p2p=receive")]);
      await Promise.all([a, b].map(page => page.getByText("Peer network connected", { exact: true }).waitFor()));
      const fileExpected = "Separate sealed channels: file, notes, control";
      const noteExpected = "Separate sealed channels: notes, control";
      const lines = (page: typeof a) => page.locator('[data-testid^="p2p-content-channels-"]');

      // Original transfer a -> b: a small file with a note sent alongside it.
      const name = "file-then-note-reply.txt";
      const bytes = Buffer.from("small file whose note is followed by a separate note-only session\n".repeat(64));
      const fileNote = "Note sent alongside the file";
      await a.getByTestId("p2p-file-input").setInputFiles({ name, mimeType: "text/plain", buffer: bytes });
      await a.getByTestId("p2p-initial-note").fill(fileNote);
      await a.getByTestId("p2p-recipient").fill(address("b"));
      const send = a.getByTestId("p2p-send");
      await expect.poll(async () => (await send.textContent())?.trim()).toBe("Send to recipient");
      await send.click();
      await b.getByRole("button", { name: /^Accept/ }).click();
      await b.getByRole("link", { name: "Download received file" }).waitFor({ timeout: 60_000 });
      await a.getByText("Receiver confirmed completion", { exact: true }).waitFor({ timeout: 10_000 });
      await b.getByText(fileNote, { exact: true }).waitFor({ timeout: 30_000 });
      const firstIds: string[] = [];
      for (const page of [a, b]) {
        await expect.poll(async () => (await lines(page).count()) === 1 ? (await lines(page).textContent())?.trim() : null, { timeout: 15_000 }).toBe(fileExpected);
        firstIds.push((await lines(page).getAttribute("data-testid"))!);
      }

      // Separate note-only session b -> a between the same two devices.
      await b.locator("#p2p-send-tab").click();
      expect(await b.getByTestId("p2p-file-input").evaluate(input => (input as HTMLInputElement).files?.length ?? 0)).toBe(0);
      const noteText = "Separate note-only session after the file";
      await b.getByTestId("p2p-initial-note").fill(noteText);
      await b.getByTestId("p2p-recipient").fill(address("a"));
      await b.getByRole("button", { name: "Send encrypted note", exact: true }).click();
      await a.getByTestId("p2p-receive-tab").click();
      await a.getByText("Standalone encrypted note · no file attached", { exact: true }).waitFor({ timeout: 20_000 });
      await a.getByRole("button", { name: /^Accept/ }).click();
      await a.getByText(noteText, { exact: true }).waitFor({ timeout: 30_000 });
      await b.getByText("Receiver confirmed completion", { exact: true }).waitFor({ timeout: 30_000 });

      for (const [index, page] of [a, b].entries()) {
        const all = lines(page);
        await expect.poll(async () => {
          const ids = await all.evaluateAll(elements => elements.map(element => element.getAttribute("data-testid")));
          return ids.length === 2 ? ids.filter(id => id !== firstIds[index]).length : -1;
        }, { timeout: 15_000 }).toBe(1);
        const ids = await all.evaluateAll(elements => elements.map(element => element.getAttribute("data-testid")!));
        expect(ids).toContain(firstIds[index]);
        // The original file transfer keeps its file channel...
        const fileLine = page.getByTestId(firstIds[index]);
        expect((await fileLine.textContent())?.trim()).toBe(fileExpected);
        // ...and the later note-only session never inherits it.
        const noteLine = page.getByTestId(ids.find(id => id !== firstIds[index])!);
        await expect.poll(async () => (await noteLine.textContent())?.trim(), { timeout: 15_000 }).toBe(noteExpected);
        expect(await noteLine.isVisible()).toBe(true);
        expect((await noteLine.textContent())?.split(":")[1]?.split(",").map(name => name.trim())).not.toContain("file");
        expect(await page.getByText("Separate sealed channels not used", { exact: false }).count()).toBe(0);
      }
      // Only b received a file; a's note-only session offers no download.
      expect(await a.getByRole("link", { name: "Download received file" }).count()).toBe(0);
      expect(await b.getByRole("link", { name: "Download received file" }).count()).toBe(1);
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await Promise.allSettled([aContext.close(), bContext.close()]);
    }
  }, 120_000);

  it("shows the older-version sealed-channels fallback when the other device does not advertise content channels, and still completes", async () => {
    const fallback = "Separate sealed channels not used: the other device has an older version";
    // Run both directions: the up-to-date device sends to an older one, then receives from it.
    for (const [round, olderRole] of [[1, "receiver"], [2, "sender"]] as const) {
      const senderContext = await browser.newContext({ serviceWorkers: "block" });
      const receiverContext = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true });
      try {
        const external: string[] = [], errors: string[] = [];
        const advertised: boolean[] = [];
        for (const context of [senderContext, receiverContext]) await context.route("**/*", route => {
          if (new URL(route.request().url()).origin === origin) return route.continue();
          external.push(route.request().url());
          return route.abort();
        });
        const sender = await senderContext.newPage(), receiver = await receiverContext.newPage();
        const older = olderRole === "sender" ? sender : receiver;
        const upToDate = olderRole === "sender" ? receiver : sender;
        for (const page of [sender, receiver]) page.on("pageerror", error => errors.push(error.message));
        // Record whether the older device's own offer/accept carried the advertisement.
        older.on("websocket", socket => socket.on("framesent", ({ payload }) => {
          try {
            const message = JSON.parse(String(payload));
            if (message.type === "offer" || message.type === "accept") advertised.push("contentChannels" in message);
          } catch { /* non-JSON frame */ }
        }));
        await Promise.all([
          sender.goto(origin + `/fixture/a${olderRole === "sender" ? "?legacy=1" : ""}`),
          receiver.goto(origin + `/fixture/b?p2p=receive${olderRole === "receiver" ? "&legacy=1" : ""}`),
        ]);
        await Promise.all([sender, receiver].map(page => page.getByText("Peer network connected", { exact: true }).waitFor()));

        const name = `synthetic-older-${round}.bin`;
        const bytes = Buffer.alloc(512 * 1024);
        for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + round) % 256;
        await sender.getByTestId("p2p-file-input").setInputFiles({ name, mimeType: "application/octet-stream", buffer: bytes });
        await sender.getByTestId("p2p-recipient").fill(address("b"));
        await sender.waitForSelector('[data-testid="p2p-send"]:not([disabled])');
        await sender.getByTestId("p2p-send").click();
        await receiver.getByRole("button", { name: /^Accept/ }).click();

        await receiver.getByRole("link", { name: "Download received file" }).waitFor({ timeout: 60_000 });
        await sender.getByText("Receiver confirmed completion", { exact: true }).waitFor({ timeout: 15_000 });
        await receiver.getByText("Integrity verified: SHA-256 + Merkle", { exact: true }).waitFor();
        const downloaded = receiver.waitForEvent("download");
        await receiver.getByRole("link", { name: "Download received file" }).click();
        const path = await (await downloaded).path();
        expect(path).not.toBeNull();
        expect(createHash("sha256").update(await readFile(path!)).digest("hex"))
          .toBe(createHash("sha256").update(bytes).digest("hex"));

        // The up-to-date device shows the amber fallback; the older device predates the line.
        const line = upToDate.locator('[data-testid^="p2p-content-channels-"]');
        expect(await line.count()).toBe(1);
        expect((await line.textContent())?.trim()).toBe(fallback);
        expect(await line.isVisible()).toBe(true);
        expect(await line.getAttribute("data-testid")).toMatch(/^p2p-content-channels-.+/);
        expect(await line.getAttribute("class")).toContain("text-amber-300");
        expect(await older.locator('[data-testid^="p2p-content-channels-"]').count()).toBe(0);
        for (const page of [sender, receiver]) {
          expect(await page.getByText("Separate sealed channels:", { exact: false }).count()).toBe(0);
          expect(await page.getByText(/downgrade|verification failed|check failed/i).count()).toBe(0);
        }
        expect(advertised).toEqual([false]);
        expect(external).toEqual([]);
        expect(errors).toEqual([]);
      } finally {
        await Promise.allSettled([senderContext.close(), receiverContext.close()]);
      }
    }
  }, 120_000);

  it("reconnects after a dropped connection without replaying offers or losing a verified download", async () => {
    const senderContext = await browser.newContext();
    const receiverContext = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
    try {
      const connectedLabel = "Peer network connected";
      const sender = await senderContext.newPage(), receiver = await receiverContext.newPage();
      const pageErrors: string[] = [];
      for (const page of [sender, receiver]) page.on("pageerror", error => pageErrors.push(error.message));
      let socketCount = 0;
      receiver.on("websocket", socket => { if (new URL(socket.url()).pathname === "/ws/p2p-files") socketCount++; });
      await receiver.goto(origin + "/fixture/b");
      await receiver.getByText(connectedLabel, { exact: true }).waitFor();
      const [receiverSocket] = channel.wss.clients;
      await receiver.getByTestId("p2p-receive-tab").click();
      await sender.goto(origin + "/fixture/a");
      await sender.getByText(connectedLabel, { exact: true }).waitFor();
      const senderSocket = [...channel.wss.clients].find(socket => socket !== receiverSocket)!;
      const recipient = sender.getByTestId("p2p-recipient");
      await recipient.fill(address("b"));
      async function sendOffer(name: string, contents: string) {
        await sender.getByTestId("p2p-file-input").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(contents) });
        await sender.getByTestId("p2p-send").click();
        await receiver.getByRole("button", { name: /^Accept/ }).waitFor();
      }
      await sendOffer("keep.txt", "verified before interruption");
      await receiver.getByRole("button", { name: /^Accept/ }).click();
      const downloadLink = receiver.getByRole("link", { name: "Download received file" });
      await downloadLink.waitFor();
      await sender.getByText("Receiver confirmed completion", { exact: true }).waitFor();
      const downloadUrl = await downloadLink.getAttribute("href");
      await sendOffer("interrupted.txt", "do not replay");
      const beforeDrop = channel.signalingHealth().counts;
      receiverSocket.terminate();
      await receiver.getByText("P2P signaling disconnected. Trying to reconnect…", { exact: true }).waitFor();
      await receiver.getByText(connectedLabel, { exact: true }).waitFor();
      expect(channel.signalingHealth().counts.transport_disconnected).toBe(beforeDrop.transport_disconnected + 1);
      expect(channel.signalingHealth().counts.ready_sent).toBe(beforeDrop.ready_sent + 1);
      expect(socketCount).toBe(2);
      await receiver.getByText("Signaling disconnected. Start a new transfer after reconnecting.", { exact: true }).waitFor();
      expect(await receiver.getByRole("button", { name: /^Accept/ }).count()).toBe(0);
      expect(await downloadLink.getAttribute("href")).toBe(downloadUrl);
      const [download] = await Promise.all([receiver.waitForEvent("download"), downloadLink.click()]);
      expect(await readFile((await download.path())!, "utf8")).toBe("verified before interruption");

      const reconnectedSocket = [...channel.wss.clients].find(socket => socket !== senderSocket)!;
      reconnectedSocket.close(1008, "Session ended");
      await receiver.getByText(/The server could not verify this P2P session/).waitFor();
      const reconnect = receiver.getByRole("button", { name: "Reconnect", exact: true });
      await reconnect.waitFor();
      await mkdir("generated-artifacts/p2p-integrity-ui", { recursive: true });
      await receiver.screenshot({ path: "generated-artifacts/p2p-integrity-ui/reconnect.png", fullPage: true });
      await new Promise(resolve => setTimeout(resolve, 1_100));
      expect(socketCount).toBe(2);
      await reconnect.click();
      await receiver.getByText(connectedLabel, { exact: true }).waitFor();
      expect(socketCount).toBe(3);
      expect(await downloadLink.getAttribute("href")).toBe(downloadUrl);
      expect(await receiver.getByRole("button", { name: /^Accept/ }).count()).toBe(0);
      expect(pageErrors).toEqual([]);
    } finally {
      await Promise.all([senderContext.close(), receiverContext.close()]);
    }
  }, 35_000);

  it("keeps a large file selected after an offline offer and transfers it only after a manual retry and acceptance", async () => {
    const senderContext = await browser.newContext();
    const receiverContext = await browser.newContext({ acceptDownloads: true });
    const fixtures = resolve("generated-artifacts/p2p-integrity-ui");
    await mkdir(fixtures, { recursive: true });
    const dir = await mkdtemp(join(fixtures, "offline-retry-"));
    try {
      const sourcePath = join(dir, "synthetic-retry.mp4");
      const source = await open(sourcePath, "wx");
      const size = Math.round(24.7 * 1024 * 1024);
      const expected = createHash("sha256");
      try {
        for (let offset = 0; offset < size; offset += 64 * 1024) {
          const chunk = Buffer.alloc(Math.min(64 * 1024, size - offset), (offset / (64 * 1024)) % 251);
          await source.writeFile(chunk);
          expected.update(chunk);
        }
      } finally { await source.close(); }

      const sender = await senderContext.newPage(), receiver = await receiverContext.newPage();
      await sender.goto(origin + "/fixture/a");
      await sender.getByText("Peer network connected", { exact: true }).waitFor();
      await sender.getByTestId("p2p-recipient").fill(address("b"));
      await sender.getByTestId("p2p-file-input").setInputFiles(sourcePath);
      await sender.getByTestId("p2p-send").click();
      await sender.getByRole("alert").filter({ hasText: "Recipient is offline" }).waitFor();
      await sender.getByText("synthetic-retry.mp4", { exact: true }).waitFor();
      expect(channel.transfers.size).toBe(0);

      await receiver.goto(origin + "/fixture/b?p2p=receive");
      await receiver.getByText(/Ready to receive\. Keep this page open/).waitFor();
      expect(await receiver.getByTestId("p2p-receive-tab").getAttribute("aria-selected")).toBe("true");
      expect(await receiver.getByRole("button", { name: /^Accept/ }).count()).toBe(0);
      await sender.getByTestId("p2p-send").click();
      const accept = receiver.getByRole("button", { name: /^Accept/ });
      await accept.waitFor();
      expect(await receiver.getByRole("link", { name: "Download received file" }).count()).toBe(0);
      expect([...channel.transfers.values()].map(transfer => transfer.accepted)).toEqual([false]);
      await accept.click();
      const downloadLink = receiver.getByRole("link", { name: "Download received file" });
      await downloadLink.waitFor({ timeout: 60_000 });
      await sender.getByText("Receiver confirmed completion", { exact: true }).waitFor();
      const [download] = await Promise.all([receiver.waitForEvent("download"), downloadLink.click()]);
      const saved = (await download.path())!;
      expect((await stat(saved)).size).toBe(size);
      const actual = createHash("sha256");
      for await (const chunk of createReadStream(saved)) actual.update(chunk);
      expect(actual.digest("hex")).toBe(expected.digest("hex"));
    } finally {
      await Promise.allSettled([senderContext.close(), receiverContext.close()]);
      await rm(dir, { force: true, recursive: true });
    }
  }, 100_000);

  it.skipIf(process.env.WNSP_P2P_BROWSER_MAX_TEST !== "1")("sends and downloads exactly 256 MiB through the ordinary P2P workspace", async () => {
    const fixtures = resolve("generated-artifacts/p2p-integrity-ui");
    await mkdir(fixtures, { recursive: true });
    const dir = await mkdtemp(join(fixtures, "maximum-"));
    const contexts: Awaited<ReturnType<Browser["newContext"]>>[] = [];
    try {
      const sourcePath = join(dir, "synthetic-256MiB.mp4");
      const source = await open(sourcePath, "wx");
      const expected = createHash("sha256");
      const size = 256 * 1024 * 1024;
      expect(P2P_MAX_FILE_BYTES).toBe(size);
      try {
        const chunk = Buffer.alloc(64 * 1024, 0x5a);
        for (let i = 0; i < size / chunk.length; i++) {
          chunk.writeUInt32LE(i);
          await source.writeFile(chunk);
          expected.update(chunk);
        }
      } finally { await source.close(); }

      const senderContext = await browser.newContext({ serviceWorkers: "block" });
      contexts.push(senderContext);
      const receiverContext = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true });
      contexts.push(receiverContext);
      const external: string[] = [];
      for (const context of contexts) {
        await context.route("**/*", route => {
          if (new URL(route.request().url()).origin === origin) return route.continue();
          external.push(route.request().url());
          return route.abort();
        });
      }
      const sender = await senderContext.newPage(), receiver = await receiverContext.newPage();
      await Promise.all([sender.goto(origin + "/fixture/a"), receiver.goto(origin + "/fixture/b")]);
      await receiver.getByTestId("p2p-receive-tab").click();
      await Promise.all([sender, receiver].map(page => page.getByText("Peer network connected", { exact: true }).waitFor()));
      await sender.getByTestId("p2p-file-input").setInputFiles(sourcePath);
      await sender.getByTestId("p2p-recipient").fill(address("b"));
      await sender.getByTestId("p2p-send").click();
      await receiver.getByRole("button", { name: /^Accept/ }).click();
      const downloadLink = receiver.getByRole("link", { name: "Download received file" });
      await downloadLink.waitFor({ timeout: 180_000 });
      await sender.getByText("Receiver confirmed completion", { exact: true }).waitFor();
      await receiver.getByText("Integrity verified: SHA-256", { exact: true }).waitFor();
      const [download] = await Promise.all([receiver.waitForEvent("download"), downloadLink.click()]);
      const path = await download.path();
      expect(path).not.toBeNull();
      expect((await stat(path!)).size).toBe(size);
      const actual = createHash("sha256");
      for await (const chunk of createReadStream(path!)) actual.update(chunk);
      expect(actual.digest("hex")).toBe(expected.digest("hex"));
      expect(external).toEqual([]);
    } finally {
      await Promise.allSettled(contexts.map(context => context.close()));
      await rm(dir, { force: true, recursive: true });
    }
  }, 240_000);
});
