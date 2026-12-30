import { describe, expect, it, vi } from "vitest";
import { createUnicodeNameSearchClient } from "./unicode-name-search-client";

class FakeWorker {
  onmessage: ((event: any) => void) | null = null;
  onerror: ((event: any) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminate = vi.fn();
  postMessage = vi.fn();
  respond(id: number, page = { points: [0x13000], total: 1 }, version = "17.0.0") {
    this.onmessage?.({ data: { id, page, version } });
  }
}
function fixture() {
  const workers: FakeWorker[] = [];
  const create = vi.fn(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  });
  return { workers, create, client: createUnicodeNameSearchClient("17.0.0", create) };
}
describe("Unicode worker lifecycle", () => {
  it("reuses a completed worker for paging, ignores unknown IDs and rejects version drift", async () => {
    const { client, workers, create } = fixture();
    const first = client.search("CUNEIFORM", 0);
    workers[0].respond(999);
    workers[0].respond(1);
    await expect(first).resolves.toEqual({ points: [0x13000], total: 1 });
    const next = client.search("CUNEIFORM", 64);
    expect(create).toHaveBeenCalledTimes(1);
    expect(workers[0].postMessage).toHaveBeenLastCalledWith({ id: 2, query: "CUNEIFORM", offset: 64 });
    workers[0].respond(2, undefined, "16.0.0");
    await expect(next).rejects.toThrow("version mismatch");
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    client.dispose();
  });
  it("terminates superseded work; old responses and old errors cannot settle a newer request", async () => {
    const { client, workers } = fixture();
    const first = client.search("CJK", 0);
    const rejected = expect(first).rejects.toMatchObject({ name: "AbortError" });
    const next = client.search("SNOWMAN", 0);
    await rejected;
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    workers[0].respond(1);
    workers[0].onerror?.({ preventDefault() {} });
    workers[0].onmessageerror?.();
    expect(workers[1].terminate).not.toHaveBeenCalled();
    workers[1].respond(3, { points: [0x2603], total: 1 });
    await expect(next).resolves.toEqual({ points: [0x2603], total: 1 });
    client.dispose();
  });
  it("cancels and disposes pending work and can start again", async () => {
    const { client, workers } = fixture();
    for (const action of [client.cancel, client.dispose]) {
      const result = client.search("CJK", 0);
      const rejected = expect(result).rejects.toMatchObject({ name: "AbortError" });
      action();
      await rejected;
      expect(workers.at(-1)!.terminate).toHaveBeenCalledOnce();
    }
    expect(workers).toHaveLength(2);
  });
  it("reports unavailable workers without synchronous fallback and permits retry", async () => {
    const create = vi.fn((): Worker => { throw Error("CSP denial"); });
    const client = createUnicodeNameSearchClient("17.0.0", create);
    await expect(client.search("CJK", 0)).rejects.toThrow("worker unavailable");
    await expect(client.search("CJK", 0)).rejects.toThrow("worker unavailable");
    expect(create).toHaveBeenCalledTimes(2);
  });
  it("handles worker execution, decoding and search errors", async () => {
    const { client, workers } = fixture();
    const first = client.search("CJK", 0);
    workers[0].onerror?.({ preventDefault() {} });
    await expect(first).rejects.toThrow("worker unavailable");
    const second = client.search("CJK", 0);
    workers[1].onmessageerror?.();
    await expect(second).rejects.toThrow("could not be read");
    const third = client.search("CJK", 0);
    workers[2].onmessage?.({ data: { id: 3, error: "Invalid name search page" } });
    await expect(third).rejects.toThrow("Invalid name search page");
    expect(workers.every(worker => worker.terminate.mock.calls.length === 1)).toBe(true);
  });
});
