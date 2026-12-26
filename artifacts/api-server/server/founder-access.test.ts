import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import express from "express";
import cookieParser from "cookie-parser";
import { createServer } from "node:http";
import { browserSessionRequestGuard } from "./browser-session-policy";
const fixtures = vi.hoisted(() => ({
  sessions: new Map<string, any>(),
  getUserByUsername: vi.fn(), getUser: vi.fn(), createSession: vi.fn(),
  deleteSession: vi.fn(), getSessionByToken: vi.fn(),
  getWallet: vi.fn(), updateUserLastLogin: vi.fn(),
  getApiKeyByPrefix: vi.fn(), verifyApiKey: vi.fn(),
  createAuditLog: vi.fn(), mine: vi.fn(),
}));
vi.mock("./storage", () => ({ storage: fixtures }));
vi.mock("./constitution_seal", () => ({ mineAmendmentBlock: fixtures.mine }));
vi.mock("./physics", () => ({
  deriveChannel: () => ({ wdm: 52, oam: 3, pol: "V" }),
  getBand: () => "SYSTEM", hasAuthority: () => true,
}));
import { authenticate } from "./auth";
import { amendmentHandler } from "./amendment-handler";
import {
  blockFounderPasswordAccess, createFounderSessionToken, founderBtcLoginHandler, isFounderBtcSession,
  createDevelopmentFounderSessionToken, developmentFounderPasswordLogin,
  isDevelopmentFounderSession, isAcceptedFounderSession,
  developmentFounderSessionExpiry, DEVELOPMENT_FOUNDER_COOKIE_MAX_AGE,
} from "./founder-access";
import { HUMAN_LIFE_BODY, HUMAN_LIFE_DRAFT_ID, HUMAN_LIFE_TITLE } from "@shared/human-life-amendment";
import { _resetAmendmentRateLimit } from "./amendment-rate-limit";

const user = { id: "founder-test", username: "Nexus", role: "admin", isActive: true };
const payload = {
  draftId: HUMAN_LIFE_DRAFT_ID, approvedExactText: true,
  title: HUMAN_LIFE_TITLE, body: HUMAN_LIFE_BODY,
};
function response() {
  const res: any = {
    code: 200, body: undefined,
    status(code: number) { this.code = code; return this; },
    json(body: any) { this.body = body; return this; },
    cookie: vi.fn(),
  };
  return res;
}
function request(body: any = {}) {
  return { body, headers: {}, cookies: {}, ip: "test-ip" } as any;
}
beforeEach(() => {
  vi.clearAllMocks(); fixtures.sessions.clear(); _resetAmendmentRateLimit();
  // Synthetic credentials only. Never read or send the real environment secret.
  vi.stubEnv("BTC_INSCRIPTION_WALLET_WIF", "synthetic-btc-secret-not-a-real-key");
  vi.stubEnv("SESSION_SECRET", "synthetic-session-secret-not-a-real-credential");
  fixtures.getUserByUsername.mockImplementation(async name => name.toLowerCase() === "nexus" ? user : { ...user, username: "OrdinaryUser" });
  fixtures.getUser.mockResolvedValue(user);
  fixtures.getWallet.mockResolvedValue(undefined);
  fixtures.createSession.mockImplementation(async (userId, _ip, _ua, method) => {
    const token = method === "founder_btc" ? createFounderSessionToken()
      : method === "founder_development" ? createDevelopmentFounderSessionToken() : "legacy-session";
    const session = { id: "session-test", userId, token, expiresAt: new Date(Date.now() + 10000) };
    fixtures.sessions.set(token, session);
    return session;
  });
  fixtures.getSessionByToken.mockImplementation(async token => fixtures.sessions.get(token));
  fixtures.mine.mockResolvedValue({ blockNumber: 99, timestamp: "2026-10-11T00:00:00Z" });
});
afterEach(() => vi.unstubAllEnvs());

