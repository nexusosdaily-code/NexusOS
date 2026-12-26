import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BREAKTHROUGH_CAMPAIGN_SLOTS,
  PRIOR_ART_CAMPAIGN_SLOTS,
  PRIOR_ART_CLAIMS,
  buildPriorArtCampaignSlots,
} from "./prior-art-campaign";
import { OWNER_CAMPAIGN_SLOTS } from "./owner-campaign";

const io = vi.hoisted(() => {
  const forbidden = () => {
    throw new Error("Catalogue inspection must not perform I/O or schedule work");
  };
  return {
    database: vi.fn(forbidden),
    publish: vi.fn(forbidden),
    fetch: vi.fn(forbidden),
    interval: vi.fn(forbidden),
    timeout: vi.fn(forbidden),
  };
});

// Import the real assembled SLOTS, but never load live service dependencies.
vi.mock("./db", () => ({
  db: { select: io.database, insert: io.database, update: io.database },
  pool: { query: io.database },
}));
vi.mock("@shared/schema", () => ({ campaignLog: {} }));
vi.mock("./nostr-service", () => ({ publishToNostr: io.publish }));
vi.mock("./founding-owner-service", () => ({ getOwnerRegister: io.database }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubGlobal("fetch", io.fetch);
  vi.stubGlobal("setInterval", io.interval);
  vi.stubGlobal("setTimeout", io.timeout);
});

afterEach(() => {
  vi.doUnmock("./prior-art-campaign");
  vi.unstubAllGlobals();
});

describe("complete campaign catalogue (offline)", () => {
  it.each([null, 41, 100])(
    "has globally unique IDs with disclosure claim count %s (null = current register)",
    async (claimCount) => {
      const disclosures = claimCount === null
        ? PRIOR_ART_CAMPAIGN_SLOTS
        : buildPriorArtCampaignSlots(Array.from(
          { length: claimCount },
          (_, i) => PRIOR_ART_CLAIMS[i] ?? `Synthetic disclosure ${i + 1}`,
        ));
      if (claimCount !== null) {
        // Substitute only the disclosure input; all base and additional series
        // still come from the actual agent's assembly, not a test-side replica.
        vi.doMock("./prior-art-campaign", async (importOriginal) => ({
          ...await importOriginal<typeof import("./prior-art-campaign")>(),
          PRIOR_ART_CAMPAIGN_SLOTS: disclosures,
        }));
      }

      const { SLOTS, getCampaignState } = await import("./nxt-campaign-agent");
      expect(SLOTS.length).toBeGreaterThan(0);
      expect(SLOTS.map((slot) => slot.id)).toEqual(expect.arrayContaining([0, 16]));
      for (const slot of [...disclosures, ...BREAKTHROUGH_CAMPAIGN_SLOTS, ...OWNER_CAMPAIGN_SLOTS]) {
        expect(SLOTS).toContainEqual(slot);
      }
      if (claimCount !== null) {
        expect(disclosures.some((slot) => slot.id >= 31)).toBe(true);
      }

      // Check every entry, including future series, without assuming IDs are
      // contiguous or that today's catalogue length will stay fixed.
      const labelsById = new Map<number, string[]>();
      for (const slot of SLOTS) {
        const labels = labelsById.get(slot.id) ?? [];
        labels.push(slot.label);
        labelsById.set(slot.id, labels);
      }
      const collisions = [...labelsById]
        .filter(([, labels]) => labels.length > 1)
        .map(([id, labels]) => ({ id, labels }));
      expect(collisions, "Campaign IDs must be unique across the entire assembled catalogue").toEqual([]);

      // Reading the catalogue must neither lift the founder hold nor start work.
      expect(getCampaignState()).toMatchObject({
        paused: true, running: false, nextFireAt: null, totalFired: 0,
      });
      for (const operation of Object.values(io)) {
        expect(operation).not.toHaveBeenCalled();
      }
    },
  );
});
