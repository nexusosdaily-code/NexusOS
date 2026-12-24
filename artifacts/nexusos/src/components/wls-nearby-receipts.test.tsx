import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { OFFLINE_PROFILE, OFFLINE_SOURCE } from "@shared/wls-offline";
import { WlsFileWorkspace } from "./wls-file-workspace";

const id = (n: number) => `10000000-0000-4000-8000-00000000000${n}`;
const offline = {
  id: id(1), receiptId: id(2), name: "pilot-fixture.bin", size: 12, digest: "1".repeat(64),
  profile: OFFLINE_PROFILE, source: OFFLINE_SOURCE, programHash: "2".repeat(64), cycles: 5,
  senderId: "test-sender", recipientId: "test-recipient", serverAcceptedAt: "2026-11-24T01:00:00.000Z",
  deviceReported: { approved: 1, accepted: 2, verified: 3, acknowledged: 4 },
};
const block = { number: 4, id: id(3), receiptId: offline.receiptId, hash: "3".repeat(64),
  previousHash: "0".repeat(64), commitment: "4".repeat(64), integrity: "linkage_checked" };

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("shows the original nearby receipt, requires explicit inclusion and hides the server result offline", async () => {
  let online = true, included = false;
  vi.stubGlobal("navigator", { get onLine() { return online; } });
  const values = () => ({ offline, block: included ? block : null, canInclude: !included });
  const fetchMock = vi.fn(async (url: string, options: RequestInit) => {
    if (url.endsWith("/include")) {
      expect(new Headers(options.headers).get("X-WLS-Owner")).toBe(offline.senderId);
      expect(JSON.parse(String(options.body))).toEqual({ permission: true });
      included = true;
      return Response.json(values());
    }
    if (url.endsWith(`/receipts/${offline.receiptId}`)) return Response.json(values());
    if (url.endsWith("/nearby-receipts")) return Response.json([values()]);
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<WlsFileWorkspace ownerId={offline.senderId} openedReceipt={offline.receiptId} openNearby />);
  expect(screen.getByText(/native BLE testing are stopped unless the founder explicitly restarts them/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Bluetooth stopped · retained guidance" })).toHaveAttribute("href", "/p2p-terminal#pilot-setup");
  expect(await screen.findByText(offline.id)).toBeVisible();
  expect(await screen.findByText(/Operation .*Private receipt saved · Read while connected/)).toBeVisible();
  const include = screen.getByRole("button", { name: "Include in Explorer" });
  expect(include).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: /approve public inclusion/ }));
  fireEvent.click(include);
  expect(await screen.findByRole("link", { name: "Open exact block #4 in Explorer" }))
    .toHaveAttribute("href", `/nexus-explorer?view=blocks&type=block&id=${block.id}`);
  expect(await screen.findByText(/Operation .*Included · Read while connected/)).toBeVisible();
  online = false;
  fireEvent(window, new Event("offline"));
  expect(await screen.findByText("Offline. Reconnect to check the current private receipt.")).toBeVisible();
  expect(screen.queryByText(offline.id)).not.toBeInTheDocument();
  expect(screen.queryByText(/Read while connected/)).not.toBeInTheDocument();
  online = true;
  fireEvent(window, new Event("online"));
  expect(await screen.findByRole("link", { name: "Open exact block #4 in Explorer" })).toBeVisible();
  expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/include"))).toHaveLength(1);
  expect(fetchMock.mock.calls.some(([url]) => /\/(admit|signal|recover)\//.test(url))).toBe(false);
});
