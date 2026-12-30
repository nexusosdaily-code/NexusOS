import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import SpectralBundlePage from "../pages/spectral-bundle";

const mocks=vi.hoisted(()=>({request:vi.fn(),toast:vi.fn()}));
vi.mock("@/lib/queryClient",()=>({apiRequest:mocks.request}));
vi.mock("@/hooks/use-toast",()=>({useToast:()=>({toast:mocks.toast})}));
vi.mock("@/hooks/use-auth",()=>({useAuth:()=>({user:{id:"synthetic-a"}})}));
afterEach(()=>{cleanup();sessionStorage.clear();vi.unstubAllGlobals();vi.clearAllMocks();});
function page(historical=false) {
  vi.stubGlobal("fetch",vi.fn(async()=>({json:async()=>({USD:66000})})));
  const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity}}});
  client.setQueryData(["/api/wallet"],{balance:"1000"});
  client.setQueryData(["/api/spectral-bundles"],historical?[{
    id:"synthetic-old",status:"active",psiChannel:"fixture",nxtLocked:"10",satsLocked:1000,runesLocked:2,
    wnusdMinted:"1",totalUsdValue:"1.50",btcUsdAtMint:"66000",colRatioPct:"150",
  }]:[]);
  render(<QueryClientProvider client={client}><SpectralBundlePage /></QueryClientProvider>);
}
describe("bundle collateral restrictions",()=>{
  it("explains the NXT-only boundary and disables unsupported inputs",()=>{
    page();
    expect(screen.getByTestId("input-rune-amount")).toBeDisabled();
    expect(screen.getByTestId("input-sats-amount")).toBeDisabled();
    expect(screen.getByText(/supported custody\/debit evidence is not implemented/)).toBeInTheDocument();
    expect(screen.getByText(/Do not create a bundle if you need immediate access/)).toBeInTheDocument();
    expect(screen.getByTestId("button-create-bundle")).toBeDisabled();
  });
  it("submits the exact NXT decimal with zero unsupported components and shows API failures",async()=>{
    mocks.request.mockRejectedValueOnce(new Error("Insufficient spendable NXT"));
    page();
    fireEvent.change(screen.getByTestId("input-nxt-amount"),{target:{value:"12.12345678"}});
    fireEvent.click(screen.getByTestId("checkbox-bundle-public"));
    fireEvent.click(screen.getByTestId("button-create-bundle"));
    await waitFor(()=>expect(mocks.request).toHaveBeenCalledWith("POST","/api/spectral-bundles/create",{
      nxtAmount:"12.12345678",runesAmount:0,satsAmount:0,idempotencyKey:expect.any(String),confirmPublic:true,
    }));
    await waitFor(()=>expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({
      description:expect.stringContaining("Insufficient spendable NXT"),variant:"destructive",
    })));
  });
  it("does not offer historical collateral as verified or allow unwrapping",()=>{
    page(true);
    expect(screen.getByTestId("button-unwrap-synthetic-old")).toBeDisabled();
    expect(screen.getByText("Historical record · custody not verified")).toBeInTheDocument();
    expect(screen.getByText("Historical record · debit not verified")).toBeInTheDocument();
  });
  it("retries a lost confirmation with the same intent after remounting the page",async()=>{
    mocks.request.mockRejectedValue(new Error("503: Bundle outcome unknown"));
    page();
    fireEvent.change(screen.getByTestId("input-nxt-amount"),{target:{value:"10"}});
    fireEvent.click(screen.getByTestId("checkbox-bundle-public"));
    fireEvent.click(screen.getByTestId("button-create-bundle"));
    await waitFor(()=>expect(mocks.toast).toHaveBeenCalled());
    const original=mocks.request.mock.calls[0][2];
    cleanup();
    page();
    fireEvent.change(screen.getByTestId("input-nxt-amount"),{target:{value:"10"}});
    fireEvent.click(screen.getByTestId("checkbox-bundle-public"));
    fireEvent.click(screen.getByTestId("button-create-bundle"));
    await waitFor(()=>expect(mocks.request).toHaveBeenCalledTimes(2));
    expect(mocks.request.mock.calls[1][2]).toEqual(original);
    expect(screen.getByTestId("input-nxt-amount")).toHaveValue(10);
  });
});
