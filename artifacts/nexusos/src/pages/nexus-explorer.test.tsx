import { act, createElement, type AnchorHTMLAttributes } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import NexusExplorerPage from "./nexus-explorer";
import { formatIntegerUnits } from "@/lib/explorer-read";

const harness = vi.hoisted(() => ({
  auth: { user: { id: "owner-a" }, isAuthenticated: true, isLoading: false },
  location: "/nexus-explorer",
  search: "view=blocks",
  setLocation: vi.fn(),
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => harness.auth }));
vi.mock("wouter", () => ({
  useLocation: () => [harness.location, harness.setLocation],
  useSearch: () => harness.search,
  Link: ({ children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) =>
    createElement("a", props, children),
}));

const publicBlock = {
  id: "block-row-47", blockNumber: 47, recordedAt: "2025-03-01T12:00:00.000Z",
  kind: "monetary" as const, version:1 as const, hash: "a".repeat(64), previousHash: "b".repeat(64),
  receiptId: "00000000-0000-4000-8000-000000000047", commitment: "c".repeat(64), transactionCount: 1,
  integrity: "public_linkage_checked" as const,
};
const publicPage = { items: [publicBlock], total: 1, limit: 25, offset: 0, observedAt: "2025-03-01T12:00:00.000Z" };
const overview = {
  blockCount: 47, highestBlockNumber: 47, numberingGaps: 1,
  monetaryBlockCount: 2, publicExecutionCount: 4, observedAt: "2025-03-01T12:00:00.000Z",
};

function response(data: unknown, ok = true) {
  return Promise.resolve({ ok, status: ok ? 200 : 503, json: async () => data });
}
function setup(fetchMock: ReturnType<typeof vi.fn>) {
  const host = document.createElement("div");
  document.body.append(host);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(host);
  const render = async () => act(async () => root.render(
    createElement(QueryClientProvider, { client: queryClient }, createElement(NexusExplorerPage)),
  ));
  const cleanup = async () => {
    await act(async () => root.unmount());
    queryClient.clear();
    host.remove();
    vi.unstubAllGlobals();
  };
  return { host, render, cleanup, queryClient };
}
async function waitForText(host: HTMLElement, text: string) {
  await waitFor(() => expect(host.textContent).toContain(text));
}
function baseFetch(url: string) {
  if (url === "/api/explorer/overview") return response(overview);
  if (url.startsWith("/api/explorer/blocks?")) return response(publicPage);
  if (url === "/api/explorer/owned-builds") return response({ receipts: [], observedAt: overview.observedAt });
  return response({ items: [], total: 0, limit: 25, offset: 0, observedAt: "2025-03-01T12:00:00.000Z" });
}

afterEach(() => {
  harness.auth = { user: { id: "owner-a" }, isAuthenticated: true, isLoading: false };
  harness.location = "/nexus-explorer";
  harness.search = "view=blocks";
  window.history.replaceState(null, "", "/");
  harness.setLocation.mockClear();
});

it("formats exact SATS and NXT integer strings without floating-point conversion", () => {
  expect(formatIntegerUnits("900719925474099312345678901", 8)).toBe("9,007,199,254,740,993,123.45678901");
  expect(formatIntegerUnits("900719925474099312345", 0)).toBe("900,719,925,474,099,312,345");
  expect(formatIntegerUnits("1", 8)).toBe("0.00000001");
});

it("distinguishes all 27 stored blocks from latest block #26 and the paginated list", async () => {
  const ui = setup(vi.fn().mockImplementation((url: string) => {
    if (url === "/api/explorer/overview") return response({
      ...overview, blockCount: 27, highestBlockNumber: 26, numberingGaps: 0,
    });
    return baseFetch(url);
  }));
  try {
    await ui.render();
    await waitForText(ui.host, "Stored blocks");
    await waitForText(ui.host, "#26");
    expect(ui.host.querySelector('[data-testid="explorer-block-count"]')?.textContent).toContain("27");
    expect(ui.host.querySelector('[data-testid="explorer-block-count"]')?.textContent).toContain("includes genesis #0");
    expect(ui.host.textContent).toContain("identifier, not the total");
    expect(ui.host.textContent).toContain("a page is not the whole chain");
    expect(ui.host.textContent).toContain("Count observed:");
  } finally { await ui.cleanup(); }
});

it("renders public blocks with cautious integrity language and an empty view distinctly", async () => {
  const ui = setup(vi.fn().mockImplementation(baseFetch));
  try {
    await ui.render();
    await waitForText(ui.host, "Public linkage checked");
    expect(ui.host.textContent).toContain("not private source evidence");
    expect(ui.host.textContent).toContain("NexusOS · Public record");
  } finally { await ui.cleanup(); }

  harness.search = "view=receipts";
  const empty = setup(vi.fn().mockImplementation((url: string) => url.startsWith("/api/explorer/overview")
    ? response(overview) : response({ items: [], total: 0, limit: 25, offset: 0, observedAt: "2025-03-01T12:00:00.000Z" })));
  try {
    await empty.render();
    await waitForText(empty.host, "No public commitment rows");
  } finally { await empty.cleanup(); }
});

it("shows errors as unavailable and never presents stale public records after a failed read", async () => {
  const failingFetch = vi.fn().mockImplementation((url: string) => url === "/api/explorer/overview"
    ? response(overview) : response({}, false));
  const ui = setup(failingFetch);
  try {
    await ui.render();
    await waitForText(ui.host, "Blocks could not be loaded");
    expect(ui.host.textContent).not.toContain("Public linkage checked");
  } finally { await ui.cleanup(); }
});

it("honors stable query deep links and uses the exact public detail endpoints", async () => {
  harness.search = "view=blocks&type=block&id=47&q=47";
  const fetchMock = vi.fn().mockImplementation((url: string) => {
    if (url === "/api/explorer/overview") return response(overview);
    if (url.startsWith("/api/explorer/blocks?")) return response(publicPage);
    if (url === "/api/explorer/blocks/47") return response({ block: publicBlock });
    if (url === "/api/explorer/search?q=47") return response({ results: [{ type: "block", id: "47", label: "Block 47" }], observedAt: "2025-03-01T12:00:00.000Z" });
    return response({ items: [], total: 0, limit: 25, offset: 0, observedAt: "2025-03-01T12:00:00.000Z" });
  });
  const ui = setup(fetchMock);
  try {
    await ui.render();
    await waitForText(ui.host, "Selected block");
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain("/api/explorer/blocks/47");
    expect(ui.host.innerHTML).toContain("view=blocks");
    expect(ui.host.textContent).toContain("Block 47");
  } finally { await ui.cleanup(); }
});

it("writes tab changes as query-string navigation on the route", async () => {
  const ui = setup(vi.fn().mockImplementation(baseFetch));
  try {
    await ui.render();
    const tab = [...ui.host.querySelectorAll("button")].find((button) => button.textContent?.includes("My receipts"));
    expect(tab).toBeTruthy();
    await act(async () => { tab!.click(); });
    expect(harness.setLocation).toHaveBeenCalledWith("/nexus-explorer?view=mine", { replace: false });
  } finally { await ui.cleanup(); }
});
it.each([
  [400,"Invalid explorer request"],
  [404,"Public record not found"],
  [401,"Sign-in is required"],
  [409,"Account context changed"],
] as const)("distinguishes HTTP %s from generic unavailable evidence", async (status,heading) => {
  harness.search=status===401||status===409?"view=mine":"view=blocks&type=block&id=47";
  const fetchMock=vi.fn().mockImplementation((url:string)=>
    url.startsWith("/api/explorer/owned")||url==="/api/explorer/blocks/47"
      ? Promise.resolve({ok:false,status,json:async()=>({error:"Not exposed"})}) : baseFetch(url));
  const ui=setup(fetchMock);
  try{await ui.render();await waitForText(ui.host,heading);expect(ui.host.textContent).not.toContain("Not exposed");}
  finally{await ui.cleanup();}
});
it("hides cached private success while an old tab's owner check is pending, then rejects the changed session", async()=>{
  harness.search="view=mine";
  const owned={receipts:[{receiptId:publicBlock.receiptId,sourceReceiptId:publicBlock.receiptId,
    operation:"spectral_bundle_collateral",asset:"NXT",amountUnits:"100000001",feeUnits:"0",decimals:8,
    settlement:"internal_posted",inclusion:"verified",createdAt:"2026-11-18T00:00:00Z",
    blockNumber:47,commitment:publicBlock.commitment}],payments:[],observedAt:"2026-11-18T00:00:00Z",historyLimit:50};
  let reads=0,finish:((value:unknown)=>void)|undefined;
  const ui=setup(vi.fn().mockImplementation((url:string)=>{
    if(url === "/api/explorer/owned")return ++reads===1?response(owned):new Promise(resolve=>{finish=resolve;});
    return baseFetch(url);
  }));
  try{
    await ui.render();await waitForText(ui.host,"1.00000001 NXT");
    await act(async()=>{window.dispatchEvent(new Event("focus"));});
    await waitFor(()=>expect(finish).toBeTypeOf("function"));
    await waitForText(ui.host,"Checking the current owner and source evidence");
    expect(ui.host.textContent).not.toContain("1.00000001 NXT");
    expect(ui.host.textContent).not.toContain("Inclusion verified");
    await act(async()=>{finish!({ok:false,status:409,json:async()=>({})});});
    await waitForText(ui.host,"Account context changed");
    expect(ui.host.textContent).not.toContain("1.00000001 NXT");
  }finally{await ui.cleanup();}
});

it("hides build digests while checking the active signed-in account again", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const programDigest = "f".repeat(64);
  harness.search = "view=mine";
  window.history.replaceState(null, "", `/#build=${id}`);
  let reads = 0, finish: ((value:unknown) => void) | undefined;
  const fetchMock = vi.fn().mockImplementation((url:string, init:RequestInit) => {
    if (url !== `/api/explorer/owned-builds?id=${id}`) return baseFetch(url);
    expect(new Headers(init.headers).get("X-WLS-Build-Owner")).toBe("owner-a");
    if (++reads === 1) return response({ observedAt:overview.observedAt, receipts:[{
      id, profile:"WLS-PY/1", cycles:6, programDigest, resultDigest:"d".repeat(64),
      recordedAt:overview.observedAt, inclusion:"private", publicBlockId:null,
    }] });
    return new Promise(resolve => { finish = resolve; });
  });
  const ui = setup(fetchMock);
  try {
    await ui.render();
    await waitForText(ui.host, programDigest);
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain("/api/explorer/owned");
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitForText(ui.host, "Checking fresh build receipt evidence");
    expect(ui.host.textContent).not.toContain(programDigest);
    await act(async () => { finish!({ ok:false,status:409,json:async () => ({ error:"Changed" }) }); });
    await waitForText(ui.host, "Account changed. Refresh your sign-in.");
    expect(ui.host.textContent).not.toContain(programDigest);
  } finally { await ui.cleanup(); }
});

