import { act, createElement, type AnchorHTMLAttributes } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { MonetaryVerificationPanel, formatUnits } from "./monetary-verification-panel";

const authState = vi.hoisted(() => ({ user:{id:"synthetic-a"},isAuthenticated: true, isLoading: false }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => authState }));
vi.mock("wouter", () => ({
  useLocation: () => ["/wallet", vi.fn()],
  Link: ({ children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) =>
    createElement("a", props, children),
}));

const validReceipt = {
  receiptId: "receipt-123",
  operation: "spectral_bundle_collateral",
  asset: "NXT" as const,
  amountUnits: "123456789",
  feeUnits: "1",
  decimals: 8 as const,
  sourceReceiptId: "source-456",
  createdAt: "2025-01-02T03:04:05.000Z",
  settlement: "internal_posted" as const,
  inclusion: "verified" as const,
  blockNumber: 47,
  commitment: "commitment-long-id",
};

function setup(fetchMock: ReturnType<typeof vi.fn>) {
  const host = document.createElement("div");
  document.body.append(host);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(host);
  const render = async () => act(async () => root.render(
    createElement(QueryClientProvider, { client: queryClient }, createElement(MonetaryVerificationPanel)),
  ));
  const cleanup = async () => {
    await act(async () => root.unmount());
    queryClient.clear();
    host.remove();
    vi.unstubAllGlobals();
  };
  return { host, render, cleanup };
}

function response(data: unknown, ok = true) {
  return Promise.resolve({ ok, status: ok ? 200 : 503, json: async () => data });
}
async function waitForText(host:HTMLElement,text:string) {
  await vi.waitFor(async()=>{
    await act(async()=>{await new Promise(resolve=>setTimeout(resolve,0));});
    expect(host.textContent).toContain(text);
  });
}

afterEach(() => { authState.user={id:"synthetic-a"};authState.isAuthenticated = true; authState.isLoading = false; });

it("formats small and large integer-string unit values without numeric conversion", () => {
  expect(formatUnits("1")).toBe("0.00000001");
  expect(formatUnits("1000",0)).toBe("1,000");
  expect(formatUnits("100000000")).toBe("1.00000000");
  expect(formatUnits("900719925474099312345678901")).toBe("9,007,199,254,740,993,123.45678901");
});

it("does not request owned receipts while signed out and gives sign-in guidance", async () => {
  authState.isAuthenticated = false;
  const fetchMock = vi.fn().mockImplementation(() => response({ version: 1, enabledOperations: ["spectral_bundle_collateral"], notice: "Pause", trust: "Trust notice", externalSettlementEnabled: false }));
  const ui = setup(fetchMock);
  try {
    await ui.render();
    expect(await ui.host.textContent).toContain("Sign in to view receipts");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/monetary-verification/status");
  } finally { await ui.cleanup(); }
});

it("renders staking sats without decimal conversion and keeps exact NXT effects separate",async()=>{
  const record={...validReceipt,operation:"sats_unstake",asset:"SATS",decimals:0,
    amountUnits:"1000",feeUnits:"0",effects:[
      {asset:"SATS",account:"Owner available sats",deltaUnits:"1000",decimals:0},
      {asset:"NXT",account:"Treasury penalty credit",deltaUnits:"1",decimals:8},
      {asset:"NXT",account:"Reserved reward escrow",deltaUnits:"-5000000",decimals:8},
    ]};
  const fetchMock=vi.fn().mockImplementation((url:string)=>response(url.endsWith("/status")?
    {version:1,enabledOperations:["sats_unstake"],notice:"Reviewed staking",trust:"Internal integrity",externalSettlementEnabled:false}:
    {receipts:[record]}));
  const ui=setup(fetchMock);
  try{
    await ui.render();
    await waitForText(ui.host,"1,000 SATS");
    expect(ui.host.textContent).toContain("Treasury penalty credit: 0.00000001 NXT");
    expect(ui.host.textContent).toContain("Reserved reward escrow: −0.05000000 NXT");
    expect(ui.host.textContent).toContain("0 SATS");
  }finally{await ui.cleanup();}
});

it("shows exact amount, fee, and distinguishes verified inclusion from reconciliation", async () => {
  const records = [validReceipt, { ...validReceipt, receiptId: "receipt-needs-review", inclusion: "reconciliation_required" as const }];
  const fetchMock = vi.fn().mockImplementation((url: string) => response(url.endsWith("/status")
    ? { version: 1, enabledOperations: ["spectral_bundle_collateral"], notice: "Only NXT bundles", trust: "App-managed trust", externalSettlementEnabled: false }
    : { receipts: records }));
  const ui = setup(fetchMock);
  try {
    await ui.render();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(ui.host.textContent).toContain("1.23456789 NXT");
    expect(ui.host.textContent).toContain("0.00000001 NXT");
    expect(ui.host.textContent).toContain("Internal posted — not externally settled");
    expect(ui.host.textContent).toContain("Inclusion verified");
    expect(ui.host.textContent).toContain("Reconciliation required");
    expect(ui.host.textContent).not.toContain("settled — verified");
  } finally { await ui.cleanup(); }
});

it("shows the optional linked WNUSD issuance as an internal record with exact units and linked IDs", async () => {
  const receipt = {
    ...validReceipt,
    issuance: {
      asset: "WNUSD",
      amountUnits: "900719925474099312345678901",
      decimals: 8,
      receiptId: "wnusd-issuance-receipt-42",
      positionId: "position-linked-84",
    },
  };
  const fetchMock = vi.fn().mockImplementation((url: string) => response(url.endsWith("/status")
    ? { version: 1, enabledOperations: ["spectral_bundle_collateral"], notice: "Only NXT bundles", trust: "App-managed trust", externalSettlementEnabled: false }
    : { receipts: [receipt] }));
  const ui = setup(fetchMock);
  try {
    await ui.render();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(ui.host.textContent).toContain("Linked WNUSD issuance");
    expect(ui.host.textContent).toContain("9,007,199,254,740,993,123.45678901 WNUSD");
    expect(ui.host.textContent).toContain("wnusd-issuance-receipt-42");
    expect(ui.host.textContent).toContain("position-linked-84");
    expect(ui.host.textContent).toContain("Internal recorded issuance only");
    expect(ui.host.textContent).toContain("not proof of dollars, reserves");
  } finally { await ui.cleanup(); }
});

it("rejects a receipt with a malformed optional WNUSD issuance effect", async () => {
  const malformed = { ...validReceipt, issuance: { asset: "WNUSD", amountUnits: "12.3", decimals: 8, receiptId: "bad-effect", positionId: "position-1" } };
  const fetchMock = vi.fn().mockImplementation((url: string) => response(url.endsWith("/status")
    ? { version: 1, enabledOperations: [], notice: "Pause", trust: "App managed", externalSettlementEnabled: false }
    : { receipts: [malformed] }));
  const ui = setup(fetchMock);
  try {
    await ui.render();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(ui.host.textContent).toContain("Receipt evidence unavailable");
    expect(ui.host.textContent).not.toContain("Linked WNUSD issuance");
    expect(ui.host.textContent).not.toContain("Inclusion verified");
  } finally { await ui.cleanup(); }
});

it("reports backend failures as unavailable instead of empty success", async () => {
  const fetchMock = vi.fn().mockImplementation((url: string) => url.endsWith("/status")
    ? response({ version: 1, enabledOperations: [], notice: "Pause", trust: "App managed", externalSettlementEnabled: false })
    : response({}, false));
  const ui = setup(fetchMock);
  try {
    await ui.render();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(ui.host.textContent).toContain("Receipt evidence unavailable");
    expect(ui.host.textContent).not.toContain("No newly verified records");
  } finally { await ui.cleanup(); }
});

it("never shows the previous account's cached receipt while the next account loads",async()=>{
  let release!: (value:any)=>void;
  const fetchMock=vi.fn().mockImplementation((url:string)=>url.endsWith("/status")
    ? response({version:1,enabledOperations:[],notice:"Pause",trust:"App managed",externalSettlementEnabled:false})
    : authState.user.id==="synthetic-a" ? response({receipts:[validReceipt]})
    : new Promise(resolve=>{release=resolve;}));
  const ui=setup(fetchMock);
  try{
    await ui.render();
    await waitFor(()=>expect(ui.host.textContent).toContain(validReceipt.receiptId));
    const ownRead=fetchMock.mock.calls.find(([url])=>String(url).endsWith("/receipts"));
    expect(ownRead?.[1]?.headers).toEqual({"X-Monetary-Owner":"synthetic-a"});
    authState.user={id:"synthetic-b"};
    await ui.render();
    expect(ui.host.textContent).not.toContain(validReceipt.receiptId);
    expect(ui.host.textContent).not.toContain("Inclusion verified");
    await waitFor(()=>expect(release).toBeTypeOf("function"));
    await act(async()=>{release({ok:true,status:200,json:async()=>({receipts:[]})});});
    await waitFor(()=>expect(ui.host.textContent).toContain("No newly verified records"));
    expect(ui.host.textContent).not.toContain(validReceipt.receiptId);
    expect(ui.host.textContent).not.toContain("Inclusion verified");
  }finally{await ui.cleanup();}
});

it("explains an empty result is not proof that historical transactions never existed", async () => {
  const fetchMock = vi.fn().mockImplementation((url: string) => response(url.endsWith("/status")
    ? { version: 1, enabledOperations: [], notice: "Pause", trust: "App managed", externalSettlementEnabled: false }
    : { receipts: [] }));
  const ui = setup(fetchMock);
  try {
    await ui.render();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(ui.host.textContent).toContain("No newly verified records");
    expect(ui.host.textContent).toContain("does not mean there were no historical transactions");
  } finally { await ui.cleanup(); }
});

it("refreshes on demand and wraps long identifiers safely on narrow viewports", async () => {
  const receipt = { ...validReceipt, receiptId: "r".repeat(240), sourceReceiptId: "s".repeat(220), commitment: "c".repeat(256) };
  const fetchMock = vi.fn().mockImplementation((url: string) => response(url.endsWith("/status")
    ? { version: 1, enabledOperations: [], notice: "Pause", trust: "App managed", externalSettlementEnabled: false }
    : { receipts: [receipt] }));
  const ui = setup(fetchMock);
  try {
    await ui.render();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const refresh = ui.host.querySelector<HTMLButtonElement>('[aria-label="Refresh owned receipt evidence"]');
    expect(refresh).toBeTruthy();
    const before = fetchMock.mock.calls.filter(([url]) => url.endsWith("/receipts")).length;
    await act(async () => { refresh!.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    const after = fetchMock.mock.calls.filter(([url]) => url.endsWith("/receipts")).length;
    expect(after).toBeGreaterThan(before);
    expect(ui.host.textContent).toContain("r".repeat(240));
    expect(ui.host.textContent).toContain("s".repeat(220));
    expect(ui.host.textContent).toContain("c".repeat(256));
    expect(ui.host.querySelector("dl")?.className).toContain("grid-cols-1");
  } finally { await ui.cleanup(); }
});
