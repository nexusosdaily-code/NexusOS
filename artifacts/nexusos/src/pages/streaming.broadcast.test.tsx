// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StreamingPage from "./streaming";

const fixture = vi.hoisted(() => ({
  user: { id: "account-a", username: "Ari" } as { id: string; username: string } | null,
  invited: [] as Array<{ id: string; title: string; broadcasterId: string; isPublic: boolean; status: string }>,
  mine: [] as Array<{ id: string; title: string; status: string; isPublic: boolean; viewerCount: number; quality: string; createdAt: string }>,
  live: [] as Array<{ id: string; title: string; status: string; isPublic: boolean; viewerCount: number; quality: string; createdAt: string; broadcaster: { username: string } }>,
  tip: vi.fn(),
  fileMount: vi.fn(), fileClose: vi.fn(),
}));

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: fixture.user }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: { satsBalance: 1000 } }),
  useMutation: () => ({ mutate: fixture.tip, isPending: false }),
}));
vi.mock("@/lib/queryClient", () => ({ apiRequest: vi.fn(), getAuthHeaders: () => ({}) }));
vi.mock("wouter", () => ({
  Link: ({ href, ...props }: React.ComponentProps<"a">) => <a href={href} {...props} />,
  useLocation: () => ["/streaming", vi.fn()],
  useSearch: () => window.location.search.slice(1),
  useRoute: () => [false, {}],
}));
vi.mock("@/components/VideoStreaming", () => ({
  default: ({ initialSource, onEnd }: { initialSource?: string; onEnd?: () => void }) => <div data-testid="fixture-capture" data-source={initialSource}>
    <button onClick={onEnd}>Leave fixture session</button>
  </div>,
}));
vi.mock("@/components/p2p-file-exchange", async () => {
  const { useEffect, useState } = await import("react");
  return { default: () => {
    const [accepted, setAccepted] = useState(false);
    useEffect(() => { fixture.fileMount(); return fixture.fileClose; }, []);
    return <button onClick={() => setAccepted(true)}>{accepted ? "Accepted fixture transfer" : "Accept fixture offer"}</button>;
  } };
});

const response = (body: unknown) => ({ ok: true, json: async () => body });