it("offers the saved private proof workflow on the exact build receipt without returning to the compiler", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const blockId = "00000000-0000-4000-8000-000000000002";
  harness.search = "view=mine";
  window.history.replaceState(null, "", `/#build=${id}`);
  const fetchMock = vi.fn().mockImplementation((url: string) => {
    if (url === `/api/explorer/owned-builds?id=${id}`) return response({
      observedAt: overview.observedAt, receipts: [{
        id, profile: "WLS-PY/1", cycles: 8, programDigest: "a".repeat(64), resultDigest: "d".repeat(64),
        recordedAt: overview.observedAt, inclusion: "included", publicBlockId: blockId, blockLinkAvailable: true,
      }],
    });
    if (url === `/api/explorer/blocks/${blockId}`) return response({
      block: { ...publicBlock, id: blockId, kind: "wls_build", version: 2, proofCommitment: "f".repeat(64) },
    });
    return baseFetch(url);
  });
  const ui = setup(fetchMock);
  try {
    await ui.render();
    await waitForText(ui.host, "Verify your private build proof");
    await waitFor(() => expect(ui.host.querySelector('[data-testid="open-build-wls-verifier"]')).not.toBeNull());
    const link = ui.host.querySelector<HTMLAnchorElement>('[data-testid="open-build-wls-verifier"]')!;
    expect(link.target).toBe("_blank");
    expect(link.getAttribute("href")).toContain(`#explorer=build.47.${publicBlock.hash}.`);
    expect(link.getAttribute("href")).not.toContain(id);
    expect(ui.host.textContent).toContain("Download WLS block link");
    expect(ui.host.textContent).toContain("cannot recreate a missing proof");
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("portable-proof"))).toBe(false);
  } finally { await ui.cleanup(); }
});

