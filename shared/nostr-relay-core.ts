/**
 * The NIP-01 relay itself. It runs in the founder's browser: the server only
 * forwards what Nostr apps send. No network or storage code lives here.
 */
import { matchFilters, verifyEvent, type Event, type Filter } from "nostr-tools";
import { relayRefusal } from "./nostr-relay-rule";

export const RELAY_MAX_NOTES = 2000;
const MAX_SUBSCRIPTIONS = 20;
const MAX_FILTERS = 10;
const MAX_REPLY = 500;

export class RelayCore {
  private notes = new Map<string, Event>();
  private subs = new Map<string, Map<string, Filter[]>>();

  constructor(
    private owner: string,
    private send: (client: string, message: unknown[]) => void,
    private saved: (notes: Event[]) => void = () => {},
  ) {}

  get size() { return this.notes.size; }
  get apps() { return this.subs.size; }

  load(notes: Event[]) { for (const note of notes) this.keep(note, false); }

  /** Validate, store and hand a note to matching subscriptions. */
  accept(event: Event): { ok: boolean; message: string } {
    let valid = false;
    try { valid = verifyEvent({ ...event }); } catch { /* malformed */ }
    if (!valid) return { ok: false, message: "invalid: bad signature" };
    const refusal = relayRefusal(event, JSON.stringify(event).length, this.owner);
    if (refusal) return { ok: false, message: refusal };
    if (this.notes.has(event.id)) return { ok: true, message: "duplicate: already have it" };
    this.keep(event, true);
    this.subs.forEach((subs, client) => subs.forEach((filters, id) => {
      if (matchFilters(filters, event)) this.send(client, ["EVENT", id, event]);
    }));
    return { ok: true, message: "" };
  }

  handle(client: string, message: unknown) {
    if (!Array.isArray(message)) return;
    const [type, first, ...rest] = message;
    if (type === "EVENT" && first && typeof first === "object") {
      const result = this.accept(first as Event);
      this.send(client, ["OK", (first as Event).id, result.ok, result.message]);
    } else if (type === "CLOSE" && typeof first === "string") {
      this.subs.get(client)?.delete(first);
    } else if (type === "REQ" && typeof first === "string" && first.length <= 64) {
      const filters = rest.filter(f => f && typeof f === "object" && !Array.isArray(f)) as Filter[];
      const subs = this.subs.get(client) ?? new Map<string, Filter[]>();
      if (!filters.length || filters.length > MAX_FILTERS || (!subs.has(first) && subs.size >= MAX_SUBSCRIPTIONS)) {
        this.send(client, ["CLOSED", first, "error: too many or missing filters"]);
        return;
      }
      this.subs.set(client, subs.set(first, filters));
      for (const note of this.query(filters)) this.send(client, ["EVENT", first, note]);
      this.send(client, ["EOSE", first]);
    }
  }

  drop(client: string) { this.subs.delete(client); }

  private query(filters: Filter[]): Event[] {
    const newest = Array.from(this.notes.values()).sort((a, b) => b.created_at - a.created_at);
    const found = new Map<string, Event>();
    for (const filter of filters) {
      const limit = Math.min(Math.max(Number(filter.limit ?? MAX_REPLY) || 0, 0), MAX_REPLY);
      try {
        newest.filter(note => matchFilters([filter], note)).slice(0, limit).forEach(note => found.set(note.id, note));
      } catch { /* a malformed filter matches nothing */ }
    }
    return Array.from(found.values()).sort((a, b) => b.created_at - a.created_at).slice(0, MAX_REPLY);
  }

  /** NIP-01 replaceable and temporary kinds, and NIP-09 deletion by the author. */
  private keep(event: Event, persist: boolean) {
    const { kind } = event;
    if (kind >= 20000 && kind < 30000) return;
    if (kind === 0 || kind === 3 || (kind >= 10000 && kind < 20000) || (kind >= 30000 && kind < 40000)) {
      const key = (e: Event) => `${e.pubkey}:${e.kind}:${e.kind >= 30000 ? e.tags.find(t => t[0] === "d")?.[1] ?? "" : ""}`;
      for (const old of Array.from(this.notes.values())) {
        if (key(old) !== key(event)) continue;
        if (old.created_at > event.created_at) return;
        this.notes.delete(old.id);
      }
    }
    if (kind === 5) {
      for (const [tag, id] of event.tags) {
        if (tag === "e" && this.notes.get(id)?.pubkey === event.pubkey) this.notes.delete(id);
      }
    }
    this.notes.set(event.id, event);
    if (this.notes.size > RELAY_MAX_NOTES) {
      const oldest = Array.from(this.notes.values()).reduce((a, b) => a.created_at <= b.created_at ? a : b);
      this.notes.delete(oldest.id);
    }
    if (persist) this.saved(Array.from(this.notes.values()));
  }
}
