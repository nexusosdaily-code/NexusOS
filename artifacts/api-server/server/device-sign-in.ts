/**
 * QR sign-in routes. Pending requests and challenges live in memory: the site
 * runs as one server process. Approved devices are stored in device_sign_ins.
 * The founder account is refused at every step.
 */
import { randomBytes, webcrypto } from "node:crypto";
import type { Express, Request, RequestHandler, Response } from "express";
import { deviceSignText } from "@shared/device-sign-in";
import { admitDevice } from "@shared/device-sign-in-rules";
import { isFounderAccount } from "./founder-access";

export const REQUEST_MS = 2 * 60 * 1000;
export const APPROVAL_MS = 90 * 24 * 60 * 60 * 1000;
export const MAX_DEVICES = 10;
const MAX_PENDING = 500;
const PUBLIC_KEY = /^B[A-Za-z0-9_-]{86}$/; // uncompressed P-256 point, base64url
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export type Device = {
  id: string; userId: string; publicKey: string; label: string; sessionId: string | null;
  createdAt: Date; expiresAt: Date; lastUsedAt: Date | null;
};
export interface DeviceStore {
  byKey(publicKey: string): Promise<Device | undefined>;
  forUser(userId: string): Promise<Device[]>;
  save(device: Pick<Device, "userId" | "publicKey" | "label" | "expiresAt">): Promise<Device>;
  used(id: string, sessionId: string): Promise<void>;
  remove(id: string): Promise<void>;
}
export interface DeviceSignInDeps {
  store: () => Promise<DeviceStore>;
  authenticate: RequestHandler;
  limit: (req: Request, res: Response, endpoint: string, max: number) => Promise<boolean>;
  getUser: (id: string) => Promise<{ id: string; username: string; role: string | null; isActive: boolean | null } | undefined>;
  createSession: (userId: string, req: Request) => Promise<{ id: string; token: string; expiresAt: Date }>;
  deleteSession: (id: string) => Promise<void>;
  now?: () => number;
}

type Pending = { publicKey: string; label: string; expires: number; userId?: string };

/** A short, human label. It is only a hint: browsers can claim anything. */
export function deviceLabel(agent = ""): string {
  const browser = /Edg\//.test(agent) ? "Edge" : /SamsungBrowser/.test(agent) ? "Samsung Internet"
    : /Firefox|FxiOS/.test(agent) ? "Firefox" : /Chrome|CriOS/.test(agent) ? "Chrome" : /Safari/.test(agent) ? "Safari" : "Browser";
  const system = /iPhone/.test(agent) ? "iPhone" : /iPad/.test(agent) ? "iPad" : /Android/.test(agent) ? "Android"
    : /Windows/.test(agent) ? "Windows" : /Mac OS/.test(agent) ? "Mac" : /Linux/.test(agent) ? "Linux" : "an unknown device";
  return `${browser} on ${system}`;
}

const sameOriginJson: RequestHandler = (req, res, next) => {
  try {
    const origin = new URL(req.get("origin") ?? "");
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
    if (origin.origin !== req.get("origin") || origin.host !== req.get("host") ||
        (origin.protocol !== "https:" && !(loopback && origin.protocol === "http:"))) throw new Error();
  } catch { res.status(403).json({ error: "Use this from the NexusOS website." }); return; }
  if (req.method !== "DELETE" && !req.is("application/json")) { res.status(415).json({ error: "Use a JSON request body" }); return; }
  next();
};
const noStore: RequestHandler = (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); };