it("does not request owned history while signed out", async () => {
  harness.search = "view=mine";
  harness.auth = { user: { id: "owner-a" }, isAuthenticated: false, isLoading: false };
  const fetchMock = vi.fn().mockImplementation(baseFetch);
  const ui = setup(fetchMock);
  try {
    await ui.render();
    await waitForText(ui.host, "Sign in to view My receipts");
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/explorer/owned"))).toBe(false);
  } finally { await ui.cleanup(); }
});

it("fails closed for malformed owned response shape, unknown payment state, or invalid integer units", async () => {
  harness.search = "view=mine";
  const fetchMock = vi.fn().mockImplementation((url: string) => {
    if (url === "/api/explorer/overview") return response(overview);
    if (url.startsWith("/api/explorer/owned")) return response({
      receipts: [],
      payments: [{
        intentId: "intent-older", transactionId: 10, receiptId: "receipt-10",
        amountSats: "12.5", feeReserveSats: "2", feeSats: null,
        state: "queued", inclusion: "verified", createdAt: "2025-03-01T12:00:00.000Z",
        paymentHash: "hash-payment",
      }],
      observedAt: "2025-03-01T12:00:00.000Z", historyLimit: 50,
    });
    return response({ items: [], total: 0, limit: 25, offset: 0, observedAt: "2025-03-01T12:00:00.000Z" });
  });
  const ui = setup(fetchMock);
  try {
    await ui.render();
    await waitForText(ui.host, "Owned receipt evidence is unavailable");
    expect(ui.host.textContent).not.toContain("12.5 SATS");
    expect(ui.host.textContent).not.toContain("Provider reports settled");
  } finally { await ui.cleanup(); }
});

