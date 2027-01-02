// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShareToNostrButton, liveNostrText, promoNostrText } from "./share-to-nostr";

const fixture = vi.hoisted(() => ({ role: "admin", post: vi.fn() }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { role: fixture.role } }) }));
vi.mock("@/lib/queryClient", () => ({ apiRequest: fixture.post }));

afterEach(() => { cleanup(); fixture.role = "admin"; fixture.post.mockReset(); });

describe("Share to Nostr", () => {
  it("is hidden from members", () => {
    fixture.role = "user";
    render(<ShareToNostrButton text="hello" testId="share" />);
    expect(screen.queryByTestId("share")).toBeNull();
  });

  it("posts the edited wording only after confirmation, and only once", async () => {
    fixture.post.mockResolvedValue({ json: async () => ({ relays: ["a"] }) });
    render(<ShareToNostrButton text="draft" testId="share" />);
    fireEvent.click(screen.getByTestId("share"));
    expect(fixture.post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId("input-share-nostr"), { target: { value: "final words" } });
    fireEvent.click(screen.getByTestId("button-share-nostr-post"));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Posted."));
    expect(screen.getByTestId("button-share-nostr-post")).toBeDisabled();
    expect(fixture.post).toHaveBeenCalledExactlyOnceWith("POST", "/api/nostr/publish", { kind: "note", content: "final words" });
  });

  it("does not claim success when the post cannot be confirmed", async () => {
    fixture.post.mockRejectedValue(new Error("network"));
    render(<ShareToNostrButton text="draft" testId="share" />);
    fireEvent.click(screen.getByTestId("share"));
    fireEvent.click(screen.getByTestId("button-share-nostr-post"));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("couldn't confirm"));
  });

  it("links the stream and the promo media", () => {
    expect(liveNostrText({ id: "a b", title: "Demo" })).toContain("https://wnsp.io/live/a%20b");
    const text = promoNostrText({ id: "p1", title: "T", message: "M", hasMedia: true, expiresAt: "2027-01-05T00:00:00Z" });
    expect(text).toContain("https://wnsp.io/api/public-broadcasts/media/p1");
    expect(text).toContain("until 05 Jan 2027");
  });
});
