import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { describe, expect, it } from "vitest";
import { AppNav } from "@/pages/hub";
import OfflineHome from "@/pages/p2p-terminal";
import Simulator from "@/pages/p2p-sync-simulator";

describe("Bluetooth & Offline Sharing", () => {
  it("offers pilot guidance and an app launch, never a browser transfer or a receipt lookup", () => {
    render(<OfflineHome />);
    const main = within(screen.getByRole("main"));
    expect(main.getByRole("heading", { name: "Bluetooth & Offline Sharing" })).toBeVisible();
    expect(main.getByText(/Bluetooth stopped · No public download/)).toBeVisible();
    expect(main.getByTestId("bluetooth-stopped")).toHaveTextContent("native BLE testing are stopped unless the founder explicitly restarts them");
    expect(main.getByRole("link", { name: "WLS source and trust roadmap" })).toHaveAttribute("href", "/development-record#disclosure-roadmap-overview");
    expect(main.getByText(/No physical Galaxy or iPad model or OS version was verified/)).toBeVisible();
    expect(main.getByRole("link", { name: /Retained pilot guidance/ })).toHaveAttribute("href", "#pilot-setup");
    expect(main.getByRole("link", { name: /Open Device in installed pilot/ }))
      .toHaveAttribute("href", "nexusos-offline:///?tab=device");
    expect(main.getByRole("link", { name: /Find private receipts/ })).toHaveAttribute("href", "#private-receipts");
    expect(main.getByRole("link", { name: /Open Receipts in installed pilot/ }))
      .toHaveAttribute("href", "nexusos-offline:///?tab=receipts");
    expect(main.getByRole("link", { name: "Find nearby receipts in WLS Files" }))
      .toHaveAttribute("href", "/workspace/wls-files#nearby-receipts");
    expect(main.getByRole("link", { name: "Open WLS Verifier" })).toHaveAttribute("href", "/wls-verifier/");
    expect(main.getByRole("link", { name: "P2P Sync Simulator" })).toHaveAttribute("href", "/p2p-sync-simulator");
    expect(main.getByRole("link", { name: "WLS Files (online)" })).toHaveAttribute("href", "/workspace/wls-files");
    expect(main.queryByRole("button")).toBeNull();
    expect(main.queryByRole("textbox")).toBeNull();
  });

  it("labels the hub entry and keeps its separate online WLS Files entry", async () => {
    const user = userEvent.setup();
    const { hook } = memoryLocation({ path: "/hub" });
    const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
    render(<QueryClientProvider client={client}><Router hook={hook}><AppNav /></Router></QueryClientProvider>);
    const tools = screen.getByRole("button", { name: "Spectral Tools" });
    tools.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("link", { name: "Bluetooth stopped · Offline guidance" })).toHaveAttribute("href", "/p2p-terminal");
    expect(screen.queryByRole("link", { name: "P2P Sync Terminal" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Data & Storage" }));
    expect(screen.getByRole("link", { name: "WLS Files" })).toHaveAttribute("href", "/workspace/wls-files");
  });

  it("still commits a payload on Alpha by keyboard and syncs it to Beta", async () => {
    const user = userEvent.setup();
    render(<Simulator />);
    expect(screen.getByRole("heading", { name: "P2P Sync Simulator" })).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: /Inject payload/ }), "simulator-only payload{Enter}");
    const peer = within(screen.getByTestId("node-panel-node-beta-(remote-peer)"));
    expect(await peer.findByText('"simulator-only payload"')).toBeVisible();
    expect(screen.getByTestId("text-last-sync")).toHaveTextContent("Alpha → Beta");
  });
});
