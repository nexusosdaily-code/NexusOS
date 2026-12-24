/**
 * network-node-beacon.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Ownership-checked heartbeat for POST /api/network/nodes/:nodeKey/beacon.
 *
 * Node keys are created by POST /api/network/nodes/register as
 * `${userId}-${slug}`. User ids are fixed-length (36-character) ids, so the
 * owner is the first 36 characters of the key followed by a "-" separator and
 * a non-empty slug. Comparing a fixed-length prefix avoids the ambiguity a
 * plain `startsWith` would have if one id were a prefix of another.
 *
 * The route accepts either the node key or the public node id (the public
 * node list no longer exposes keys). Only the owning account may beacon a node. Other accounts, and keys that
 * were not created through registration (such as the server's own genesis
 * node, which is beaconed internally), are refused. There is no separate node
 * credential today, so the signed-in owner is the only authorised caller.
 */

import type { Request, Response } from "express";

export const NODE_OWNER_ID_LENGTH = 36;

export function nodeKeyOwnerId(nodeKey: string): string | null {
  if (typeof nodeKey !== "string") return null;
  if (nodeKey.length <= NODE_OWNER_ID_LENGTH + 1) return null;
  if (nodeKey[NODE_OWNER_ID_LENGTH] !== "-") return null;
  return nodeKey.slice(0, NODE_OWNER_ID_LENGTH);
}

export function isNodeOwnedBy(nodeKey: string, userId: string | undefined | null): boolean {
  if (typeof userId !== "string" || userId.length !== NODE_OWNER_ID_LENGTH) return false;
  return nodeKeyOwnerId(nodeKey) === userId;
}

export interface NodeBeaconStorage {
  /** Looks a node up by its node key or its public id. */
  getNetworkNodeByKeyOrId(ref: string): Promise<{ nodeKey: string } | undefined>;
  beaconNetworkNode(nodeKey: string): Promise<unknown>;
}

export function createNodeBeaconHandler(storage: NodeBeaconStorage) {
  return async (req: Request, res: Response) => {
    try {
      const ref = req.params.nodeKey;
      const userId = (req as any).user?.id as string | undefined;
      const refused = () => res.status(403).json({ error: "Only the node's owner can beacon this node" });
      if (typeof ref !== "string" || typeof userId !== "string" || userId.length !== NODE_OWNER_ID_LENGTH) {
        return refused();
      }
      // A node key that names another account is refused before any lookup,
      // so callers cannot probe whether someone else's node exists.
      const keyOwner = nodeKeyOwnerId(ref);
      if (keyOwner !== null && keyOwner !== userId) return refused();
      const existing = await storage.getNetworkNodeByKeyOrId(ref);
      if (!existing) {
        return res.status(404).json({ error: "Node not found" });
      }
      if (!isNodeOwnedBy(existing.nodeKey, userId)) return refused();
      const node = await storage.beaconNetworkNode(existing.nodeKey);
      res.json({ node, beaconedAt: new Date() });
    } catch {
      res.status(500).json({ error: "Failed to beacon node" });
    }
  };
}
