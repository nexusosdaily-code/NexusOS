import type { NetworkNode } from "@shared/schema";

/**
 * Public, sign-in-free view of a network node.
 *
 * Only the fields needed for routing display are published. The node key
 * (which embeds the owner's account ID) and the endpoint are never included.
 */
export interface PublicNetworkNode {
  id: string;
  name: string;
  purpose: string | null;
  wavelengthNm: string;
  frequencyThz: string;
  psiChannel: string;
  emissionBand: string;
  status: string;
  capabilities: string[];
  lastBeaconAt: Date;
  createdAt: Date;
}

export function toPublicNetworkNode(node: NetworkNode): PublicNetworkNode {
  return {
    id: node.id,
    name: node.name,
    purpose: node.purpose ?? null,
    wavelengthNm: node.wavelengthNm,
    frequencyThz: node.frequencyThz,
    psiChannel: node.psiChannel,
    emissionBand: node.emissionBand,
    status: node.status,
    capabilities: Array.isArray(node.capabilities)
      ? (node.capabilities as unknown[]).filter((c): c is string => typeof c === "string")
      : [],
    lastBeaconAt: node.lastBeaconAt,
    createdAt: node.createdAt,
  };
}

/** Node keys are built as "<owner user id>-<slug>" at registration. */
export function isNetworkNodeOwner(node: Pick<NetworkNode, "nodeKey">, userId: string | number): boolean {
  return node.nodeKey.startsWith(`${userId}-`);
}
