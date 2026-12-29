import { readFile } from "node:fs/promises";
import type { Server } from "node:http";
import { resolve } from "node:path";
import express, { type Express } from "express";
import { chromium, type Page } from "playwright-core";
import { build } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { expect } from "vitest";
import { SessionSockets } from "./session-sockets";
import { registerP2PFileChannel } from "./p2p-file-channel";

type Accounts = { owner: string; friend: string; stranger: string; muted: string };
const wave = (id: string) => `wnsp://Ψ(12,3,H)/${id}`;
const fixturePath = "/broadcast-fixture";

export async function installSocialBroadcastFixture(app: Express, server: Server, accounts: Accounts) {
  const src = resolve("artifacts/nexusos/src");
  const result = await build({
    configFile: false, publicDir: false, logLevel: "warn", esbuild: { jsx: "automatic" },
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": src, "@shared": resolve("shared") } },
    build: { write: false, minify: false, target: "es2022",
      rollupOptions: { input: "fixture:social", output: { entryFileNames: "broadcast-fixture.js" },
        onwarn(warning, warn) { if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning); } } },
    plugins: [tailwindcss(), {
      name: "isolated-broadcast-auth", enforce: "pre",
      resolveId(id) {
        if (id === "fixture:social") return "\0social-browser-fixture";
        if (/(?:^|[\\/])use-auth(?:\.tsx?)?$/.test(id)) return "\0social-browser-auth";
      },
      load(id) {
        if (id === "\0social-browser-auth") return `import {useSyncExternalStore} from "react";
          export function useAuth() {
            const id=useSyncExternalStore(window.broadcastSubscribe,()=>window.broadcastUser);
            return {user:id?{id,role:"user"}:null,isAuthenticated:!!id,isLoading:false};
          }`;
        if (id === "\0social-browser-fixture") return `
          import React from "react"; import {createRoot} from "react-dom/client";
          import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
          import ComposerPage from ${JSON.stringify(resolve(src,"pages/social-broadcast.tsx"))};
          import Exchange from ${JSON.stringify(resolve(src,"components/p2p-file-exchange.tsx"))};
          import ${JSON.stringify(resolve(src,"index.css"))};
          const root = document.getElementById("root"), listeners = new Set();
          window.broadcastUser = root.dataset.user;
          window.broadcastSubscribe = fn => { listeners.add(fn); return () => listeners.delete(fn); };
          window.setBroadcastFixtureUser = id => { window.broadcastUser=id; listeners.forEach(fn=>fn()); };
          const Native = window.RTCPeerConnection;
          window.RTCPeerConnection = class extends Native {constructor(){super({iceServers:[]});}};
          createRoot(root).render(React.createElement(QueryClientProvider, {client:new QueryClient()},
            React.createElement(root.dataset.mode==="receive"?Exchange:ComposerPage)));`;
      },
    }],
  });
  if (Array.isArray(result) || !("output" in result)) throw new Error("Unexpected browser fixture build");
  const assets = new Map(result.output.map(item => ["/" + item.fileName, item.type === "asset" ? item.source : item.code]));
  const styles = [...assets.keys()].filter(path => path.endsWith(".css")).map(path => `<link rel="stylesheet" href="${path}">`).join("");
  const sessions = Object.values(accounts).map(id => ({ id: `session-${id}`, userId: id, expiresAt: new Date(Date.now() + 600_000) }));
  const muted = new Map([[accounts.muted, true]]);
  app.get(`${fixturePath}/:mode/:id`, (req, res) => {
    const id = Object.values(accounts).find(id => id === req.params.id) ?? "";
    const mode = req.params.mode === "receive" ? "receive" : "compose";
    if (id) for (const key of ["fixture_user", "auth_token"]) res.cookie(key, id, { httpOnly: true, sameSite: "lax" });
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src blob:; media-src blob:");
    res.send(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">${styles}</head>
      <body><div id="root" data-user="${id}" data-mode="${mode}"></div><script type="module" src="/broadcast-fixture.js"></script></body></html>`);
  });
  app.use((req, res, next) => {
    const asset = assets.get(req.path);
    if (asset === undefined) return next();
    res.type(req.path.endsWith(".css") ? "text/css" : "application/javascript").send(typeof asset === "string" ? asset : Buffer.from(asset));
  });
  const registry = new SessionSockets(async ids => sessions.filter(session => ids.includes(session.id)));
  const channel = registerP2PFileChannel(server, registry, {
    session: async token => sessions.find(s => s.userId === token),
    settings: async id => ({ address: wave(id), muted: muted.get(id) ?? false }),
    resolve: async address => {
      const userId = Object.values(accounts).find(id => wave(id) === address);
      if (!userId) throw new Error("Unknown fixture address");
      return { userId, address };
    },
  });
  app.put("/api/p2p/files/settings", express.json(), (req, res) => {
    const id = Object.values(accounts).find(id => id === req.cookies?.auth_token);
    if (!id || typeof req.body?.muted !== "boolean") { res.sendStatus(400); return; }
    muted.set(id, req.body.muted);
    channel.settingsChanged(id, req.body.muted);
    res.json({ muted: req.body.muted });
  });
  return {
    dropAllSockets: () => { for (const ws of channel.wss.clients) ws.terminate(); },
    close: () => { for (const ws of channel.wss.clients) ws.terminate(); channel.close(); registry.dispose(); },
  };
}

export async function verifySocialBroadcastBrowser(origin: string, ids: Accounts, dropSockets: () => void) {
  const browser = await chromium.launch({
    executablePath: process.env.WNSP_TEST_CHROMIUM_PATH || "/repl/tools/bin/chromium", args: ["--no-sandbox"],
    env: Object.fromEntries(["HOME", "PATH", "TMPDIR", "LANG"].filter(key => process.env[key]).map(key => [key, process.env[key]!])),
  });
  const errors: string[] = [], forbiddenRequests: string[] = [];
  try {
    const pages = await Promise.all([ids.owner, ids.friend, ids.stranger, ids.muted, "signed-out"].map(async (id, index) => {
      const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: "block",
        viewport: index === 0 ? { width: 1366, height: 900 } : { width: 390, height: 844 } });
      await context.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin === origin && !url.pathname.startsWith("/api/social/")) return route.continue();
        forbiddenRequests.push(url.pathname);
        return route.abort();
      });
      const page = await context.newPage();
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(`${origin}${fixturePath}/${index === 0 || index === 4 ? "compose" : "receive"}/${id}?p2p=receive`);
      return page;
    }));
    const [sender, recipient, other, muted, signedOut] = pages;
    const connected = (page: Page) => page.getByRole("status").filter({ hasText: /^Peer network connected$/ });
    const offer = (page: Page) => page.getByRole("button", {name: "Accept and receive"});
    await Promise.all(pages.slice(0,4).map(page => connected(page).waitFor()));
    await signedOut.getByRole("heading", { name: "Sign in to upload and share" }).waitFor();
    expect(await signedOut.getByTestId("broadcast-file-input").count()).toBe(0);
    expect(await sender.getByTestId("link-go-live").getAttribute("href")).toBe("/streaming?create=private");
    expect(await sender.getByTestId("link-receive").getAttribute("href")).toBe("/workspace/transmission?p2p=receive");
    const firstBytes = Buffer.from([1, 42, 255, 3, 16, 0, 128]);
    const name = "isolated-broadcast-test.bin";
    await sender.getByTestId("broadcast-file-input").setInputFiles({ name, mimeType: "application/octet-stream", buffer: firstBytes });
    await sender.getByRole("button", { name: "Save private draft" }).click();
    await sender.getByText("Draft saved privately. Nothing was sent.").waitFor();
    for (const peer of [recipient, other, muted]) expect(await offer(peer).count()).toBe(0);
    await sender.reload();
    await sender.getByRole("button", { name: new RegExp(name) }).click();
    const privateRadio = sender.getByRole("radio", { name: /^Private P2P/ });
    const publicRadio = sender.getByRole("radio", { name: /^Public P2P/ });
    expect(await privateRadio.isChecked()).toBe(false);
    expect(await publicRadio.isChecked()).toBe(false);
    await privateRadio.check();
    await sender.getByRole("button", {name:"Browse recipient directory"}).click();
    await sender.getByRole("listitem").filter({hasText:"Family fixture"}).getByRole("button",{name:"Select"}).click();
    const target = sender.getByRole("textbox", { name: "Exact recipient wave address" });
    const approval = sender.getByRole("checkbox", { name: "I approve this exact file and audience." });
    const privateSend = sender.getByRole("button", { name: "Send private P2P offer" });
    await approval.check();
    await target.fill(wave(ids.stranger));
    expect(await approval.isChecked()).toBe(false);
    await target.fill(wave(ids.friend));
    expect(await privateSend.isEnabled()).toBe(false);
    await approval.check();
    await sender.getByTestId("broadcast-file-input").setInputFiles({name:"replacement.bin",mimeType:"application/octet-stream",buffer:Buffer.from("replacement")});
    await sender.getByRole("button",{name:"Clear selection"}).click();
    await sender.getByRole("button",{name:new RegExp(name)}).click();
    expect(await approval.isChecked()).toBe(false);
    await approval.check();
    const stored = /\/api\/wave-vault\/[^/]+\/content$/;
    await sender.route(stored, route=>route.fulfill({body:Buffer.alloc(firstBytes.length,8),contentType:"application/octet-stream"}), {times:1});
    await privateSend.click();
    await sender.getByRole("alert").filter({hasText:"Stored draft verification failed"}).waitFor();
    expect(await offer(recipient).count()).toBe(0);
    await approval.check();
    await privateSend.click();
    await offer(recipient).click();
    const downloadLink = recipient.getByRole("link", {name: "Download received file"});
    await downloadLink.waitFor({timeout:20_000});
    await sender.getByText("Receiver confirmed completion", {exact:true}).waitFor();
    const downloadEvent = recipient.waitForEvent("download");
    await downloadLink.click();
    expect(await readFile((await (await downloadEvent).path())!)).toEqual(firstBytes);
    expect(await offer(other).count()).toBe(0);
    expect(await offer(muted).count()).toBe(0);

    await target.fill(wave("missing"));
    await approval.check();
    await privateSend.click();
    await sender.getByRole("alert").filter({hasText:/could not|not found|unavailable|exact registered/i}).first().waitFor();
    expect(await offer(other).count()).toBe(0);
    expect(await offer(signedOut).count()).toBe(0);

    await publicRadio.check();
    expect(await approval.isChecked()).toBe(false);
    await approval.check();
    const publicSend = sender.getByRole("button", { name: "Send public P2P offer" });
    await publicSend.click();
    await Promise.all([offer(recipient).waitFor(), offer(other).waitFor()]);
    expect(await offer(muted).count()).toBe(0);
    await other.getByRole("button", {name:"Decline",exact:true}).click();
    await sender.getByText("Declined", {exact:true}).waitFor();
    await sender.getByRole("button", {name:`Cancel transfer of ${name}`}).click();
    await sender.getByText("Cancelled", {exact:true}).waitFor();
    await offer(recipient).waitFor({state:"hidden"});
    await approval.check();
    await publicSend.click();
    await offer(other).click();
    const publicDownload = other.getByRole("link", {name:"Download received file"});
    await publicDownload.waitFor({timeout:20_000});
    const publicDownloadEvent = other.waitForEvent("download");
    await publicDownload.click();
    expect(await readFile((await (await publicDownloadEvent).path())!)).toEqual(firstBytes);
    await recipient.getByRole("button", {name:"Decline",exact:true}).click();
    expect(await offer(muted).count()).toBe(0);

    // Interrupt the real socket after ready. The draft is retained; no offer is replayed.
    dropSockets();
    await sender.getByRole("alert").filter({hasText:/signaling disconnected/i}).waitFor();
    await connected(sender).waitFor();
    expect(await publicSend.isEnabled()).toBe(false);
    await sender.getByRole("button", {name:"Discard selected draft"}).click();
    await sender.getByText(/Draft discarded/).waitFor();
    await sender.reload();
    await sender.getByText("You have no saved drafts.").waitFor();

    await sender.getByTestId("broadcast-file-input").setInputFiles({ name, mimeType: "application/octet-stream", buffer: firstBytes });
    await sender.getByRole("button", { name: "Save private draft" }).click();
    await sender.getByText("Draft saved privately. Nothing was sent.").waitFor();
    await sender.context().addCookies(["fixture_user", "auth_token"].map(key => ({
      name: key, value: ids.stranger, url: origin, httpOnly: true, sameSite: "Lax" as const,
    })));
    await sender.evaluate(id => (window as unknown as {setBroadcastFixtureUser:(id:string)=>void}).setBroadcastFixtureUser(id), ids.stranger);
    await sender.getByText("You have no saved drafts.").waitFor();
    expect(await sender.getByText(name, {exact:true}).count()).toBe(0);
    expect(await sender.getByRole("radio", {name:/^Public P2P/}).isChecked()).toBe(false);
    expect(await sender.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1366);
    await sender.setViewportSize({width:390,height:844});
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aDaQAAAAASUVORK5CYII=", "base64");
    await sender.getByTestId("broadcast-file-input").setInputFiles({name:"fixture-preview.png",mimeType:"image/png",buffer:png});
    await sender.getByRole("img",{name:"Preview of the selected file"}).waitFor();
    await expect.poll(() => sender.getByRole("img",{name:"Preview of the selected file"})
      .evaluate(node => (node as HTMLImageElement).naturalWidth)).toBe(1);
    for (const page of [sender, recipient, signedOut]) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
    }
    expect(forbiddenRequests).toEqual([]);
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
}
