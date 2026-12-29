import { randomUUID } from "node:crypto";
import type { WebSocket } from "ws";

const INVITATION_TTL_MS = 120_000;
const MAX_PENDING = 512;

type Invitation = {
  id: string;
  streamId: string;
  ownerId: string;
  guestId: string;
  caller: string;
  hostSocket: WebSocket;
  expiresAt: number;
};

/**
 * Pending invitations share the lifetime of the live signaling process. They
 * are not room grants or proof of delivery and never contain media or addresses.
 */
export class DirectoryCallInvitations {
  private readonly pending = new Map<string, Invitation>();

  get(streamId: string, now = Date.now()) {
    const item = this.pending.get(streamId);
    if (!item || item.expiresAt > now) return item;
    this.pending.delete(streamId);
  }

  issue(input: Omit<Invitation, "id" | "expiresAt">, now = Date.now()) {
    const existing = this.get(input.streamId, now);
    if (existing) return existing.hostSocket === input.hostSocket && existing.guestId === input.guestId ? existing : undefined;
    for (const streamId of this.pending.keys()) this.get(streamId, now);
    // Avoid filling the inbox of a recipient or keeping multiple rooms ringing
    // for the same caller. Expired entries never count toward either limit.
    if (this.pending.size >= MAX_PENDING ||
        [...this.pending.values()].some(item => item.ownerId === input.ownerId) ||
        [...this.pending.values()].filter(item => item.guestId === input.guestId).length >= 5) return;
    const invitation = { ...input, id: randomUUID(), expiresAt: now + INVITATION_TTL_MS };
    this.pending.set(input.streamId, invitation);
    return invitation;
  }

  forGuest(guestId: string, now = Date.now()) {
    const result: Invitation[] = [];
    for (const streamId of this.pending.keys()) {
      const item = this.get(streamId, now);
      if (item?.guestId === guestId) result.push(item);
    }
    return result;
  }

  remove(streamId: string, invitationId: string) {
    if (this.pending.get(streamId)?.id !== invitationId) return false;
    return this.pending.delete(streamId);
  }
}
