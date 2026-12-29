import { describe, expect, it } from "vitest";
import { ROUTE_META } from "./seo-meta";
import { LIVE_DEVICE_FIELD_TESTS as fieldTests } from "@shared/live-device-field-tests";
import { LIVE_BROADCAST_HISTORY as broadcastHistory } from "@shared/live-broadcast-history";

describe("public live guide disclosure metadata", () => {
  it("uses the shared broadcast history without merging earlier Safari limitations into call results", () => {
    const body = ROUTE_META["/live-guide"].bodyHtml!;
    expect(body).toContain("<h2>Confirmed on 28 October 2026</h2>");
    for (const text of [
      broadcastHistory.sameWifi, broadcastHistory.safari,
      broadcastHistory.crossNetwork, broadcastHistory.compatibility,
    ]) {
      expect(body).toContain(`<p>${text}</p>`);
    }
    expect(body).toContain("iPhone broadcaster using Chrome and a Samsung receiver using Chrome, both on the same Wi-Fi");
    expect(body).toContain("broadcaster’s voice and TV sound");
    expect(body).toContain("On 29 October 2026, physical-device tests passed with live video and audio, confirmed by the participants");
    expect(body.indexOf(broadcastHistory.safari)).toBeLessThan(body.indexOf(fieldTests.title));
  });
  it("provides a shareable canonical guide without claiming universal support", () => {
    const guide = ROUTE_META["/live-guide"];
    expect(guide.canonical).toBe("https://wnsp.io/live-guide");
    expect(guide.ogType).toBe("article");
    expect(guide.bodyHtml).toContain("iPhone Chrome");
    expect(guide.bodyHtml).toContain("iPhone Chrome → Samsung Chrome");
    expect(guide.bodyHtml).toContain("iPhone Safari to iPad Safari");
    expect(guide.bodyHtml).toContain("All four physical-device tests passed with live video and audio");
    expect(guide.bodyHtml).toContain("subsequent retests passed with live video and audio");
    expect(guide.bodyHtml).not.toContain("failure remains unresolved");
    expect(guide.bodyHtml).toContain("do not guarantee every browser, carrier or network");
    expect(guide.bodyHtml).toContain("Audio and front/rear camera switching were not separately reported for that earlier Safari-to-Safari broadcast test");
    expect(guide.bodyHtml).toContain("Cloudflare relay as a fallback");
  });

  it("renders the approved public record, including every setup, result and qualification", () => {
    const body = ROUTE_META["/live-guide"].bodyHtml!;
    expect(body).toContain(`${fieldTests.title} — <time datetime="${fieldTests.date}">${fieldTests.displayDate}</time>`);
    for (const text of [
      fieldTests.result.summary, fieldTests.limitations, fieldTests.history, fieldTests.privacy,
    ]) {
      expect(body).toContain(text);
    }
    expect(fieldTests.tests).toHaveLength(4);
    for (const test of fieldTests.tests) {
      expect(body).toContain(`<li>${fieldTests.result.label}: ${test.setup}. ${test.network} ${test.evidence}</li>`);
    }
    expect(body).not.toMatch(/<img|<video|<audio|<iframe|attached_assets|Messenger_creation|Screen_Recording|@gmail|NXT-NEXS/i);
  });

  it("keeps the public fallback instructions consistent with private live consent", () => {
    const body = ROUTE_META["/live-guide"].bodyHtml!;
    for (const phrase of ["separate accounts", "Browse directory", "Camera", "Join live", "Enable sound", "separate permissions"]) {
      expect(body).toContain(phrase);
    }
    expect(body).not.toContain("guaranteed delivery");
  });
});
