import { createElement } from "react";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Synthetic stand-ins for the generated hooks, bound to the app's react-query instance.
vi.mock("@workspace/api-client-react", async () => {
  const rq = await import("@tanstack/react-query");
  const call = async (url: string, init: RequestInit) => {
    const res = await fetch(url, init);
    const data = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error("HTTP " + res.status), { status: res.status, data });
    return data;
  };
  const mut = (url: string) => (o?: { request?: RequestInit }) => rq.useMutation({
    mutationFn: ({ data }: { data: unknown }) => call(url, { ...o?.request, method: "POST", headers: { "Content-Type": "application/json", ...(o?.request?.headers as Record<string, string>) }, body: JSON.stringify(data) }),
  });
  const qry = (url: string) => (o: { query: Record<string, unknown>; request?: RequestInit }) =>
    rq.useQuery({ ...o.query, queryKey: o.query.queryKey as unknown[], queryFn: () => call(url, { ...o.request, method: "GET" }) });
  return {
    getGetInternalFinanceStateQueryKey: () => ["/api/internal-finance/state"],
    getGetPublicInternalFinanceQueryKey: (p?: unknown) => ["/api/internal-finance/public", ...(p ? [p] : [])],
    useGetInternalFinanceState: qry("/api/internal-finance/state"),
    useGetPublicInternalFinance: (_p: unknown, o: Parameters<ReturnType<typeof qry>>[0]) => qry("/api/internal-finance/public")(o),
    useQuoteInternalFinance: mut("/api/internal-finance/quote"),
    usePostInternalFinance: mut("/api/internal-finance/post"),
    useReviewInternalFinance: mut("/api/internal-finance/review"),
  };
});

const auth = vi.hoisted(() => ({ id: "owner-a" }));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: auth.id }, isAuthenticated: true, isLoading: false }),
}));
import { InternalFinancePanel, parseExact, fmt8 } from "./internal-finance-panel";
import { financeCanonical } from "@shared/internal-finance";
import { createHash } from "node:crypto";

const state = {
  version: 1, notice: "Synthetic notice", walletAddress: "NXT-AAAA-1111", nxtUnits8: "250000000", internalSats: "5000",
  isFounder: false, stakes: [], positions: [],
};
const quote = {
  quoteId: "10000000-0000-4000-8000-000000000001", expiresAt: "2030-01-01T00:00:00.000Z",
  intent: { operation: "transfer", asset: "NXT", recipient: "NXT-BBBB-2222", amountUnits: "150000000" },
  effects: [{ address: "NXT-AAAA-1111", asset: "NXT", deltaUnits: "-150000000" }, { address: "NXT-BBBB-2222", asset: "NXT", deltaUnits: "150000000" }],
  notice: "Quote notice",
};
const json = (v: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } }));
const clients: QueryClient[] = [];
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  clients.push(client);
  return render(createElement(QueryClientProvider, { client }, createElement(InternalFinancePanel)));
}
beforeEach(() => { localStorage.clear(); auth.id = "owner-a"; });
afterEach(() => { cleanup(); clients.splice(0).forEach(c => c.clear()); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("submits an explicit reward-waiver review without a funding wallet and resets consent on source changes", async () => {
  let reviewBody: Record<string, unknown> | undefined;
  const founderState = { ...state, isFounder: true, stakes: [{ id: 1, address: state.walletAddress,
    amountSats: "800", nxtYield: "200000000", status: "active", maturesAt: "2000-01-08T00:00:00.000Z",
    matured: true, snapshotHash: "a".repeat(64), reviewed: true, linkedWnusd: "0", reason: null }] };
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith("/review")) { reviewBody = JSON.parse(String(init?.body)); return json({ reviewId: "synthetic-review", notice: "No balances changed." }); }
    return json(founderState);
  }));
  mount();
  fireEvent.click(await screen.findByRole("tab", { name: "Founder review" }));
  fireEvent.click(screen.getByTestId("radio-review-1"));
  fireEvent.change(screen.getByTestId("input-review-evidence"), { target: { value: "Reviewed exact original internal staking terms." } });
  fireEvent.change(screen.getByTestId("select-review-reward-source"), { target: { value: "waived" } });
  expect(screen.queryByTestId("input-review-funding")).toBeNull();
  expect(screen.getByTestId("review-reward-waiver").textContent).toContain("never created");
  expect(screen.queryByRole("option", { name: /issuance/i })).toBeNull();
  fireEvent.click(screen.getByTestId("checkbox-review-issuance"));
  fireEvent.click(screen.getByTestId("checkbox-review-public"));
  expect((screen.getByTestId("button-submit-review") as HTMLButtonElement).disabled).toBe(false);
  fireEvent.change(screen.getByTestId("select-review-reward-source"), { target: { value: "funded_wallet" } });
  expect((screen.getByTestId("checkbox-review-issuance") as HTMLInputElement).checked).toBe(false);
  expect((screen.getByTestId("button-submit-review") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByTestId("select-review-reward-source"), { target: { value: "waived" } });
  fireEvent.click(screen.getByTestId("checkbox-review-issuance"));
  fireEvent.click(screen.getByTestId("checkbox-review-public"));
  fireEvent.click(screen.getByTestId("button-submit-review"));
  await waitFor(() => expect(reviewBody?.rewardSource).toBe("waived"));
  expect(reviewBody).not.toHaveProperty("rewardFundingAddress");
  expect(reviewBody?.confirmInternalIssuance).toBe(true);
});

