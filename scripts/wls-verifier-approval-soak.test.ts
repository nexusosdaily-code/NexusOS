import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { pendingApprovalPlugin } from "./wls-verifier-approval-soak";

const clientPath = resolve("artifacts/wls-verifier/src/verifier-client.ts");
const client = readFileSync(clientPath, "utf8");
function transform(code: string, id = clientPath) {
  const hook = pendingApprovalPlugin().transform;
  if (typeof hook !== "function") throw new Error("Expected a synchronous source transform");
  return hook.call({} as never, code, id);
}

describe("isolated pending-approval fixture boundary", () => {
  it("wraps only the verification client's real trust-read import", () => {
    const transformed = transform(client) as string;
    expect(transformed).toContain("nativeReadTrustCheckpoint()");
    expect(transformed).toContain("await new Promise(resolve => gate.releases.push(resolve))");
    expect(transformed).toContain("const result = await observed");
    expect(transformed).toContain("approved.set(result, checkpoint ?? null)");
    expect(transform(client, resolve("artifacts/wls-verifier/src/verifier-trust-client.ts"))).toBeUndefined();
    expect(transform(client, resolve("artifacts/wls-verifier/src/verification-job.ts"))).toBeUndefined();
    expect(transform(client, resolve("artifacts/wls-verifier/src/verification.worker.ts"))).toBeUndefined();
  });
  it("fails explicitly if source drift would silently remove the pending-approval boundary", () => {
    expect(() => transform("")).toThrow(/real trust-read import/);
    expect(() => transform(client + client)).toThrow(/real trust-read import/);
  });
  it("does not install gates in application sources or change the production deadline", () => {
    expect(client).not.toContain("approvalGate");
    const job = readFileSync(resolve("artifacts/wls-verifier/src/verification-job.ts"), "utf8");
    expect(job).not.toContain("approvalGate");
    expect(job).toContain("VERIFICATION_DEADLINE_MS = 10_000");
  });
  it.each([1, 2])("leaves read %i genuinely pending until explicit release", async remaining => {
    const snapshot = {sequence:1};
    const nativeRead = vi.fn(async () => snapshot);
    const gate = {remaining, entered:0, pending:0, completed:0, releases:[] as Array<(reject: boolean) => void>};
    const code = transform(client) as string;
    const wrapper = code.slice(code.lastIndexOf("async function readTrustCheckpoint()"));
    const read = runInNewContext(wrapper + "\nreadTrustCheckpoint", {
      window:{approvalGate:gate}, nativeReadTrustCheckpoint:nativeRead,
    }) as () => Promise<typeof snapshot>;
    if (remaining === 2) expect(await read()).toBe(snapshot);
    let settled = false;
    const held = read().finally(() => {settled = true;});
    await Promise.resolve(); await Promise.resolve();
    expect(nativeRead).toHaveBeenCalledTimes(remaining);
    expect(gate.entered).toBe(1);
    expect(gate.pending).toBe(1);
    expect(settled).toBe(false);
    gate.releases.splice(0)[0](false);
    expect(await held).toBe(snapshot);
    expect(gate.pending).toBe(0);
    expect(gate.completed).toBe(1);
    expect(gate.releases).toEqual([]);
  });
  it.each(["native", "delayed"] as const)("delivers %s read rejection only after release", async failure => {
    const error = new Error("Native read failed");
    const gate = {remaining:1, entered:0, pending:0, completed:0, releases:[] as Array<(reject: boolean) => void>};
    const code = transform(client) as string;
    const wrapper = code.slice(code.lastIndexOf("async function readTrustCheckpoint()"));
    const read = runInNewContext(wrapper + "\nreadTrustCheckpoint", {
      window:{approvalGate:gate},
      nativeReadTrustCheckpoint:async () => {if (failure === "native") throw error; return {sequence:1};},
    }) as () => Promise<unknown>;
    const result = read();
    const rejected = expect(result).rejects.toThrow(failure === "native" ? "Native read failed" : "Synthetic delayed trust read failed");
    await Promise.resolve(); await Promise.resolve();
    expect(gate.pending).toBe(1);
    gate.releases.splice(0)[0](failure === "delayed");
    await rejected;
    expect(gate.pending).toBe(0);
    expect(gate.completed).toBe(1);
  });
});