beforeEach(() => {
  window.sessionStorage.clear();
  fixture.user = { id: "account-a", username: "Ari" };
  fixture.invited = [];
  fixture.mine = [];
  fixture.live = [];
  fixture.tip.mockReset();
  fixture.fileMount.mockReset(); fixture.fileClose.mockReset();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/streaming");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/lightning/tip") {
      const body = JSON.parse(String(init?.body));
      if (fixture.tip(body) === "lose") throw new Error("Confirmation lost");
      return response({ ok: true, ...body });
    }
    if (url === "/api/p2p/live") return response({ streams: fixture.invited });
    if (url === "/api/streams/live") return response({ streams: fixture.live });
    if (url === "/api/streams/my") return response({ streams: fixture.mine });
    if (url === "/api/streams/live-room") return response({ stream: fixture.live[0], isOwner: false });
    return response({});
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("canonical Spectral Broadcast audience flow", () => {
  it("opens the local Lab from private-call setup without creating a room or starting capture", async () => {
    window.history.replaceState({}, "", "/streaming?create=private#private-call-setup");
    render(<StreamingPage />);
    const title = await screen.findByTestId("input-stream-title");
    fireEvent.change(title, { target: { value: "Unstarted private room" } });
    fireEvent.click(screen.getByRole("button", { name: "Learning Lab" }));
    expect(screen.getByLabelText("Training data")).toBeVisible();
    expect(screen.getByTestId("input-stream-title")).not.toBeVisible();
    expect(screen.queryByTestId("fixture-capture")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Call" }));
    expect(screen.getByTestId("input-stream-title")).toBeVisible();
    expect(screen.getByTestId("input-stream-title")).toHaveValue("Unstarted private room");
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
    expect(fixture.tip).not.toHaveBeenCalled();
  });
  it("clears an active room, Lab data and file ownership when the account changes", async () => {
    fixture.live = [{ id: "live-room", title: "A public concert", status: "live", isPublic: true,
      viewerCount: 1, quality: "720p", createdAt: new Date().toISOString(), broadcaster: { username: "Bea" } }];
    const view = render(<StreamingPage />);
    fireEvent.click(await screen.findByText("A public concert"));
    await screen.findByTestId("fixture-capture");
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    fireEvent.click(screen.getByRole("button", { name: "Accept fixture offer" }));
    fireEvent.click(screen.getByRole("button", { name: "Learning Lab" }));
    fireEvent.change(screen.getByLabelText("Training data"), { target: { value: "old-account-only" } });
    fixture.user = { id: "account-b", username: "Bea" };
    view.rerender(<StreamingPage />);
    expect(screen.queryByTestId("fixture-capture")).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue("old-account-only")).not.toBeInTheDocument();
    expect(screen.queryByText("Accepted fixture transfer")).not.toBeInTheDocument();
    expect(fixture.fileClose).toHaveBeenCalledOnce();
    expect(fixture.fileMount).toHaveBeenCalledOnce();
  });
  it("keeps the same accepted-file owner across the actual page's active-session and lobby branches", async () => {
    fixture.live = [{ id: "live-room", title: "A public concert", status: "live", isPublic: true,
      viewerCount: 1, quality: "720p", createdAt: new Date().toISOString(), broadcaster: { username: "Bea" } }];
    render(<StreamingPage />);
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    fireEvent.click(screen.getByRole("button", { name: "Accept fixture offer" }));
    fireEvent.click(await screen.findByText("A public concert"));
    await screen.findByTestId("fixture-capture");
    fireEvent.click(screen.getByRole("button", { name: "Learning Lab" }));
    expect(screen.getByLabelText("Training data")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    expect(screen.getByText("Accepted fixture transfer")).toBeVisible();
    expect(fixture.fileMount).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Leave fixture session" }));
    await waitFor(() => expect(screen.queryByTestId("fixture-capture")).not.toBeInTheDocument());
    expect(screen.getByText("Accepted fixture transfer")).toBeVisible();
    expect(fixture.fileClose).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Training data")).not.toBeInTheDocument();
    expect(fixture.tip).not.toHaveBeenCalled();
  });
  it("recovers a catalogue-card tip after leaving the browse tab", async () => {
    fixture.live = [{ id: "live-room", title: "A public concert", status: "live", isPublic: true,
      viewerCount: 1, quality: "720p", createdAt: new Date().toISOString(), broadcaster: { username: "Bea" } }];
    fixture.tip.mockReturnValueOnce("lose");
    render(<StreamingPage />);
    fireEvent.click(await screen.findByTestId("button-tip-live-room"));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Tip amount (sats)" }), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm tip of 25 sats" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByTestId("tab-mine"));
    fireEvent.click(await screen.findByRole("button", { name: "Retry same tip" }));
    await waitFor(() => expect(fixture.tip).toHaveBeenCalledTimes(2));
    expect(fixture.tip.mock.calls[0][0]).toEqual(fixture.tip.mock.calls[1][0]);
  });

  it("keeps the active viewer open while wallet navigation and explicitly confirmed tips are available", async () => {
    fixture.live = [{ id: "live-room", title: "A public concert", status: "live", isPublic: true,
      viewerCount: 1, quality: "720p", createdAt: new Date().toISOString(), broadcaster: { username: "Bea" } }];
    render(<StreamingPage />);
    fireEvent.click(await screen.findByText("A public concert"));
    expect(await screen.findByTestId("fixture-capture")).toBeInTheDocument();
    expect(screen.getByTestId("live-open-wallet")).toHaveAttribute("target", "_blank");
    expect(fixture.tip).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Tip Bea" }));
    const amount = screen.getByRole("spinbutton", { name: "Tip amount (sats)" });
    fireEvent.change(amount, { target: { value: "1.5" } });
    expect(screen.getByRole("button", { name: /Confirm tip/ })).toBeDisabled();
    fireEvent.change(amount, { target: { value: "1001" } });
    expect(screen.getByRole("button", { name: /Confirm tip/ })).toBeDisabled();
    fireEvent.change(amount, { target: { value: "25" } });
    expect(fixture.tip).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm tip of 25 sats" }));
    await waitFor(() => expect(fixture.tip).toHaveBeenCalledExactlyOnceWith({
      recipientUsername: "Bea", amountSats: 25, memo: "⚡ Tip on stream", requestId: expect.any(String),
    }));
  });
  it("discovers invited pending rooms without offering an implicit join", async () => {
    fixture.invited = [{ id: "pending-1", title: "Workshop", broadcasterId: "host", isPublic: false, status: "pending" }];
    render(<StreamingPage />);
    expect(await screen.findByTestId("invited-room-pending-1")).toHaveTextContent("Waiting for the broadcaster to start");
    expect(screen.queryByTestId("button-join-invited-pending-1")).not.toBeInTheDocument();
  });

  it("clears the prior account's private room results when the signed-in account changes", async () => {
    fixture.invited = [{ id: "account-a-room", title: "A private room", broadcasterId: "host", isPublic: false, status: "live" }];
    fixture.mine = [{ id: "account-a-owned", title: "A's pending room", status: "pending", isPublic: false, viewerCount: 0, quality: "720p", createdAt: new Date().toISOString() }];
    const view = render(<StreamingPage />);
    expect(await screen.findByTestId("invited-room-account-a-room")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("tab-mine"));
    expect(await screen.findByTestId("card-my-stream-account-a-owned")).toBeInTheDocument();
    fixture.user = { id: "account-b", username: "Bea" };
    fixture.invited = [];
    fixture.mine = [];
    view.rerender(<StreamingPage />);
    await waitFor(() => expect(screen.queryByTestId("invited-room-account-a-room")).not.toBeInTheDocument());
    expect(screen.queryByTestId("card-my-stream-account-a-owned")).not.toBeInTheDocument();
  });

  it("opens the canonical private creation form for the P2P deep link", async () => {
    window.history.replaceState({}, "", "/streaming?create=private");
    render(<StreamingPage />);
    expect(await screen.findByTestId("input-stream-title")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Browse recipient directory" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose who to call" })).toBeInTheDocument();
    expect(screen.getByTestId("input-broadcast-address")).toBeInTheDocument();
  });

  it("opens public setup from the wallet without starting a broadcast or spending sats", async () => {
    window.history.replaceState({}, "", "/streaming?create=public");
    render(<StreamingPage />);
    expect(await screen.findByTestId("input-stream-title")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Public stream" })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByTestId("input-broadcast-address")).not.toBeInTheDocument();
    expect(screen.queryByTestId("fixture-capture")).not.toBeInTheDocument();
    const calls = vi.mocked(fetch).mock.calls;
    expect(calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });

  it("updates public and private setup when navigating without remounting", async () => {
    window.history.replaceState({}, "", "/streaming?create=public");
    const view = render(<StreamingPage />);
    expect(await screen.findByTestId("switch-public")).toHaveAttribute("aria-checked", "true");
    window.history.replaceState({}, "", "/streaming?create=private");
    view.rerender(<StreamingPage />);
    expect(screen.getByTestId("switch-public")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByTestId("input-broadcast-address")).toBeInTheDocument();
    expect(screen.queryByTestId("fixture-capture")).not.toBeInTheDocument();
  });

  it("passes the selected screen source to capture only after all private invitations succeed", async () => {
    window.history.replaceState({}, "", "/streaming?create=private");
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") calls.push(url);
      if (url === "/api/streams") return response({ stream:{id:"new-private-room"} });
      if (url === "/api/p2p/live" || url === "/api/streams/live" || url === "/api/streams/my") return response({streams:[]});
      return response({});
    }));
    render(<StreamingPage />);
    fireEvent.change(await screen.findByTestId("input-stream-title"), {target:{value:"Private screen"}});
    fireEvent.change(screen.getByTestId("select-stream-type"), {target:{value:"screen"}});
    for (const address of ["wnsp://one","wnsp://two"]) {
      fireEvent.change(screen.getByTestId("input-broadcast-address"), {target:{value:address}});
      fireEvent.click(screen.getByRole("button",{name:/^Add$/}));
    }
    fireEvent.click(screen.getByTestId("button-create-stream"));
    expect(await screen.findByTestId("fixture-capture")).toHaveAttribute("data-source","screen");
    expect(calls).toEqual([
      "/api/streams",
      "/api/p2p/live/new-private-room/guests",
      "/api/p2p/live/new-private-room/guests",
    ]);
  });

  it("enables and starts a private livestream once recipients are chosen even without typing a title", async () => {
    window.history.replaceState({}, "", "/streaming?create=private");
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST") calls.push({ url, body: JSON.parse(String(init.body || "{}")) });
      if (url.startsWith("/api/directory/recipients")) {
        return response({ recipients: [{ username: "awa", waveAddress: "wnsp://Ψ(43,17,V)/awa" }], hasMore: false });
      }
      if (url === "/api/streams") return response({ stream: { id: "private-live-room" } });
      if (url === "/api/p2p/live" || url === "/api/streams/live" || url === "/api/streams/my") return response({ streams: [] });
      return response({});
    }));
    render(<StreamingPage />);
    const submit = await screen.findByTestId("button-create-stream");
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Browse recipient directory" }));
    const selectBtn = await screen.findByTestId("recipient-picker-select");
    fireEvent.click(selectBtn);
    expect(submit).toBeEnabled();
    expect(submit).toHaveTextContent("Start Private Livestream (1 invited)");
    fireEvent.click(submit);
    expect(await screen.findByTestId("fixture-capture")).toBeInTheDocument();
    expect(calls).toEqual([
      { url: "/api/streams", body: { title: "Private livestream", isPublic: false, streamType: "camera" } },
      { url: "/api/p2p/live/private-live-room/guests", body: { address: "wnsp://Ψ(43,17,V)/awa" } },
    ]);
  });

  it("prepares a private call immediately from /streaming?create=call&recipient= without searching the directory again", async () => {
    window.history.replaceState({}, "", `/streaming?create=call&recipient=${encodeURIComponent("wnsp://Ψ(43,17,V)/awa")}`);
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST") calls.push({ url, body: JSON.parse(String(init.body || "{}")) });
      if (url === "/api/streams") return response({ stream: { id: "direct-call-room" } });
      if (url === "/api/p2p/live" || url === "/api/streams/live" || url === "/api/streams/my") return response({ streams: [] });
      return response({});
    }));
    render(<StreamingPage />);
    expect(await screen.findByTestId("fixture-capture")).toBeInTheDocument();
    expect(calls).toEqual([
      { url: "/api/streams", body: { title: "Private call", isPublic: false, streamType: "camera" } },
      { url: "/api/p2p/live/direct-call-room/guests", body: { address: "wnsp://Ψ(43,17,V)/awa" } },
    ]);
  });

  it("pre-populates multiple private livestream recipients from URL query params", async () => {
    const qs = new URLSearchParams();
    qs.set("create", "private");
    qs.append("recipient", "wnsp://Ψ(43,17,V)/awa");
    qs.append("recipient", "wnsp://Ψ(12,4,H)/kai");
    window.history.replaceState({}, "", `/streaming?${qs.toString()}`);
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST") calls.push({ url, body: JSON.parse(String(init.body || "{}")) });
      if (url === "/api/streams") return response({ stream: { id: "multi-live-room" } });
      if (url === "/api/p2p/live" || url === "/api/streams/live" || url === "/api/streams/my") return response({ streams: [] });
      return response({});
    }));
    render(<StreamingPage />);
    const submit = await screen.findByTestId("button-create-stream");
    expect(submit).toBeEnabled();
    expect(submit).toHaveTextContent("Start Private Livestream (2 invited)");
    fireEvent.click(submit);
    expect(await screen.findByTestId("fixture-capture")).toBeInTheDocument();
    expect(calls).toEqual([
      { url: "/api/streams", body: { title: "Private livestream", isPublic: false, streamType: "camera" } },
      { url: "/api/p2p/live/multi-live-room/guests", body: { address: "wnsp://Ψ(43,17,V)/awa" } },
      { url: "/api/p2p/live/multi-live-room/guests", body: { address: "wnsp://Ψ(12,4,H)/kai" } },
    ]);
  });

  it("retries remaining grants for the saved room instead of creating a duplicate after reload", async () => {
    window.sessionStorage.setItem("nexusos:broadcast-pending:account-a", JSON.stringify({
      id: "saved-room", title: "Saved private room", addresses: ["wnsp://one", "wnsp://two"], invited: ["wnsp://one"],
    }));
    window.history.replaceState({}, "", "/streaming?create=private");
    const view = render(<StreamingPage />);
    expect(await screen.findByTestId("broadcast-invite-retry")).toHaveTextContent("1 of 2 invited");
    fireEvent.click(screen.getByRole("button", { name: "Retry remaining invitations" }));
    await waitFor(() => {
      const calls = (fetch as ReturnType<typeof vi.fn>).mock.calls;
      expect(calls.some(([url, init]) => url === "/api/p2p/live/saved-room/guests" && JSON.parse((init as RequestInit).body as string).address === "wnsp://two")).toBe(true);
      expect(calls.filter(([url, init]) => url === "/api/streams" && (init as RequestInit).method === "POST")).toHaveLength(0);
    });
    view.unmount();
  });

  it("clears saved invitation recovery when the account changes", async () => {
    window.sessionStorage.setItem("nexusos:broadcast-pending:account-a", JSON.stringify({
      id: "saved-room", title: "Saved private room", addresses: ["wnsp://one"], invited: [],
    }));
    window.history.replaceState({}, "", "/streaming?create=private");
    const view = render(<StreamingPage />);
    expect(await screen.findByTestId("broadcast-invite-retry")).toBeInTheDocument();
    fixture.user = { id: "account-b", username: "Bea" };
    view.rerender(<StreamingPage />);
    await waitFor(() => expect(window.sessionStorage.getItem("nexusos:broadcast-pending:account-a")).toBeNull());
    expect(screen.queryByTestId("broadcast-invite-retry")).not.toBeInTheDocument();
  });
});
