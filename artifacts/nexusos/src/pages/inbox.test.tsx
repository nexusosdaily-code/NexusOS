// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import InboxPage from "./inbox";

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "user-1", username: "founder" }, isLoading: false }),
}));
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));
vi.mock("@/lib/queryClient", () => ({
  getAuthHeaders: () => ({}),
}));
const setLocationMock = vi.fn();
vi.mock("wouter", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
  useLocation: () => ["/inbox", setLocationMock],
}));

const ok = (payload: unknown) => ({ ok: true, json: async () => payload }) as Response;

function renderInbox() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <InboxPage />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  setLocationMock.mockReset();
  vi.unstubAllGlobals();
});

class MockWebSocket {
  onmessage: ((ev: MessageEvent) => void) | null = null;
  close = vi.fn();
}

describe("InboxPage directory-only messaging", () => {
  it("replaces phone-number prompts with Search Directory and sends requests by username", async () => {
    const postCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("WebSocket", MockWebSocket);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST") {
        postCalls.push({ url, body: JSON.parse(String(init.body || "{}")) });
      }
      if (url === "/api/auth/me") return ok({ user: { id: "user-1", username: "founder" } });
      if (url === "/api/friends") return ok({ friends: [], pendingRequests: [], sentRequests: [] });
      if (url.startsWith("/api/directory/recipients")) {
        return ok({ recipients: [{ username: "awa", waveAddress: "wnsp://Ψ(43,17,V)/awa" }], hasMore: false });
      }
      if (url === "/api/friends/request") {
        return ok({ message: "Friend request sent", friendship: { id: "fr-1", status: "pending" } });
      }
      return ok({});
    }));

    renderInbox();

    expect(screen.queryByTestId("input-add-phone")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/phone number/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/add a friend by phone number/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/add friends by phone number/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("recipient-picker-open"));
    const selectBtn = await screen.findByTestId("recipient-picker-select");
    fireEvent.click(selectBtn);

    await waitFor(() => {
      expect(postCalls).toEqual([
        { url: "/api/friends/request", body: { phoneNumber: "awa" } },
      ]);
    });
  });

  it("opens an existing contact directly when chosen from the directory", async () => {
    const postCalls: string[] = [];
    vi.stubGlobal("WebSocket", MockWebSocket);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST") postCalls.push(url);
      if (url === "/api/auth/me") return ok({ user: { id: "user-1", username: "founder" } });
      if (url === "/api/friends") {
        return ok({
          friends: [{ id: "fr-1", userId: "user-2", username: "awa", wavelength: "520" }],
          pendingRequests: [],
          sentRequests: [],
        });
      }
      if (url.startsWith("/api/directory/recipients")) {
        return ok({ recipients: [{ username: "awa", waveAddress: "wnsp://Ψ(43,17,V)/awa" }], hasMore: false });
      }
      if (url === "/api/messages/thread/user-2") {
        return ok({ messages: [], contact: { id: "user-2", username: "awa" } });
      }
      return ok({});
    }));

    renderInbox();
    await screen.findByTestId("contact-user-2");

    fireEvent.click(screen.getByTestId("recipient-picker-open"));
    const selectBtn = await screen.findByTestId("recipient-picker-select");
    fireEvent.click(selectBtn);

    expect(await screen.findByPlaceholderText("Message awa…")).toBeInTheDocument();
    expect(postCalls).toEqual([]);

    fireEvent.click(screen.getByTestId("btn-thread-private-call"));
    await waitFor(() => {
      expect(setLocationMock).toHaveBeenCalledWith(
        `/streaming?create=call&lane=video&recipient=${encodeURIComponent("wnsp://Ψ(43,17,V)/awa")}`,
      );
    });
  });

  it("invites multiple selected contacts straight into a private livestream without re-searching", async () => {
    vi.stubGlobal("WebSocket", MockWebSocket);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/auth/me") return ok({ user: { id: "user-1", username: "founder" } });
      if (url === "/api/friends") {
        return ok({
          friends: [
            { id: "fr-1", userId: "user-2", username: "awa", wavelength: "520" },
            { id: "fr-2", userId: "user-3", username: "kai", wavelength: "610" },
          ],
          pendingRequests: [],
          sentRequests: [],
        });
      }
      if (url === "/api/directory/recipients?q=awa") {
        return ok({ recipients: [{ username: "awa", waveAddress: "wnsp://Ψ(43,17,V)/awa" }], hasMore: false });
      }
      if (url === "/api/directory/recipients?q=kai") {
        return ok({ recipients: [{ username: "kai", waveAddress: "wnsp://Ψ(12,4,H)/kai" }], hasMore: false });
      }
      return ok({});
    }));

    renderInbox();
    await screen.findByTestId("contact-user-2");
    fireEvent.click(screen.getByTestId("btn-toggle-multi-invite"));
    fireEvent.click(screen.getByTestId("contact-user-2"));
    fireEvent.click(screen.getByTestId("contact-user-3"));
    fireEvent.click(screen.getByTestId("btn-launch-multi-livestream"));

    const expected = new URLSearchParams();
    expected.set("create", "private");
    expected.append("recipient", "wnsp://Ψ(43,17,V)/awa");
    expected.append("recipient", "wnsp://Ψ(12,4,H)/kai");
    await waitFor(() => {
      expect(setLocationMock).toHaveBeenCalledWith(`/streaming?${expected.toString()}`);
    });
  });
});
