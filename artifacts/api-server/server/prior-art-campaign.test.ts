import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PRIOR_ART_CLAIMS, PRIOR_ART_CAMPAIGN_SLOTS, BREAKTHROUGH_CAMPAIGN_SLOTS, buildPriorArtCampaignSlots } from "./prior-art-campaign";
import { OWNER_CAMPAIGN_SLOTS } from "./owner-campaign";

describe("prior-art announcements", () => {
  it("indexes every full claim exactly once and in disclosure order", () => {
    const register = readFileSync(new URL("../../../PRIOR_ART.md", import.meta.url), "utf8");
    const fullClaims = [...register.matchAll(/^### Claim (\d+)\r?$/gm)]
      .map((match) => Number(match[1]));
    const index = [...register.matchAll(/^\| \[(\d+)\]\(#claim-(\d+)\) \|/gm)];
    expect(fullClaims.length).toBeGreaterThan(0);
    expect(fullClaims).toEqual(Array.from({ length: fullClaims.length }, (_, i) => i + 1));
    expect(index.map((match) => Number(match[1]))).toEqual(fullClaims);
    expect(index.map((match) => Number(match[2]))).toEqual(fullClaims);
  });

  it("includes every numbered claim in the source register, with its current title", () => {
    const register = readFileSync(new URL("../../../PRIOR_ART.md", import.meta.url), "utf8");
    const index = [...register.matchAll(/^\| \[(\d+)\]\(#claim-\d+\) \| (.*?) \|/gm)];
    expect(index.map((match) => Number(match[1]))).toEqual(
      Array.from({ length: PRIOR_ART_CLAIMS.length }, (_, i) => i + 1),
    );
    expect(index.map((match) => match[2])).toEqual([...PRIOR_ART_CLAIMS]);

    const announced = PRIOR_ART_CAMPAIGN_SLOTS.flatMap((slot) =>
      [...slot.telegram.matchAll(/^#(\d+) — /gm)].map((match) => Number(match[1])),
    );
    expect(announced).toEqual(index.map((match) => Number(match[1])));
    for (const slot of PRIOR_ART_CAMPAIGN_SLOTS) {
      expect(slot.telegram.length).toBeLessThan(4096);
      expect(slot.nostr.length).toBeLessThan(4096);
      expect(slot.telegram).toContain("not</b> independently verified");
    }
  });

  it("keeps all new campaign slot IDs distinct and within Telegram's size limit", () => {
    const slots = [...PRIOR_ART_CAMPAIGN_SLOTS, ...BREAKTHROUGH_CAMPAIGN_SLOTS];
    expect(new Set(slots.map((slot) => slot.id)).size).toBe(slots.length);
    expect(slots.every((slot) => slot.id > 16)).toBe(true);
    expect(slots.every((slot) => slot.telegram.length <= 4096)).toBe(true);
  });

  it("preserves the existing saved disclosure, breakthrough and owner IDs", () => {
    expect(PRIOR_ART_CAMPAIGN_SLOTS.map((slot) => slot.id)).toEqual([17, 18, 19, 20, 21, 22, 23, 24]);
    expect(BREAKTHROUGH_CAMPAIGN_SLOTS.map((slot) => slot.id)).toEqual([25, 26, 27]);
    expect(OWNER_CAMPAIGN_SLOTS.map((slot) => slot.id)).toEqual([28, 29, 30]);
  });

  it.each([40, 41, 45, 46, 50, 51, 55, 56, 60, 61, 100])(
    "allocates %i claims without reusing reserved IDs or renumbering earlier batches",
    (count) => {
      // Synthetic claims exercise future growth without changing the disclosure register.
      const claims = Array.from({ length: count }, (_, i) => PRIOR_ART_CLAIMS[i] ?? `Synthetic disclosure ${i + 1}`);
      const slots = buildPriorArtCampaignSlots(claims);
      const ids = slots.map((slot) => slot.id);
      expect(ids).toEqual(Array.from(
        { length: Math.ceil(count / 5) },
        (_, group) => group < 8 ? 17 + group : group + 23,
      ));
      const allSlots = [...slots, ...BREAKTHROUGH_CAMPAIGN_SLOTS, ...OWNER_CAMPAIGN_SLOTS];
      expect(new Set(allSlots.map((slot) => slot.id)).size).toBe(allSlots.length);
      expect(ids.slice(0, PRIOR_ART_CAMPAIGN_SLOTS.length)).toEqual(
        PRIOR_ART_CAMPAIGN_SLOTS.map((slot) => slot.id),
      );
      expect(buildPriorArtCampaignSlots([...claims, "One more synthetic disclosure"])
        .slice(0, slots.length).map((slot) => slot.id)).toEqual(ids);

      for (const channel of ["telegram", "nostr"] as const) {
        const announced = slots.flatMap((slot) =>
          [...slot[channel].matchAll(/^#(\d+) — (.+)$/gm)].map((match) => [Number(match[1]), match[2]]),
        );
        expect(announced).toEqual(claims.map((title, i) => [i + 1, title]));
        expect(slots.every((slot) => slot[channel].length < 4096)).toBe(true);
      }
      expect(slots.at(-1)?.label).toBe(`Prior-art disclosures ${Math.floor((count - 1) / 5) * 5 + 1}–${count}`);
    },
  );
});