it("parses and formats exact units without floats", () => {
  expect(parseExact("1.5", true)).toBe("150000000");
  expect(parseExact("0", true)).toBeNull();
  expect(parseExact("1.2", false)).toBeNull();
  expect(fmt8("-123456789012")).toBe("−1,234.56789012");
});

async function quoteTransfer(fetcher: { mock: { calls: unknown[][] } }) {
  mount();
  await screen.findByTestId("text-balance-nxt");
  const first = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  expect((first[1].headers as Record<string, string>)["X-Monetary-Owner"]).toBe("owner-a");
  fireEvent.change(screen.getByTestId("input-transfer-recipient"), { target: { value: "NXT-BBBB-2222" } });
  fireEvent.change(screen.getByTestId("input-transfer-amount"), { target: { value: "1.5" } });
  fireEvent.click(screen.getByTestId("checkbox-transfer-public"));
  fireEvent.click(screen.getByTestId("button-request-quote"));
  await screen.findByTestId("finance-quote");
  const body = JSON.parse(String((fetcher.mock.calls.find(c => String(c[0]).endsWith("/quote"))![1] as RequestInit).body));
  expect(body).toEqual({ intent: quote.intent, confirmPublic: true });
  expect(screen.getByTestId("button-authorise-post")).toBeDisabled();
  fireEvent.click(screen.getByTestId("checkbox-confirm-post"));
}

it("does not send a post when recovery storage is unavailable", async () => {
  const fetcher = vi.fn((url: string, _init?: RequestInit) => String(url).endsWith("/state") ? json(state) : json(quote));
  vi.stubGlobal("fetch", fetcher);
  await quoteTransfer(fetcher);
  const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
  fireEvent.click(screen.getByTestId("button-authorise-post"));
  await screen.findByText(/Nothing was sent/);
  expect(fetcher.mock.calls.some(c => String(c[0]).endsWith("/post"))).toBe(false);
  spy.mockRestore();
});

it("keeps an unknown outcome pending and recovers with the same request id", async () => {
  let posts = 0;
  const fetcher = vi.fn((url: string, _init?: RequestInit) => {
    if (String(url).endsWith("/state")) return json(state);
    if (String(url).endsWith("/quote")) return json(quote);
    posts += 1;
    return json({ error: "upstream" }, 503);
  });
  vi.stubGlobal("fetch", fetcher);
  await quoteTransfer(fetcher);
  fireEvent.click(screen.getByTestId("button-authorise-post"));
  await screen.findByTestId("alert-pending-request");
  await waitFor(() => expect(screen.getByText(/outcome is unknown/)).toBeTruthy());
  expect(screen.queryByTestId("finance-receipt")).toBeNull();
  const saved = JSON.parse(localStorage.getItem("internal-finance:pending:owner-a")!);
  fireEvent.click(screen.getByTestId("button-recover-request"));
  await waitFor(() => expect(posts).toBe(2));
  const bodies = fetcher.mock.calls.filter(c => String(c[0]).endsWith("/post")).map(c => JSON.parse(String((c[1] as RequestInit).body)));
  expect(bodies[0]).toEqual(saved.body);
  expect(bodies[1].requestId).toBe(bodies[0].requestId);
});

