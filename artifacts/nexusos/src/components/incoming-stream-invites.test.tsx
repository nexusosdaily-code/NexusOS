// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import IncomingPrivateCalls from "./IncomingPrivateCalls";

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "guest" } }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); });

it("alerts an invited viewer to a live private stream and can be dismissed", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
    url === "/api/stream-invitations" ? { streams: [{ streamId: "room-1", host: "Aroha" }] } : { invitations: [] },
  ))));
  render(<IncomingPrivateCalls />);
  await screen.findByText("Aroha invited you to a private livestream");
  expect(screen.getByRole("link", { name: /Watch stream/ }).getAttribute("href")).toBe("/streaming/room-1");
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  await waitFor(() => expect(screen.queryByText("Aroha invited you to a private livestream")).toBeNull());
});
