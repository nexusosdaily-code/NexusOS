import { describe, expect, it, vi } from "vitest";
import { createP2PRelayProvider, p2pRelayProviderFromEnvironment, parseRelayIceServers } from "./p2p-relay-credentials";

const keyId = "a".repeat(32);
const cloudflareBody = {
  iceServers: [
    { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:53"] },
    { urls: ["turn:turn.cloudflare.com:3478?transport=udp", "turn:turn.cloudflare.com:53?transport=udp",
      "turns:turn.cloudflare.com:443?transport=tcp"], username: "u", credential: "c" },
  ],
};
const ok = (body: unknown = cloudflareBody) => ({ status: 201, json: async () => body });

describe("P2P relay credentials", () => {
  it("drops browser-blocked port 53 and keeps the TURN username and password", () => {
    expect(parseRelayIceServers(cloudflareBody)).toEqual([
      { urls: ["stun:stun.cloudflare.com:3478"] },
      { urls: ["turn:turn.cloudflare.com:3478?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"], username: "u", credential: "c" },
    ]);
  });
  it("rejects responses without a usable TURN server", () => {
    expect(() => parseRelayIceServers({ iceServers: [{ urls: ["stun:stun.cloudflare.com:3478"] }] })).toThrow();
    expect(() => parseRelayIceServers({ iceServers: [{ urls: ["turn:turn.cloudflare.com:3478"] }] })).toThrow();
    expect(() => parseRelayIceServers({ iceServers: [{ urls: ["javascript:alert(1)"], username: "u", credential: "c" }] })).toThrow();
  });
  it("requests a 12-hour credential with the server-held key and reuses it per participant", async () => {
    const fetch = vi.fn(async () => ok());
    let now = 1_000_000;
    const relay = createP2PRelayProvider({ keyId, apiToken: "token", fetch, now: () => now });
    const [first, concurrent] = await Promise.all([relay("u1"), relay("u1")]);
    expect(first).toBe(concurrent);
    expect(first!.expiresAt).toBe(1_000_000 + 12 * 3600_000);
    const call = fetch.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(call[0]).toBe(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`);
    expect(call[1].headers.Authorization).toBe("Bearer token");
    expect(JSON.parse(call[1].body)).toEqual({ ttl: 43200 });
    await relay("u2");
    expect(fetch).toHaveBeenCalledTimes(2);
    now += 4 * 3600_000 + 1; // Less than 8 hours would remain: issue a fresh credential.
    await relay("u1");
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it("returns no relay, without logging credentials, when Cloudflare refuses or fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const refused = createP2PRelayProvider({ keyId, apiToken: "secret-token", fetch: async () => ({ status: 404, json: async () => ({}) }) });
    expect(await refused("u")).toBeUndefined();
    const broken = createP2PRelayProvider({ keyId, apiToken: "secret-token", fetch: async () => { throw new Error("network down"); } });
    expect(await broken("u")).toBeUndefined();
    expect(JSON.stringify(error.mock.calls)).not.toContain("secret-token");
    error.mockRestore();
  });
  it("stays disabled in test runs and without both secrets", () => {
    expect(p2pRelayProviderFromEnvironment({ CLOUDFLARE_TURN_KEY_ID: keyId, CLOUDFLARE_TURN_API_TOKEN: "t", VITEST: "true" })).toBeUndefined();
    expect(p2pRelayProviderFromEnvironment({ CLOUDFLARE_TURN_KEY_ID: keyId })).toBeUndefined();
    expect(p2pRelayProviderFromEnvironment({ CLOUDFLARE_TURN_KEY_ID: keyId, CLOUDFLARE_TURN_API_TOKEN: "t" })).toBeTypeOf("function");
  });
});
