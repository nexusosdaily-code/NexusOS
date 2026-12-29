/**
 * Answers the spectral requests inside this server. It keeps the request paths,
 * statuses and response fields of the service it replaced; calculations are in
 * WavelengthScript.
 */
import * as encoding from "./spectral-encoding";
import type { Json } from "./spectral-encoding";
import * as reference from "./spectral-reference-data";
import { bandFor, postgresKernelStore, sendPermission, SpectralKernel, type KernelStore } from "./spectral-kernel";

interface Answer { status: number; data: unknown }
/**
 * These calculations share the web server's thread and memory. Long text is
 * worked through in pieces, pausing so other requests are answered, and long
 * requests take turns. Beyond this size the answer itself would be too large to
 * build safely, so it is refused. Others (the instruction encoder reads only the
 * first 1,000 characters) accept what they did before.
 */
export const MAX_TEXT = 100_000;
/** Above this size a request waits for the previous long one to finish. */
const LONG_TEXT = 20_000;
const PER_CHARACTER = new Set([
  "/api/wnsp/ce/encode", "/api/wnsp/se/encode", "/api/wnsp/transmit", "/api/wnsp/spectral-vector",
  "/api/wnsp/se/simulate", "/api/wnsp/agent/map", "/api/nexus/dev/build",
]);
const ok = (data: unknown): Answer => ({ status: 200, data });
const fail = (status: number, error: string): Answer => ({ status, data: { error } });

const isObject = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);
const given = (body: unknown, key: string) => isObject(body) && Object.prototype.hasOwnProperty.call(body, key);
const fields = (body: unknown): Json => {
  if (!body) return {};
  if (!isObject(body)) throw new TypeError("Expected a JSON object");
  return body;
};
const or = (value: unknown, fallback: unknown) => value === undefined ? fallback : value;
const trimmed = (value: unknown) => encoding.text(or(value, "")).trim();
const falsy = (value: unknown) => !value || (typeof value === "object" && Object.keys(value as object).length === 0);
const direction = (raw: unknown): number => {
  if (typeof raw === "number") return Number.isInteger(raw) && raw < 0 ? -1 : 1;
  return typeof raw === "string" && ["-1", "-", "−k̂", "backward", "back", "reverse"].includes(raw.trim()) ? -1 : 1;
};

/** Adds up all text and list entries in a request, stopping once over the limit. */
function tooLarge(body: unknown, limit = MAX_TEXT): boolean {
  let size = 0;
  const pending: unknown[] = [body];
  while (pending.length && size <= limit) {
    const value = pending.pop();
    if (typeof value === "string") size += value.length;
    else if (Array.isArray(value)) { size += value.length; if (size <= limit) for (const item of value) pending.push(item); }
    else if (value && typeof value === "object") pending.push(...Object.values(value));
  }
  return size > limit;
}

