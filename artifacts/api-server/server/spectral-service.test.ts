// Replays the answers recorded from the retired service (docs/python-replacement)
// against the in-process replacement. Text and whole numbers must match exactly;
// other numbers within one part in 10^12.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createSpectralService } from "./spectral-service";
import type { KernelStore } from "./spectral-kernel";
import { wls } from "./spectral-encoding";

interface Case { clock?: number; method: string; path: string; body?: unknown; raw_body?: string; status: number; response: any; note?: string }
const reference: { cases: Case[] } = JSON.parse(readFileSync(new URL("../../../docs/python-replacement/reference-answers.json", import.meta.url), "utf8"));
const TOLERANCE = 1e-12;

/** Requests the website never sent to the old service: not replaced here. */
const notForwarded = (c: Case) => c.path.startsWith("/api/k1/") || c.path.startsWith("/api/wnsp/wascii/") || c.path.startsWith("/api/kernel/events/stream");

function memoryStore(): KernelStore {
  const agents = new Map<string, any>();
  const bus: any[] = [], events: any[] = [];
  return {
    async bootstrap() {},
    async saveAgent(agent_id, wdm, oam, pol, intent, authority_band, at) {
      const registered_at = agents.get(agent_id)?.registered_at ?? at;
      agents.set(agent_id, { agent_id, wdm, oam, pol, intent, authority_band, registered_at, updated_at: at });
    },
    async deleteAgent(agent) { agents.delete(agent); },
    async loadAgents() { return [...agents.values()].sort((a, b) => a.registered_at - b.registered_at); },
    async saveBusRoute(r) {
      bus.push({ id: bus.length + 1, src: r.src, dst: r.dst, payload: String(r.payload), priority: r.priority,
        src_wdm: r.src_channel.wdm, src_oam: r.src_channel.oam, src_pol: r.src_channel.pol,
        dst_wdm: r.dst_channel.wdm, dst_oam: r.dst_channel.oam, dst_pol: r.dst_channel.pol, route: r.route, dispatched_at: r.timestamp });
    },
    async loadBusLog(last) { return [...bus].sort((a, b) => b.dispatched_at - a.dispatched_at).slice(0, last); },
    async logEvent(event_type, agent_id, detail, created_at) {
      events.push({ id: events.length + 1, event_type, agent_id: agent_id ?? null, detail: detail || {}, created_at });
    },
    async loadEvents(last) { return [...events].sort((a, b) => b.created_at - a.created_at).slice(0, last); },
  };
}

function differences(expected: any, actual: any, path = "$", found: string[] = []): string[] {
  if (found.length > 8) return found;
  if (typeof expected === "number" && typeof actual === "number") {
    const exact = Number.isSafeInteger(expected);
    const close = Math.abs(expected - actual) <= TOLERANCE * Math.max(Math.abs(expected), Math.abs(actual));
    if (expected !== actual && (exact || !close)) found.push(`${path}: ${expected} != ${actual}`);
  } else if (expected && typeof expected === "object" && actual && typeof actual === "object" && Array.isArray(expected) === Array.isArray(actual)) {
    const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
    for (const key of keys) {
      if (!(key in expected) || !(key in actual)) found.push(`${path}.${key}: ${key in expected ? "missing" : "extra"}`);
      else differences(expected[key], actual[key], `${path}.${key}`, found);
    }
  } else if (expected !== actual) found.push(`${path}: ${JSON.stringify(expected)?.slice(0, 120)} != ${JSON.stringify(actual)?.slice(0, 120)}`);
  return found;
}

