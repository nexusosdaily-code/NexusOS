// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import P2PFileExchange from "./p2p-file-exchange";
import type { P2PTransfer } from "@shared/p2p-files";

const fixture = vi.hoisted(() => ({
  sendFile: vi.fn(),
  sendStandaloneNote: vi.fn(),
  setBroadcastMuted: vi.fn(),
  transfers: [] as P2PTransfer[],
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "account-a" }, isAuthenticated: true, isLoading: false }) }));
vi.mock("@/hooks/use-p2p-files", () => ({
  useP2PFiles: () => ({
    connected: true, connecting: false, address: "wnsp://self", broadcastMuted: false,
    setBroadcastMuted: fixture.setBroadcastMuted, offers: [], transfers: fixture.transfers, sendFile: fixture.sendFile,
    sendStandaloneNote: fixture.sendStandaloneNote,
    accept: vi.fn(), decline: vi.fn(), cancel: vi.fn(), error: "",
  }),
}));
vi.mock("wouter", () => ({
  Link: ({ href, ...props }: React.ComponentProps<"a">) => <a href={href} {...props} />,
  useSearch: () => window.location.search.slice(1),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  vi.clearAllMocks();
  fixture.transfers = [];
  window.history.replaceState({}, "", "/workspace/transmission");
});

describe("file exchange directory selection", () => {
  it("opens broadcast setup from the wallet without sending a file", () => {
    window.history.replaceState({}, "", "/workspace/transmission?offer=broadcast");
    render(<P2PFileExchange />);
    expect(screen.getByTestId("p2p-broadcast-mode")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("p2p-recipient")).toBeDisabled();
    expect(fixture.sendFile).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: /Send sats or make a payment/ })).toHaveAttribute("target", "_blank");
  });

  it("returns to direct mode when the broadcast setup query is removed", () => {
    window.history.replaceState({}, "", "/workspace/transmission?offer=broadcast");
    const view = render(<P2PFileExchange />);
    window.history.replaceState({}, "", "/workspace/transmission");
    view.rerender(<P2PFileExchange />);
    expect(screen.getByTestId("p2p-broadcast-mode")).toHaveAttribute("aria-checked", "false");
    expect(fixture.sendFile).not.toHaveBeenCalled();
  });

  it("opens the receiver panel immediately from the receive link without offering a file", () => {
    window.history.replaceState({}, "", "/workspace/transmission?p2p=receive");
    render(<P2PFileExchange />);
    expect(screen.getByTestId("p2p-receive-tab")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText(/Ready to receive/)).toBeVisible();
    expect(fixture.sendFile).not.toHaveBeenCalled();
  });

  it("does not clear a newer file selection when an earlier offer is confirmed", async () => {
    let confirmOffer!: () => void;
    fixture.sendFile.mockImplementationOnce(() => new Promise<void>(resolve => { confirmOffer = resolve; }));
    render(<P2PFileExchange initialFile={new File(["old"], "first.mp4")} />);
    fireEvent.change(screen.getByTestId("p2p-recipient"), { target: { value: "wnsp://registered" } });
    fireEvent.click(screen.getByTestId("p2p-send"));
    expect(screen.getByTestId("p2p-send")).toBeDisabled();
    expect(screen.getByText("first.mp4")).toBeVisible();
    fireEvent.change(screen.getByTestId("p2p-file-input"), { target: { files: [new File(["new"], "next.mp4")] } });
    confirmOffer();
    await waitFor(() => expect(screen.getByTestId("p2p-send")).toBeEnabled());
    expect(screen.getByText("next.mp4")).toBeVisible();
  });

  it("copies the exact directory address into the recipient field without sending until Send is activated", async () => {
    const waveAddress = "wnsp://family/CaseSensitive+address";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ recipients: [{ username: "Ari", waveAddress }], hasMore: false }),
    }));
    render(<P2PFileExchange />);
    const file = new File(["family photo"], "photo.txt", { type: "text/plain" });
    fireEvent.change(screen.getByTestId("p2p-file-input"), { target: { files: [file] } });
    fireEvent.click(screen.getByTestId("recipient-picker-open"));
    await screen.findByText(waveAddress);
    fireEvent.click(screen.getByTestId("recipient-picker-select"));
    expect((screen.getByTestId("p2p-recipient") as HTMLInputElement).value).toBe(waveAddress);
    expect(fixture.sendFile).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("p2p-send"));
    await waitFor(() => expect(fixture.sendFile).toHaveBeenCalledExactlyOnceWith(file, waveAddress));
  });

  it("lets a peer send a direct standalone encrypted note without attaching a file", async () => {
    fixture.sendStandaloneNote.mockResolvedValueOnce(undefined);
    render(<P2PFileExchange />);
    fireEvent.change(screen.getByTestId("p2p-recipient"), { target: { value: "wnsp://Ψ(12,3,H)/peer" } });
    fireEvent.change(screen.getByTestId("p2p-initial-note"), { target: { value: "  Quick private note  " } });

    expect(screen.getByTestId("p2p-send")).toHaveTextContent("Send encrypted note");
    fireEvent.click(screen.getByTestId("p2p-send"));

    await waitFor(() =>
      expect(fixture.sendStandaloneNote).toHaveBeenCalledExactlyOnceWith("wnsp://Ψ(12,3,H)/peer", "Quick private note"),
    );
    expect(fixture.sendFile).not.toHaveBeenCalled();
    expect((screen.getByTestId("p2p-initial-note") as HTMLInputElement).value).toBe("");
  });

  it("requires a file when broadcast mode is enabled even if a note is typed", () => {
    render(<P2PFileExchange />);
    fireEvent.click(screen.getByTestId("p2p-broadcast-mode"));
    fireEvent.change(screen.getByTestId("p2p-initial-note"), { target: { value: "Broadcast note attempt" } });
    fireEvent.click(screen.getByTestId("p2p-send"));

    expect(fixture.sendStandaloneNote).not.toHaveBeenCalled();
    expect(fixture.sendFile).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/Choose a file before sending a broadcast offer/i);
  });

  it("switches to the Send composer pre-filled with the sender wave address when replying to a received standalone note", async () => {
    fixture.sendStandaloneNote.mockResolvedValueOnce(undefined);
    fixture.transfers = [
      {
        id: "rx-note-1",
        file: { name: "Encrypted P2P note", size: 0, type: "application/x-wnsp-p2p-note" },
        from: "wnsp://Ψ(12,3,H)/alice",
        peer: "wnsp://Ψ(12,3,H)/alice",
        broadcast: false,
        direction: "receiving",
        kind: "note",
        status: "complete",
        progress: 100,
        pqProtected: true,
        notes: [{ id: "n1", direction: "received", text: "Are you online?", status: "verified", epoch: 1 }],
      },
    ];
    window.history.replaceState({}, "", "/workspace/transmission?p2p=receive&offer=broadcast");
    render(<P2PFileExchange initialFile={new File(["old"], "attached.txt")} />);

    expect(screen.getByTestId("p2p-receive-tab")).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByTestId("p2p-reply-note-rx-note-1"));

    expect(screen.getByTestId("p2p-receive-tab")).toHaveAttribute("aria-selected", "false");
    expect(screen.getByTestId("p2p-broadcast-mode")).toHaveAttribute("aria-checked", "false");
    expect((screen.getByTestId("p2p-recipient") as HTMLInputElement).value).toBe("wnsp://Ψ(12,3,H)/alice");
    expect(screen.queryByText("attached.txt")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("p2p-initial-note"));
    expect(fixture.sendStandaloneNote).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("p2p-initial-note"), { target: { value: "Yes, reading you loud and clear" } });
    expect(screen.getByTestId("p2p-send")).toHaveTextContent("Send encrypted note");
    fireEvent.click(screen.getByTestId("p2p-send"));

    await waitFor(() =>
      expect(fixture.sendStandaloneNote).toHaveBeenCalledExactlyOnceWith(
        "wnsp://Ψ(12,3,H)/alice",
        "Yes, reading you loud and clear",
      ),
    );
    expect(fixture.sendFile).not.toHaveBeenCalled();
  });

  it("preserves broadcast mute toggling when received standalone notes are present", async () => {
    fixture.setBroadcastMuted.mockResolvedValueOnce(undefined);
    fixture.transfers = [
      {
        id: "rx-note-2",
        file: { name: "Encrypted P2P note", size: 0, type: "application/x-wnsp-p2p-note" },
        from: "wnsp://Ψ(12,3,H)/alice",
        peer: "wnsp://Ψ(12,3,H)/alice",
        broadcast: false,
        direction: "receiving",
        kind: "note",
        status: "complete",
        progress: 100,
        pqProtected: true,
        notes: [{ id: "n2", direction: "received", text: "Hello", status: "verified", epoch: 1 }],
      },
    ];
    window.history.replaceState({}, "", "/workspace/transmission?p2p=receive");
    render(<P2PFileExchange />);

    fireEvent.click(screen.getByTestId("p2p-mute"));
    await waitFor(() => expect(fixture.setBroadcastMuted).toHaveBeenCalledExactlyOnceWith(true));
  });
});