export function createSpectralService(store: KernelStore, now: () => number = () => Date.now() / 1000, timers = true) {
  const kernel = new SpectralKernel(store, now);

  let longQueue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => T | Promise<T>): Promise<T> => {
    const result = longQueue.then(work);
    longQueue = result.catch(() => {});
    return result;
  };

  const allocateInstruction = async (agent: string) => kernel.register(agent, "photonic_instruction").notation();

  async function allocate(body: unknown): Promise<Answer> {
    const data = fields(body);
    const agent = trimmed(data.agent_id), intent = or(data.intent, "general");
    if (!agent) return fail(400, "Missing 'agent_id' field");
    const already = kernel.agents.has(agent);
    const channel = kernel.register(agent, intent);
    const stats = kernel.stats(kernel.agents.get(agent)!);
    const band = bandFor(agent, channel.wdm);
    if (!already) {
      await kernel.persistAgent(agent, channel, intent, band);
      kernel.emit("AGENT_REGISTERED", agent, { channel: channel.notation(), band });
    }
    // As before, the channel's own index (0–255) is what is classified here.
    const density = encoding.channelDensity(encoding.densityBand(channel.wdm));
    return ok({
      status: already ? "existing" : "allocated", agent_id: agent, display: `${agent} → ${channel.notation()}`,
      ...stats.channel, intent: stats.intent, registered_at: stats.registered_at, routed_count: stats.routed_count,
      authority_band: band,
      channel_density: {
        wdm_band: density.wdm_band, wavelength_nm: density.wavelength_nm, d_channel: density.d_channel,
        d_energy_per_joule: density.d_energy_per_joule, sub_channels: density.sub_channels, equation: density.equation ?? "D_channel = 1 · N_OAM · N_Pol · R_sym · M",
        note: "Density of this specific compression state on the Λ=hf/c² curve. Higher WDM index (longer λ) = lower energy per photon = more symbols per joule.",
      },
    });
  }

  function agentStatus(): Answer {
    const status = kernel.status();
    const agents = Object.fromEntries([...kernel.agents].map(([name, agent]) => {
      const stats = kernel.stats(agent);
      const d = encoding.channelDensity(encoding.densityBand(stats.channel.wavelength_nm));
      return [name, { ...stats, channel_density: {
        wdm_band: d.wdm_band, wavelength_nm: d.wavelength_nm, d_channel: d.d_channel,
        d_energy_per_joule: d.d_energy_per_joule, sub_channels: d.sub_channels,
      } }];
    }));
    const system = encoding.density();
    return ok({
      ...status, total_channels: status.capacity, occupied_channels: status.channels_used,
      available_channels: status.capacity - status.channels_used, agents,
      system_density: {
        equation: system.equation, d_wnsp: system.density.d_raw, hilbert_channels: system.hilbert_space.total_channels,
        phase_1: system.scaling_phases[0].d_symbols, phase_2: system.scaling_phases[1].d_symbols, phase_3: system.scaling_phases[2].d_symbols,
      },
    });
  }

  async function mapInstruction(body: unknown): Promise<Answer> {
    const data = fields(body);
    const agent = trimmed(data.agent_id), instruction = trimmed(data.instruction);
    if (!agent) return fail(400, "Missing 'agent_id' field");
    if (!instruction) return fail(400, "Missing 'instruction' field");
    kernel.register(agent, "instruction");
    const record = kernel.route(agent, instruction);
    const frames = (await encoding.paced(encoding.transmitSteps(instruction, agent, "os", 32, 1, now()))).layers.se.frames as Json[];
    return ok({
      status: "mapped", agent_id: agent, instruction, display: record.display, channel: record.channel,
      frame_count: frames.length, frames_preview: frames.slice(0, 5),
      orthogonality: "⟨Ψ_i | Ψ_j⟩ = 0  for i ≠ j", timestamp: record.timestamp,
    });
  }

  async function busSend(body: unknown): Promise<Answer> {
    const data = fields(body);
    const src = trimmed(data.src), dst = trimmed(data.dst), payload = or(data.payload, "");
    const priority = encoding.integer(or(data.priority, 5));
    const way = direction(or(data.direction, 1));
    if (!src || !dst) return fail(400, "Missing 'src' or 'dst' field");
    if (falsy(payload)) return fail(400, "Missing 'payload' field");
    if (priority < 1 || priority > 10) return fail(400, "priority must be 1–10");
    const from = kernel.register(src), to = kernel.register(dst);
    const [permitted, reason] = sendPermission(src, from.wdm, dst, to.wdm);
    if (!permitted) return { status: 403, data: { error: "AUTHORITY_DENIED", reason } };
    kernel.send(src, dst, payload, priority, way);
    // Delivered immediately so messages never sit in the queue.
    const delivered = await kernel.dispatchMessage();
    const symbol = way === 1 ? "→" : "←";
    return ok({
      status: delivered ? "dispatched" : "queued", src, dst, payload, priority, direction: way,
      dir_label: way === 1 ? "+k̂" : "−k̂", dir_symbol: symbol,
      route: `${src} ${from.directional(way)} ${symbol} ${dst} ${to.directional(way)}`,
      queue_depth: kernel.busStatus().queued, authority: bandFor(src, from.wdm), permitted: true, delivered: delivered !== null,
    });
  }

  function directions(agent: string): Answer {
    if (!agent || encoding.length(agent) > 128) return fail(400, "Invalid agent_id");
    const channel = kernel.register(agent);
    const base = channel.toJSON();
    const way = (dir: number, label: string, symbol: string, description: string) => ({
      dir, dir_label: label, dir_symbol: symbol, notation: channel.directional(dir), basis: channel.basis(dir),
      wavelength_nm: base.wavelength_nm, description,
    });
    return ok({
      agent_id: agent, base_channel: base, hilbert_dim: 51200,
      forward: way(1, "+k̂", "→", "Forward propagating wave. Primary send direction."),
      backward: way(-1, "−k̂", "←", "Backward propagating wave (phase conjugate). Used for replies, echo detection, and full-duplex."),
      physics_note: "Maxwell time-reversal symmetry guarantees ⟨+k̂|−k̂⟩ = 0. Forward and backward modes are orthogonal — they carry independent information on the same wavelength simultaneously.",
    });
  }

  async function build(body: unknown): Promise<Answer> {
    const data = fields(body);
    const appName = encoding.text(or(data.app_name, "NexusApp")).trim();
    const components = or(data.components, []);
    if (falsy(components)) return fail(400, "Missing 'components' list");
    if (!Array.isArray(components)) throw new TypeError("components must be a list");
    const built: Json[] = [];
    for (const item of components) {
      const component = fields(item);
      const instruction = encoding.text(or(component.instruction, or(component.label, ""))).trim();
      const label = or(component.label, encoding.head(instruction, 20));
      const result = await encoding.encodeInstruction(instruction, label, now(), allocateInstruction);
      built.push({ ...result, component_type: or(component.type, "component") });
    }
    const middles = built.map(c => c.wavelength_mid_nm).filter(Boolean) as number[];
    const lowest = middles.reduce((a, b) => Math.min(a, b), middles.length ? Infinity : 380);
    const highest = middles.reduce((a, b) => Math.max(a, b), middles.length ? -Infinity : 780);
    const rounded = (value: number) => encoding.wls<number>("density", "rounded", value, 2);
    return ok({
      status: "built", app_name: appName, component_count: built.length, components: built,
      spectrum_coverage: { min_nm: rounded(lowest), max_nm: rounded(highest), span_nm: rounded(highest - lowest) },
      total_energy_joules: encoding.total(built.map(c => c.energy_joules ?? 0)),
      equation: "Λ = hf/c²",
    });
  }

  const routes: Record<string, (body: unknown, query: Json) => Answer | Promise<Answer>> = {
    "GET /api/wnsp/protocol": () => ok(reference.protocolInfo()),
    "POST /api/wnsp/ce/encode": async body => given(body, "content")
      ? ok(await encoding.paced(encoding.ceTextSteps((body as Json).content))) : fail(400, "Missing 'content' field"),
    "POST /api/wnsp/ce/char": body => given(body, "char")
      ? ok(encoding.ceToken((body as Json).char)) : fail(400, "Missing 'char' field"),
    "POST /api/wnsp/se/encode": async body => given(body, "tokens")
      ? ok(await encoding.paced(encoding.tokenStreamSteps(body as Json, or((body as Json).intensity, 32), or((body as Json).cycles, 1), now())))
      : fail(400, "Missing 'tokens' field (WNSP-CE output required)"),
    "GET /api/wnsp/spectral-vector": async (_body, query) => query.text
      ? ok(await encoding.paced(encoding.spectralVectorSteps(query.text))) : fail(400, "Missing 'text' parameter"),
    "POST /api/wnsp/spectral-vector": async body => {
      const value = or(fields(body).text, "");
      return falsy(value) ? fail(400, "Missing 'text' parameter") : ok(await encoding.paced(encoding.spectralVectorSteps(value)));
    },
    "GET /api/wnsp/density": (_body, query) => ok(encoding.densityFromArguments(query)),
    "POST /api/wnsp/density": body => ok(encoding.densityFromArguments(fields(body))),
    "POST /api/wnsp/se/wavelength": body => {
      if (!given(body, "wavelength_nm")) return fail(400, "Missing 'wavelength_nm' field");
      const wavelength = encoding.float((body as Json).wavelength_nm);
      const { f, e, m } = encoding.waveProperties(wavelength);
      return ok({ protocol: "WNSP-SE", version: encoding.SE_VERSION, wavelength_nm: wavelength, frequency_hz: f, energy_joules: e, lambda_mass_kg: m, equation: "Λ = hf/c²" });
    },
    "POST /api/wnsp/transmit": async body => given(body, "content")
      ? ok(await encoding.paced(encoding.transmitSteps((body as Json).content, or((body as Json).sender, ""), or((body as Json).recipient, ""),
        or((body as Json).intensity, 32), or((body as Json).cycles, 1), now())))
      : fail(400, "Missing 'content' field"),
    "GET /api/spectral/constants": () => ok(reference.constants()),
    "GET /api/spectral/capacity": () => ok(encoding.capacity()),
    "POST /api/spectral/encode": body => {
      if (!isObject(body)) return fail(400, "Expected a JSON object");
      if (given(body, "text") && given(body, "content") && body.text !== body.content) return fail(400, "Conflicting text and content fields");
      const content = or(body.text, body.content);
      if (typeof content !== "string" || !content || content.length > 20_000 || encoding.length(content) > 10_000)
        return fail(400, "text or content must be a string of 1–10000 characters");
      return ok(encoding.lambdaMessage(content, or(body.sender, ""), or(body.recipient, ""), or(body.intensity, 32), or(body.cycles, 1), now()));
    },
    "POST /api/spectral/char-to-wavelength": body => given(body, "char")
      ? ok(encoding.charToWavelength((body as Json).char)) : fail(400, "Missing 'char' field"),
    "POST /api/spectral/wavelength-to-frequency": body => {
      if (!given(body, "wavelength_nm")) return fail(400, "Missing 'wavelength_nm' field");
      const wavelength = encoding.float((body as Json).wavelength_nm);
      const { f, e, m } = encoding.waveProperties(wavelength);
      return ok({ wavelength_nm: wavelength, frequency_hz: f, lambda_mass_kg: m, energy_joules: e });
    },
    "GET /api/spectral/health": () => ok(reference.health()),

    "POST /api/wnsp/agent/allocate": allocate,
    "POST /api/wnsp/agent/map": mapInstruction,
    "GET /api/wnsp/agent/status": agentStatus,
    "POST /api/wnsp/agent/release": async body => {
      const agent = trimmed(fields(body).agent_id);
      if (!agent) return fail(400, "Missing 'agent_id' field");
      const channel = await kernel.release(agent);
      if (channel === null) return fail(404, `Agent '${agent}' not found`);
      return ok({ status: "released", agent_id: agent, channel, remaining_agents: kernel.agents.size });
    },
    "POST /api/wnsp/agent/schedule": body => {
      const data = fields(body);
      const agent = trimmed(data.agent_id), payload = or(data.payload, "");
      const priority = encoding.integer(or(data.priority, 5));
      if (!agent || falsy(payload)) return fail(400, "Missing 'agent_id' or 'payload' field");
      const depth = kernel.scheduleInstruction(agent, payload, priority, or(data.intent, ""));
      return ok({ status: "scheduled", agent_id: agent, priority, queue_depth: depth });
    },
    "POST /api/wnsp/agent/dispatch": () => {
      const record = kernel.dispatchNext();
      return ok(record ? { status: "dispatched", ...record } : { status: "empty", message: "No items in schedule queue" });
    },
    "GET /api/wnsp/agent/log": (_body, query) => ok(kernel.routeLog(encoding.integer(or(query.n, 50)))),
    "POST /api/wnsp/bus/send": busSend,
    "POST /api/wnsp/bus/dispatch": async () => {
      const record = await kernel.dispatchMessage();
      return ok(record ? { status: "dispatched", ...record } : { status: "empty", message: "No messages in bus queue" });
    },
    "POST /api/wnsp/bus/receive": body => {
      const agent = trimmed(fields(body).agent);
      if (!agent) return fail(400, "Missing 'agent' field");
      const messages = kernel.receive(agent);
      return ok({ agent, channel: kernel.agents.get(agent)?.channel.toJSON() ?? {}, count: messages.length, messages });
    },
    "GET /api/wnsp/bus/status": (_body, query) => {
      const last = encoding.integer(or(query.n, 30));
      return ok({ ...kernel.busStatus(), queue: kernel.queueSnapshot(), route_log: kernel.busRoutes(last) });
    },
    "POST /api/wnsp/se/simulate": async body => ok(await encoding.paced(encoding.simulateSteps(or(fields(body).content, "Hello Lambda"), now()))),
    "GET /api/wnsp/se/orthogonality": () => ok(encoding.orthogonality()),

    "GET /api/kernel/boot": () => ok({ booted: kernel.running, log: kernel.bootLog, report: kernel.bootReport }),
    "GET /api/kernel/state": async () => {
      const agents = await store.loadAgents(), busLog = await store.loadBusLog(50), events = await store.loadEvents(50);
      return ok({ agents, bus_log: busLog, kernel_events: events, live_registry: kernel.agents.size, db_agents: agents.length });
    },
    "GET /api/kernel/authority": () => ok(reference.authorityModel()),
    "POST /api/kernel/authority/check": body => {
      const data = fields(body);
      const src = trimmed(data.src), dst = trimmed(data.dst);
      if (!src || !dst) return fail(400, "Missing 'src' or 'dst'");
      // Unregistered names are treated as guests.
      const srcWdm = kernel.agents.get(src)?.channel.wdm ?? 200, dstWdm = kernel.agents.get(dst)?.channel.wdm ?? 200;
      const [permitted, reason] = sendPermission(src, srcWdm, dst, dstWdm);
      return ok({ src, dst, src_band: bandFor(src, srcWdm), dst_band: bandFor(dst, dstWdm), permitted, reason });
    },
    "GET /api/wnsp/sectors": () => ok(reference.sectorMap()),
    "GET /api/kernel/events": (_body, query) => {
      const last = encoding.integer(or(query.n, 50)), since = encoding.integer(or(query.since, 0));
      const events = since ? kernel.eventsSince(since) : kernel.eventLog(last);
      return ok({ events, count: events.length, status: kernel.eventStatus() });
    },
    "POST /api/kernel/events/emit": async body => {
      const data = fields(body);
      const type = trimmed(data.event_type), agent = or(data.agent_id, null), detail = or(data.detail, {});
      if (!type) return fail(400, "Missing 'event_type'");
      const event = kernel.emit(type, agent, detail);
      try { await store.logEvent(type, agent, detail, now()); } catch { /* memory only */ }
      return ok({ status: "emitted", event });
    },
    "GET /api/kernel/watchdog": () => ok(kernel.watchdogStatus()),
    "POST /api/kernel/watchdog/scan": async () => {
      await kernel.scan();
      const result = kernel.watchdogStatus();
      kernel.emit("WATCHDOG_SCAN", null, { triggered: "manual" });
      return ok({ status: "scan_complete", ...result });
    },
    "GET /api/kernel/status": () => ok(kernel.overview()),

    "POST /api/nexus/dev/encode": async body => {
      const data = fields(body);
      const instruction = trimmed(data.instruction), label = trimmed(data.label);
      if (!instruction) return fail(400, "Missing 'instruction' field");
      const result = await encoding.encodeInstruction(encoding.head(instruction, 1000), label, now(), allocateInstruction);
      return ok({ status: "encoded", truncated: encoding.length(instruction) > 1000, ...result });
    },
    "POST /api/nexus/dev/build": build,
    "GET /api/nexus/dev/spec": () => ok(reference.sdkSpecification()),
    "GET /api/hardware/spectrometer/read": () => ok(encoding.spectrometer(now())),
    "POST /api/wnsp/quanta/oscillate": body => encoding.oscillate(fields(body), now()),
  };

  async function handle(method: string, path: string, body?: unknown): Promise<Answer> {
    await kernel.boot(timers);
    const url = new URL(path, "http://spectral.internal");
    const query: Json = {};
    for (const [key, value] of url.searchParams) if (!(key in query)) query[key] = value;
    if (PER_CHARACTER.has(url.pathname) && (tooLarge(body) || tooLarge(query)))
      return fail(413, `Text is limited to ${MAX_TEXT.toLocaleString("en")} characters per request`);
    try {
      const prefix = "/api/wnsp/channel/directions/";
      if (method === "GET" && url.pathname.startsWith(prefix)) return directions(decodeURIComponent(url.pathname.slice(prefix.length)));
      const key = `${method} ${url.pathname}`;
      if (!Object.prototype.hasOwnProperty.call(routes, key)) return fail(404, "Not found");
      const long = PER_CHARACTER.has(url.pathname) && (tooLarge(body, LONG_TEXT) || tooLarge(query, LONG_TEXT));
      return long ? await inTurn(() => routes[key](body, query)) : await routes[key](body, query);
    } catch {
      return fail(500, "The spectral request could not be processed");
    }
  }

  return { handle, kernel, routes: Object.keys(routes), start: () => kernel.boot(timers), stop: () => kernel.stop() };
}