describe("spectral service matches the recorded answers", () => {
  let clock = 1_800_000_000;
  beforeAll(() => { vi.spyOn(console, "log").mockImplementation(() => {}); });

  it("covers all 43 forwarded requests and reproduces every recorded case", async () => {
    const service = createSpectralService(memoryStore(), () => clock, false);
    await service.start();
    const covered = new Set<string>();
    const failures: string[] = [];
    let replayed = 0;
    for (const c of reference.cases) {
      if (c.clock) clock = c.clock;
      if (notForwarded(c)) continue;
      replayed++;
      const answer = await service.handle(c.method, c.path, c.raw_body === undefined ? c.body : JSON.parse(c.raw_body));
      const pathname = c.path.split("?")[0];
      covered.add(pathname.startsWith("/api/wnsp/channel/directions/") ? "directions" : `${c.method} ${pathname}`);
      const data = JSON.parse(JSON.stringify(answer.data));
      // The two recorded crashes keep their status with a plain message.
      const expected = c.status === 500 ? { error: data.error } : c.response;
      // The channel sample is deliberately corrected; it has its own test below.
      if (pathname === "/api/wnsp/se/orthogonality") continue;
      const found = answer.status === c.status ? differences(expected, data) : [`status ${c.status} != ${answer.status}`];
      if (found.length) failures.push(`${c.method} ${c.path} ${JSON.stringify(c.body)?.slice(0, 80)}\n  ${found.join("\n  ")}`);
    }
    expect(failures.join("\n")).toBe("");
    const wanted = [...service.routes, "directions"];
    expect(wanted.filter(route => !covered.has(route))).toEqual([]);
    // Two of the service's paths accept both GET and POST.
    expect(new Set(wanted.map(route => route.replace(/^\w+ /, ""))).size).toBe(43);
    expect(replayed).toBeGreaterThan(130);
  }, 60_000);

  it("limits only the requests that work through every character", async () => {
    const service = createSpectralService(memoryStore(), () => clock, false);
    const long = "word ".repeat(20_001);
    const encoded = await service.handle("POST", "/api/nexus/dev/encode", { instruction: long, label: "file" });
    expect(encoded).toMatchObject({ status: 200, data: { truncated: true } });
    expect((await service.handle("POST", "/api/wnsp/transmit", { content: long })).status).toBe(413);
    expect((await service.handle("GET", `/api/wnsp/spectral-vector?text=${encodeURIComponent(long)}`)).status).toBe(413);
  });

  it("accepts long requests and keeps answering others while they run", async () => {
    const service = createSpectralService(memoryStore(), () => clock, false);
    const content = "word ".repeat(18_000);
    const finished: string[] = [];
    const long = service.handle("POST", "/api/wnsp/transmit", { content }).then(a => { finished.push("long"); return a; });
    const second = service.handle("POST", "/api/wnsp/ce/encode", { content }).then(a => { finished.push("second long"); return a; });
    const short = service.handle("GET", "/api/spectral/health").then(a => { finished.push("short"); return a; });
    const [first, after] = await Promise.all([long, second, short]);
    expect(finished).toEqual(["short", "long", "second long"]);
    expect(first).toMatchObject({ status: 200, data: { summary: { characters: content.length } } });
    expect(after).toMatchObject({ status: 200, data: { token_count: content.length } });
  }, 60_000);

  it("gives the same answers as the old service to a wider set of inputs", async () => {
    const service = createSpectralService(memoryStore(), () => 1_800_000_000, false);
    const cases: [string, unknown, number, unknown][] = JSON.parse(
      readFileSync(new URL("../../../docs/python-replacement/side-by-side-answers.json", import.meta.url), "utf8"));
    const failures: string[] = [];
    for (const [path, body, status, response] of cases) {
      const answer = await service.handle("POST", path, body);
      const found = answer.status !== status ? [`status ${status} != ${answer.status}`]
        : status === 200 ? differences(response, JSON.parse(JSON.stringify(answer.data))) : [];
      if (found.length) failures.push(`${path} ${JSON.stringify(body).slice(0, 80)}\n  ${found.join("\n  ")}`);
    }
    expect(failures.join("\n")).toBe("");
    expect(cases.length).toBe(300);
  }, 60_000);

  it("keeps every sampled channel inside its real ranges", async () => {
    const service = createSpectralService(memoryStore(), () => clock, false);
    const data = (await service.handle("GET", "/api/wnsp/se/orthogonality")).data as any;
    expect(data).toMatchObject({ hilbert_dim: 51_200, sample_size: 100, sample_validated: true });
    const recorded = reference.cases.find(c => c.path === "/api/wnsp/se/orthogonality")!.response.sample_channels;
    expect(data.sample_channels.map((c: any) => c.index)).toEqual(recorded.map((c: any) => c.index));
    for (const c of data.sample_channels) {
      expect([c.wdm_i < data.dim_wdm, c.oam_j < data.dim_oam, c.pol_k < data.dim_pol, c.dir_d < data.dim_dir]).toEqual([true, true, true, true]);
      expect(((c.wdm_i * 50 + c.oam_j) * 2 + c.pol_k) * 2 + c.dir_d).toBe(c.index);
    }
  });

  it("keeps every entry of the recorded character table", () => {
    const table = reference.cases.find(c => c.path === "/api/wnsp/wascii/table")!.response.table;
    expect(table.length).toBeGreaterThan(190);
    expect(table.filter((e: any) => wls("encoding", "table_nm", e.char) !== e.wavelength_nm)).toEqual([]);
  });
});
