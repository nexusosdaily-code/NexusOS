import { describe, expect, it } from "vitest";
import {
  buildConsistencyProof,
  buildInclusionProof,
  buildSyntheticKeyTransparencyBundle,
  buildTreeHead,
  createKeyTransparencyEntry,
  hashTransparencyLeaf,
  hashTransparencyNode,
  verifyConsistencyProof,
  verifyInclusionProof,
  verifyKeyTransparencyBundle,
  type KeyTransparencyEntry,
} from "../../../shared/wls-key-transparency";

function makeEntries(count: number): KeyTransparencyEntry[] {
  const out: KeyTransparencyEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    const hexByte = i.toString(16).padStart(2, "0");
    out.push(
      createKeyTransparencyEntry({
        sequence: i,
        accountAddress: `wnsp://Ψ(${i % 128},1,H)/user-${i}`,
        kemKeyId: hexByte.repeat(32),
        signerKeyId: ((i + 7) % 256).toString(16).padStart(2, "0").repeat(32),
        publishedAt: `2026-12-18T00:${String(i).padStart(2, "0")}:00.000Z`,
      }),
    );
  }
  return out;
}

describe("WLS_KEY_TRANSPARENCY/1 — RFC 6962 Append-Only Merkle Key Transparency Log", () => {
  it("enforces RFC 6962 domain separation between leaf (0x00) and node (0x01) hashes", async () => {
    const [e0, e1] = makeEntries(2);
    const h0 = await hashTransparencyLeaf(e0);
    const h1 = await hashTransparencyLeaf(e1);
    expect(h0).toMatch(/^[0-9a-f]{64}$/);
    expect(h0).not.toBe(h1);
    const parent = await hashTransparencyNode(h0, h1);
    expect(parent).toMatch(/^[0-9a-f]{64}$/);
    expect(parent).not.toBe(h0);
    expect(parent).not.toBe(h1);
  });

  it("verifies inclusion proofs across every index for tree sizes 1, 2, 3, 5, 8, and 9", async () => {
    for (const size of [1, 2, 3, 5, 8, 9]) {
      const entries = makeEntries(size);
      const { treeHead } = await buildTreeHead(entries, "2026-12-18T05:00:00.000Z");
      for (let idx = 0; idx < size; idx += 1) {
        const proof = await buildInclusionProof(entries, idx);
        const res = await verifyInclusionProof(entries[idx], proof, treeHead);
        expect(res.ok).toBe(true);
        expect(res.computedRoot).toBe(treeHead.rootHash);
      }
    }
  });

  it("fails closed when a single bit of kemKeyId or spectralKeyCheck is tampered", async () => {
    const entries = makeEntries(5);
    const { treeHead } = await buildTreeHead(entries, "2026-12-18T05:00:00.000Z");
    const proof = await buildInclusionProof(entries, 2);

    const flippedWavelengths = [...entries[2].spectralKeyCheck];
    flippedWavelengths[0] = flippedWavelengths[0] + 2 ** -43;
    const tamperedSpectral = { ...entries[2], spectralKeyCheck: flippedWavelengths };
    const r1 = await verifyInclusionProof(tamperedSpectral, proof, treeHead);
    expect(r1.ok).toBe(false);

    const tamperedKem = {
      ...entries[2],
      kemKeyId: "f" + entries[2].kemKeyId.slice(1),
    };
    const r2 = await verifyInclusionProof(tamperedKem, proof, treeHead);
    expect(r2.ok).toBe(false);
  });

  it("verifies append-only consistency proofs across power-of-two and non-power-of-two sizes", async () => {
    const pairs: [number, number][] = [
      [1, 1],
      [1, 2],
      [1, 5],
      [2, 5],
      [3, 5],
      [3, 8],
      [4, 7],
      [5, 9],
      [7, 13],
      [8, 16],
    ];
    for (const [m, n] of pairs) {
      const entries = makeEntries(n);
      const { treeHead: h1 } = await buildTreeHead(entries.slice(0, m), "2026-12-18T05:00:00.000Z");
      const { treeHead: h2 } = await buildTreeHead(entries, "2026-12-18T06:00:00.000Z");
      const proof = await buildConsistencyProof(entries, m);
      const res = await verifyConsistencyProof(h1, h2, proof);
      expect(res.ok, `consistency ${m} -> ${n} failed: ${res.error}`).toBe(true);
    }
  });

  it("detects silent historical key substitution (split-view / history rewrite attack)", async () => {
    const honestBundle = await buildSyntheticKeyTransparencyBundle({ tamperHistory: false });
    const honestRes = await verifyKeyTransparencyBundle(honestBundle);
    expect(honestRes.ok).toBe(true);
    expect(honestRes.spectralKeyCheckOk).toBe(true);
    expect(honestRes.inclusionOk).toBe(true);
    expect(honestRes.consistencyOk).toBe(true);

    const tamperedBundle = await buildSyntheticKeyTransparencyBundle({ tamperHistory: true });
    const tamperedRes = await verifyKeyTransparencyBundle(tamperedBundle);
    // Entry 3 itself is included in the newer forged tree, BUT consistency against previousHead MUST fail!
    expect(tamperedRes.inclusionOk).toBe(true);
    expect(tamperedRes.consistencyOk).toBe(false);
    expect(tamperedRes.ok).toBe(false);
  });
});