async function holdsKey(publicKey: string, data: Uint8Array, signature: unknown): Promise<boolean> {
  if (typeof signature !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(signature)) return false;
  try {
    const key = await webcrypto.subtle.importKey("raw", Buffer.from(publicKey, "base64url"),
      { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return await webcrypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(signature, "base64url"), data);
  } catch { return false; }
}

/** Removes every approved device of an account, with the sessions they opened. */
export async function removeAllDevices(userId: string, store: DeviceStore, deleteSession: (id: string) => Promise<void>) {
  for (const device of await store.forUser(userId)) {
    await store.remove(device.id);
    if (device.sessionId) await deleteSession(device.sessionId);
  }
}

export function registerDeviceSignInRoutes(app: Express, deps: DeviceSignInDeps): void {
  const now = deps.now ?? Date.now;
  const pending = new Map<string, Pending>();
  const challenges = new Map<string, { publicKey: string; expires: number }>();
  const sweep = () => {
    for (const map of [pending, challenges]) for (const [id, item] of map) if (item.expires <= now()) map.delete(id);
  };
  const open = (id: unknown) => { sweep(); return typeof id === "string" && TOKEN.test(id) ? pending.get(id) : undefined; };
  const fail = (res: Response) => res.status(503).json({ error: "Device sign-in is temporarily unavailable." });
  const handle = (work: (req: Request, res: Response) => Promise<unknown>): RequestHandler => (req, res) => {
    work(req, res).catch(error => { console.error("[DeviceSignIn]", error?.message); if (!res.headersSent) fail(res); });
  };

  /** A signed-in person using a normal sign-in, not an API key or a QR-opened session. */
  async function approver(req: Request, res: Response): Promise<boolean> {
    if (!req.user || !req.session) { res.status(403).json({ error: "Sign in on this device first." }); return false; }
    if (isFounderAccount(req.user)) { res.status(403).json({ error: "The founder account uses BTC-secret sign-in only." }); return false; }
    const devices = await (await deps.store()).forUser(req.user.id);
    if (devices.some(device => device.sessionId === req.session!.id)) {
      res.status(403).json({ error: "This device was signed in by QR code. Approve new devices from one signed in with your password or key." });
      return false;
    }
    return true;
  }

  async function signIn(req: Request, res: Response, userId: string, device: Device, proved: boolean) {
    const user = await deps.getUser(userId);
    const decision = admitDevice({ accountOpen: !!user?.isActive, notFounder: !isFounderAccount(user),
      approved: device.userId === userId, notExpired: device.expiresAt.getTime() > now(), holdsKey: proved });
    if (!user || decision !== "admitted") { res.status(403).json({ error: decision }); return; }
    const store = await deps.store();
    if (device.sessionId) await deps.deleteSession(device.sessionId); // one session per device
    const session = await deps.createSession(user.id, req);
    await store.used(device.id, session.id);
    res.cookie("auth_token", session.token, { httpOnly: true, sameSite: "lax", path: "/",
      maxAge: Math.max(0, device.expiresAt.getTime() - now()), secure: process.env.NODE_ENV === "production" });
    res.json({ user: { id: user.id, username: user.username, role: user.role } });
  }

  app.post("/api/auth/device/request", noStore, sameOriginJson, handle(async (req, res) => {
    if (!await deps.limit(req, res, "/api/auth/device/request", 10)) return;
    const publicKey = req.body?.publicKey;
    if (typeof publicKey !== "string" || !PUBLIC_KEY.test(publicKey)) return res.status(400).json({ error: "Invalid device key" });
    sweep();
    if (pending.size >= MAX_PENDING) return res.status(429).json({ error: "Too many sign-ins waiting. Try again shortly." });
    const id = randomBytes(32).toString("base64url");
    pending.set(id, { publicKey, label: deviceLabel(req.get("user-agent")), expires: now() + REQUEST_MS });
    res.json({ id, expiresAt: now() + REQUEST_MS });
  }));

  // Only says whether someone has approved; finishing still needs the device's key.
  app.get("/api/auth/device/request/:id/status", noStore, handle(async (req, res) => {
    const item = open(req.params.id);
    if (!item) return res.status(404).json({ error: "This code has expired." });
    res.json({ approved: !!item.userId });
  }));

  app.get("/api/auth/device/request/:id/details", noStore, deps.authenticate, handle(async (req, res) => {
    if (!await approver(req, res)) return;
    const item = open(req.params.id);
    if (!item || item.userId) return res.status(404).json({ error: "This code has expired or was already used." });
    res.json({ publicKey: item.publicKey, label: item.label });
  }));

  app.post("/api/auth/device/approve", noStore, sameOriginJson, deps.authenticate, handle(async (req, res) => {
    if (!await approver(req, res)) return;
    if (!await deps.limit(req, res, "/api/auth/device/approve", 10)) return;
    const item = open(req.body?.id);
    if (!item || item.userId) return res.status(404).json({ error: "This code has expired or was already used." });
    const devices = await (await deps.store()).forUser(req.user!.id);
    if (devices.length >= MAX_DEVICES && !devices.some(device => device.publicKey === item.publicKey))
      return res.status(409).json({ error: `You already have ${MAX_DEVICES} devices. Remove one first.` });
    item.userId = req.user!.id;
    res.json({ approved: true });
  }));

  app.post("/api/auth/device/finish", noStore, sameOriginJson, handle(async (req, res) => {
    if (!await deps.limit(req, res, "/api/auth/device/finish", 10)) return;
    const id = req.body?.id;
    const item = open(id);
    if (!item?.userId) return res.status(404).json({ error: "This code has expired or is not approved yet." });
    const proved = await holdsKey(item.publicKey, deviceSignText(req.get("host")!, "approve", id, item.publicKey), req.body?.signature);
    if (!proved) return res.status(403).json({ error: "This device could not prove it holds its key." });
    if (!pending.delete(id)) return res.status(404).json({ error: "This code was already used." });
    const store = await deps.store();
    const previous = await store.byKey(item.publicKey);
    if (previous && previous.userId !== item.userId && previous.sessionId) await deps.deleteSession(previous.sessionId);
    const device = await store.save({ userId: item.userId, publicKey: item.publicKey, label: item.label,
      expiresAt: new Date(now() + APPROVAL_MS) });
    await signIn(req, res, item.userId, device, proved);
  }));

  app.post("/api/auth/device/challenge", noStore, sameOriginJson, handle(async (req, res) => {
    if (!await deps.limit(req, res, "/api/auth/device/challenge", 10)) return;
    const publicKey = req.body?.publicKey;
    if (typeof publicKey !== "string" || !PUBLIC_KEY.test(publicKey)) return res.status(400).json({ error: "Invalid device key" });
    sweep();
    if (challenges.size >= MAX_PENDING) return res.status(429).json({ error: "Try again shortly." });
    const nonce = randomBytes(32).toString("base64url");
    challenges.set(nonce, { publicKey, expires: now() + 60_000 });
    res.json({ nonce });
  }));

  app.post("/api/auth/device/sign-in", noStore, sameOriginJson, handle(async (req, res) => {
    if (!await deps.limit(req, res, "/api/auth/device/sign-in", 10)) return;
    sweep();
    const nonce = req.body?.nonce;
    const challenge = typeof nonce === "string" ? challenges.get(nonce) : undefined;
    if (!challenge) return res.status(403).json({ error: "That attempt expired. Try again." });
    challenges.delete(nonce); // single use, even when the signature is wrong
    const device = await (await deps.store()).byKey(challenge.publicKey);
    if (!device) return res.status(403).json({ error: "This device is not approved." });
    const proved = await holdsKey(device.publicKey, deviceSignText(req.get("host")!, "return", nonce, device.publicKey), req.body?.signature);
    await signIn(req, res, device.userId, device, proved);
  }));

  app.get("/api/auth/devices", noStore, deps.authenticate, handle(async (req, res) => {
    const devices = await (await deps.store()).forUser(req.user!.id);
    res.json({ devices: devices.map(d => ({ id: d.id, label: d.label, createdAt: d.createdAt, expiresAt: d.expiresAt,
      lastUsedAt: d.lastUsedAt, current: d.sessionId === req.session?.id })) });
  }));

  app.delete("/api/auth/devices/:id", noStore, sameOriginJson, deps.authenticate, handle(async (req, res) => {
    const store = await deps.store();
    const device = (await store.forUser(req.user!.id)).find(d => d.id === req.params.id);
    if (!device) return res.status(404).json({ error: "Device not found" });
    await store.remove(device.id);
    if (device.sessionId) await deps.deleteSession(device.sessionId);
    res.json({ removed: true });
  }));
}
