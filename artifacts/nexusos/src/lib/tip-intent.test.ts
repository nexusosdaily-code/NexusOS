import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearTipIntent, confirmTipIntent, loadTipIntent, saveTipIntent, type TipIntent } from "./tip-intent";

const intent: TipIntent = { requestId: "fixture-tip-intent-001", recipientUsername: "Bea", amountSats: 100, memo: "tip" };
const receipt = () => ({ ok: true, requestId: intent.requestId, amountSats: 100, memo: "tip" });
beforeEach(() => sessionStorage.clear());
afterEach(() => vi.unstubAllGlobals());

it.each(["network", "body", "invalid", "503"])("retains the exact intent after a lost %s confirmation", async fault => {
  const send = vi.fn().mockImplementationOnce(async () => {
    if (fault === "network") throw new Error("Connection lost");
    if (fault === "body") return { ok: true, json: async () => { throw new Error("Cut off"); } };
    return new Response(JSON.stringify(fault === "503" ? { outcome: "unknown" } : { ok: true }), { status: fault === "503" ? 503 : 200 });
  }).mockResolvedValueOnce(new Response(JSON.stringify(receipt())));
  vi.stubGlobal("fetch", send);
  await expect(confirmTipIntent("a", intent)).rejects.toThrow();
  expect(loadTipIntent("a")).toEqual(intent);
  expect(loadTipIntent("b")).toBeNull();
  await confirmTipIntent("a", loadTipIntent("a")!);
  expect(send.mock.calls[0][1].body).toBe(send.mock.calls[1][1].body);
  expect(send.mock.calls.map(call => call[1].headers["Idempotency-Key"])).toEqual([intent.requestId, intent.requestId]);
  expect(loadTipIntent("a")).toBeNull();
});

it("does not replace unresolved fields, and clearing another identity does not erase it", async () => {
  saveTipIntent("a", intent);
  const send = vi.fn(); vi.stubGlobal("fetch", send);
  await expect(confirmTipIntent("a", { ...intent, amountSats: 200 })).rejects.toThrow("Resolve");
  clearTipIntent("a", "other");
  expect(loadTipIntent("a")).toEqual(intent);
  expect(send).not.toHaveBeenCalled();
});

it("fails before sending when persistence is unavailable", async () => {
  vi.spyOn(sessionStorage, "setItem").mockImplementationOnce(() => { throw new Error("Storage blocked"); });
  const send = vi.fn(); vi.stubGlobal("fetch", send);
  await expect(confirmTipIntent("a", intent)).rejects.toThrow("Storage blocked");
  expect(send).not.toHaveBeenCalled();
});
