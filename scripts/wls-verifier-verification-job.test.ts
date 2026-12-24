import { afterEach, describe, expect, it, vi } from "vitest";
import { verificationJob, VERIFICATION_DEADLINE_MS } from "../artifacts/wls-verifier/src/verification-job";
import type { ProofView } from "../shared/wls-portable-proof";

const view = {kind: "file", authenticity: "verified"} as ProofView;
const keyId = "a".repeat(64);
const file = {} as File;
function harness() {
  const worker = {postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null, onmessageerror: null};
  const send = (data: unknown) => (worker.onmessage as unknown as (e: unknown) => Promise<void>)({data});
  const create = () => worker as unknown as Worker;
  return {worker, send, create};
}
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => {resolve = r;});
  return {promise, resolve};
};
afterEach(() => vi.useRealTimers());

describe("bounded whole-proof worker ownership", () => {
  it("sends only a File, relays one issuer lookup and terminates on acceptance", async () => {
    const h = harness(), pin = {spki:"public", kind:"synthetic" as const, notBefore:"date"};
    const lookup = vi.fn(async () => pin), accept = vi.fn(async () => view);
    const result = verificationJob(h.create, file, lookup, accept);
    expect(h.worker.postMessage).toHaveBeenCalledExactlyOnceWith({type:"verify", file});
    await h.send({type:"pin", keyId});
    expect(lookup).toHaveBeenCalledExactlyOnceWith(keyId);
    expect(h.worker.postMessage).toHaveBeenLastCalledWith({type:"pin", pin});
    await h.send({type:"verified", view});
    expect(await result).toBe(view);
    expect(h.worker.terminate).toHaveBeenCalled();
  });
  it("does not start an already cancelled request", async () => {
    const h = harness(), ac = new AbortController(); ac.abort();
    const create = vi.fn(h.create);
    await expect(verificationJob(create, file, async () => undefined, async () => view, ac.signal)).rejects.toThrow(/cancelled/);
    expect(create).not.toHaveBeenCalled();
  });
  it.each(["pin", "accept"] as const)("ignores late %s completion after cancellation", async phase => {
    const h = harness(), ac = new AbortController(), held = deferred<undefined>();
    const accept = vi.fn(async () => {if (phase === "accept") await held.promise; return view;});
    const result = verificationJob(h.create, file, async () => {if (phase === "pin") await held.promise; return undefined;}, accept, ac.signal);
    const rejected = expect(result).rejects.toThrow(/cancelled/);
    const lookup = h.send({type:"pin", keyId});
    if (phase === "accept") {await lookup; void h.send({type:"verified", view});}
    ac.abort(); await rejected;
    held.resolve(undefined); await lookup; await Promise.resolve();
    expect(h.worker.terminate).toHaveBeenCalled();
    if (phase === "pin") {
      expect(h.worker.postMessage).toHaveBeenCalledTimes(1);
      expect(accept).not.toHaveBeenCalled();
    }
  });
  it.each(["startup", "pin", "accept"] as const)("includes %s stalls in the deadline", async phase => {
    vi.useFakeTimers();
    const h = harness(), held = deferred<undefined>();
    const result = verificationJob(h.create, file, async () => {if (phase === "pin") await held.promise; return undefined;},
      async () => {await held.promise; return view;});
    const rejected = expect(result).rejects.toThrow(/time limit/);
    if (phase !== "startup") {
      const lookup = h.send({type:"pin", keyId});
      if (phase === "accept") {await lookup; void h.send({type:"verified", view});}
    }
    await vi.advanceTimersByTimeAsync(VERIFICATION_DEADLINE_MS);
    await rejected;
    expect(h.worker.terminate).toHaveBeenCalled();
    held.resolve(undefined);
  });
  it.each(["pin", "accept"] as const)(
    "repeated pending %s approvals cannot affect a newer owner after cancellation", async phase => {
      vi.useFakeTimers();
      const pending: Array<{release: () => void; handler: Promise<void>; worker: ReturnType<typeof harness>["worker"]}> = [];
      const freshView = {...view, issuer:"synthetic"} as ProofView;
      for (let index = 0; index < 24; index++) {
        const h = harness(), ac = new AbortController();
        let release!: () => void;
        const delay = new Promise<void>((resolve, reject) => {
          release = () => index % 2 ? reject(new Error("late read failure")) : resolve();
        });
        const accept = vi.fn(async () => {if (phase === "accept") await delay; return view;});
        const result = verificationJob(h.create, file,
          async () => {if (phase === "pin") await delay; return undefined;}, accept, ac.signal);
        const rejected = expect(result).rejects.toThrow(/cancelled/);
        let handler = h.send({type:"pin", keyId});
        if (phase === "accept") {
          await handler;
          handler = h.send({type:"verified", view});
          expect(accept).toHaveBeenCalledTimes(1);
        } else expect(accept).not.toHaveBeenCalled();
        ac.abort(); await rejected;
        expect(h.worker.terminate).toHaveBeenCalled();
        pending.push({release, handler, worker:h.worker});
      }
      const fresh = harness();
      const accepted = vi.fn(async () => freshView);
      const result = verificationJob(fresh.create, file, async () => undefined, accepted);
      await fresh.send({type:"pin", keyId});
      await fresh.send({type:"verified", view:freshView});
      expect(await result).toBe(freshView);
      for (const entry of pending) entry.release();
      await Promise.all(pending.map(entry => entry.handler));
      for (const entry of pending) {
        expect(entry.worker.postMessage).toHaveBeenCalledTimes(phase === "pin" ? 1 : 2);
      }
      expect(await result).toBe(freshView);
      expect(accepted).toHaveBeenCalledExactlyOnceWith({type:"verified", view:freshView});
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it("refuses a changed/expired trust checkpoint after crypto completes", async () => {
    const h = harness();
    const result = verificationJob(h.create, file, async () => undefined, async () => {throw new Error("Issuer trust changed or expired.");});
    const rejected = expect(result).rejects.toThrow(/trust changed or expired/);
    await h.send({type:"pin", keyId}); await h.send({type:"verified", view});
    await rejected;
    expect(h.worker.terminate).toHaveBeenCalled();
  });
  it.each(["onerror", "onmessageerror"] as const)("fails closed on %s", async event => {
    const h = harness();
    const result = verificationJob(h.create, file, async () => undefined, async () => view);
    const rejected = expect(result).rejects.toThrow();
    (h.worker[event] as unknown as () => void)(); await rejected;
    expect(h.worker.terminate).toHaveBeenCalled();
  });
  it("rejects malformed/out-of-order worker messages", async () => {
    const h = harness(), accept = vi.fn(async () => view);
    const result = verificationJob(h.create, file, async () => undefined, accept);
    const rejected = expect(result).rejects.toThrow(/invalid response/);
    await h.send({type:"verified", view}); await rejected;
    expect(accept).not.toHaveBeenCalled();
  });
  it("cleans up if File cloning or worker creation fails without a main-page retry", async () => {
    const h = harness(); h.worker.postMessage.mockImplementation(() => {throw new Error("clone");});
    await expect(verificationJob(h.create, file, async () => undefined, async () => view)).rejects.toThrow(/start/);
    expect(h.worker.terminate).toHaveBeenCalled();
    await expect(verificationJob(() => {throw new Error("CSP");}, file, async () => undefined, async () => view)).rejects.toThrow(/start/);
  });
});
