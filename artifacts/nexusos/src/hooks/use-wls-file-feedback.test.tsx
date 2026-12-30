import { webcrypto } from "node:crypto";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useWlsFileWorkflow } from "./use-wls-file-workflow";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function setup() {
  vi.stubGlobal("crypto", webcrypto);
  const admission = deferred<Response>();
  const fetch = vi.fn((url: string) => url.endsWith("/admit") ? admission.promise
    : Promise.resolve({ ok: true, json: async () => [] } as unknown as Response));
  vi.stubGlobal("fetch", fetch);
  const hook = renderHook(({ owner }) => useWlsFileWorkflow(owner), { initialProps: { owner: "sender" } });
  return { ...hook, admission, fetch };
}
async function ready(hook: ReturnType<typeof setup>) {
  await waitFor(() => expect(hook.result.current.checking).toBe(false));
  act(() => hook.result.current.setRecipient("wnsp://Ψ(42,77,H)/receiver"));
  await act(async () => { await hook.result.current.selectFile(new File(["abc"], "a.txt")); });
  act(() => { hook.result.current.compile(); hook.result.current.setPermission(true); });
  expect(hook.result.current.canRun).toBe(true);
}

describe("WLS action feedback", () => {
  it("stays working throughout a delayed request, then reports request completion only", async () => {
    const hook = setup(); await ready(hook);
    const selection = hook.result.current.selection!;
    let run!: Promise<void>;
    act(() => { run = hook.result.current.run(); });
    expect(hook.result.current.feedback.run.state).toBe("working");
    await act(async () => {
      hook.admission.resolve({ ok: true, json: async () => ({
        ...selection, senderId: "sender", recipientId: "receiver", source: hook.result.current.source,
        programHash: "a".repeat(64), profile: "WLS-CORE/1", cycles: 12, state: "requested",
        acceptedAt: null, verifiedAt: null, acknowledgedAt: null, receiptId: null, block: null,
      }) } as Response);
      await run;
    });
    expect(hook.result.current.feedback.run.state).toBe("success");
    expect(hook.result.current.confirmedRequestId).toBe(selection.id);
    expect(hook.fetch.mock.calls.filter(([url]) => url.endsWith("/admit"))).toHaveLength(1);
  });
  it("does not display success when a request fails", async () => {
    const hook = setup(); await ready(hook);
    let run!: Promise<void>;
    act(() => { run = hook.result.current.run(); });
    await act(async () => { hook.admission.reject(new Error("Network unavailable")); await run; });
    expect(hook.result.current.feedback.run).toEqual({ state: "error", message: "Network unavailable" });
    expect(hook.result.current.error).toBe("Network unavailable");
  });
  it("cannot carry delayed feedback into another account", async () => {
    const hook = setup(); await ready(hook);
    let run!: Promise<void>;
    act(() => { run = hook.result.current.run(); });
    hook.rerender({ owner: "different-owner" });
    await act(async () => { hook.admission.resolve({ ok: true, json: async () => ({ id: "old-request" }) } as Response); await run; });
    expect(hook.result.current.feedback).toEqual({});
    expect(hook.result.current.selection).toBeNull();
  });
});
