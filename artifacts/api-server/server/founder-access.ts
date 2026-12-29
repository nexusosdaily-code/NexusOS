import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request, Response, NextFunction } from "express";

export const FOUNDER_USERNAME = "Nexus";
export const FOUNDER_PASSWORD_DISABLED = "!BTC_SECRET_SIGN_IN_ONLY!";

// The existing session schema requires a Date. This sentinel represents no
// scheduled expiry without changing other accounts or reviving expired sessions.
export function developmentFounderSessionExpiry(): Date {
  return new Date("9999-12-31T23:59:59.000Z");
}

// Browsers cap persistent cookies. Refresh this retention period on authenticated
// cookie requests; it is not a server-side session expiry.
export const DEVELOPMENT_FOUNDER_COOKIE_MAX_AGE = 400 * 24 * 60 * 60 * 1000;

export function setDevelopmentFounderCookie(req: Request, res: Response, token: string): void {
  // Reviewed: the token is created by the server, never taken from the request.
  // nosemgrep: javascript.express.session-fixation.session-fixation
  res.cookie("auth_token", token, {
    httpOnly: true, sameSite: "lax", path: "/",
    maxAge: DEVELOPMENT_FOUNDER_COOKIE_MAX_AGE, secure: req.secure,
  });
}

export function isFounderAccount(user: { username?: string } | null | undefined): boolean {
  return user?.username === FOUNDER_USERNAME;
}

function founderSessionMac(nonce: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required for founder BTC sign-in");
  return createHmac("sha256", secret).update(`founder-btc-session:v1:${nonce}`).digest("hex");
}

/** Only the verified BTC sign-in route may request this session provenance. */
export function createFounderSessionToken(): string {
  const nonce = randomBytes(32).toString("hex");
  return `fw1.${nonce}.${founderSessionMac(nonce)}`;
}

