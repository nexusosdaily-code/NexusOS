import express from "express";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { FALLBACK, PRIMARY, runChannelLab, channelSources, CHANNEL_LAB_API } from "@shared/wls-channel-lab";
import { prepareBuild } from "@shared/wls-build-launch";
import { registerWlsChannelLabRoute } from "./wls-channel-lab-route";

describe("WLS Channel Simulator", () => {
  it("records the actual source, branch and state change for a contested coordinate", () => {
    const trace = runChannelLab("a-first");
    expect(trace.initial).toEqual({ [PRIMARY]: 0, [FALLBACK]: 0 });
    expect(trace.steps.filter(s => s.change).map(s => [s.program, s.change, channelSources[s.program].split("\n")[s.line - 1]?.trim()]))
      .toEqual([
        ["A", { coordinate: PRIMARY, from: 0, to: 1 }, "emit primary"],
        ["B", { coordinate: FALLBACK, from: 0, to: 1 }, "emit fallback"],
      ]);
    expect(trace.steps.filter(s => s.branch).map(s => [s.program, s.branch])).toEqual([
      ["A", { coordinate: PRIMARY, occupation: 0, taken: true }],
      ["B", { coordinate: PRIMARY, occupation: 1, taken: false }],
      ["B", { coordinate: FALLBACK, occupation: 0, taken: true }],
    ]);
    expect(trace.steps.filter(s => s.outcome).map(s => s.outcome)).toEqual([
      { program: "A", choice: "primary", coordinate: PRIMARY },
      { program: "B", choice: "fallback", coordinate: FALLBACK },
    ]);
    expect(trace.final).toEqual({ [PRIMARY]: 1, [FALLBACK]: 1 });
  });

  it("swaps the winner when order changes and does not double-claim a full fallback", () => {
    const reverse = runChannelLab("b-first");
    expect(reverse.steps.filter(s => s.outcome).map(s => s.outcome)).toEqual([
      { program: "B", choice: "primary", coordinate: PRIMARY },
      { program: "A", choice: "fallback", coordinate: FALLBACK },
    ]);
    const full = runChannelLab("fallback-occupied");
    expect(full.steps.filter(s => s.change).map(s => s.change?.coordinate)).toEqual([PRIMARY]);
    expect(full.steps.at(-1)?.outcome).toEqual({ program: "B", choice: "no channel", coordinate: null });
    expect(runChannelLab("a-first").initial[FALLBACK]).toBe(0);
  });

  it("does not change the reviewed server-launch allowance", () => {
    expect(() => prepareBuild("WLS-CORE/1", channelSources.A)).toThrow(/effect-free server launch/);
  });

  it("runs the same trace through HTTP without accepting caller code or inherited keys", async () => {
    const app = express();
    registerWlsChannelLabRoute(app);
    const server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}${CHANNEL_LAB_API}`;
      for (const scenario of ["a-first", "b-first", "fallback-occupied"] as const) {
        const response = await fetch(`${base}/${scenario}?source=not-a-program`);
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(await response.json()).toEqual(runChannelLab(scenario));
      }
      expect((await fetch(`${base}/constructor`)).status).toBe(404);
      expect((await fetch(`${base}/a-first`, { method: "POST", body: channelSources.A })).status).toBe(404);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});