const sha = (v: unknown) => createHash("sha256").update(financeCanonical(v)).digest("hex");
const RECEIPT = "20000000-0000-4000-8000-000000000002";
function posted(body: { requestId: string; quoteId: string }, over: { digest?: string; requestId?: string } = {}) {
  const record = { version: 1, domain: "NEXUS_INTERNAL_FINANCE/1", receiptId: RECEIPT, operation: "transfer", recordedAt: "2030-01-01T00:00:00.000Z",
    from: "NXT-AAAA-1111", to: "NXT-BBBB-2222", amountUnits: "150000000", asset: "NXT", feeUnits: "0", effects: quote.effects,
    authorisation: { kind: "authenticated_wallet_owner", requestDigest: over.digest ?? sha({ requestId: body.requestId, quoteId: body.quoteId, intent: quote.intent }) },
    terms: { internalSatsPerNxt: "1000", externalSettlement: false } };
  const nonce = "a".repeat(64);
  const block = { version: 1, blockNumber: 41, receiptId: RECEIPT, commitment: sha({ nonce, receipt: record }), previousHash: "0".repeat(64) };
  return { outcome: "posted", requestId: over.requestId ?? body.requestId, quoteId: body.quoteId, receiptId: RECEIPT, blockNumber: 41,
    evidence: { version: 1, kind: "internal_finance", record, nonce, block: { ...block, hash: sha(block) } }, notice: "Recorded notice" };
}
const postBody = (c: unknown[]) => JSON.parse(String((c[1] as RequestInit).body));

it("posts once, shows the receipt, clears the pending request and invalidates finance and wallet lists", async () => {
  const fetcher = vi.fn((url: string, _init?: RequestInit) => String(url).endsWith("/state") ? json(state)
    : String(url).endsWith("/quote") ? json(quote)
    : json(posted(postBody([url, _init]))));
  vi.stubGlobal("fetch", fetcher);
  await quoteTransfer(fetcher);
  const spy = vi.spyOn(clients[0], "invalidateQueries");
  fireEvent.click(screen.getByTestId("button-authorise-post"));
  const receipt = await screen.findByTestId("finance-receipt");
  expect(receipt.textContent).toContain("block #41");
  expect(receipt.textContent).toContain("Recorded notice");
  expect(localStorage.getItem("internal-finance:pending:owner-a")).toBeNull();
  const keys = spy.mock.calls.map(c => JSON.stringify((c[0] as { queryKey: unknown }).queryKey));
  for (const k of ['["/api/internal-finance/state","owner-a"]', '["/api/internal-finance/public"]', '["/api/lightning/stakes"]', '["/api/lightning/wallet"]'])
    expect(keys).toContain(k);
  expect(fetcher.mock.calls.filter(c => String(c[0]).endsWith("/post"))).toHaveLength(1);
});

it("never discards a prior unknown request when recovery receives a 4xx", async () => {
  const saved = { ownerId: "owner-a", summary: "Transfer", intent: quote.intent, body: { quoteId: quote.quoteId, requestId: "30000000-0000-4000-8000-000000000003", confirmPublic: true } };
  localStorage.setItem("internal-finance:pending:owner-a", JSON.stringify(saved));
  const fetcher = vi.fn((url: string, _init?: RequestInit) => String(url).endsWith("/state") ? json(state) : json({ error: "Quote expired" }, 410));
  vi.stubGlobal("fetch", fetcher);
  mount();
  fireEvent.click(await screen.findByTestId("button-recover-request"));
  await screen.findByText(/still unresolved/);
  expect(JSON.parse(localStorage.getItem("internal-finance:pending:owner-a")!)).toEqual(saved);
  expect(screen.getByTestId("alert-pending-request")).toBeTruthy();
  expect(screen.queryByTestId("finance-receipt")).toBeNull();
});

