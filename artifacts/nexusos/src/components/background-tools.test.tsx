import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import FriendRequestNotifier from "./FriendRequestNotifier";

const mocks = vi.hoisted(() => ({
  authenticated: false,
  toast: vi.fn(),
  invalidateQueries: vi.fn(),
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ isAuthenticated: mocks.authenticated }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  mocks.authenticated = false;
});

describe("lazy background app tools", () => {
  it("does not open notification signaling for an anonymous visitor", () => {
    const socket = vi.fn();
    vi.stubGlobal("WebSocket", socket);
    render(<FriendRequestNotifier />);
    expect(socket).not.toHaveBeenCalled();
  });

  it("still delivers authenticated friend notifications and closes on unmount", () => {
    mocks.authenticated = true;
    const socket = { onmessage: null as null | ((event: { data: string }) => void), close: vi.fn() };
    const createSocket = vi.fn(function () { return socket; });
    vi.stubGlobal("WebSocket", createSocket);
    const { unmount } = render(<FriendRequestNotifier />);
    expect(createSocket).toHaveBeenCalledWith(expect.stringMatching(/\/ws\/signaling$/));
    socket.onmessage!({ data: JSON.stringify({ type: "friend_request", from: { username: "Fixture" } }) });
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["/api/friends"] });
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ description: "Fixture wants to connect" }));
    unmount();
    expect(socket.close).toHaveBeenCalledOnce();
  });

  it("keeps lazy-loading boundaries and no floating Telegram button", () => {
    const app = readFileSync("client/src/App.tsx", "utf8");
    expect(app).toContain(`const FriendRequestNotifier = lazy(() => import("@/components/FriendRequestNotifier"))`);
    expect(app).not.toContain("function FriendRequestNotifier(");
    expect(app).toContain(`<Suspense fallback={null}><FriendRequestNotifier /></Suspense>`);
    // Telegram now lives in the Explore menu so it never covers page controls on phones.
    expect(app).not.toContain("TelegramFloat");
  });
});
