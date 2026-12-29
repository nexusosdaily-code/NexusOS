import { describe, expect, it } from "vitest";
import { portableCanonical, verifyPortableProof } from "../shared/wls-portable-proof";
import { authenticateTrust, checkTrustAdvance, managedPin, trustFreshness, type TrustSnapshot } from "../shared/wls-verifier-trust";
import { signTrustFixture, verifierTrustFixtures } from "../tests/wls-verifier-trust-fixtures";

const run = verifierTrustFixtures(Date.parse("2026-11-01T12:00:00.000Z"));
const {anchor, roots, issuer, initial, rotated, compromised, savedProofs, text, time, now} = run;
const auth = (data: string, reserved = new Set<string>()) => authenticateTrust(data, anchor, reserved);
const checkpoint = (s: TrustSnapshot) => auth(text(s));

describe("independently authenticated WLS trust snapshots", () => {
  it("checks the same saved proofs on old, rotated, revoked and fresh installs", async () => {
    for (const [policy, accepted] of [
      [initial, ["old-build", "old-file", "at-cutoff"]],
      [rotated, ["old-build", "old-file", "new-build", "new-file"]],
      [compromised, ["new-build", "new-file"]],
      [{...compromised}, ["new-build", "new-file"]],
    ] as const) {
      const snapshot = await checkpoint(policy);
      for (const [name, proof] of Object.entries(savedProofs)) {
        const checked = verifyPortableProof(proof, id => managedPin(snapshot, id, now), now);
        if ((accepted as readonly string[]).includes(name)) await expect(checked).resolves.toMatchObject({authenticity: "verified"});
        else await expect(checked).rejects.toThrow(/not trusted|time window|revoked/);
      }
    }
  });

  it("requires two distinct independent signers and rejects substitution, tampering and noncanonical input", async () => {
    await expect(auth(text(rotated, [roots[1], roots[2]]))).resolves.toMatchObject({sequence: 2});
    await expect(auth(text(rotated, [roots[0]]))).rejects.toThrow(/invalid format/);
    await expect(auth(text(rotated, [roots[0], roots[0]]))).rejects.toThrow(/invalid format/);
    await expect(auth(text(rotated, [roots[0], issuer]))).rejects.toThrow(/independent trust signers/);
    const envelope = signTrustFixture(rotated, roots.slice(0, 2));
    await expect(auth(portableCanonical({...envelope, snapshot: {...rotated, sequence: 99}}))).rejects.toThrow(/approvals/);
    await expect(auth(text({...rotated, channel: "another-channel"}))).rejects.toThrow(/channel/);
    await expect(auth(text(rotated) + "\n")).rejects.toThrow(/canonical/);
    await expect(auth(text(rotated).replace('{"approvals"', '{"snapshot":null,"approvals"'))).rejects.toThrow(/canonical/);
    await expect(auth(" ".repeat(128 * 1024 + 1))).rejects.toThrow(/too large/);
  });

  it("keeps issuer, bundled and trust-signing keys separate and validates every key binding", async () => {
    await expect(auth(text(initial), new Set([issuer.keyId]))).rejects.toThrow(/reserved issuer/);
    await expect(auth(text(initial), new Set([roots[0].keyId]))).rejects.toThrow(/trust anchors/);
    const entry = initial.issuers[0];
    await expect(checkpoint({...initial, issuers: [{...entry, keyId: "a".repeat(64)}]})).rejects.toThrow(/invalid or reserved issuer/);
    await expect(checkpoint({...initial, issuers: [{...entry, keyId: roots[0].keyId, spki: roots[0].spki}]})).rejects.toThrow(/reserved/);
  });

  it("permits a direct recovery jump, never rolls back or forgets a known compromise or retirement", async () => {
    const first = await checkpoint(initial), second = await checkpoint(rotated), third = await checkpoint(compromised);
    expect(() => checkTrustAdvance(first, third)).not.toThrow();
    expect(() => checkTrustAdvance(third, second)).toThrow(/roll back/);
    expect(() => checkTrustAdvance(third, third)).not.toThrow();
    const divergent = await checkpoint({...compromised, expiresAt: time(115)});
    expect(() => checkTrustAdvance(third, divergent)).toThrow(/conflicts/);
    for (const weakened of [
      {...rotated, sequence: 4, issuedAt: compromised.issuedAt},
      {...compromised, sequence: 4, issuers: compromised.issuers.filter(item => item.keyId !== issuer.keyId)},
      {...compromised, sequence: 4, issuers: compromised.issuers.map(entry => entry.keyId === issuer.keyId ? {...entry, retiredAt: time(-0.5)} : entry)},
    ]) {
      const snapshot = await checkpoint(weakened);
      expect(() => checkTrustAdvance(third, snapshot)).toThrow(/erase issuer history/);
    }
    const earlier = await checkpoint({...rotated, sequence: 4});
    expect(() => checkTrustAdvance(third, earlier)).toThrow(/predates/);
    await expect(checkpoint({...initial, expiresAt: time(800)})).rejects.toThrow(/format/);
  });

  it("fails closed at expiry, retains the expired floor, and accepts a separately signed refresh", async () => {
    const first = await checkpoint(initial);
    const expiry = Date.parse(initial.expiresAt);
    expect(trustFreshness(first, expiry - 1)).toBe("current");
    expect(trustFreshness(first, expiry)).toBe("expired");
    expect(trustFreshness(first, Date.parse(initial.issuedAt) - 1)).toBe("not-yet-valid");
    expect(() => managedPin(first, issuer.keyId, expiry)).toThrow(/expired/);
    const refresh = await checkpoint({...initial, sequence: 5, issuedAt: time(97), expiresAt: time(200)});
    expect(() => checkTrustAdvance(first, refresh)).not.toThrow();
    expect(managedPin(refresh, issuer.keyId, Date.parse(time(97)))).toMatchObject({kind: "synthetic"});
  });
});
