import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ExternalFundingReceipts } from "./external-funding-receipts";
import { prepareVerifiedLightning } from "./verified-lightning-payments";

vi.mock("@/hooks/use-auth", () => ({useAuth:()=>({user:{id:"fixture-owner"},isAuthenticated:true,isLoading:false})}));
const http = vi.fn();
const receipt = {
  version:1,profile:"prospective_bitcoin_entitlement",receiptId:"00000000-0000-4000-8000-000000000001",
  operation:"funding_verified",address:"NXT-TEST-WALLET",asset:"BTC",network:"bitcoin-mainnet",
  amountSats:"100",feeSats:"0",priorReceiptId:null,
};
function response(records: any[] = [], nextCursor: number | null = null) {
  return new Response(JSON.stringify({records,nextCursor,notice:"synthetic"}), {status:200,headers:{"content-type":"application/json"}});
}
function mount() {
  const client = new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  render(<QueryClientProvider client={client}><ExternalFundingReceipts /></QueryClientProvider>);
  return client;
}
beforeEach(()=>{vi.stubGlobal("fetch",http);http.mockReset();});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe("address-only prospective Bitcoin receipt controls",()=>{
  it("shows the closed-spending and private-history boundaries without sending a payment",async()=>{
    http.mockResolvedValue(response());
    mount();
    expect(await screen.findByText(/No prospective Bitcoin receipts/)).toBeInTheDocument();
    expect(screen.getByText(/New external spending remains closed/)).toBeInTheDocument();
    expect(http.mock.calls.every(([,init])=>init.method==="GET")).toBe(true);
    await expect(prepareVerifiedLightning("fixture-owner","synthetic-invoice")).rejects.toThrow("unavailable");
    expect(http).toHaveBeenCalledTimes(1);
  });
  it("displays exact amounts and wallet addresses, pages backwards and refreshes latest",async()=>{
    const records=[{record:receipt,blockNumber:8,nonce:"test",commitment:"test"}];
    http.mockImplementation(async (url:string)=>url.includes("?") ? response() : response(records,8));
    mount();
    expect(await screen.findByText("Wallet: NXT-TEST-WALLET")).toBeInTheDocument();
    expect(screen.getByText(/Funding evidence checked: 100 sats/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Older receipts"}));
    await screen.findByText(/No prospective Bitcoin receipts/);
    expect(http.mock.calls.some(([url])=>url==="/api/external-funding/receipts?before=8")).toBe(true);
    fireEvent.click(screen.getByRole("button",{name:"Refresh latest receipts"}));
    expect(await screen.findByText("Wallet: NXT-TEST-WALLET")).toBeInTheDocument();
  });
  it.each([
    {record:{...receipt,owner:"private-owner"},blockNumber:1},
    {record:{...receipt,amountSats:100},blockNumber:1},
    {record:{...receipt,address:"wnsp://private-identity"},blockNumber:1},
    {record:receipt,blockNumber:-1},
  ])("fails closed for malformed or identity-bearing evidence %#",async record=>{
    http.mockResolvedValue(response([record]));
    mount();
    expect(await screen.findByRole("alert")).toHaveTextContent("unavailable");
    expect(screen.queryByText("Wallet: NXT-TEST-WALLET")).not.toBeInTheDocument();
    expect(screen.queryByText(/private-owner|wnsp:\/\//)).not.toBeInTheDocument();
  });
  it("hides earlier successful evidence when a refresh fails",async()=>{
    http.mockResolvedValue(response([{record:receipt,blockNumber:8}]));
    mount(); await screen.findByText("Wallet: NXT-TEST-WALLET");
    http.mockRejectedValue(new Error("synthetic outage"));
    fireEvent.click(screen.getByRole("button",{name:"Refresh latest receipts"}));
    await waitFor(()=>expect(screen.getByRole("alert")).toHaveTextContent("unavailable"));
    expect(screen.queryByText("Wallet: NXT-TEST-WALLET")).not.toBeInTheDocument();
  });
});
