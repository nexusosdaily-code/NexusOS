import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildPriorArtCampaignSlots, PRIOR_ART_CLAIMS } from "./prior-art-campaign";
import { encodeCampaignPosition, resolveCampaignPosition } from "./campaign-position";

const io = vi.hoisted(() => ({
  rows: [] as { slot: number; status?: string }[],
  select: vi.fn(),
  insert: vi.fn(),
  values: vi.fn(),
  publish: vi.fn(),
  owner: vi.fn(),
  paused: true,
}));
vi.mock("./db", () => ({
  db: { select: io.select, insert: io.insert },
  pool: { query: vi.fn(() => { throw new Error("Unexpected database access"); }) },
}));
vi.mock("pg", () => ({
  default: { Pool: class { constructor() { throw new Error("Real database forbidden"); } } },
}));
vi.mock("./nostr-service", () => ({ publishToNostr: io.publish }));
vi.mock("./founding-owner-service", () => ({ getOwnerRegister: io.owner }));
vi.mock("@shared/hardware-readiness", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/hardware-readiness")>(),
  promotionsArePaused: () => io.paused,
}));

async function loadAgent() {
  vi.resetModules();
  return import("./nxt-campaign-agent");
}

let agent: Awaited<ReturnType<typeof loadAgent>>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  io.rows = [];
  io.paused = false; // Synthetic dispatch only; every outbound channel is mocked.
  io.select.mockImplementation(() => ({
    from: () => ({ orderBy: () => ({ limit: async () => io.rows }) }),
  }));
  io.insert.mockReturnValue({ values: io.values });
  io.values.mockImplementation(async row => { io.rows = [row]; });
  io.publish.mockResolvedValue({ id: "fixture-event", relays: ["fixture-relay"] });
  io.owner.mockResolvedValue({
    replacementComplete: true,
    disclosureDate: "2026-01-01",
    owners: Array.from({ length: 21 }, (_, i) => ({ rank: i + 1, username: `fixture-owner-${i}` })),
  });
  fetchMock = vi.fn().mockResolvedValue({
    ok: true, json: async () => ({ result: { message_id: 123 } }),
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "fixture-token");
  vi.stubEnv("DISCORD_WEBHOOK_URL", "https://fixture.invalid/webhook");
  vi.stubEnv("NXT_CAMPAIGN_DISABLED", "false");
  agent = await loadAgent();
});

afterEach(() => {
  agent?.stopNxtCampaignAgent();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function restart(expand = false) {
  agent.stopNxtCampaignAgent();
  agent = await loadAgent();
  if (expand) {
    const expanded = buildPriorArtCampaignSlots([
      ...PRIOR_ART_CLAIMS,
      ...Array.from({ length: 16 }, (_, i) => `Synthetic new disclosure ${i}`),
    ]);
    const extras = expanded.filter(slot => !agent.SLOTS.some(existing => existing.id === slot.id));
    agent.SLOTS.splice(agent.SLOTS.findIndex(slot => slot.id === 25), 0, ...extras);
    expect(extras.length).toBeGreaterThan(1);
  }
  agent.startNxtCampaignAgent(60_000);
  await vi.advanceTimersByTimeAsync(0); // Flush resume, without firing the timer.
}

describe("campaign position persistence (no real storage or outbound traffic)", () => {
  it.each([25, 26, 27, 28, 29, 30])(
    "resumes after stable ID %i when disclosures expand before breakthrough/owner entries",
    async id => {
      await agent.fireCampaignSlot(id);
      expect(io.rows[0].slot).toBe(encodeCampaignPosition(id));
      const oldIndex = agent.SLOTS.findIndex(slot => slot.id === id);
      await restart(true);
      const newIndex = agent.SLOTS.findIndex(slot => slot.id === id);
      expect(newIndex).toBeGreaterThan(oldIndex);
      expect(agent.getCampaignState().slotIndex).toBe((newIndex + 1) % agent.SLOTS.length);
      // Restart itself must not dispatch, and history still returns array indices.
      expect(io.publish).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(await agent.getCampaignHistory()).toMatchObject([{ slot: newIndex }]);
      const expectedNext = agent.SLOTS[(newIndex + 1) % agent.SLOTS.length];
      await vi.advanceTimersByTimeAsync(60_000);
      expect(io.rows[0].slot).toBe(encodeCampaignPosition(expectedNext.id));
    },
  );

  it("writes stable identity during scheduled rotation too", async () => {
    const id = 25;
    io.rows = [{ slot: encodeCampaignPosition(24) }];
    await restart();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(io.rows[0].slot).toBe(encodeCampaignPosition(id));
    await restart(true);
    expect(agent.getCampaignState().slotIndex).toBe(agent.SLOTS.findIndex(slot => slot.id === id) + 1);
  });

  it.each([0, 9, 24])("retains historical index semantics for saved index %i", async index => {
    io.rows = [{ slot: index }];
    await restart(true);
    expect(agent.getCampaignState().slotIndex).toBe(index + 1);
    expect(await agent.getCampaignHistory()).toEqual([{ slot: index }]);
    expect(io.publish).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("wraps the final legacy index and starts at zero for empty history", async () => {
    io.rows = [{ slot: agent.SLOTS.length - 1 }];
    await restart();
    expect(agent.getCampaignState().slotIndex).toBe(0);
    io.rows = [];
    await restart();
    expect(agent.getCampaignState().slotIndex).toBe(0);
  });

  it.each([-999999, 999999])("starts at zero for removed or invalid position %i", async slot => {
    io.rows = [{ slot }];
    await restart();
    expect(agent.getCampaignState().slotIndex).toBe(0);
    expect(io.publish).not.toHaveBeenCalled();
  });

  it("does not send or read persistence while the founder hold is active", async () => {
    io.paused = true;
    agent.startNxtCampaignAgent(1);
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(agent.fireCampaignSlot(25)).rejects.toThrow(/paused/i);
    expect(agent.getCampaignState()).toMatchObject({ paused: true, running: false });
    expect(io.select).not.toHaveBeenCalled();
    expect(io.insert).not.toHaveBeenCalled();
    expect(io.publish).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("handles unavailable persistence without outbound effects during startup", async () => {
    io.select.mockImplementation(() => { throw new Error("Fixture unavailable"); });
    await restart();
    expect(agent.getCampaignState().slotIndex).toBe(0);
    expect(io.publish).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("campaign position format", () => {
  it("keeps zero and non-contiguous IDs distinct from legacy indices", () => {
    const slots = [{ id: 0 }, { id: 10 }, { id: 9 }];
    expect(encodeCampaignPosition(0)).toBe(-1);
    expect(resolveCampaignPosition(encodeCampaignPosition(9), slots)).toBe(2);
    expect(resolveCampaignPosition(1, slots)).toBe(1);
    expect(resolveCampaignPosition(NaN, slots)).toBe(-1);
    expect(() => encodeCampaignPosition(-1)).toThrow();
  });
});