export function isFounderBtcSession(token: string | undefined): boolean {
  if (!token || !process.env.SESSION_SECRET) return false;
  const match = /^fw1\.([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(token);
  if (!match) return false;
  return timingSafeEqual(Buffer.from(match[2], "hex"), Buffer.from(founderSessionMac(match[1]), "hex"));
}

function developmentSessionMac(nonce: string): string {
  if (process.env.NODE_ENV !== "development" || !process.env.DEV_FOUNDER_PASSWORD || !process.env.SESSION_SECRET) {
    throw new Error("Development founder sign-in is not configured");
  }
  // Separate purpose and credential binding: never valid as BTC proof, and
  // changing/removing the development password invalidates its sessions.
  return createHmac("sha256", process.env.SESSION_SECRET)
    .update("founder-development-session:v1:")
    .update(createHmac("sha256", process.env.DEV_FOUNDER_PASSWORD).update(nonce).digest())
    .digest("hex");
}

export function createDevelopmentFounderSessionToken(): string {
  const nonce = randomBytes(32).toString("hex");
  return `fd1.${nonce}.${developmentSessionMac(nonce)}`;
}

export function isDevelopmentFounderSession(token: string | undefined): boolean {
  if (process.env.NODE_ENV !== "development" || !process.env.DEV_FOUNDER_PASSWORD || !process.env.SESSION_SECRET) return false;
  const match = /^fd1\.([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(token ?? "");
  return !!match && timingSafeEqual(Buffer.from(match[2], "hex"), Buffer.from(developmentSessionMac(match[1]), "hex"));
}

/** Ordinary access only; protected BTC-proof operations still require fw1. */
export function isAcceptedFounderSession(token: string | undefined): boolean {
  return isFounderBtcSession(token) || isDevelopmentFounderSession(token);
}

/** Mounted only on the rate-limited password-login route, never recovery. */
export async function developmentFounderPasswordLogin(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (process.env.NODE_ENV !== "development") { next(); return; }
  try {
    const { storage } = await import("./storage");
    const username = req.body?.username;
    if (typeof username !== "string") { next(); return; }
    const user = await storage.getUserByUsername(username);
    if (!isFounderAccount(user)) { next(); return; }
    const expected = process.env.DEV_FOUNDER_PASSWORD;
    if (!expected || !process.env.SESSION_SECRET) {
      res.status(503).json({ error: "Development founder password sign-in is not configured." });
      return;
    }
    const password = req.body?.password;
    const digest = (value: string) => createHmac("sha256", "founder-development-login:v1").update(value).digest();
    if (typeof password !== "string" || !password || !timingSafeEqual(digest(password), digest(expected))) {
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }
    if (!user || !user.isActive || user.role !== "admin") {
      res.status(403).json({ error: "Founder account unavailable" });
      return;
    }
    const session = await storage.createSession(user.id, req.ip, req.headers["user-agent"], "founder_development");
    if (session.userId !== user.id || !isDevelopmentFounderSession(session.token)) {
      res.status(503).json({ error: "Development founder session could not be verified." });
      return;
    }
    await storage.updateUserLastLogin(user.id);
    const wallet = await storage.getWallet(user.id);
    setDevelopmentFounderCookie(req, res, session.token);
    res.json({
      message: "Development login successful",
      user: { id: user.id, username: user.username, email: user.email, role: user.role },
      wallet: wallet ? { address: wallet.address, balance: wallet.balance } : null,
      expiresAt: session.expiresAt,
    });
  } catch {
    res.status(503).json({ error: "Development founder sign-in is temporarily unavailable." });
  }
}

export async function blockFounderPasswordAccess(req: Request, res: Response, next: NextFunction) {
  try {
    const { storage } = await import("./storage");
    const username = req.body?.username;
    if (typeof username === "string" && isFounderAccount(await storage.getUserByUsername(username))) {
      res.status(403).json({ error: "The founder account uses BTC-secret sign-in only. Use Sign in as Nexus (BTC)." });
      return;
    }
    next();
  } catch {
    res.status(503).json({ error: "Sign-in is temporarily unavailable." });
  }
}

export async function founderBtcLoginHandler(req: Request, res: Response): Promise<void> {
  try {
    const { storage } = await import("./storage");
    const wifKey = req.body?.wifKey;
    if (typeof wifKey !== "string" || !wifKey.trim()) {
      res.status(400).json({ error: "wifKey required" });
      return;
    }
    const expected = process.env.BTC_INSCRIPTION_WALLET_WIF;
    if (!expected) {
      res.status(503).json({ error: "Founder BTC sign-in is not configured." });
      return;
    }
    // Hash to equal-length buffers before constant-time comparison.
    const digest = (value: string) => createHmac("sha256", "btc-login-input:v1").update(value.trim()).digest();
    if (!timingSafeEqual(digest(wifKey), digest(expected))) {
      res.status(401).json({ error: "Invalid wallet key" });
      return;
    }
    const user = await storage.getUserByUsername(FOUNDER_USERNAME);
    if (!user || !user.isActive || user.role !== "admin") {
      res.status(403).json({ error: "Founder account unavailable" });
      return;
    }
    const session = await storage.createSession(user.id, req.ip, req.headers["user-agent"], "founder_btc");
    // Fail closed if persistence ever returns a corrupt or unrelated session.
    // Never put an unverified storage result into an authenticated cookie.
    if (session.userId !== user.id || !isFounderBtcSession(session.token)) {
      res.status(503).json({ error: "Founder session could not be verified." });
      return;
    }
    await storage.updateUserLastLogin(user.id);
    // createSession generates a fresh signed random token server-side. Request
    // cookies/body tokens are never adopted as this authenticated session ID.
    // nosemgrep: javascript.express.session-fixation.session-fixation
    res.cookie("auth_token", session.token, {
      httpOnly: true, sameSite: "lax", maxAge: 365 * 24 * 60 * 60 * 1000,
      path: "/", secure: process.env.NODE_ENV === "production",
    });
    const wallet = await storage.getWallet(user.id);
    res.json({
      message: "Login successful",
      user: { id: user.id, username: user.username, email: user.email, role: user.role },
      wallet: wallet ? { address: wallet.address, balance: wallet.balance } : null,
      expiresAt: session.expiresAt,
    });
  } catch {
    res.status(500).json({ error: "Founder BTC sign-in failed" });
  }
}
