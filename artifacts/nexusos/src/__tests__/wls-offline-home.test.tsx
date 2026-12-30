import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { describe, expect, it } from "vitest";
import { AppNav } from "@/pages/hub";

describe("Bluetooth & Offline Sharing", () => {
  it("keeps the online WLS Files entry and no longer links the archived guide", async () => {
    const user = userEvent.setup();
    const { hook } = memoryLocation({ path: "/hub" });
    const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
    render(<QueryClientProvider client={client}><Router hook={hook}><AppNav /></Router></QueryClientProvider>);
    const tools = screen.getByRole("button", { name: "Spectral Tools" });
    tools.focus();
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("link", { name: "Bluetooth stopped · Offline guidance" })).toBeNull();
    expect(screen.queryByRole("link", { name: "P2P Sync Terminal" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Data & Storage" }));
    expect(screen.getByRole("link", { name: "WLS Files" })).toHaveAttribute("href", "/workspace/wls-files");
  });
});
