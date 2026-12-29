// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openVmInNewTab, receiveVmTabSource } from "@/lib/vm-source-handoff";

class LocalChannel {
  static all: LocalChannel[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  closed = false;
  constructor(readonly name: string) { LocalChannel.all.push(this); }
  postMessage(data: unknown) {
    for (const peer of LocalChannel.all.filter(peer => peer !== this && peer.name === this.name && !peer.closed)) {
      queueMicrotask(() => { if (!peer.closed) peer.onmessage?.({ data }); });
    }
  }
  close() { this.closed = true; }
}
const source = 'tune(540nm)\nbroadcast("hello")';
const flush = async () => { for (let n = 0; n < 8; n++) await Promise.resolve(); };
let tab: { opener: unknown; location: { replace: ReturnType<typeof vi.fn> } };

beforeEach(() => {
  vi.useFakeTimers();
  LocalChannel.all = [];
  vi.stubGlobal("BroadcastChannel", LocalChannel);
  window.history.replaceState(null, "", "/wavelength-lang");
  tab = { opener: {}, location: { replace: vi.fn() } };
  vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

describe("local new-tab program transfer", () => {
  it("opens a separate tab, severs its opener and transfers once without source in URLs", async () => {
    openVmInNewTab(source);
    expect(window.open).toHaveBeenCalledWith("about:blank", "_blank");
    expect(tab.opener).toBeNull();
    const url = new URL(tab.location.replace.mock.calls[0][0]);
    expect(url.pathname).toBe("/wnsp-vm");
    expect(url.href).not.toContain("hello");
    expect(url.hash).toMatch(/^#vm-import=[a-f0-9]{32}$/);
    window.history.replaceState(null, "", url.pathname + url.hash);
    const received = vi.fn(), error = vi.fn();
    const cleanup = receiveVmTabSource(received, error);
    await flush();
    expect(received).toHaveBeenCalledExactlyOnceWith(source);
    expect(error).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("");
    expect(LocalChannel.all.every(channel => channel.closed)).toBe(true);
    cleanup();
    receiveVmTabSource(received, error)();
    expect(received).toHaveBeenCalledTimes(1);
  });
  it("fails clearly when popups are blocked and closes its channel", () => {
    vi.mocked(window.open).mockReturnValue(null);
    expect(() => openVmInNewTab(source)).toThrow("browser blocked");
    expect(LocalChannel.all.every(channel => channel.closed)).toBe(true);
  });
  it("fails explicitly when cross-tab channels are unavailable", () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    expect(() => openVmInNewTab(source)).toThrow("same tab");
    expect(window.open).not.toHaveBeenCalled();
  });
  it("rejects oversized source before creating a tab", () => {
    expect(() => openVmInNewTab("x".repeat(65_537))).toThrow("64 KB");
    expect(window.open).not.toHaveBeenCalled();
  });
  it("does not deliver a program to a different tab's token", async () => {
    openVmInNewTab(source);
    window.history.replaceState(null, "", "/wnsp-vm#vm-import=" + "0".repeat(32));
    const received = vi.fn(), error = vi.fn();
    receiveVmTabSource(received, error);
    await flush();
    expect(received).not.toHaveBeenCalled();
    vi.advanceTimersByTime(15_000);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("timed out"));
    expect(received).not.toHaveBeenCalled();
  });
  it("rejects a malformed incoming payload without passing it to the VM", async () => {
    const token = "a".repeat(32);
    const sender = new LocalChannel("wls-vm-import:" + token);
    window.history.replaceState(null, "", "/wnsp-vm#vm-import=" + token);
    const received = vi.fn(), error = vi.fn();
    receiveVmTabSource(received, error);
    sender.postMessage({ type: "source", source: 123 });
    await flush();
    expect(received).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith("Program source must be text");
    sender.close();
  });
});