export type SpectralService = ReturnType<typeof createSpectralService>;

let shared: SpectralService | undefined;
/** The one service of this server process; queues and channels live in it. */
export function spectralService(): SpectralService {
  return shared ??= createSpectralService(postgresKernelStore(async (sql, values) => {
    const { pool } = await import("./db");
    return pool.query(sql, values as any[]);
  }));
}

/** What sending a value as JSON and reading it back would give, members in name order. */
function plain(value: unknown): unknown {
  const json = value as { toJSON?: () => unknown } | null;
  if (json && typeof json === "object" && typeof json.toJSON === "function") value = json.toJSON();
  if (typeof value === "number") return Number.isFinite(value) ? value + 0 : null;
  if (Array.isArray(value)) return value.map(item => item === undefined ? null : plain(item));
  if (!value || typeof value !== "object") return value;
  const copy: encoding.Json = {};
  for (const key of Object.keys(value).sort()) {
    const member = (value as encoding.Json)[key];
    if (member !== undefined) copy[key] = plain(member);
  }
  return copy;
}
/** The same for a whole answer, pausing inside long lists. */
function* plainSteps(value: unknown): encoding.Steps<unknown> {
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    for (let i = 0; i < value.length; i++) {
      copy.push(value[i] === undefined ? null : plain(value[i]));
      if ((i + 1) % 500 === 0) yield;
    }
    return copy;
  }
  if (!value || typeof value !== "object" || "toJSON" in value) return plain(value);
  const copy: encoding.Json = {};
  for (const key of Object.keys(value).sort()) {
    const member = (value as encoding.Json)[key];
    if (member !== undefined) copy[key] = yield* plainSteps(member);
  }
  return copy;
}

export async function spectralJson(path: string, init: RequestInit = {}): Promise<{ status: number; data: unknown }> {
  const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
  const answer = await spectralService().handle((init.method ?? "GET").toUpperCase(), path, body);
  return { status: answer.status, data: await encoding.paced(plainSteps(answer.data)) };
}

/**
 * Used where the server previously made a web request to the separate service:
 * same method, path and JSON body, answered in this process.
 */
export async function spectralFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const { status, data } = await spectralJson(path, init);
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}
