import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import NexusNavigation from "./NexusNavigation";
import { navigationGroups } from "./nexus-navigation-catalogue";
import { readFileSync } from "node:fs";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(path = "/learning-lab") {
  const location = memoryLocation({ path });
  const fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
  const view = render(<Router hook={location.hook}><NexusNavigation /></Router>);
  return { ...view, fetchSpy };
}

describe("Shared ecosystem navigation", () => {
  it("opens every catalogue destination without fetching feature or wallet data", () => {
    const { fetchSpy } = mount();
    fireEvent.click(screen.getByRole("button", { name: "Explore" }));
    for (const item of navigationGroups.flatMap(group => [...group.destinations])) {
      expect(screen.getAllByRole("link", { name: new RegExp(item.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) })
        .some(link => link.getAttribute("href") === item.href)).toBe(true);
    }
    expect(screen.getByRole("link", { name: /Learning Lab/ })).toHaveAttribute("aria-current", "page");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("filters by purpose and reports an empty result without creating a route", () => {
    mount();
    const input = screen.getByRole("textbox", { name: "Search destinations" });
    fireEvent.change(input, { target: { value: "synthetic" } });
    expect(screen.getByRole("link", { name: /Learning Lab/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Marketplace/ })).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "no-such-tool-xyz" } });
    expect(screen.getByText(/No destinations match/)).toBeInTheDocument();
  });

  it("navigates from the menu and closes it on a route change", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Explore" }));
    fireEvent.click(screen.getByRole("link", { name: /Wave Vault/ }));
    expect(screen.getByRole("button", { name: "Explore" })).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByRole("button", { name: "Explore" }));
    expect(screen.getByRole("link", { name: /Wave Vault/ })).toHaveAttribute("aria-current", "page");
  });

  it("closes with Escape and restores focus to Explore", () => {
    mount();
    const explore = screen.getByRole("button", { name: "Explore" });
    fireEvent.click(explore);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(explore).toHaveAttribute("aria-expanded", "false");
    expect(explore).toHaveFocus();
  });

  it("focuses the visible mobile search for the keyboard shortcut", () => {
    mount();
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    const inputs = screen.getAllByRole("textbox", { name: "Search destinations" });
    expect(inputs).toHaveLength(2);
    expect(inputs[0]).toHaveFocus();
  });

  it("provides a labelled Home control and leaves auth screens unchanged", () => {
    const { unmount } = mount();
    expect(within(screen.getByRole("navigation")).getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    unmount();
    mount("/auth");
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });

  it("opens the guide from the top bar and offers Telegram in Explore instead of floating buttons", () => {
    mount();
    const toggled = vi.fn();
    window.addEventListener("nexus:guide-toggle", toggled);
    fireEvent.click(screen.getByRole("button", { name: "Ask NexusOS" }));
    expect(toggled).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: /Explore/ }));
    const telegram = screen.getByRole("link", { name: "Join Telegram" });
    expect(telegram).toHaveAttribute("rel", "noopener noreferrer");
    expect(telegram).toHaveAttribute("target", "_blank");
    window.removeEventListener("nexus:guide-toggle", toggled);
  });

  it("surfaces WLS Files QR in directory search and utility links", () => {
    mount();
    const input = screen.getByRole("textbox", { name: "Search destinations" });
    fireEvent.change(input, { target: { value: "qr" } });
    expect(screen.getByRole("link", { name: /WLS Files & QR/ })).toHaveAttribute("href", "/workspace/wls-files");
    fireEvent.change(input, { target: { value: "" } });
    expect(screen.getByRole("link", { name: "WLS Files QR" })).toHaveAttribute("href", "/workspace/wls-files");
  });

  it("uses unique real routes and keeps navigation independent of side-effect APIs", () => {
    const app = readFileSync("client/src/App.tsx", "utf8");
    const items = navigationGroups.flatMap(group => [...group.destinations]);
    expect(new Set(items.map(item => item.href)).size).toBe(items.length);
    for (const item of items) expect(app).toContain(`path="${item.href}"`);
    const source = readFileSync("client/src/components/NexusNavigation.tsx", "utf8");
    expect(source).not.toMatch(/fetch\(|useQuery|useAuth|requestAccounts|signPsbt|sendTransaction/);
  });
});
