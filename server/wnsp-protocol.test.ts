// The protocol checks formerly in tests/test_wnsp_protocol.py, now run against
// the WavelengthScript calculations and the server that replaced Python.
import { describe, expect, it, vi } from "vitest";
import { createSpectralService } from "./spectral-service";
import { Channel, SpectralKernel, type KernelStore } from "./spectral-kernel";
import { wls } from "./spectral-encoding";

const C = 299_792_458, H = 6.62607015e-34;
const store: KernelStore = {
  async bootstrap() {}, async saveAgent() {}, async deleteAgent() {}, async loadAgents() { return []; },
  async saveBusRoute() {}, async loadBusLog() { return []; }, async logEvent() {}, async loadEvents() { return []; },
};
vi.spyOn(console, "log").mockImplementation(() => {});
const service = createSpectralService(store, () => 1_800_000_000, false);
const call = async (path: string, body?: unknown) => {
  const answer = await service.handle(body === undefined ? "GET" : "POST", path, body);
  expect(answer.status).toBe(200);
  return answer.data as any;
};
const token = (char: string) => call("/api/wnsp/ce/char", { char });
const tokens = (content: string) => call("/api/wnsp/ce/encode", { content });
const stream = async (content: string) => call("/api/wnsp/se/encode", await tokens(content));
const wave = (wavelength_nm: number) => call("/api/wnsp/se/wavelength", { wavelength_nm });
const kernel = (...names: string[]) => {
  const k = new SpectralKernel(store, () => 1_800_000_000);
  for (const name of names) k.register(name);
  return k;
};

describe("constants and versions", () => {
  it("keeps the physical constants and dimensions", async () => {
    const c = await call("/api/spectral/constants");
    expect(c).toMatchObject({
      planckConstant: H, speedOfLight: C, visibleMinNm: 380, visibleMaxNm: 780,
      firstOscillationHz: 555e12, rootHarmonicHz: 7.83, wdmChannels: 256,
    });
    const s = await call("/api/wnsp/se/orthogonality");
    expect([s.dim_wdm, s.dim_oam, s.dim_pol, s.hilbert_dim]).toEqual([256, 50, 2, 51_200]);
    expect(s.dim_wdm * s.dim_oam * s.dim_pol * 2).toBe(51_200);
  });
  it("keeps the version stamps", async () => {
    expect(await call("/api/spectral/constants")).toMatchObject({ wnsp_ce_version: "1.0", wnsp_se_version: "1.0" });
  });
});

describe("WNSP-CE character encoding", () => {
  it("encodes one character", async () => {
    const t = await token("A");
    expect(t).toMatchObject({ protocol: "WNSP-CE", symbol: "A", ordinal: 65 });
  });
  it("keeps normalised values between 0 and 1", async () => {
    for (const t of (await tokens("Hello, WNSP! 0123456789 λΨ⊗")).tokens) {
      expect(t.normalised).toBeGreaterThanOrEqual(0);
      expect(t.normalised).toBeLessThanOrEqual(1);
    }
  });
  it("uses (ordinal mod 256) / 255", async () => {
    for (const ch of "Nexus") expect((await token(ch)).normalised).toBeCloseTo((ch.charCodeAt(0) % 256) / 255, 12);
  });
  it("encodes every character of a text", async () => {
    const out = await tokens("Lambda OS");
    expect(out).toMatchObject({ protocol: "WNSP-CE", token_count: 9 });
    expect(out.tokens).toHaveLength(9);
  });
  it("encodes the space used as padding", async () => {
    const t = await token(" ");
    expect(t.normalised).toBeCloseTo(32 / 255, 12);
  });
});

describe("WNSP-SE physics", () => {
  it("f = c / wavelength", async () => {
    expect((await wave(555)).frequency_hz).toBeCloseTo(C / 555e-9, -3);
  });
  it("E = h f", async () => {
    for (const nm of [380, 450, 555, 650, 780]) {
      const w = await wave(nm);
      expect(w.energy_joules / (H * w.frequency_hz)).toBeCloseTo(1, 12);
    }
  });
  it("Lambda mass = h f / c squared", async () => {
    for (const nm of [380, 555, 780]) {
      const w = await wave(nm);
      expect(w.lambda_mass_kg / (H * w.frequency_hz / C ** 2)).toBeCloseTo(1, 12);
    }
  });
  it("E / mass = c squared", async () => {
    for (const nm of [450, 555, 650]) {
      const w = await wave(nm);
      expect(w.energy_joules / w.lambda_mass_kg / C ** 2).toBeCloseTo(1, 12);
    }
  });
  it("maps normalised values into the visible range", () => {
    for (const n of [0, 0.25, 0.5, 0.75, 1]) {
      const nm = wls<number>("encoding", "bridge_nm", n);
      expect(nm).toBeGreaterThanOrEqual(380);
      expect(nm).toBeLessThanOrEqual(780);
    }
  });
});

