import { describe, expect, it } from "vitest";
import { consumeNostrLoginEvent, NOSTR_LOGIN_KIND, NOSTR_LOGIN_URL } from "./nostr-login-policy";

const now = 1_800_000_000;
const event = (id: string, change: Record<string, unknown> = {}) => ({
  id, kind: NOSTR_LOGIN_KIND, created_at: now,
  tags: [["u", NOSTR_LOGIN_URL], ["method", "POST"]], ...change,
});

describe("Nostr sign-in event policy", () => {
  it("accepts a sign-in event once only", () => {
    expect(consumeNostrLoginEvent(event("a"), now)).toBeNull();
    expect(consumeNostrLoginEvent(event("a"), now)).toMatch(/already used/);
  });
  it("refuses public notes and signatures made for another site", () => {
    expect(consumeNostrLoginEvent(event("b", { kind: 1, tags: [] }), now)).toMatch(/not made for/);
    expect(consumeNostrLoginEvent(event("c", { tags: [["u", "https://other.example"], ["method", "POST"]] }), now)).toMatch(/not made for/);
  });
  it("refuses old and future-dated events", () => {
    expect(consumeNostrLoginEvent(event("d", { created_at: now - 121 }), now)).toMatch(/expired/);
    expect(consumeNostrLoginEvent(event("e", { created_at: now + 3600 }), now)).toMatch(/expired/);
  });
});
