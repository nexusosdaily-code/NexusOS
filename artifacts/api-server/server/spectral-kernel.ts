/**
 * Agent channels, message queues, kernel events and the watchdog. State lives in
 * this server process and in the same database tables as before. Authority,
 * health and channel figures are WavelengthScript fields.
 */
import { createHash } from "node:crypto";
import { head, wls, type Json } from "./spectral-encoding";

export interface KernelStore {
  bootstrap(): Promise<void>;
  saveAgent(agent: string, wdm: number, oam: number, pol: number, intent: unknown, band: string, at: number): Promise<void>;
  deleteAgent(agent: string): Promise<void>;
  loadAgents(): Promise<Json[]>;
  saveBusRoute(record: Json): Promise<void>;
  loadBusLog(last: number): Promise<Json[]>;
  logEvent(type: string, agent: unknown, detail: unknown, at: number): Promise<void>;
  loadEvents(last: number): Promise<Json[]>;
}

type Query = (sql: string, values?: unknown[]) => Promise<{ rows: Json[] }>;

/** The same tables and statements the retired service used. */
export function postgresKernelStore(query: Query): KernelStore {
  return {
    async bootstrap() {
      await query(`
CREATE TABLE IF NOT EXISTS wnsp_agents (
    agent_id        TEXT PRIMARY KEY,
    wdm             INTEGER NOT NULL,
    oam             INTEGER NOT NULL,
    pol             INTEGER NOT NULL,
    intent          TEXT    NOT NULL DEFAULT 'general',
    authority_band  TEXT    NOT NULL DEFAULT 'USER',
    registered_at   DOUBLE PRECISION NOT NULL,
    updated_at      DOUBLE PRECISION NOT NULL
);
CREATE TABLE IF NOT EXISTS wnsp_bus_log (
    id          SERIAL PRIMARY KEY,
    src         TEXT    NOT NULL,
    dst         TEXT    NOT NULL,
    payload     TEXT    NOT NULL,
    priority    INTEGER NOT NULL DEFAULT 5,
    src_wdm     INTEGER NOT NULL,
    src_oam     INTEGER NOT NULL,
    src_pol     INTEGER NOT NULL,
    dst_wdm     INTEGER NOT NULL,
    dst_oam     INTEGER NOT NULL,
    dst_pol     INTEGER NOT NULL,
    route       TEXT    NOT NULL,
    dispatched_at DOUBLE PRECISION NOT NULL
);
CREATE TABLE IF NOT EXISTS wnsp_kernel_events (
    id          SERIAL PRIMARY KEY,
    event_type  TEXT    NOT NULL,
    agent_id    TEXT,
    detail      JSONB   NOT NULL DEFAULT '{}',
    created_at  DOUBLE PRECISION NOT NULL
);`);
    },
    async saveAgent(agent, wdm, oam, pol, intent, band, at) {
      await query(`INSERT INTO wnsp_agents
        (agent_id, wdm, oam, pol, intent, authority_band, registered_at, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$7)
        ON CONFLICT (agent_id) DO UPDATE SET
          wdm = EXCLUDED.wdm, oam = EXCLUDED.oam, pol = EXCLUDED.pol, intent = EXCLUDED.intent,
          authority_band = EXCLUDED.authority_band, updated_at = EXCLUDED.updated_at`,
        [agent, wdm, oam, pol, intent, band, at]);
    },
    async deleteAgent(agent) { await query("DELETE FROM wnsp_agents WHERE agent_id = $1", [agent]); },
    async loadAgents() { return (await query("SELECT * FROM wnsp_agents ORDER BY registered_at")).rows; },
    async saveBusRoute(r) {
      const s = r.src_channel, d = r.dst_channel;
      await query(`INSERT INTO wnsp_bus_log
        (src, dst, payload, priority, src_wdm, src_oam, src_pol, dst_wdm, dst_oam, dst_pol, route, dispatched_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [r.src, r.dst, asText(r.payload), r.priority, s.wdm, s.oam, s.pol, d.wdm, d.oam, d.pol, r.route, r.timestamp]);
    },
    async loadBusLog(last) { return (await query("SELECT * FROM wnsp_bus_log ORDER BY dispatched_at DESC LIMIT $1", [last])).rows; },
    async logEvent(type, agent, detail, at) {
      await query("INSERT INTO wnsp_kernel_events (event_type, agent_id, detail, created_at) VALUES ($1,$2,$3,$4)",
        [type, agent ?? null, JSON.stringify(detail || {}), at]);
    },
    async loadEvents(last) { return (await query("SELECT * FROM wnsp_kernel_events ORDER BY created_at DESC LIMIT $1", [last])).rows; },
  };
}

const asText = (value: unknown): string => typeof value === "string" ? value : JSON.stringify(value) ?? "";

const TOTAL_CHANNELS = 51_200;
const CORE_AGENTS: [string, string][] = [
  ["os_kernel", "root process"], ["bus_router", "message bus arbitration"], ["scheduler_daemon", "priority dispatch"],
  ["watchdog_daemon", "health monitor"], ["auth_gateway", "authority enforcement"],
];
const EXEMPT = new Set(CORE_AGENTS.map(([name]) => name));
const TTL = 300, RECLAIM_AFTER = 600, SCAN_SECONDS = 30, HEARTBEAT_SECONDS = 120;
/** In-memory history kept per log; counts keep counting past it. */
const HISTORY = 10_000;
const INTERRUPT_TYPES = ["AGENT_DEGRADED", "AGENT_RECLAIMED", "AGENT_REGISTERED", "AGENT_RELEASED", "BOOT_COMPLETE", "CHANNEL_COLLISION", "MESSAGE_ARRIVED", "WATCHDOG_SCAN"];

export class Channel {
  constructor(readonly wdm: number, readonly oam: number, readonly pol: number) {}
  get polarisation() { return this.pol === 0 ? "H" : "V"; }
  notation() { return `Ψ(${this.wdm}, ${this.oam}, ${this.polarisation})`; }
  directional(direction: number) {
    return `Ψ(${this.wdm}, ${this.oam}, ${this.polarisation}, ${direction >= 0 ? "+k̂" : "−k̂"})`;
  }
  basis(direction = 1) {
    return `|λ_${this.wdm}⟩ ⊗ |OAM_${this.oam}⟩ ⊗ |Pol_${this.polarisation}⟩ ⊗ ${direction >= 0 ? "|Dir_+k̂⟩" : "|Dir_−k̂⟩"}`;
  }
  toJSON(): Json {
    const { nm, hz } = wls("kernel", "channel_physics", this.wdm);
    return {
      notation: this.notation(), basis: this.basis(), wdm: this.wdm, oam: this.oam, pol: this.pol,
      polarisation: this.polarisation, flat_index: ((this.wdm * 50 + this.oam) * 2 + this.pol) * 2,
      wavelength_nm: nm, frequency_hz: hz,
      forward: { notation: this.directional(1), dir: 1, label: "+k̂", symbol: "→" },
      backward: { notation: this.directional(-1), dir: -1, label: "−k̂", symbol: "←" },
    };
  }
}

export interface Agent {
  agent: string; channel: Channel; intent: unknown; registeredAt: number;
  routed: number; lastRouted: number | null; scheduled: number;
}
interface Scheduled { priority: number; order: number; agent: string; payload: unknown }
interface Message { src: string; dst: string; payload: unknown; priority: number; direction: number; timestamp: number; order: number }

export const bandName = (rank: number): string => wls("kernel", "band_name", rank);
export const rankFor = (agent: string, wdm: number): number => wls("kernel", "rank", agent, wdm);
export const bandFor = (agent: string, wdm: number) => bandName(rankFor(agent, wdm));
export function sendPermission(src: string, srcWdm: number, dst: string, dstWdm: number): [boolean, string] {
  const from = rankFor(src, srcWdm), to = rankFor(dst, dstWdm);
  const route = `${src} [${bandName(from)}]`;
  return wls("kernel", "permitted", from, to)
    ? [true, `${route} → ${dst} [${bandName(to)}] permitted`]
    : [false, `${route} lacks authority to write to ${dst} [${bandName(to)}] channel`];
}

const bySchedule = (a: { priority: number; order: number }, b: { priority: number; order: number }) =>
  a.priority - b.priority || a.order - b.order;
function keep<T>(list: T[], item: T) { list.push(item); if (list.length > HISTORY) list.shift(); }

export class SpectralKernel {
  readonly agents = new Map<string, Agent>();
  private inUse = new Set<string>();
  private schedule: Scheduled[] = [];
  private routed: Json[] = [];
  private routedCount = 0;
  private queue: Message[] = [];
  private inboxes = new Map<string, Message[]>();
  private busLog: Json[] = [];
  private busCount = 0;
  private sent = 0;
  private order = 0;
  private events: Json[] = [];
  private emitted = 0;
  private degraded = new Set<string>();
  private reclaimLog: Json[] = [];
  private reclaimed = 0;
  private timers: ReturnType<typeof setInterval>[] = [];
  private booted: Promise<void> | undefined;
  running = false;
  bootReport: Json = {};
  bootLog: Json[] = [];

  constructor(readonly store: KernelStore, readonly now: () => number) {}

  // ── Boot and shutdown ────────────────────────────────────────────────────
  boot(timers = true): Promise<void> {
    return this.booted ??= this.runBoot(timers);
  }
  private async runBoot(timers: boolean) {
    const report: Json = { status: "booting", phases: [], started_at: this.now() };
    const log = (phase: string, message: string) => {
      this.bootLog.push({ phase, message, timestamp: this.now() });
      console.log(`[KERNEL BOOT] ${phase}: ${message}`);
    };
    const attempt = async (phase: number, name: string, label: string, work: () => Promise<Json | void>) => {
      try { report.phases.push({ phase, name, status: "ok", ...await work() }); }
      catch (error) {
        const detail = error instanceof Error ? error.message : "unavailable";
        log(label, `WARNING: ${detail}`);
        report.phases.push({ phase, name, status: "warning", detail });
      }
    };
    await attempt(1, "Schema", "PHASE 1 — SCHEMA", async () => {
      await this.store.bootstrap();
      log("PHASE 1 — SCHEMA", "Database tables created / verified");
    });
    let restored = 0;
    await attempt(2, "Restore", "PHASE 2 — RESTORE", async () => {
      for (const row of await this.store.loadAgents()) {
        if (this.agents.has(row.agent_id)) continue;
        this.add(row.agent_id, new Channel(row.wdm, row.oam, row.pol), row.intent, row.registered_at);
        restored++;
      }
      log("PHASE 2 — RESTORE", `${restored} agent(s) restored from database`);
      return { restored };
    });
    const seeded: Json[] = [];
    for (const [name, intent] of CORE_AGENTS) {
      try {
        const existing = this.agents.get(name);
        const channel = existing?.channel ?? this.register(name, intent);
        const band = bandFor(name, channel.wdm);
        if (existing) seeded.push({ agent: name, channel: channel.notation(), band, note: "already registered" });
        else {
          await this.save(name, channel, intent, band);
          seeded.push({ agent: name, channel: channel.notation(), band });
          log("PHASE 3 — CORE", `${name} → ${channel.notation()} [${band}]`);
        }
      } catch { log("PHASE 3 — CORE", `ERROR seeding ${name}`); }
    }
    report.phases.push({ phase: 3, name: "Core Agents", status: "ok", agents: seeded });
    log("PHASE 4 — WATCHDOG", "Watchdog daemon registered in coordinator");
    report.phases.push({ phase: 4, name: "Watchdog", status: "ok" });
    await attempt(5, "Events", "PHASE 5 — EVENTS", async () => {
      await this.store.logEvent("BOOT", null, { restored, core_agents: seeded.map(a => a.agent) }, this.now());
      log("PHASE 5 — EVENTS", "Kernel event bus open — BOOT event logged");
    });
    await this.heartbeat();
    log("PHASE 6 — HEARTBEAT", `Agent heartbeat active — pulsing every ${HEARTBEAT_SECONDS}s`);
    report.phases.push({ phase: 6, name: "Heartbeat", status: "ok", interval_s: HEARTBEAT_SECONDS });
    report.status = "booted";
    report.finished_at = this.now();
    report.boot_time_ms = wls("kernel", "elapsed", report.finished_at * 1000, report.started_at * 1000, 2);
    report.log = [...this.bootLog];
    this.bootReport = report;
    this.running = true;
    if (timers) {
      const every = (seconds: number, work: () => Promise<unknown>) => {
        const timer = setInterval(() => { work().catch(() => console.warn("[KERNEL] background task failed")); }, seconds * 1000);
        timer.unref?.();
        this.timers.push(timer);
      };
      every(HEARTBEAT_SECONDS, () => this.heartbeat());
      every(SCAN_SECONDS, () => this.scan());
      await this.scan();
    }
    this.emit("BOOT_COMPLETE", null, { phases: report.phases.length });
  }
  stop() {
    this.timers.forEach(clearInterval);
    this.timers = [];
    this.running = false;
  }
  private async heartbeat() {
    for (const [name, intent] of CORE_AGENTS) {
      const channel = this.agents.get(name)?.channel;
      if (channel) await this.save(name, channel, intent, bandFor(name, channel.wdm));
    }
  }
  /** Saving is best effort, as before: the live registry stays authoritative. */
  private async save(name: string, channel: Channel, intent: unknown, band: string) {
    try { await this.store.saveAgent(name, channel.wdm, channel.oam, channel.pol, intent, band, this.now()); }
    catch { /* memory only */ }
  }
  async persistAgent(name: string, channel: Channel, intent: unknown, band: string) { await this.save(name, channel, intent, band); }

  // ── Registry ─────────────────────────────────────────────────────────────
  private add(name: string, channel: Channel, intent: unknown, at: number) {
    this.inUse.add(`${channel.wdm},${channel.oam},${channel.pol}`);
    this.agents.set(name, { agent: name, channel, intent, registeredAt: at, routed: 0, lastRouted: null, scheduled: 0 });
  }
  register(name: string, intent: unknown = "general"): Channel {
    const existing = this.agents.get(name);
    if (existing) return existing.channel;
    const hash = createHash("sha256").update(name, "utf8").digest();
    let wdm = hash[0] % 256;
    const oam = hash[1] % 50, pol = hash[2] % 2;
    for (let tried = 0; this.inUse.has(`${wdm},${oam},${pol}`); wdm = (wdm + 1) % 256) {
      if (++tried >= 256) throw new Error("No free channel for this agent name");
    }
    const channel = new Channel(wdm, oam, pol);
    this.add(name, channel, intent, this.now());
    return channel;
  }
  private unregister(name: string) {
    const channel = this.agents.get(name)?.channel;
    if (!channel) return;
    this.inUse.delete(`${channel.wdm},${channel.oam},${channel.pol}`);
    this.agents.delete(name);
  }
  async release(name: string): Promise<string | null> {
    const notation = this.agents.get(name)?.channel.notation();
    if (!notation) return null;
    this.unregister(name);
    try { await this.store.deleteAgent(name); } catch { /* memory only */ }
    this.emit("AGENT_RELEASED", name, { channel: notation });
    return notation;
  }
  stats(agent: Agent): Json {
    return {
      agent: agent.agent, channel: agent.channel.toJSON(), intent: agent.intent, registered_at: agent.registeredAt,
      routed_count: agent.routed, scheduled_count: agent.scheduled, last_routed_at: agent.lastRouted,
      uptime_s: wls("kernel", "elapsed", this.now(), agent.registeredAt, 2),
    };
  }
  status(): Json {
    return {
      agents: this.agents.size, channels_used: this.inUse.size, capacity: TOTAL_CHANNELS,
      utilisation_pct: wls("kernel", "utilisation", this.inUse.size, TOTAL_CHANNELS),
      queue_depth: this.schedule.length,
      total_routed: [...this.agents.values()].reduce((n, a) => n + a.routed, 0),
      orthogonality: "⟨Ψ_i | Ψ_j⟩ = 0  for i ≠ j", hilbert_dim: "256 × 50 × 2 = 51200",
    };
  }

  // ── Routing and scheduling ───────────────────────────────────────────────
  route(name: string, payload: unknown): Json {
    const agent = this.agents.get(name);
    if (!agent) throw new Error(`Agent '${name}' not registered. Call register_agent() first.`);
    const at = this.now();
    agent.routed++;
    agent.lastRouted = at;
    const record = { agent: name, channel: agent.channel.toJSON(), timestamp: at, payload, display: `${name} → ${agent.channel.notation()}` };
    keep(this.routed, record);
    this.routedCount++;
    return record;
  }
  scheduleInstruction(name: string, payload: unknown, priority: number, intent: unknown): number {
    this.register(name, intent || "scheduled");
    this.schedule.push({ priority, order: this.order++, agent: name, payload });
    this.schedule.sort(bySchedule);
    this.agents.get(name)!.scheduled++;
    return this.schedule.length;
  }
  dispatchNext(): Json | null {
    const item = this.schedule.shift();
    return item ? this.route(item.agent, item.payload) : null;
  }
  routeLog(last: number) { return { log: this.routed.slice(-last), total: this.routedCount }; }

  // ── Message bus ──────────────────────────────────────────────────────────
  send(src: string, dst: string, payload: unknown, priority: number, direction: number) {
    for (const name of [src, dst]) {
      if (!this.agents.has(name)) throw new Error(`Agent '${name}' not registered. Call register_agent() first.`);
    }
    this.queue.push({ src, dst, payload, priority, direction, timestamp: this.now(), order: this.order++ });
    this.queue.sort(bySchedule);
    this.sent++;
  }
  async dispatchMessage(): Promise<Json | null> {
    const message = this.queue.shift();
    if (!message) return null;
    const from = this.agents.get(message.src)?.channel, to = this.agents.get(message.dst)?.channel;
    if (!from || !to) throw new Error("A message's agent is no longer registered");
    const { src, dst, payload, priority, direction, timestamp } = message;
    const symbol = direction >= 0 ? "→" : "←";
    const record = {
      src, dst, payload, priority, direction, dir_label: direction >= 0 ? "+k̂" : "−k̂", dir_symbol: symbol, timestamp,
      src_channel: from.toJSON(), dst_channel: to.toJSON(),
      route: `${src} ${from.directional(direction)} ${symbol} ${dst} ${to.directional(direction)}`,
    };
    const inbox = this.inboxes.get(dst) ?? [];
    keep(inbox, message);
    this.inboxes.set(dst, inbox);
    keep(this.busLog, record);
    this.busCount++;
    this.emit("MESSAGE_ARRIVED", dst, { route: record.route, payload: head(asText(payload), 120) });
    try { await this.store.saveBusRoute(record); } catch { /* memory only */ }
    return record;
  }
  receive(name: string): Json[] {
    const messages = this.inboxes.get(name);
    if (!messages) return [];
    this.inboxes.set(name, []);
    const mine = (this.agents.get(name)?.channel ?? new Channel(0, 0, 0)).toJSON();
    return messages.map(m => ({
      src: m.src, dst: m.dst, payload: m.payload, priority: m.priority, timestamp: m.timestamp,
      src_channel: this.agents.get(m.src)?.channel.toJSON() ?? {}, dst_channel: mine,
    }));
  }
  busStatus(): Json {
    return {
      queued: this.queue.length, agents: this.agents.size, routes: this.busCount, total_sent: this.sent,
      inbox_totals: Object.fromEntries([...this.inboxes].map(([name, list]) => [name, list.length])),
    };
  }
  queueSnapshot() {
    return this.queue.map(({ priority, src, dst, payload, timestamp }) => ({ priority, src, dst, payload: head(asText(payload), 80), timestamp }));
  }
  busRoutes(last: number) { return this.busLog.slice(-last); }

  // ── Events ───────────────────────────────────────────────────────────────
  emit(type: string, agent: unknown = null, detail: unknown = null): Json {
    const event = { seq: ++this.emitted, event_type: type, agent_id: agent, detail: detail || {}, timestamp: this.now() };
    this.events.push(event);
    if (this.events.length > 500) this.events.shift();
    return event;
  }
  eventLog(last: number) { return this.events.slice(-last); }
  eventsSince(seq: number) { return this.events.filter(e => e.seq > seq); }
  eventStatus(): Json {
    return { total_emitted: this.emitted, log_size: this.events.length, subscriptions: {}, active_clients: 0, interrupt_types: INTERRUPT_TYPES };
  }

  // ── Watchdog ─────────────────────────────────────────────────────────────
  async scan() {
    const at = this.now();
    for (const [name, agent] of [...this.agents]) {
      if (EXEMPT.has(name)) continue;
      const idle = at - (agent.lastRouted || agent.registeredAt);
      const health: string = wls("kernel", "health", idle, TTL, RECLAIM_AFTER, false);
      if (health === "PENDING_RECLAIM") {
        const channel = agent.channel.notation();
        const idleSeconds: number = wls("kernel", "elapsed", idle, 0, 1);
        this.unregister(name);
        keep(this.reclaimLog, { agent: name, channel, idle_s: idleSeconds, action: "RECLAIMED", timestamp: at });
        this.reclaimed++;
        this.degraded.delete(name);
        try {
          await this.store.deleteAgent(name);
          await this.store.logEvent("AGENT_RECLAIMED", name, { channel, idle_s: idleSeconds }, this.now());
        } catch { /* memory only */ }
      } else if (health === "DEGRADED") this.degraded.add(name);
      else this.degraded.delete(name);
    }
  }
  watchdogStatus(): Json {
    const at = this.now();
    const health = [...this.agents].map(([name, agent]) => {
      const idle = at - (agent.lastRouted || agent.registeredAt);
      return [name, {
        health: wls("kernel", "health", idle, TTL, RECLAIM_AFTER, EXEMPT.has(name)),
        idle_s: wls("kernel", "elapsed", idle, 0, 1), channel: agent.channel.notation(), is_exempt: EXEMPT.has(name),
      }];
    });
    return {
      running: this.running, ttl_s: TTL, reclaim_after_s: RECLAIM_AFTER, interval_s: SCAN_SECONDS,
      degraded: [...this.degraded], total_reclaimed: this.reclaimed,
      agent_health: Object.fromEntries(health), reclaim_log: this.reclaimLog.slice(-20),
    };
  }
  overview(): Json {
    return {
      kernel_version: "1.0.0", license: "AGPL-3.0", booted: this.running,
      components: {
        boot: { status: "ok", phases: this.bootReport.phases?.length ?? 0 },
        persistence: { status: "ok", live_agents: this.agents.size },
        authority: { status: "ok", bands: 4 },
        events: this.eventStatus(),
        watchdog: { running: this.running, degraded: [...this.degraded], reclaimed: this.reclaimLog.slice(-5) },
      },
      equation: "Λ = hf/c²", channels: TOTAL_CHANNELS,
    };
  }
}