describe("character to spectral handoff", () => {
  it("gives one canonical frame per character and packs pairs", async () => {
    const out = await stream("Hi");
    expect(out.frame_count).toBe(2);
    expect(out.spectral_frames).toHaveLength(2);
    expect(out.frames).toHaveLength(1);
    expect(out.frames[0].ce_symbols).toEqual(["H", "i"]);
  });
  it("pads only the paired form of an odd length", async () => {
    const out = await stream("Hi!");
    expect(out.spectral_frames).toHaveLength(3);
    expect(out.frames.map((f: any) => f.ce_symbols)).toEqual([["H", "i"], ["!", " "]]);
  });
  it("gives a paired frame two visible wavelengths", async () => {
    const [frame] = (await stream("AB")).frames;
    expect(frame.ce_symbols).toEqual(["A", "B"]);
    expect(frame.wavelength_start_nm).not.toBe(frame.wavelength_end_nm);
    for (const nm of [frame.wavelength_start_nm, frame.wavelength_end_nm]) {
      expect(nm).toBeGreaterThanOrEqual(380);
      expect(nm).toBeLessThanOrEqual(780);
    }
  });
  it("wraps a transmission in the full envelope", async () => {
    const out = await call("/api/wnsp/transmit", { content: "Nexus", sender: "test", recipient: "substrate" });
    expect(out.protocol).toBe("WNSP/7.1");
    expect(out.layers.ce.token_count).toBe(5);
    expect(out.layers.se.frame_count).toBeGreaterThanOrEqual(1);
  });
});

describe("channel coordinates", () => {
  const TOTAL = 256 * 50 * 2 * 2;
  let cached: { index: number; wdm: number; oam: number; pol: number; dir: number }[] | undefined;
  const all = () => cached ??= Array.from({ length: TOTAL }, (_, index) => {
    const { wdm_i, oam_j, pol_k, dir_d } = wls("kernel", "coordinates", index);
    return { index, wdm: wdm_i as number, oam: oam_j as number, pol: pol_k as number, dir: dir_d as number };
  });
  it("turns an index into coordinates and back", () => {
    expect(all().filter(c => wls<number>("kernel", "channel_index", c.wdm, c.oam, c.pol) * 2 + c.dir !== c.index)).toEqual([]);
  }, 60_000);
  it("gives every index its own coordinates", () => {
    expect(new Set(all().map(c => `${c.wdm},${c.oam},${c.pol},${c.dir}`)).size).toBe(51_200);
  }, 60_000);
  it("keeps coordinates within bounds", () => {
    expect(all().filter(c => c.wdm < 0 || c.wdm > 255 || c.oam < 0 || c.oam > 49 || c.pol < 0 || c.pol > 1 || c.dir < 0 || c.dir > 1)).toEqual([]);
  }, 60_000);
});

describe("packing and totals", () => {
  it("packs two characters into a paired frame", async () => {
    const odd = await stream("NexusOS");
    expect([odd.frame_count, odd.frames.length, odd.chars_per_dual_frame]).toEqual([7, 4, 7 / 4]);
    const even = await stream("Nexus!");
    expect([even.frames.length, even.chars_per_dual_frame]).toEqual([3, 2]);
    const empty = await stream("");
    expect(empty).toMatchObject({ frame_count: 0, frames: [], spectral_frames: [], chars_per_dual_frame: 0 });
  });
  it("gives every paired frame positive energy and mass", async () => {
    for (const f of (await stream("Lambda")).frames) {
      expect(f.energy_joules).toBeGreaterThan(0);
      expect(f.lambda_mass_kg).toBeGreaterThan(0);
    }
  });
  for (const [name, key, total] of [
    ["energy", "energy_joules", "total_energy_joules"], ["Lambda mass", "lambda_mass_kg", "total_lambda_mass_kg"],
  ]) it(`totals ${name} from the canonical frames only`, async () => {
    const out = await stream("Tests");
    expect(out.spectral_frames).toHaveLength(5);
    const sum = out.spectral_frames.reduce((n: number, f: any) => n + f[key], 0);
    expect(sum / out[total]).toBeCloseTo(1, 12);
  });
});

