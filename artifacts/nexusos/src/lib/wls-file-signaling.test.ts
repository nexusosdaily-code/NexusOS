import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendWlsSignal, WlsFileHttpError } from "./wls-file-signaling";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("WLS connection message delivery", () => {
  it("retries transient failures and requires a positive confirmation", async () => {
    const send = vi.fn()
      .mockRejectedValueOnce(new WlsFileHttpError("busy", 503))
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ ok: true });
    const sent = sendWlsSignal(send, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(750);
    await expect(sent).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(3);
  });

  it.each([400, 401, 403, 409, 429])("does not retry HTTP %s", async status => {
    const problem = new WlsFileHttpError("request rejected", status);
    const send = vi.fn().mockRejectedValue(problem);
    await expect(sendWlsSignal(send, new AbortController().signal)).rejects.toBe(problem);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("bounds a hanging request and aborts retries if the transfer is closed", async () => {
    const transfer = new AbortController();
    const send = vi.fn((signal: AbortSignal) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }));
    const sent = expect(sendWlsSignal(send, transfer.signal)).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(3250);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][0].aborted).toBe(true);
    transfer.abort();
    await vi.runAllTimersAsync();
    await sent;
    expect(send).toHaveBeenCalledTimes(2);
  });
});
