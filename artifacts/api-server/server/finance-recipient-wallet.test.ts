import { describe, it, expect, vi } from "vitest";
import { resolveWaveRecipientWallet } from "./wave-recipient-directory";

const wave = "wnsp://Ψ(12,3,H)/ari";
describe("financial recipient wallet lookup", () => {
  it("resolves one tapped, listed wave address under the directory rules", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ username: "Ari", wave_address: wave, wallet_addresses: ["NXT-ARI-1234"] }] });
    expect(await resolveWaveRecipientWallet({ query }, "viewer", wave)).toEqual({ username: "Ari", waveAddress: wave, walletAddress: "NXT-ARI-1234" });
    const [sql, params] = query.mock.calls[0];
    expect(params).toEqual(["viewer", wave]);
    for (const guard of ["registry.is_public=true", "registry.registered_by=u.id", "u.is_active=true", "u.id<>$1", "r.wnsp_uri=$2"])
      expect(sql).toContain(guard);
  });
  it("refuses malformed input before querying", async () => {
    const query = vi.fn();
    for (const v of [undefined, "", "NXT-ARI-1234", "https://example.com", ["x"], "wnsp://Ψ(1,2,H)/" + "x".repeat(300)])
      expect(await resolveWaveRecipientWallet({ query }, "viewer", v)).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });
  it("refuses unlisted, ambiguous or multi-wallet recipients", async () => {
    for (const rows of [[], [{ username: "a", wallet_addresses: ["NXT-A-1234"] }, { username: "b", wallet_addresses: ["NXT-B-1234"] }],
      [{ username: "a", wallet_addresses: ["NXT-A-1234", "NXT-A-5678"] }], [{ username: "a", wallet_addresses: ["bad"] }]])
      expect(await resolveWaveRecipientWallet({ query: vi.fn().mockResolvedValue({ rows }) }, "viewer", wave)).toBeNull();
  });
});