describe("channel coordinator", () => {
  it("gives a new agent a channel", () => {
    const ch = kernel().register("vision_ai");
    expect(ch).toBeInstanceOf(Channel);
    expect(ch.wdm).toBeGreaterThanOrEqual(0);
    expect(ch.wdm).toBeLessThanOrEqual(255);
    expect(ch.oam).toBeLessThanOrEqual(49);
    expect([0, 1]).toContain(ch.pol);
  });
  it("writes channel notation", () => {
    expect(kernel().register("os_kernel").notation()).toMatch(/^Ψ\(\d+, \d+, [HV]\)$/);
  });
  it("allocates the same channel for the same name", () => {
    expect(kernel().register("planner_ai").notation()).toBe(kernel().register("planner_ai").notation());
  });
  it("never shares a channel", () => {
    const k = kernel();
    const names = ["vision_ai", "planner_ai", "os_kernel", "speech_ai", "sensor_ai"];
    expect(new Set(names.map(n => k.register(n).notation())).size).toBe(names.length);
  });
  it("returns the same channel on re-registration", () => {
    const k = kernel();
    expect(k.register("alpha")).toBe(k.register("alpha"));
  });
  it("routes a payload", () => {
    const record = kernel("router_ai").route("router_ai", "detect objects");
    expect(record).toMatchObject({ agent: "router_ai", payload: "detect objects" });
    expect(record.channel.notation).toMatch(/^Ψ\(/);
  });
  it("counts routed payloads", () => {
    const k = kernel("counter_ai");
    for (let i = 0; i < 3; i++) k.route("counter_ai", "ping");
    expect(k.stats(k.agents.get("counter_ai")!).routed_count).toBe(3);
  });
  it("frees a channel on release", async () => {
    const k = kernel("temp_ai");
    expect(await k.release("temp_ai")).not.toBeNull();
    expect(k.agents.has("temp_ai")).toBe(false);
    expect(k.status().channels_used).toBe(0);
  });
  it("dispatches the lowest priority number first", () => {
    const k = kernel("sched_ai");
    k.scheduleInstruction("sched_ai", "task A", 3, "");
    k.scheduleInstruction("sched_ai", "task B", 1, "");
    expect(k.status().queue_depth).toBe(2);
    expect(k.dispatchNext()!.payload).toBe("task B");
  });
  it("reports its status", () => {
    expect(kernel("status_ai").status()).toMatchObject({ agents: 1, channels_used: 1, capacity: 51_200 });
  });
  it("gives sampled coordinates distinct flat indexes", () => {
    const seen = new Set<number>();
    for (let wdm = 0; wdm < 256; wdm += 16) for (let oam = 0; oam < 50; oam += 5) for (const pol of [0, 1]) {
      seen.add(new Channel(wdm, oam, pol).toJSON().flat_index);
    }
    expect(seen.size).toBe(320);
  });
  it("logs routes in order", () => {
    const k = kernel("log_ai");
    k.route("log_ai", "msg 1");
    k.route("log_ai", "msg 2");
    expect(k.routeLog(50).log.map((r: any) => r.payload)).toEqual(["msg 1", "msg 2"]);
  });
});

describe("message bus", () => {
  it("queues a sent message", () => {
    const k = kernel("vision_ai", "planner_ai");
    k.send("vision_ai", "planner_ai", "object detected", 5, 1);
    expect(k.busStatus().queued).toBe(1);
  });
  it("delivers to the inbox", async () => {
    const k = kernel("vision_ai", "planner_ai");
    k.send("vision_ai", "planner_ai", "object detected", 5, 1);
    expect(await k.dispatchMessage()).toMatchObject({ src: "vision_ai", dst: "planner_ai" });
    expect(k.busStatus().inbox_totals.planner_ai).toBe(1);
  });
  it("returns nothing from an empty queue", async () => {
    expect(await kernel().dispatchMessage()).toBeNull();
  });
  it("empties the inbox on receive", async () => {
    const k = kernel("vision_ai", "os_kernel");
    k.send("vision_ai", "os_kernel", "ping", 5, 1);
    await k.dispatchMessage();
    expect(k.receive("os_kernel").map(m => m.payload)).toEqual(["ping"]);
    expect(k.receive("os_kernel")).toEqual([]);
  });
  it("sends in priority order", async () => {
    const k = kernel("a", "b");
    k.send("a", "b", "low", 8, 1);
    k.send("a", "b", "high", 2, 1);
    k.send("a", "b", "mid", 5, 1);
    const order = [];
    for (let i = 0; i < 3; i++) order.push((await k.dispatchMessage())!.payload);
    expect(order).toEqual(["high", "mid", "low"]);
  });
  it("writes the route in channel notation", async () => {
    const k = kernel("speech_ai", "os_kernel");
    k.send("speech_ai", "os_kernel", "speak hello", 5, 1);
    const { route } = (await k.dispatchMessage())!;
    for (const part of ["Ψ(", "speech_ai", "os_kernel"]) expect(route).toContain(part);
  });
  it("delivers between several agents", async () => {
    const k = kernel("vision_ai", "planner_ai", "os_kernel", "speech_ai");
    k.send("vision_ai", "planner_ai", "object detected", 5, 1);
    k.send("planner_ai", "os_kernel", "move forward", 5, 1);
    k.send("speech_ai", "os_kernel", "speak hello", 5, 1);
    for (let i = 0; i < 3; i++) await k.dispatchMessage();
    expect(k.receive("planner_ai").map(m => m.payload)).toEqual(["object detected"]);
    expect(k.receive("os_kernel").map(m => m.payload).sort()).toEqual(["move forward", "speak hello"]);
  });
  it("reports its counts", async () => {
    const k = kernel("a", "b");
    k.send("a", "b", "test", 5, 1);
    await k.dispatchMessage();
    expect(k.busStatus()).toMatchObject({ queued: 0, routes: 1, total_sent: 1 });
  });
  it("refuses unregistered agents", () => {
    expect(() => kernel().send("ghost_ai", "nobody", "payload", 5, 1)).toThrow("not registered");
  });
});