it("blocks new operations when the saved request is malformed", async () => {
  localStorage.setItem("internal-finance:pending:owner-a", "{\"ownerId\":\"owner-a\",\"body\":{}}");
  vi.stubGlobal("fetch", vi.fn(() => json(state)));
  mount();
  await screen.findByTestId("alert-storage-blocked");
  expect(await screen.findByTestId("button-request-quote")).toBeDisabled();
});

it("drops a late founder review response after the account switches", async () => {
  const founder = { ...state, isFounder: true, stakes: [{ id: 7, address: "NXT-CCCC-3333", amountSats: "1000", nxtYield: "100000", status: "active",
    maturesAt: "2030-01-01T00:00:00.000Z", matured: false, snapshotHash: "b".repeat(64), reviewed: false, linkedWnusd: "0", reason: null }] };
  let release: (v: Response) => void = () => {};
  const fetcher = vi.fn((url: string, init?: RequestInit) => {
    if (String(url).endsWith("/review")) return new Promise<Response>(r => { release = r; });
    const owner = (init?.headers as Record<string, string>)["X-Monetary-Owner"];
    return json(owner === "owner-a" ? founder : { ...state, walletAddress: "NXT-BBBB-2222" });
  });
  vi.stubGlobal("fetch", fetcher);
  const view = mount();
  fireEvent.click(await screen.findByTestId("tab-finance-review"));
  fireEvent.click(screen.getByTestId("radio-review-7"));
  fireEvent.change(screen.getByTestId("input-review-evidence"), { target: { value: "Ledger export 2024-03 row 7 reconciled" } });
  fireEvent.change(screen.getByTestId("input-review-funding"), { target: { value: "NXT-FUND-0001" } });
  fireEvent.click(screen.getByTestId("checkbox-review-issuance"));
  fireEvent.click(screen.getByTestId("checkbox-review-public"));
  fireEvent.click(screen.getByTestId("button-submit-review"));
  await waitFor(() => expect(fetcher.mock.calls.some(c => String(c[0]).endsWith("/review"))).toBe(true));
  auth.id = "owner-b";
  view.rerender(createElement(QueryClientProvider, { client: clients[0] }, createElement(InternalFinancePanel)));
  await waitFor(() => expect(screen.getByTestId("text-wallet-address").textContent).toBe("NXT-BBBB-2222"));
  release(new Response(JSON.stringify({ reviewId: "r-1", notice: "Recorded" }), { status: 200, headers: { "Content-Type": "application/json" } }));
  await new Promise(r => setTimeout(r, 30));
  expect(screen.queryByText(/Review r-1 recorded/)).toBeNull();
  expect(screen.queryByTestId("tab-finance-review")).toBeNull();
  expect(screen.queryByText("NXT-CCCC-3333")).toBeNull();
});

it("keeps the saved request on a first-attempt raw HTTP 400", async () => {
  const fetcher = vi.fn((url: string, _init?: RequestInit) => String(url).endsWith("/state") ? json(state)
    : String(url).endsWith("/quote") ? json(quote) : json({ error: "Bad request" }, 400));
  vi.stubGlobal("fetch", fetcher);
  await quoteTransfer(fetcher);
  fireEvent.click(screen.getByTestId("button-authorise-post"));
  await screen.findByText(/remains saved for recovery/);
  expect(localStorage.getItem("internal-finance:pending:owner-a")).not.toBeNull();
  expect(screen.getByTestId("button-recover-request")).toBeTruthy();
});

