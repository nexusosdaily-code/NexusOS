import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { WebSocket } from "ws";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";
import { afterEach, describe, expect, it } from "vitest";
import { RelayCore } from "@shared/nostr-relay-core";
import { relayRefusal } from "@shared/nostr-relay-rule";
import { registerNostrRelay } from "./nostr-relay-forwarder";

const ownerKey = generateSecretKey();
const owner = getPublicKey(ownerKey);
const now = () => Math.floor(Date.now() / 1000);
const note = (content: string, key = ownerKey, kind = 1) =>
  finalizeEvent({ kind, created_at: now(), tags: [], content }, key);

let server: Server | undefined;
afterEach(() => { server?.close(); server = undefined; });

async function start(allowHost = true) {
  const app = express();
  server = createServer(app);
  registerNostrRelay(app, server, { owner: () => owner, authoriseHost: async () => allowHost, stillHost: async () => allowHost });
  await new Promise<void>(done => server!.listen(0, "127.0.0.1", done));
  return `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws/`;
}

/** A socket whose messages can be awaited one at a time. */
async function open(url: string) {
  const ws = new WebSocket(url);
  const queue: any[] = [], waiting: ((value: any) => void)[] = [];
  ws.on("message", data => {
    const value = JSON.parse(data.toString());
    waiting.length ? waiting.shift()!(value) : queue.push(value);
  });
  await new Promise(done => ws.once("open", done));
  return {
    ws,
    send: (value: unknown) => ws.send(JSON.stringify(value)),
    next: () => queue.length ? Promise.resolve(queue.shift()) : new Promise<any>(done => waiting.push(done)),
  };
}

async function hostBrowser(base: string) {
  const line = await open(`${base}relay-host`);
  expect(await line.next()).toEqual({ ready: true });
  const core = new RelayCore(owner, (c, m) => line.send({ c, m }));
  line.ws.on("message", data => {
    const frame = JSON.parse(data.toString());
    if (frame.closed) core.drop(frame.c);
    else if (frame.own) core.accept(frame.own);
    else if (frame.m) core.handle(frame.c, frame.m);
  });
  return core;
}

describe("relay rule (WavelengthScript)", () => {
  it("accepts only our notes and refuses private messages, oversize and future notes", () => {
    const event = { pubkey: owner, kind: 1, created_at: now() };
    expect(relayRefusal(event, 100, owner)).toBe("");
    expect(relayRefusal({ ...event, pubkey: "a".repeat(64) }, 100, owner)).toMatch(/only NexusOS/);
    for (const kind of [4, 13, 14, 1059]) expect(relayRefusal({ ...event, kind }, 100, owner)).toMatch(/private/);
    expect(relayRefusal(event, 65537, owner)).toMatch(/too large/);
    expect(relayRefusal({ ...event, created_at: now() + 1000 }, 100, owner)).toMatch(/future/);
  });
});

describe("forwarding relay", () => {
  it("passes notes between a Nostr app and the browser that holds them", async () => {
    const base = await start();
    const core = await hostBrowser(base);
    const app = await open(`${base}relay`);
    const first = note("hello from our relay");
    app.send(["EVENT", first]);
    expect(await app.next()).toEqual(["OK", first.id, true, ""]);
    app.send(["REQ", "s", { authors: [owner] }]);
    expect((await app.next())[2].content).toBe("hello from our relay");
    expect(await app.next()).toEqual(["EOSE", "s"]);
    const live = note("arrives live");
    core.accept(live);
    expect((await app.next())[2].id).toBe(live.id);
  });

  it("refuses strangers' notes and altered notes before they reach the browser", async () => {
    const base = await start();
    const core = await hostBrowser(base);
    const app = await open(`${base}relay`);
    const stranger = note("spam", generateSecretKey());
    app.send(["EVENT", stranger]);
    expect((await app.next())[2]).toBe(false);
    app.send(["EVENT", { ...note("real"), content: "changed" }]);
    expect((await app.next())[3]).toMatch(/signature/);
    expect(core.size).toBe(0);
  });

  it("says it is offline without a browser", async () => {
    const base = await start();
    const app = await open(`${base}relay`);
    app.send(["REQ", "s", {}]);
    expect(await app.next()).toEqual(["CLOSED", "s", "error: relay is offline"]);
  });

  it("closes apps when the browser leaves, so they ask again", async () => {
    const base = await start();
    const line = await open(`${base}relay-host`);
    await line.next();
    const app = await open(`${base}relay`);
    const closed = new Promise(done => app.ws.once("close", done));
    line.ws.close();
    expect(await closed).toBe(1012);
  });

  it("refuses a browser that is not the founder", async () => {
    const base = await start(false);
    const line = new WebSocket(`${base}relay-host`);
    expect(await new Promise(done => line.once("close", done))).toBe(1008);
  });
});

describe("browser relay store", () => {
  it("keeps the newest replaceable note, honours deletion and ignores temporary kinds", () => {
    const core = new RelayCore(owner, () => {});
    core.accept(finalizeEvent({ kind: 0, created_at: now() - 5, tags: [], content: "old" }, ownerKey));
    core.accept(note("new", ownerKey, 0));
    core.accept(note("temporary", ownerKey, 20001));
    expect(core.size).toBe(1);
    const post = note("delete me");
    core.accept(post);
    core.accept(finalizeEvent({ kind: 5, created_at: now(), tags: [["e", post.id]], content: "" }, ownerKey));
    expect(core.size).toBe(2);
  });
});