it("rejects malformed public page and detail status fields instead of rendering them as evidence", async () => {
  harness.search = "view=blocks&type=block&id=47";
  const malformed = { ...publicBlock, integrity: "verified" };
  const fetchMock = vi.fn().mockImplementation((url: string) => {
    if (url === "/api/explorer/overview") return response(overview);
    if (url === "/api/explorer/blocks/47") return response({ block: malformed });
    if (url.startsWith("/api/explorer/blocks?")) return response({
      ...publicPage, items: [malformed],
    });
    return response({ items: [], total: 0, limit: 25, offset: 0, observedAt: "2025-03-01T12:00:00.000Z" });
  });
  const ui = setup(fetchMock);
  try {
    await ui.render();
    await waitForText(ui.host, "Blocks could not be loaded");
    expect(ui.host.textContent).not.toContain("verified</span>");
    await waitForText(ui.host, "Record detail is unavailable");
  } finally { await ui.cleanup(); }
});

it("isolates owner-keyed data and ignores an older owner's late response", async () => {
  harness.search = "view=mine";
  let finishOld!: (result: unknown) => void;
  const ownedA = {
    receipts: [{
      receiptId: "private-owner-a", operation: "nxt_bundle", asset: "NXT", amountUnits: "100000001",
      feeUnits: "1", decimals: 8, sourceReceiptId: "source-a", createdAt: "2025-03-01T12:00:00.000Z",
      settlement: "internal_posted", inclusion: "verified", blockNumber: 47, commitment: "private-commit-a",
    }],
    payments: [], observedAt: "2025-03-01T12:00:00.000Z", historyLimit: 50,
  };
  const fetchMock = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
    if (url === "/api/explorer/overview") return response(overview);
    if (url.startsWith("/api/explorer/owned")) {
      const owner = (options?.headers as Record<string, string>)?.["X-Monetary-Owner"];
      if (owner === "owner-a") return new Promise((resolve) => { finishOld = resolve; });
      return response({ receipts: [], payments: [], observedAt: "2025-03-01T12:00:00.000Z", historyLimit: 50 });
    }
    return response({ items: [], total: 0, limit: 25, offset: 0, observedAt: "now" });
  });
  const ui = setup(fetchMock);
  try {
    await ui.render();
    await waitFor(() => expect(finishOld).toBeTypeOf("function"));
    harness.auth = { user: { id: "owner-b" }, isAuthenticated: true, isLoading: false };
    await ui.render();
    await waitForText(ui.host, "No recent owned records returned");
    expect(fetchMock.mock.calls.some(([, options]) => (options?.headers as Record<string, string> | undefined)?.["X-Monetary-Owner"] === "owner-b")).toBe(true);
    await act(async () => { finishOld({ ok: true, status: 200, json: async () => ownedA }); });
    expect(ui.host.textContent).not.toContain("private-owner-a");
    expect(ui.host.textContent).not.toContain("1.00000001 NXT");
  } finally { await ui.cleanup(); }
});

it("shows the project-history note only on legacy block details, as context rather than verification", async () => {
  harness.search = "view=blocks&type=block&id=8";
  const legacy = { ...publicBlock, id: "block-row-8", blockNumber: 8, kind: "legacy" as const, version: null,
    hash: null, previousHash: null, receiptId: null, commitment: null, transactionCount: null, integrity: "legacy_unverified" as const };
  const ui = setup(vi.fn().mockImplementation((url: string) =>
    url === "/api/explorer/blocks/8" ? response({ block: legacy }) : baseFetch(url)));
  try {
    await ui.render();
    await waitFor(() => expect(ui.host.querySelector('[data-testid="note-legacy-provenance"]')).toBeTruthy());
    const note = ui.host.querySelector('[data-testid="note-legacy-provenance"]')!.textContent!;
    expect(note).toContain("18 June 2026");
    expect(note).toContain("does not verify any legacy block");
  } finally { await ui.cleanup(); }
  harness.search = "view=blocks&type=block&id=47";
  const ui2 = setup(vi.fn().mockImplementation((url: string) =>
    url === "/api/explorer/blocks/47" ? response({ block: publicBlock }) : baseFetch(url)));
  try {
    await ui2.render();
    await waitForText(ui2.host, "Selected block");
    await waitForText(ui2.host, "Public linkage checked");
    expect(ui2.host.querySelector('[data-testid="note-legacy-provenance"]')).toBeNull();
  } finally { await ui2.cleanup(); }
});