it("resolves only on an exactly matching not_posted, after which no delayed retry is possible", async () => {
  let n = 0;
  const fetcher = vi.fn((url: string, init?: RequestInit) => {
    if (String(url).endsWith("/state")) return json(state);
    if (String(url).endsWith("/quote")) return json(quote);
    n += 1; const b = postBody([url, init]);
    if (n === 1) return json({ error: "upstream" }, 503);
    if (n === 2) return json({ outcome: "not_posted", requestId: "40000000-0000-4000-8000-000000000004", quoteId: b.quoteId, reason: "Other" });
    return json({ outcome: "not_posted", requestId: b.requestId, quoteId: b.quoteId, reason: "Quote expired" });
  });
  vi.stubGlobal("fetch", fetcher);
  await quoteTransfer(fetcher);
  fireEvent.click(screen.getByTestId("button-authorise-post"));
  await screen.findByText(/outcome is unknown/);
  fireEvent.click(screen.getByTestId("button-recover-request"));
  await screen.findByText(/receipt that matches this exact request/, undefined, { timeout: 4000 });
  expect(localStorage.getItem("internal-finance:pending:owner-a")).not.toBeNull();
  fireEvent.click(screen.getByTestId("button-recover-request"));
  await screen.findByText("Not posted: Quote expired");
  expect(localStorage.getItem("internal-finance:pending:owner-a")).toBeNull();
  expect(screen.queryByTestId("button-recover-request")).toBeNull();
  expect(screen.queryByTestId("button-authorise-post")).toBeNull();
  expect(screen.queryByTestId("finance-receipt")).toBeNull();
  await new Promise(r => setTimeout(r, 20));
  expect(n).toBe(3);
});

it("retains the saved request for wrong or malformed success responses", async () => {
  for (const bad of [
    (b: { requestId: string; quoteId: string }) => posted(b, { requestId: "50000000-0000-4000-8000-000000000005" }),
    (b: { requestId: string; quoteId: string }) => posted(b, { digest: "c".repeat(64) }),
    (b: { requestId: string; quoteId: string }) => ({ ...posted(b), blockNumber: 42 }),
    () => ({ outcome: "posted", receiptId: RECEIPT }),
  ]) {
    localStorage.clear();
    const fetcher = vi.fn((url: string, init?: RequestInit) => String(url).endsWith("/state") ? json(state)
      : String(url).endsWith("/quote") ? json(quote) : json(bad(postBody([url, init]))));
    vi.stubGlobal("fetch", fetcher);
    await quoteTransfer(fetcher);
    fireEvent.click(screen.getByTestId("button-authorise-post"));
    await screen.findByText(/receipt that matches this exact request/, undefined, { timeout: 4000 });
    expect(localStorage.getItem("internal-finance:pending:owner-a")).not.toBeNull();
    expect(screen.queryByTestId("finance-receipt")).toBeNull();
    cleanup();
  }
});

it("ignores a valid receipt that finishes verifying after an owner switch and keeps the original pending", async () => {
  let release: (v: Response) => void = () => {};
  let body: { requestId: string; quoteId: string } = { requestId: "", quoteId: "" };
  const fetcher = vi.fn((url: string, init?: RequestInit) => {
    if (String(url).endsWith("/post")) { body = postBody([url, init]); return new Promise<Response>(r => { release = r; }); }
    const owner = (init?.headers as Record<string, string>)["X-Monetary-Owner"];
    return String(url).endsWith("/quote") ? json(quote) : json(owner === "owner-a" ? state : { ...state, walletAddress: "NXT-BBBB-2222" });
  });
  vi.stubGlobal("fetch", fetcher);
  await quoteTransfer(fetcher);
  fireEvent.click(screen.getByTestId("button-authorise-post"));
  await waitFor(() => expect(body.requestId).not.toBe(""));
  release(new Response(JSON.stringify(posted(body)), { status: 200, headers: { "Content-Type": "application/json" } }));
  auth.id = "owner-b";
  cleanup();
  render(createElement(QueryClientProvider, { client: clients[0] }, createElement(InternalFinancePanel)));
  await new Promise(r => setTimeout(r, 50));
  expect(screen.queryByTestId("finance-receipt")).toBeNull();
  expect(JSON.parse(localStorage.getItem("internal-finance:pending:owner-a")!).body.requestId).toBe(body.requestId);
});
