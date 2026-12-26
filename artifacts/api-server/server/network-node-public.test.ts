import { describe, it, expect } from "vitest";
import { toPublicNetworkNode, isNetworkNodeOwner } from "./network-node-public";

// Synthetic data only — no real accounts, nodes or endpoints.
const SYNTHETIC_USER_ID = "00000000-0000-4000-8000-00000000abcd";
const syntheticNode = {
  id: "11111111-1111-4111-8111-111111111111",
  nodeKey: `${SYNTHETIC_USER_ID}-test-node`,
  name: "Test Node",
  purpose: "synthetic fixture",
  wavelengthNm: "532.0000",
  frequencyThz: "563.5000",
  psiChannel: "Ψ(1,2,H)",
  emissionBand: "VISIBLE",
  status: "active",
  endpoint: "https://synthetic-endpoint.invalid/node",
  capabilities: ["messaging", 42, "storage"],
  lastBeaconAt: new Date("2026-01-01T00:00:00Z"),
  createdAt: new Date("2026-01-01T00:00:00Z"),
} as any;

describe("public network node view", () => {
  it("omits the node key, endpoint and any owner account ID", () => {
    const pub = toPublicNetworkNode(syntheticNode);
    expect(pub).not.toHaveProperty("nodeKey");
    expect(pub).not.toHaveProperty("endpoint");
    const serialised = JSON.stringify(pub);
    expect(serialised).not.toContain(SYNTHETIC_USER_ID);
    expect(serialised).not.toContain("synthetic-endpoint.invalid");
  });

  it("keeps only the routing display fields", () => {
    const pub = toPublicNetworkNode(syntheticNode);
    expect(Object.keys(pub).sort()).toEqual([
      "capabilities", "createdAt", "emissionBand", "frequencyThz", "id",
      "lastBeaconAt", "name", "psiChannel", "purpose", "status", "wavelengthNm",
    ]);
    expect(pub.capabilities).toEqual(["messaging", "storage"]);
    expect(pub.wavelengthNm).toBe("532.0000");
  });

  it("does not copy unexpected extra columns", () => {
    const pub = toPublicNetworkNode({ ...syntheticNode, userId: SYNTHETIC_USER_ID, walletAddress: "x" });
    expect(JSON.stringify(pub)).not.toContain(SYNTHETIC_USER_ID);
    expect(pub).not.toHaveProperty("walletAddress");
  });
});

describe("node ownership", () => {
  it("matches only the owner prefix", () => {
    expect(isNetworkNodeOwner(syntheticNode, SYNTHETIC_USER_ID)).toBe(true);
    expect(isNetworkNodeOwner(syntheticNode, "00000000-0000-4000-8000-00000000abce")).toBe(false);
    expect(isNetworkNodeOwner({ nodeKey: "12-x" }, 1)).toBe(false);
  });
});
