import { createDeviceLinkId, DEVICE_LINK_TTL_MS, type DeviceLinkJoin, type DeviceLinkPayload } from "@shared/wave-vault-device-link";
import { VaultError } from "./wave-vault-streams";

/**
 * Memory-only relay for "add another device". It holds opaque messages for at
 * most ten minutes and never stores them on disk. It cannot read the key: the
 * payload is encrypted to the new device's throwaway key and to a secret the
 * server never receives.
 */
export type DeviceLinkState = "waiting" | "joined" | "confirmed" | "delivered";
export interface DeviceLinkStatus {
  linkId: string;
  state: DeviceLinkState;
  expiresAt: string;
  join: DeviceLinkJoin | null;
}
interface Link {
  id: string;
  user: string;
  creatorSession: string;
  joinerSession: string | null;
  state: DeviceLinkState;
  expires: number;
  join: DeviceLinkJoin | null;
  payload: DeviceLinkPayload | null;
}
const MAX_LINKS = 5_000;
// Same answer for "never existed", "expired", "used", "cancelled" and "another account".
const gone = () => new VaultError(404, "This device code has expired or was already used. Start again on your other device.");

export class DeviceLinkRelay {
  private links = new Map<string, Link>();
  private timer: ReturnType<typeof setInterval> | null = null;
  constructor(private now: () => number = Date.now, private ttlMs = DEVICE_LINK_TTL_MS) {}

  /** Starts the background sweep; the timer never keeps the process alive. */
  start() {
    if (!this.timer) {
      this.timer = setInterval(() => this.sweep(), 30_000);
      this.timer.unref?.();
    }
    return this;
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  sweep() {
    const now = this.now();
    for (const [id, link] of this.links) if (link.expires <= now) this.drop(id);
  }
  size() { this.sweep(); return this.links.size; }

  private drop(id: string) {
    const link = this.links.get(id);
    if (link) { link.payload = null; link.join = null; }
    this.links.delete(id);
  }
  private get(user: string, id: string): Link {
    const link = this.links.get(id);
    if (!link || link.user !== user) throw gone();
    if (link.expires <= this.now()) { this.drop(id); throw gone(); }
    return link;
  }
  private status(link: Link): DeviceLinkStatus {
    return { linkId: link.id, state: link.state, expiresAt: new Date(link.expires).toISOString(), join: link.join };
  }

  /** Existing device: a new code replaces any earlier code for the same account. */
  create(user: string, session: string): DeviceLinkStatus {
    this.sweep();
    for (const [id, link] of this.links) if (link.user === user) this.drop(id);
    if (this.links.size >= MAX_LINKS) throw new VaultError(503, "Device pairing is busy; try again in a minute");
    let id = createDeviceLinkId();
    while (this.links.has(id)) id = createDeviceLinkId();
    const link: Link = { id, user, creatorSession: session, joinerSession: null, state: "waiting", expires: this.now() + this.ttlMs, join: null, payload: null };
    this.links.set(id, link);
    return this.status(link);
  }

  /** Either device on the same account can see progress; the payload is never listed. */
  read(user: string, id: string): DeviceLinkStatus {
    return this.status(this.get(user, id));
  }

  /** New device: the first join wins; a second join gets the same "used" answer. */
  join(user: string, session: string, id: string, join: DeviceLinkJoin): DeviceLinkStatus {
    const link = this.get(user, id);
    if (link.state !== "waiting") throw gone();
    if (session === link.creatorSession) throw new VaultError(409, "Enter this code on your other device, not the one showing it");
    link.join = join.kemPublicKeyV2 && join.macV2
      ? { kemPublicKey: join.kemPublicKey, mac: join.mac, kemPublicKeyV2: join.kemPublicKeyV2, macV2: join.macV2 }
      : { kemPublicKey: join.kemPublicKey, mac: join.mac };
    link.joinerSession = session;
    link.state = "joined";
    return this.status(link);
  }

  /** New device: the person confirmed the phrase matches on this device. */
  confirm(user: string, session: string, id: string): DeviceLinkStatus {
    const link = this.get(user, id);
    if (link.joinerSession !== session) throw gone();
    if (link.state !== "joined" && link.state !== "confirmed") throw new VaultError(409, "This device code is not waiting for confirmation");
    link.state = "confirmed";
    return this.status(link);
  }

  /** Existing device: hands over the encrypted key once both people confirmed. */
  deliver(user: string, session: string, id: string, payload: DeviceLinkPayload): DeviceLinkStatus {
    const link = this.get(user, id);
    if (link.creatorSession !== session) throw gone();
    if (link.state !== "confirmed") throw new VaultError(409, "Confirm the matching words on your new device first");
    link.payload = { ...payload };
    link.state = "delivered";
    return this.status(link);
  }

  /** New device: takes the encrypted key once. The link is deleted at the same moment. */
  collect(user: string, session: string, id: string): DeviceLinkPayload {
    const link = this.get(user, id);
    if (link.joinerSession !== session) throw gone();
    if (link.state !== "delivered" || !link.payload) throw new VaultError(409, "Your other device hasn't sent the key yet");
    const payload = link.payload;
    this.drop(id);
    return payload;
  }

  /** Either device: cancel leaves nothing behind. */
  cancel(user: string, id: string): void {
    const link = this.links.get(id);
    if (link && link.user === user) this.drop(id);
  }

  /** Signing out ends every pairing for that session. */
  dropSession(session: string) {
    for (const [id, link] of this.links) if (link.creatorSession === session || link.joinerSession === session) this.drop(id);
  }
  dropUser(user: string) {
    for (const [id, link] of this.links) if (link.user === user) this.drop(id);
  }
}