describe("founder BTC access — real login guard and authenticate middleware", () => {
  it("never adopts an attacker-chosen session ID and rotates it on each successful login", async () => {
    const attacker = "attacker-chosen-session";
    const issued: string[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const req = request({
        wifKey: "synthetic-btc-secret-not-a-real-key",
        token: attacker, auth_token: attacker, sessionId: attacker,
      });
      req.cookies.auth_token = attacker;
      req.headers.cookie = `auth_token=${attacker}`;
      req.headers.authorization = `Bearer ${attacker}`;
      const res = response();
      await founderBtcLoginHandler(req, res);
      expect(res.code).toBe(200);
      const [name, token, options] = res.cookie.mock.calls[0];
      expect(name).toBe("auth_token");
      expect(token).not.toBe(attacker);
      expect(isFounderBtcSession(token)).toBe(true);
      expect(options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
      expect(fixtures.sessions.has(token)).toBe(true);
      issued.push(token);
    }
    expect(new Set(issued).size).toBe(2);
    expect(fixtures.createSession).toHaveBeenCalledTimes(2);
    for (const call of fixtures.createSession.mock.calls) expect(call[3]).toBe("founder_btc");
  });

  it("cannot use an existing signed cookie to bypass BTC proof during login", async () => {
    const req = request({ wifKey: "wrong-secret" });
    req.cookies.auth_token = createFounderSessionToken();
    const res = response();
    await founderBtcLoginHandler(req, res);
    expect(res.code).toBe(401);
    expect(res.cookie).not.toHaveBeenCalled();
    expect(fixtures.createSession).not.toHaveBeenCalled();
  });
  it.each(["unsigned", "wrong-owner"])("rejects a %s persistence result before issuing a cookie", async fault => {
    fixtures.createSession.mockResolvedValueOnce({
      id: "corrupt-session",
      userId: fault === "wrong-owner" ? "another-account" : user.id,
      token: fault === "unsigned" ? "attacker-chosen-token" : createFounderSessionToken(),
      expiresAt: new Date(Date.now() + 10000),
    });
    const res = response();
    await founderBtcLoginHandler(request({ wifKey: "synthetic-btc-secret-not-a-real-key" }), res);
    expect(res.code).toBe(503);
    expect(res.cookie).not.toHaveBeenCalled();
    expect(fixtures.getWallet).not.toHaveBeenCalled();
    expect(fixtures.updateUserLastLogin).not.toHaveBeenCalled();
  });
  it.each(["Nexus", "nexus", "NEXUS"])("blocks the repository password login for %s before issuing a session", async username => {
    const res = response(), next = vi.fn();
    await blockFounderPasswordAccess(request({ username, password: "repository-known-password" }), res, next);
    expect(res.code).toBe(403);
    expect(next).not.toHaveBeenCalled();
    expect(fixtures.createSession).not.toHaveBeenCalled();
  });

  it("does not change password login for ordinary accounts", async () => {
    const next = vi.fn();
    await blockFounderPasswordAccess(request({ username: "OrdinaryUser" }), response(), next);
    expect(next).toHaveBeenCalledOnce();
  });

  it.each([undefined, "", 123, "wrong-secret"])("rejects invalid BTC proof (%s) without a session or amendment", async wifKey => {
    const res = response();
    await founderBtcLoginHandler(request({ wifKey }), res);
    expect([400, 401]).toContain(res.code);
    expect(fixtures.createSession).not.toHaveBeenCalled();
    expect(fixtures.mine).not.toHaveBeenCalled();
  });

  it("fails closed when the BTC secret is unconfigured", async () => {
    vi.stubEnv("BTC_INSCRIPTION_WALLET_WIF", "");
    const res = response();
    await founderBtcLoginHandler(request({ wifKey: "anything" }), res);
    expect(res.code).toBe(503);
    expect(fixtures.createSession).not.toHaveBeenCalled();
  });

  it("rejects old password, Nostr and bot sessions through the real middleware", async () => {
    fixtures.sessions.set("legacy-session", { id: "old", token: "legacy-session", userId: user.id });
    const req = request(payload), res = response(), next = vi.fn();
    req.headers.authorization = "Bearer legacy-session";
    await authenticate(req, res, next);
    expect(res.code).toBe(401);
    expect(fixtures.deleteSession).toHaveBeenCalledWith("old");
    expect(next).not.toHaveBeenCalled();
    expect(fixtures.mine).not.toHaveBeenCalled();
  });

  it("verified BTC login authenticates the founder but cannot bypass independent review for adoption", async () => {
    const loginRes = response();
    await founderBtcLoginHandler(request({ wifKey: "synthetic-btc-secret-not-a-real-key" }), loginRes);
    expect(loginRes.code).toBe(200);
    expect(fixtures.createSession).toHaveBeenCalledWith(user.id, "test-ip", undefined, "founder_btc");
    const token = loginRes.cookie.mock.calls[0][1];
    expect(isFounderBtcSession(token)).toBe(true);
    expect(loginRes.body).not.toHaveProperty("token");
    expect(loginRes.cookie).toHaveBeenCalledWith("auth_token", token, expect.objectContaining({ httpOnly: true }));
    const req = request(payload), res = response(), next = vi.fn();
    req.cookies.auth_token = token;
    await authenticate(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    await amendmentHandler(req, res);
    expect(res.code).toBe(403);
    expect(res.body.error).toContain("three signatures");
    expect(fixtures.mine).not.toHaveBeenCalled();
  });

  it("rejects tampered session provenance even if a stored session has that token", async () => {
    const token = createFounderSessionToken().slice(0, -1) + "z";
    fixtures.sessions.set(token, { id: "tampered", userId: user.id, token });
    const req = request(payload), res = response(), next = vi.fn();
    req.headers.authorization = `Bearer ${token}`;
    await authenticate(req, res, next);
    expect(res.code).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects markerless changed draft text even after secure BTC authentication", async () => {
    const loginRes = response();
    await founderBtcLoginHandler(request({ wifKey: "synthetic-btc-secret-not-a-real-key" }), loginRes);
    const req = request({ title: HUMAN_LIFE_TITLE + " changed", body: HUMAN_LIFE_BODY + "\nChanged" });
    req.cookies.auth_token = loginRes.cookie.mock.calls[0][1];
    const res = response(), next = vi.fn();
    await authenticate(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    await amendmentHandler(req, res);
    expect(res.code).toBe(400);
    expect(fixtures.mine).not.toHaveBeenCalled();
  });

  it("accepts a verified BTC session through the existing httpOnly cookie", async () => {
    const session = await fixtures.createSession(user.id, undefined, undefined, "founder_btc");
    const req = request(), next = vi.fn();
    req.cookies.auth_token = session.token;
    await authenticate(req, response(), next);
    expect(next).toHaveBeenCalledOnce();
  });

  it("rejects founder API-key access", async () => {
    fixtures.getApiKeyByPrefix.mockResolvedValue({ userId: user.id, keyHash: "fake" });
    fixtures.verifyApiKey.mockResolvedValue(true);
    const req = request(), res = response(), next = vi.fn();
    req.headers.authorization = "ApiKey synthetic-api-key";
    await authenticate(req, res, next);
    expect(res.code).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it("does not accept client-claimed BTC provenance without a verified session", async () => {
    const req = request({ ...payload, method: "founder_btc", btcVerified: true }), res = response();
    req.user = user;
    await amendmentHandler(req, res);
    expect(res.code).toBe(401);
    expect(fixtures.mine).not.toHaveBeenCalled();
  });

  it("keeps alternative-route guards and the seeder free of password restoration", () => {
    const routes = readFileSync("server/routes.ts", "utf8");
    const genesis = readFileSync("server/genesis_user.ts", "utf8");
    expect(routes).toContain('}, developmentFounderPasswordLogin, blockFounderPasswordAccess, async (req, res) => {');
    const loginChain = routes.slice(routes.indexOf('app.post("/api/auth/login"'), routes.indexOf('app.post("/api/auth/wif-login"'));
    expect(loginChain.indexOf("checkRateLimit")).toBeLessThan(loginChain.indexOf("developmentFounderPasswordLogin"));
    expect(routes).toContain('app.post("/api/auth/recover", blockFounderPasswordAccess');
    expect(routes).toContain("Founder Nostr-key login is retired");
    expect(genesis).not.toContain("GENESIS_PASSWORD");
    expect(genesis).not.toContain("bcrypt");
    expect(genesis).toContain("passwordHash: FOUNDER_PASSWORD_DISABLED");
    expect(genesis).toContain("if (!isAcceptedFounderSession(session.token))");
  });
});

describe("explicitly authorised development-only founder password", () => {
  const password = "synthetic-development-password-not-a-real-credential";
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DEV_FOUNDER_PASSWORD", password);
  });

  it("has no daily server deadline and storage uses that policy only for development founder sessions", () => {
    expect(developmentFounderSessionExpiry().toISOString()).toBe("9999-12-31T23:59:59.000Z");
    const source = readFileSync(new URL("./storage.ts", import.meta.url), "utf8");
    expect(source).toContain('method === "founder_development"\n      ? developmentFounderSessionExpiry()\n      : new Date(Date.now() + SESSION_DURATION_MS)');
  });

  it("keeps the same password and cookie session valid beyond 24 hours and refreshes browser retention", async () => {
    vi.useFakeTimers();
    try {
      const res = response();
      await developmentFounderPasswordLogin(request({ username: "Nexus", password }), res, vi.fn());
      const token = res.cookie.mock.calls[0][1];
      fixtures.sessions.get(token).expiresAt = developmentFounderSessionExpiry();
      fixtures.getSessionByToken.mockImplementation(async value => {
        const session = fixtures.sessions.get(value);
        return session && session.expiresAt > new Date() ? session : undefined;
      });
      vi.advanceTimersByTime(2 * 24 * 60 * 60 * 1000);
      const req = request();
      req.cookies.auth_token = token;
      const refreshed = response(), next = vi.fn();
      await authenticate(req, refreshed, next);
      expect(next).toHaveBeenCalledOnce();
      expect(refreshed.cookie).toHaveBeenCalledWith("auth_token", token,
        expect.objectContaining({ httpOnly: true, sameSite: "lax", maxAge: DEVELOPMENT_FOUNDER_COOKIE_MAX_AGE }));
      const loginAgain = response();
      await developmentFounderPasswordLogin(request({ username: "Nexus", password }), loginAgain, vi.fn());
      expect(loginAgain.code).toBe(200);
      // Revocation is still authoritative; never renew a deleted session.
      fixtures.sessions.delete(token);
      const revoked = response(), revokedNext = vi.fn();
      await authenticate(req, revoked, revokedNext);
      expect(revoked.code).toBe(401);
      expect(revoked.cookie).not.toHaveBeenCalled();
      expect(revokedNext).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("issues a fresh HttpOnly session and authenticates it without granting BTC proof", async () => {
    const tokens: string[] = [];
    for (let i = 0; i < 2; i++) {
      const req = request({ username: "Nexus", password, token: "attacker-token" });
      req.cookies.auth_token = "attacker-token";
      const res = response(), next = vi.fn();
      await developmentFounderPasswordLogin(req, res, next);
      expect(res.code).toBe(200);
      expect(next).not.toHaveBeenCalled();
      const [name, token, options] = res.cookie.mock.calls[0];
      expect(name).toBe("auth_token");
      expect(token).not.toBe("attacker-token");
      expect(options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: DEVELOPMENT_FOUNDER_COOKIE_MAX_AGE });
      expect(isAcceptedFounderSession(token)).toBe(true);
      expect(isDevelopmentFounderSession(token)).toBe(true);
      expect(isFounderBtcSession(token)).toBe(false);
      expect(res.body).not.toHaveProperty("token");
      const authenticated = request();
      authenticated.cookies.auth_token = token;
      const authNext = vi.fn();
      await authenticate(authenticated, response(), authNext);
      expect(authNext).toHaveBeenCalledOnce();
      tokens.push(token);
    }
    expect(new Set(tokens).size).toBe(2);
    expect(fixtures.createSession).toHaveBeenCalledWith(user.id, "test-ip", undefined, "founder_development");
  });

  it.each(["production", "test", "", undefined])("does not enable password access in %s", async environment => {
    vi.stubEnv("NODE_ENV", environment);
    const res = response(), next = vi.fn();
    await developmentFounderPasswordLogin(request({ username: "Nexus", password }), res, next);
    expect(next).toHaveBeenCalledOnce();
    await blockFounderPasswordAccess(request({ username: "Nexus", password }), res, vi.fn());
    expect(res.code).toBe(403);
    expect(fixtures.createSession).not.toHaveBeenCalled();
    expect(() => createDevelopmentFounderSessionToken()).toThrow();
    expect(res.cookie).not.toHaveBeenCalled();
  });

  it.each([undefined, "", 123, "wrong-password", ` ${password}`, `${password} `])("rejects incorrect proof %s", async submitted => {
    const res = response(), next = vi.fn();
    await developmentFounderPasswordLogin(request({ username: "Nexus", password: submitted }), res, next);
    expect(res.code).toBe(401);
    expect(next).not.toHaveBeenCalled();
    expect(res.cookie).not.toHaveBeenCalled();
    expect(fixtures.createSession).not.toHaveBeenCalled();
  });

  it.each(["DEV_FOUNDER_PASSWORD", "SESSION_SECRET"])("fails closed without %s", async key => {
    vi.stubEnv(key, "");
    const res = response();
    await developmentFounderPasswordLogin(request({ username: "Nexus", password }), res, vi.fn());
    expect(res.code).toBe(503);
    expect(fixtures.createSession).not.toHaveBeenCalled();
    expect(isDevelopmentFounderSession("fd1.fake")).toBe(false);
  });

  it.each([{ isActive: false }, { role: "user" }])("rejects an ineligible founder account %s", async changes => {
    fixtures.getUserByUsername.mockResolvedValue({ ...user, ...changes });
    const res = response();
    await developmentFounderPasswordLogin(request({ username: "Nexus", password }), res, vi.fn());
    expect(res.code).toBe(403);
    expect(fixtures.createSession).not.toHaveBeenCalled();
  });

  it("does not intercept another participant's password login", async () => {
    const req = request({ username: "OrdinaryUser", password }), res = response(), next = vi.fn();
    await developmentFounderPasswordLogin(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    const ordinaryNext = vi.fn();
    await blockFounderPasswordAccess(req, res, ordinaryNext);
    expect(ordinaryNext).toHaveBeenCalledOnce();
    expect(fixtures.createSession).not.toHaveBeenCalled();
  });

  it("does not open founder password recovery in development", async () => {
    const res = response(), next = vi.fn();
    await blockFounderPasswordAccess(request({ username: "Nexus", password }), res, next);
    expect(res.code).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects malformed or tampered development tokens", () => {
    const token = createDevelopmentFounderSessionToken();
    for (const invalid of [undefined, "legacy-session", token + "a", token.slice(0, -1) + "z", token.replace("fd1", "fw1")]) {
      expect(isDevelopmentFounderSession(invalid)).toBe(false);
      expect(isAcceptedFounderSession(invalid)).toBe(false);
    }
  });

  it("invalidates development sessions on password rotation/removal", () => {
    const token = createDevelopmentFounderSessionToken();
    vi.stubEnv("DEV_FOUNDER_PASSWORD", "different-synthetic-password");
    expect(isAcceptedFounderSession(token)).toBe(false);
    vi.stubEnv("DEV_FOUNDER_PASSWORD", "");
    expect(isAcceptedFounderSession(token)).toBe(false);
  });

  it("rejects a persisted development session in production even with identical secrets", async () => {
    const session = await fixtures.createSession(user.id, undefined, undefined, "founder_development");
    vi.stubEnv("NODE_ENV", "production");
    expect(isAcceptedFounderSession(session.token)).toBe(false);
    expect(isDevelopmentFounderSession(session.token)).toBe(false);
    const req = request(), res = response(), next = vi.fn();
    req.cookies.auth_token = session.token;
    await authenticate(req, res, next);
    expect(res.code).toBe(401);
    expect(next).not.toHaveBeenCalled();
    expect(fixtures.deleteSession).toHaveBeenCalledWith(session.id);
  });

  it("cannot adopt amendments using a development password session", async () => {
    const req = request(payload), res = response();
    req.user = user;
    req.session = await fixtures.createSession(user.id, undefined, undefined, "founder_development");
    await amendmentHandler(req, res);
    expect(res.code).toBe(401);
    expect(fixtures.mine).not.toHaveBeenCalled();
  });

  it("does not issue a cookie for an unrelated or legacy storage session", async () => {
    fixtures.createSession.mockResolvedValue({ userId: user.id, token: "legacy-session" });
    const res = response();
    await developmentFounderPasswordLogin(request({ username: "Nexus", password }), res, vi.fn());
    expect(res.code).toBe(503);
    expect(res.cookie).not.toHaveBeenCalled();
  });

  it("uses the real HTTP cookie path and rejects that same session in production", async () => {
    // Isolated session storage above; no real database, credential or wallet.
    const app = express();
    app.use(express.json(), cookieParser(), browserSessionRequestGuard);
    app.post("/api/auth/login", developmentFounderPasswordLogin, blockFounderPasswordAccess, (_req, res) => {
      res.status(401).json({ error: "Ordinary fixture login" });
    });
    app.get("/api/auth/user", authenticate, (req, res) => res.json({ username: req.user!.username }));
    const server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as { port: number };
    const origin = `http://127.0.0.1:${address.port}`;
    try {
      const login = () => fetch(`${origin}/api/auth/login`, {
        method: "POST", headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ username: "Nexus", password }),
      });
      const denied = await fetch(`${origin}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://untrusted.invalid", "Sec-Fetch-Site": "cross-site" },
        body: JSON.stringify({ username: "Nexus", password }),
      });
      expect(denied.status).toBe(403);
      expect(denied.headers.get("set-cookie")).toBeNull();
      expect(fixtures.createSession).not.toHaveBeenCalled();

      const signedIn = await login();
      expect(signedIn.status).toBe(200);
      expect(signedIn.headers.get("cache-control")).toBe("no-store");
      const setCookie = signedIn.headers.get("set-cookie")!;
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("SameSite=Lax");
      const cookie = setCookie.split(";")[0];
      const current = await fetch(`${origin}/api/auth/user`, { headers: { Cookie: cookie } });
      expect(current.status).toBe(200);
      expect(await current.json()).toEqual({ username: "Nexus" });

      vi.stubEnv("NODE_ENV", "production");
      const productionLogin = await login();
      expect(productionLogin.status).toBe(403);
      expect(productionLogin.headers.get("set-cookie")).toBeNull();
      const replay = await fetch(`${origin}/api/auth/user`, { headers: { Cookie: cookie } });
      expect(replay.status).toBe(401);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});
