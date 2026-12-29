/**
 * Synthetic tests for the owner-only node beacon. No database or network:
 * storage is an in-memory stub and accounts are fixed synthetic ids.
 */

import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import {
  createNodeBeaconHandler,
  isNodeOwnedBy,
  nodeKeyOwnerId,
} from "./network-node-beacon";

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const OWNED_KEY = `${OWNER}-relay-node`;
const OWNED_ID = "33333333-3333-4333-8333-333333333333";
const GENESIS_ID = "44444444-4444-4444-8444-444444444444";
const UNKNOWN_OWNED_KEY = `${OWNER}-never-registered`;

function makeStorage() {
  const nodes = new Map<string, { id: string; nodeKey: string; status: string; lastBeaconAt: Date }>([
    [OWNED_KEY, { id: OWNED_ID, nodeKey: OWNED_KEY, status: "offline", lastBeaconAt: new Date(0) }],
    ["nexusos-genesis-node", { id: GENESIS_ID, nodeKey: "nexusos-genesis-node", status: "active", lastBeaconAt: new Date(0) }],
  ]);
  return {
    nodes,
    getNetworkNodeByKeyOrId: vi.fn(async (ref: string) =>
      nodes.get(ref) ?? [...nodes.values()].find(n => n.id === ref)),
    beaconNetworkNode: vi.fn(async (k: string) => {
      const n = nodes.get(k)!;
      n.status = "active";
      n.lastBeaconAt = new Date();
      return n;
    }),
  };
}

function makeRes() {
  const res: any = { statusCode: 200, body: undefined };
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json = (b: unknown) => { res.body = b; return res; };
  return res;
}

async function beacon(storage: ReturnType<typeof makeStorage>, nodeKey: string, userId?: string) {
  const res = makeRes();
  const req: any = { params: { nodeKey }, user: userId ? { id: userId } : undefined };
  await createNodeBeaconHandler(storage)(req, res);
  return res;
}

describe("node key ownership", () => {
  it("derives the owner from the fixed-length id prefix", () => {
    expect(nodeKeyOwnerId(OWNED_KEY)).toBe(OWNER);
    expect(isNodeOwnedBy(OWNED_KEY, OWNER)).toBe(true);
    expect(isNodeOwnedBy(OWNED_KEY, OTHER)).toBe(false);
  });

  it("refuses keys without a separator, an empty slug, or a short id", () => {
    expect(nodeKeyOwnerId("nexusos-genesis-node")).toBeNull();
    expect(nodeKeyOwnerId(`${OWNER}-`)).toBeNull();
    expect(nodeKeyOwnerId(`${OWNER}x-node`)).toBeNull();
    expect(isNodeOwnedBy("abc-node", "abc")).toBe(false);
    expect(isNodeOwnedBy(OWNED_KEY, undefined)).toBe(false);
    expect(isNodeOwnedBy(OWNED_KEY, "")).toBe(false);
  });
});

describe("POST /api/network/nodes/:nodeKey/beacon handler", () => {
  it("lets the owner keep their node active", async () => {
    const storage = makeStorage();
    const res = await beacon(storage, OWNED_KEY, OWNER);
    expect(res.statusCode).toBe(200);
    expect(storage.beaconNetworkNode).toHaveBeenCalledWith(OWNED_KEY);
    expect(storage.nodes.get(OWNED_KEY)!.status).toBe("active");
  });

  it("refuses another account and leaves the node untouched", async () => {
    const storage = makeStorage();
    const res = await beacon(storage, OWNED_KEY, OTHER);
    expect(res.statusCode).toBe(403);
    expect(storage.beaconNetworkNode).not.toHaveBeenCalled();
    expect(storage.getNetworkNodeByKeyOrId).not.toHaveBeenCalled();
    expect(storage.nodes.get(OWNED_KEY)!.status).toBe("offline");
    expect(storage.nodes.get(OWNED_KEY)!.lastBeaconAt.getTime()).toBe(0);
  });

  it("accepts the owner's public node id and beacons the underlying key", async () => {
    const storage = makeStorage();
    const res = await beacon(storage, OWNED_ID, OWNER);
    expect(res.statusCode).toBe(200);
    expect(storage.beaconNetworkNode).toHaveBeenCalledWith(OWNED_KEY);
  });

  it("refuses another account using the public node id", async () => {
    const storage = makeStorage();
    const res = await beacon(storage, OWNED_ID, OTHER);
    expect(res.statusCode).toBe(403);
    expect(storage.beaconNetworkNode).not.toHaveBeenCalled();
    expect(storage.nodes.get(OWNED_KEY)!.status).toBe("offline");
  });

  it("refuses the genesis node by its public id", async () => {
    const storage = makeStorage();
    const res = await beacon(storage, GENESIS_ID, OWNER);
    expect(res.statusCode).toBe(403);
    expect(storage.beaconNetworkNode).not.toHaveBeenCalled();
  });

  it("returns 404 for an unknown public id", async () => {
    const storage = makeStorage();
    const res = await beacon(storage, "55555555-5555-4555-8555-555555555555", OWNER);
    expect(res.statusCode).toBe(404);
    expect(storage.beaconNetworkNode).not.toHaveBeenCalled();
  });

  it("refuses beacons for the server-owned genesis node", async () => {
    const storage = makeStorage();
    const res = await beacon(storage, "nexusos-genesis-node", OWNER);
    expect(res.statusCode).toBe(403);
    expect(storage.beaconNetworkNode).not.toHaveBeenCalled();
  });

  it("returns 404 for an unknown key under the caller's own id without writing", async () => {
    const storage = makeStorage();
    const res = await beacon(storage, UNKNOWN_OWNED_KEY, OWNER);
    expect(res.statusCode).toBe(404);
    expect(storage.beaconNetworkNode).not.toHaveBeenCalled();
  });

  it("refuses an unknown key under someone else's id without revealing existence", async () => {
    const storage = makeStorage();
    const res = await beacon(storage, `${OTHER}-anything`, OWNER);
    expect(res.statusCode).toBe(403);
    expect(storage.getNetworkNodeByKeyOrId).not.toHaveBeenCalled();
    expect(storage.beaconNetworkNode).not.toHaveBeenCalled();
  });

  it("refuses a request without a signed-in user", async () => {
    const storage = makeStorage();
    const res = await beacon(storage, OWNED_KEY);
    expect(res.statusCode).toBe(403);
    expect(storage.beaconNetworkNode).not.toHaveBeenCalled();
  });

  it("is the handler wired to the beacon route behind authentication", () => {
    const src = readFileSync(path.join(__dirname, "routes.ts"), "utf8");
    expect(src).toMatch(
      /app\.post\("\/api\/network\/nodes\/:nodeKey\/beacon",\s*authenticate,\s*createNodeBeaconHandler\(storage\)\)/,
    );
  });
});
