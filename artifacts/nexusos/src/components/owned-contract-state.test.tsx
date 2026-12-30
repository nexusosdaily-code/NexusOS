import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { OwnedContractState } from "./owned-contract-state";
const auth=vi.hoisted(()=>({user:null as {id:string}|null,isLoading:false}));
vi.mock("@/hooks/use-auth",()=>({useAuth:()=>auth}));
const payload={state:[{key:"secret",value:"PRIVATE A",updated_at:"2026-11-18T00:00:00.000Z"}],
  contract_nxt_balance:"9007199254740993.00000001",truncated:false,observedAt:"2026-11-18T00:00:00.000Z"};
const response=(data:unknown=payload,status=200)=>({ok:status===200,status,json:async()=>data}) as Response;
let client:QueryClient;
function view(allowed=true) {
  return <QueryClientProvider client={client}><OwnedContractState slug="visible" allowed={allowed}/></QueryClientProvider>;
}
beforeEach(()=>{auth.user={id:"owner-a"};auth.isLoading=false;client=new QueryClient({defaultOptions:{queries:{retry:false}}});vi.stubGlobal("fetch",vi.fn().mockResolvedValue(response()));});
afterEach(()=>{cleanup();client.clear();vi.unstubAllGlobals();});
it("makes no private request when signed out or not the owner",()=>{
  auth.user=null;const r=render(view());expect(fetch).not.toHaveBeenCalled();
  auth.user={id:"owner-a"};r.rerender(view(false));expect(fetch).not.toHaveBeenCalled();
  expect(screen.getByText(/Only the contract owner/)).toBeTruthy();
});
it("keeps exact decimals and binds the request to the owner without HTTP caching",async()=>{
  render(view());await screen.findByText("PRIVATE A",{exact:false});
  expect(screen.getByText(payload.contract_nxt_balance+" NXT")).toBeTruthy();
  expect(fetch).toHaveBeenCalledWith("/api/app/visible/state",expect.objectContaining({
    cache:"no-store",headers:{"X-Monetary-Owner":"owner-a"},signal:expect.any(AbortSignal),
  }));
});
it("hides cached state during an old-tab owner recheck and rejects its mismatch",async()=>{
  let finish!:(r:Response)=>void;
  render(view());await screen.findByText("PRIVATE A",{exact:false});
  vi.mocked(fetch).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  fireEvent(window,new Event("focus"));
  await screen.findByText(/Rechecking private state/);
  expect(screen.queryByText("PRIVATE A",{exact:false})).toBeNull();
  finish(response({},409));await screen.findByText(/Account context changed/);
  expect(screen.queryByText(payload.contract_nxt_balance+" NXT")).toBeNull();
});
it("drops previous state on owner changes and sign-out even if an old response finishes late",async()=>{
  let finish!:(r:Response)=>void;
  vi.mocked(fetch).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const r=render(view());
  await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(1));
  auth.user={id:"owner-b"};vi.mocked(fetch).mockResolvedValue(response({...payload,state:[]}));
  r.rerender(view());await screen.findByText("No stored keys were returned.");
  finish(response());await Promise.resolve();
  expect(screen.queryByText("PRIVATE A",{exact:false})).toBeNull();
  auth.user=null;r.rerender(view());
  expect(screen.queryByText(payload.contract_nxt_balance+" NXT")).toBeNull();
});
it.each([response({},503),response({}),response({...payload,contract_nxt_balance:0})])("does not substitute zero or empty success for failed/malformed reads",async r=>{
  vi.mocked(fetch).mockResolvedValue(r);render(view());
  await screen.findByRole("alert");expect(screen.queryByText("No stored keys were returned.")).toBeNull();
  expect(screen.queryByText(payload.contract_nxt_balance+" NXT")).toBeNull();
});
