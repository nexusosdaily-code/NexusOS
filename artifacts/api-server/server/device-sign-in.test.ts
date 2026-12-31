// @vitest-environment node
import { createServer, type Server } from "node:http";
import { webcrypto } from "node:crypto";
import express from "express";
import { afterEach, describe, expect, it } from "vitest";
import { deviceSignText, matchingWords } from "@shared/device-sign-in";
import { admitDevice } from "@shared/device-sign-in-rules";
import { APPROVAL_MS, REQUEST_MS, registerDeviceSignInRoutes, removeAllDevices, type Device, type DeviceStore } from "./device-sign-in";

const users: Record<string, { id: string; username: string; role: string; isActive: boolean }> = {
  alice: { id: "alice", username: "alice", role: "user", isActive: true },
  bob: { id: "bob", username: "bob", role: "user", isActive: true },
  founder: { id: "founder", username: "Nexus", role: "admin", isActive: true },
};
let server: Server | undefined;
afterEach(() => new Promise<void>(done => { server ? server.close(() => done()) : done(); server = undefined; }));

async function site() {
  let time = 1_000_000, serial = 0;
  const rows: Device[] = [], sessions = new Map<string, string>();
  const store: DeviceStore = {
    byKey: async key => rows.find(r => r.publicKey === key),
    forUser: async id => rows.filter(r => r.userId === id),
    save: async device => {
      let row = rows.find(r => r.publicKey === device.publicKey);
      if (!row) rows.push(row = { id: `d${++serial}`, createdAt: new Date(time), lastUsedAt: null, sessionId: null, ...device });
      else Object.assign(row, device, { sessionId: null });
      return row;
    },
    used: async (id, sessionId) => { rows.find(r => r.id === id)!.sessionId = sessionId; },
    remove: async id => { rows.splice(rows.findIndex(r => r.id === id), 1); },
  };
  const create = (userId: string) => {
    const id = `s${++serial}`; sessions.set(id, userId);
    return { id, token: id, expiresAt: new Date(time + 1000) };
  };
  const app = express();
  app.use(express.json());
  registerDeviceSignInRoutes(app, {
    store: async () => store,
    authenticate: (req, res, next) => {
      const id = req.get("x-session") ?? "", userId = sessions.get(id);
      if (!userId) return res.status(401).json({ error: "No session" });
      req.user = users[userId] as never; req.session = { id } as never; next();
    },
    limit: async () => true,
    getUser: async id => users[id],
    createSession: async userId => create(userId),
    deleteSession: async id => { sessions.delete(id); },
    now: () => time,
  });
  server = createServer(app);
  await new Promise<void>(done => server!.listen(0, "127.0.0.1", done));
  const host = `127.0.0.1:${(server.address() as { port: number }).port}`;
  async function call(path: string, options: { body?: unknown; session?: string; method?: string; origin?: string } = {}) {
    const response = await fetch(`http://${host}${path}`, {
      method: options.method ?? (options.body === undefined ? "GET" : "POST"),
      headers: { origin: options.origin ?? `http://${host}`, "content-type": "application/json",
        ...(options.session ? { "x-session": options.session } : {}) },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    return { status: response.status, data: await response.json() as any, cookie: response.headers.get("set-cookie") ?? "" };
  }
  async function device() {
    const keys = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    const publicKey = Buffer.from(await webcrypto.subtle.exportKey("raw", keys.publicKey)).toString("base64url");
    const sign = async (purpose: "approve" | "return", subject: string, at = host) => Buffer.from(await webcrypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" }, keys.privateKey, deviceSignText(at, purpose, subject, publicKey))).toString("base64url");
    return { publicKey, sign };
  }
  async function add(userSession: string) {
    const phone = await device();
    const { data: { id } } = await call("/api/auth/device/request", { body: { publicKey: phone.publicKey } });
    await call("/api/auth/device/approve", { body: { id }, session: userSession });
    const done = await call("/api/auth/device/finish", { body: { id, signature: await phone.sign("approve", id) } });
    return { phone, id, done, session: /auth_token=([^;]+)/.exec(done.cookie)?.[1] ?? "" };
  }
  async function comeBack(phone: Awaited<ReturnType<typeof device>>, signWith = phone) {
    const { data: { nonce } } = await call("/api/auth/device/challenge", { body: { publicKey: phone.publicKey } });
    const signature = await signWith.sign("return", nonce);
    const body = { nonce, signature };
    return { result: await call("/api/auth/device/sign-in", { body }), body };
  }
  return { call, device, add, comeBack, rows, sessions, host, login: (id: string) => create(id).id,
    later: (ms: number) => { time += ms; } };
}

describe("QR device sign-in", () => {
  it("signs a new device in only after approval and proof of its key", async () => {
    const s = await site(), alice = s.login("alice"), phone = await s.device(), thief = await s.device();
    const { data: { id } } = await s.call("/api/auth/device/request", { body: { publicKey: phone.publicKey } });
    const early = await s.call("/api/auth/device/finish", { body: { id, signature: await phone.sign("approve", id) } });
    expect(early.status).toBe(404);
    expect((await s.call("/api/auth/device/approve", { body: { id } })).status).toBe(401);
    expect((await s.call(`/api/auth/device/request/${id}/details`, { session: alice })).data.publicKey).toBe(phone.publicKey);
    expect((await s.call("/api/auth/device/approve", { body: { id }, session: alice })).status).toBe(200);
    expect((await s.call("/api/auth/device/approve", { body: { id }, session: s.login("bob") })).status).toBe(404);
    for (const signature of [await thief.sign("approve", id), await phone.sign("return", id), await phone.sign("approve", id, "evil.example")])
      expect((await s.call("/api/auth/device/finish", { body: { id, signature } })).status).toBe(403);
    const signature = await phone.sign("approve", id);
    const done = await s.call("/api/auth/device/finish", { body: { id, signature } });
    expect(done.status).toBe(200);
    expect(done.data.user.username).toBe("alice");
    expect(done.cookie).toContain("HttpOnly");
    expect((await s.call("/api/auth/device/finish", { body: { id, signature } })).status).toBe(404);
  });

  it("lets an approved device return once per challenge", async () => {
    const s = await site(), { phone, session } = await s.add(s.login("alice"));
    const { result, body } = await s.comeBack(phone);
    expect(result.status).toBe(200);
    expect(s.sessions.has(session)).toBe(false); // one session per device
    expect((await s.call("/api/auth/device/sign-in", { body })).status).toBe(403);
    expect((await s.comeBack(phone, await s.device())).result.status).toBe(403);
    expect((await s.comeBack(await s.device())).result.status).toBe(403);
  });

  it("removes access when the device is removed, expired or the password changes", async () => {
    const s = await site(), alice = s.login("alice");
    const first = await s.add(alice);
    const list = (await s.call("/api/auth/devices", { session: alice })).data.devices;
    expect((await s.call(`/api/auth/devices/${list[0].id}`, { method: "DELETE", session: s.login("bob") })).status).toBe(404);
    expect((await s.call(`/api/auth/devices/${list[0].id}`, { method: "DELETE", session: alice })).status).toBe(200);
    expect(s.sessions.has(first.session)).toBe(false);
    expect((await s.comeBack(first.phone)).result.status).toBe(403);

    const second = await s.add(alice);
    s.later(APPROVAL_MS + 1);
    expect((await s.comeBack(second.phone)).result.data.error).toMatch(/expired/);

    const third = await s.add(alice);
    await removeAllDevices("alice", { forUser: async id => s.rows.filter(r => r.userId === id),
      remove: async id => { s.rows.splice(s.rows.findIndex(r => r.id === id), 1); } } as DeviceStore,
    async id => { s.sessions.delete(id); });
    expect(s.rows).toHaveLength(0);
    expect(s.sessions.has(third.session)).toBe(false);
  });

  it("refuses the founder, chained approvals, other websites and expired codes", async () => {
    const s = await site(), founder = await s.add(s.login("founder"));
    expect(founder.done.status).toBe(404);
    expect(s.rows).toHaveLength(0);
    const phone = await s.add(s.login("alice"));
    const next = await s.device();
    const { data: { id } } = await s.call("/api/auth/device/request", { body: { publicKey: next.publicKey } });
    expect((await s.call("/api/auth/device/approve", { body: { id }, session: phone.session })).status).toBe(403);
    expect((await s.call("/api/auth/device/approve", { body: { id }, session: s.login("alice"), origin: "https://evil.example" })).status).toBe(403);
    s.later(REQUEST_MS + 1);
    expect((await s.call(`/api/auth/device/request/${id}/status`)).status).toBe(404);
    expect((await s.call("/api/auth/device/approve", { body: { id }, session: s.login("alice") })).status).toBe(404);
  });

  it("states one WavelengthScript decision and the same four words on both screens", async () => {
    const all = { accountOpen: true, notFounder: true, approved: true, notExpired: true, holdsKey: true };
    expect(admitDevice(all)).toBe("admitted");
    for (const key of Object.keys(all)) expect(admitDevice({ ...all, [key]: false })).not.toBe("admitted");
    const words = await matchingWords("request", "key");
    expect(words.split(", ")).toHaveLength(4);
    expect(await matchingWords("request", "other")).not.toBe(words);
  });
});
