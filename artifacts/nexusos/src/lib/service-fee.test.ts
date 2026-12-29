import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { submitPaidAction, hasPendingPaidAction, buildReadLink, readIdFromSearch } from "./service-fee";

const pending = new Map<string, string>();
beforeEach(() => {
  pending.clear();
  vi.stubGlobal("crypto", webcrypto);
  // sessionStorage survives a same-tab reload; the map stands in for it across "reloads".
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => pending.get(key) ?? null,
    setItem: (key: string, value: string) => pending.set(key, value),
    removeItem: (key: string) => pending.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

type Fault = "lose-response" | "truncate-body" | "unauthenticated" | "rate-limited" | "server-error" | undefined;
/**
 * Mirrors the server contract: replay lookup first (409 already_posted + receipt),
 * then the current-fee check (409 not_posted + quote), then one action and one charge.
 * `faults[n]` applies to the n-th call; auth/rate-limit faults happen before the handler.
 */
function paidServer(faults: Fault[] = [], fee = { current: "5000" }) {
  const completed = new Map<string, { receiptId: string }>(), charges: string[] = [], actions: unknown[] = [];
  let calls = 0;
  const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
    const fault = faults[calls++];
    if (fault === "unauthenticated") return new Response(JSON.stringify({ error: "Sign in" }), { status: 401 });
    if (fault === "rate-limited") return new Response(JSON.stringify({ error: "Slow down" }), { status: 429 });
    if (fault === "server-error") return new Response(JSON.stringify({ error: "unknown", outcome: "unknown" }), { status: 503 });
    const id = new Headers(init.headers).get("Idempotency-Key")!;
    const body = JSON.parse(String(init.body));
    if (completed.has(id)) return new Response(JSON.stringify({ error: "already completed", outcome: "already_posted", fee: completed.get(id) }), { status: 409 });
    if (body.expectedFeeSats !== fee.current) return new Response(JSON.stringify({ error: "fee changed", outcome: "not_posted", quote: { amountSats: fee.current } }), { status: 409 });
    charges.push(body.expectedFeeSats); actions.push(body);
    const receipt = { receiptId: `r-${completed.size + 1}` };
    completed.set(id, receipt);
    // Committed; the connection then drops before the response or mid-body.
    if (fault === "lose-response") throw new TypeError("Failed to fetch");
    if (fault === "truncate-body") return new Response('{"key":"nx_live_', { status: 201 });
    return new Response(JSON.stringify({ key: "nx_live_x", apiKey: { name: body.name }, fee: receipt }), { status: 201 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, charges, actions, calls: () => calls,
    ids: () => fetchImpl.mock.calls.map(c => new Headers(c[1].headers).get("Idempotency-Key")) };
}
const quoteOf = (fee: { current: string }) => vi.fn(async () => ({ name: "k", expectedFeeSats: fee.current, stamp: Math.random() }));
const attempt = (server: ReturnType<typeof paidServer>, prepare = quoteOf({ current: "5000" }), owner = "user-1") =>
  ({ prepare, run: () => submitPaidAction<{ key: string }>({ service: "api_key", owner, actionKey: "k", url: "/api/keys", prepare,
    isComplete: d => typeof d.key === "string" && !!d.apiKey?.name, fetchImpl: server.fetchImpl }) });
const stillPending = () => hasPendingPaidAction("api_key", "user-1", "k");

it("commit followed by response loss, then retry after reload, recovers with one action and one charge", async () => {
  const server = paidServer(["lose-response"]);
  await expect(attempt(server).run()).rejects.toThrow(/not confirmed/);
  expect(await stillPending()).toBe(true);
  const reloaded = attempt(server); // fresh component instance after reload
  expect(await reloaded.run()).toMatchObject({ recovered: true, fee: { receiptId: "r-1" } });
  expect(reloaded.prepare).not.toHaveBeenCalled(); // same stored body, no new quote/confirm
  expect(server.charges).toEqual(["5000"]); expect(server.actions).toHaveLength(1);
  expect(new Set(server.ids()).size).toBe(1);
  expect(await stillPending()).toBe(false);
});

it("keeps the identity when the committed success body is truncated", async () => {
  const server = paidServer(["truncate-body"]);
  await expect(attempt(server).run()).rejects.toThrow(/not confirmed/);
  expect(await stillPending()).toBe(true);
  expect(await attempt(server).run()).toMatchObject({ recovered: true });
  expect(server.charges).toHaveLength(1); expect(server.actions).toHaveLength(1);
});

it("keeps the identity through an expired sign-in and a rate limit, then recovers after sign-in", async () => {
  const server = paidServer(["lose-response", "unauthenticated", "rate-limited"]);
  await expect(attempt(server).run()).rejects.toThrow(/not confirmed/);
  await expect(attempt(server).run()).rejects.toThrow(/Sign in.*not confirmed/);
  expect(await stillPending()).toBe(true);
  await expect(attempt(server).run()).rejects.toThrow(/not confirmed/);
  expect(await attempt(server).run()).toMatchObject({ recovered: true });
  expect(server.charges).toHaveLength(1); expect(new Set(server.ids()).size).toBe(1);
});

it("recovers a committed action even after the fee changes", async () => {
  const fee = { current: "5000" };
  const server = paidServer(["lose-response"], fee);
  await expect(attempt(server, quoteOf(fee)).run()).rejects.toThrow();
  fee.current = "6000";
  expect(await attempt(server, quoteOf(fee)).run()).toMatchObject({ recovered: true });
  expect(server.charges).toEqual(["5000"]);
});

it("discards the identity only on an authoritative not-posted refusal, such as a changed quote", async () => {
  const fee = { current: "5000" };
  const server = paidServer([], fee);
  const stale = attempt(server, vi.fn(async () => ({ name: "k", expectedFeeSats: "4000" })));
  await expect(stale.run()).rejects.toThrow("fee changed");
  expect(await stillPending()).toBe(false);
  expect(server.charges).toHaveLength(0);
  expect(await attempt(server, quoteOf(fee)).run()).toMatchObject({ recovered: false, data: { key: "nx_live_x" } });
  expect(server.charges).toEqual(["5000"]);
});

it("keeps the identity after a 5xx unknown outcome and completes once on retry", async () => {
  const server = paidServer(["server-error"]);
  await expect(attempt(server).run()).rejects.toThrow(/not confirmed/);
  expect(await attempt(server).run()).toMatchObject({ recovered: false });
  expect(server.charges).toHaveLength(1); expect(new Set(server.ids()).size).toBe(1);
});

it("starts a new identity only for an explicitly new action after a definitive outcome", async () => {
  const server = paidServer();
  await attempt(server).run(); await attempt(server).run();
  expect(server.charges).toHaveLength(2);
  const [a, b] = server.ids(); expect(a).not.toBe(b);
});

it("scopes pending identities to the owner and keeps action fields out of storage keys", async () => {
  const server = paidServer(["lose-response"]);
  await expect(attempt(server).run()).rejects.toThrow();
  expect(await hasPendingPaidAction("api_key", "user-2", "k")).toBe(false);
  expect([...pending.keys()].join("")).not.toMatch(/user-1|5000/);
});

it("does not send or store anything when the user declines the fee", async () => {
  const server = paidServer();
  const declined = attempt(server, vi.fn(async () => { throw new Error("Cancelled. Nothing was charged."); }));
  await expect(declined.run()).rejects.toThrow("Cancelled");
  expect(server.calls()).toBe(0); expect(pending.size).toBe(0);
});

it("builds a shareable read link that round-trips the document ID without charging", () => {
  const id = "doc a/b?c&d";
  const link = buildReadLink(id, "https://example.test");
  expect(link).toBe(`https://example.test${import.meta.env.BASE_URL}secure-docs?read=doc%20a%2Fb%3Fc%26d`);
  expect(readIdFromSearch(new URL(link).search.slice(1))).toBe(id);
});

it("ignores missing, blank or oversized read parameters", () => {
  expect(readIdFromSearch("")).toBe("");
  expect(readIdFromSearch("read=%20%20")).toBe("");
  expect(readIdFromSearch(`read=${"x".repeat(201)}`)).toBe("");
  expect(readIdFromSearch("other=1&read=%20abc%20")).toBe("abc");
});
