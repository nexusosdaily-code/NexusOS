import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { CAPABILITY, execute, MAX_FILE, PROFILE, RECORD_PREFIX, type Operation, type PublicBlock, type Selection } from "./contract";

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export class Rejected extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}
const reject = (message: string): never => { throw new Rejected(message); };
type Row = { id: string; body: Operation; binding: string; ack: string; salt: string };
export class DemoStore {
  /** Faults exist only in this standalone fixture, never in application routes. */
  fault: "none" | "receipt" | "inclusion" = "none";
  constructor(readonly pool: Pool) {}
  async initialize() {
    await this.pool.query(`CREATE TABLE demo_operations(id uuid PRIMARY KEY, body jsonb NOT NULL,
      binding text NOT NULL, ack text NOT NULL, salt text NOT NULL);
      CREATE TABLE demo_signals(sequence bigserial PRIMARY KEY,operation uuid REFERENCES demo_operations,
      sender text NOT NULL,body jsonb NOT NULL);
      CREATE TABLE blockchain_blocks(id varchar(36),block_number integer UNIQUE,content text,
      tx_count integer,transactions jsonb,nxt_reward numeric(20,8),mined_at timestamptz DEFAULT now());`);
  }
  private async transaction<T>(fn: (c: PoolClient) => Promise<T>) {
    const c = await this.pool.connect();
    try { await c.query("BEGIN"); const value = await fn(c); await c.query("COMMIT"); return value; }
    catch (error) { await c.query("ROLLBACK"); throw error; }
    finally { c.release(); }
  }
  private async row(c: PoolClient, id: string, actor: string) {
    if (!uuid.test(id)) throw new Rejected("Unknown operation", 404);
    const row: Row | undefined = (await c.query("SELECT * FROM demo_operations WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!row || ![row.body.sender, row.body.recipient].includes(actor)) throw new Rejected("Operation unavailable for this account", 404);
    return row;
  }
  async admit(actor: string, source: string, selection: Selection, permission: boolean) {
    if (actor !== "alice" || selection.recipient !== "bob" || !permission) reject("Explicit sender permission and allowed recipient required");
    if (!uuid.test(selection.id) || !/^[a-f0-9]{64}$/.test(selection.digest) ||
        !Number.isInteger(selection.size) || selection.size < 1 || selection.size > MAX_FILE ||
        typeof selection.name !== "string" || selection.name.length < 1 || selection.name.length > 128) reject("Invalid bounded file selection");
    const execution = execute(source, selection);
    const programHash = digest({ domain: "WLS_FILE_PROGRAM/1", profile: PROFILE, capability: CAPABILITY, code: execution.code });
    const binding = digest({ actor, source, selection, programHash });
    return this.transaction(async c => {
      // Serialize even absent rows: concurrent insert retries cannot mutate an identity.
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1406))", [selection.id]);
      const existing: Row | undefined = (await c.query("SELECT * FROM demo_operations WHERE id=$1", [selection.id])).rows[0];
      if (existing) {
        if (existing.binding !== binding || existing.body.sender !== actor) reject("Operation ID was already bound to different content");
        return this.project(c, existing, actor);
      }
      await c.query("SELECT pg_advisory_xact_lock(1406,2)");
      if ((await c.query("SELECT count(*)::int AS count FROM demo_operations")).rows[0].count >= 50)
        reject("Disposable demonstration operation limit reached; start a fresh fixture");
      const body: Operation = { ...selection, sender: actor, source, profile: PROFILE, programHash, cycles: execution.cycles,
        state: "admitted", acceptedAt: null, verifiedAt: null, acknowledgedAt: null, receiptId: null, block: null };
      const row: Row = { id: selection.id, body, binding, ack: randomBytes(32).toString("hex"), salt: randomBytes(32).toString("hex") };
      await c.query("INSERT INTO demo_operations VALUES($1,$2,$3,$4,$5)", [row.id, body, binding, row.ack, row.salt]);
      return this.project(c, row, actor);
    });
  }
  private async save(c: PoolClient, row: Row) {
    await c.query("UPDATE demo_operations SET body=$2 WHERE id=$1", [row.id, row.body]);
  }
  private async project(c: PoolClient, row: Row, actor: string): Promise<Operation> {
    const body = structuredClone(row.body);
    if (body.block) {
      body.block = await this.block(c, body.block.number);
      const committedBody = { ...row.body, state: "receipted", block: null };
      const expected = digest({ domain: "NEXUS_FILE_DEMO_COMMITMENT/1", salt: row.salt, operation: committedBody });
      if (body.block.commitment !== expected) body.block.integrity = "tampered_or_unavailable";
    }
    if (actor === body.recipient && body.state === "verified") body.ackToken = row.ack;
    return body;
  }
  async list(actor: string) {
    return this.transaction(async c => {
      const rows: Row[] = (await c.query(`SELECT * FROM demo_operations
        WHERE body->>'sender'=$1 OR body->>'recipient'=$1 ORDER BY id LIMIT 50`, [actor])).rows;
      return Promise.all(rows.map(row => this.project(c, row, actor)));
    });
  }
  async verify(actor: string, id: string, size: number, hash: string) {
    return this.transaction(async c => {
      const row = await this.row(c, id, actor);
      if (actor !== row.body.recipient || !row.body.acceptedAt || row.body.state === "cancelled" || size !== row.body.size || hash !== row.body.digest)
        reject("Receiver integrity assertion rejected");
      if (row.body.state === "admitted") {
        row.body.state = "verified"; row.body.verifiedAt = new Date().toISOString(); await this.save(c, row);
      }
      return this.project(c, row, actor);
    });
  }
  async accept(actor: string, id: string) {
    return this.transaction(async c => {
      const row = await this.row(c, id, actor);
      if (actor !== row.body.recipient || row.body.state !== "admitted") reject("Offer is no longer available");
      row.body.acceptedAt ??= new Date().toISOString();
      await this.save(c, row); return this.project(c, row, actor);
    });
  }
  async acknowledge(actor: string, id: string, token: string) {
    return this.transaction(async c => {
      const row = await this.row(c, id, actor);
      const supplied = Buffer.from(typeof token === "string" ? token : "", "utf8"), expected = Buffer.from(row.ack, "utf8");
      if (actor !== row.body.recipient || supplied.length !== expected.length || !timingSafeEqual(supplied, expected) ||
          !row.body.verifiedAt || row.body.state === "cancelled") reject("Account-bound acknowledgement rejected");
      // Exact replay is idempotent, not another acceptance.
      if (!row.body.acknowledgedAt) {
        row.body.acknowledgedAt = new Date().toISOString(); row.body.state = "acknowledged"; await this.save(c, row);
      }
      return this.project(c, row, actor);
    });
  }
  async cancel(actor: string, id: string) {
    return this.transaction(async c => {
      const row = await this.row(c, id, actor);
      if (row.body.acknowledgedAt) reject("Acknowledged evidence cannot be cancelled or erased");
      row.body.state = "cancelled"; await this.save(c, row); return this.project(c, row, actor);
    });
  }
  async recover(actor: string, id: string) {
    // Receipt and inclusion are separate durable phases; retry never sends a file.
    await this.transaction(async c => {
      const row = await this.row(c, id, actor);
      if (!row.body.acknowledgedAt || row.body.state === "cancelled") reject("No durable receiver acknowledgement; recovery cannot invent it");
      if (!row.body.receiptId) {
        if (this.fault === "receipt") { this.fault = "none"; throw new Rejected("Synthetic receipt save failure; acknowledgement retained", 503); }
        row.body.receiptId = randomUUID(); row.body.state = "receipted"; await this.save(c, row);
      }
    });
    return this.transaction(async c => {
      const row = await this.row(c, id, actor);
      if (!row.body.block) {
        if (this.fault === "inclusion") { this.fault = "none"; throw new Rejected("Synthetic inclusion save failure; receipt retained", 503); }
        await c.query("SELECT pg_advisory_xact_lock(1406,1)");
        const tip = (await c.query("SELECT block_number FROM blockchain_blocks ORDER BY block_number DESC LIMIT 1")).rows[0];
        const number = tip ? tip.block_number + 1 : 0;
        const previous = tip ? await this.block(c, tip.block_number) : null;
        if (previous && previous.integrity !== "checked_test_inclusion") reject("Previous test linkage is unavailable");
        const commitment = digest({ domain: "NEXUS_FILE_DEMO_COMMITMENT/1", salt: row.salt, operation: row.body });
        const envelope = { version: 1 as const, number, previousHash: previous?.hash ?? "0".repeat(64), commitment };
        const block: PublicBlock = { id: randomUUID(), ...envelope, kind: "synthetic_file_receipt",
          hash: digest({ domain: RECORD_PREFIX, ...envelope }), integrity: "checked_test_inclusion" };
        await c.query("INSERT INTO blockchain_blocks VALUES($1,$2,$3,1,$4,0,now())",
          [block.id, number, RECORD_PREFIX + JSON.stringify(block), JSON.stringify([commitment])]);
        row.body.block = block; row.body.state = "included"; await this.save(c, row);
      }
      return this.project(c, row, actor);
    });
  }
  private async block(c: PoolClient, number: number): Promise<PublicBlock> {
    const rows = (await c.query("SELECT * FROM blockchain_blocks WHERE block_number<=$1 ORDER BY block_number", [number])).rows;
    let previousHash = "0".repeat(64), expectedNumber = 0, valid = true, result: PublicBlock | undefined;
    for (const row of rows) {
      try {
        if (!row.content.startsWith(RECORD_PREFIX)) throw new Error("Wrong record domain");
        const b = JSON.parse(row.content.slice(RECORD_PREFIX.length));
        const { version, number: n, previousHash: p, commitment } = b;
        valid &&= version === 1 && n === expectedNumber && row.block_number === n && b.id === row.id &&
          b.kind === "synthetic_file_receipt" && /^[a-f0-9]{64}$/.test(commitment) && p === previousHash &&
          row.tx_count === 1 && Number(row.nxt_reward) === 0 && JSON.stringify(row.transactions) === JSON.stringify([commitment]) &&
          b.hash === digest({ domain: RECORD_PREFIX, version, number: n, previousHash: p, commitment });
        const safeHash = (x: unknown) => typeof x === "string" && /^[a-f0-9]{64}$/.test(x) ? x : "0".repeat(64);
        result = { id: uuid.test(row.id) ? row.id : "unavailable", number: row.block_number, version: 1, kind: "synthetic_file_receipt",
          hash: safeHash(b.hash), previousHash: safeHash(p), commitment: safeHash(commitment),
          integrity: valid ? "checked_test_inclusion" : "tampered_or_unavailable" };
        previousHash = b.hash; expectedNumber++;
      } catch { valid = false; result = undefined; }
    }
    if (!result || result.number !== number) throw new Rejected("Test inclusion unavailable", 503);
    return result;
  }
  async publicBlocks() {
    return this.transaction(async c => {
      const rows = (await c.query("SELECT block_number FROM blockchain_blocks ORDER BY block_number DESC LIMIT 50")).rows;
      return Promise.all(rows.map(row => this.block(c, row.block_number)));
    });
  }
  async signal(actor: string, id: string, body: unknown) {
    return this.transaction(async c => {
      const row = await this.row(c, id, actor);
      if (row.body.state !== "admitted" || !row.body.acceptedAt) reject("Transport is closed for this operation");
      const text = JSON.stringify(body);
      if (text.length > 16384 || (await c.query("SELECT count(*)::int AS count FROM demo_signals WHERE operation=$1", [id])).rows[0].count >= 64)
        reject("Signalling budget exceeded");
      await c.query("INSERT INTO demo_signals(operation,sender,body) VALUES($1,$2,$3)", [id, actor, body]);
    });
  }
  async signals(actor: string, id: string, after: number) {
    return this.transaction(async c => {
      await this.row(c, id, actor);
      return (await c.query("SELECT sequence::int,body FROM demo_signals WHERE operation=$1 AND sender<>$2 AND sequence>$3 ORDER BY sequence LIMIT 64", [id, actor, after])).rows;
    });
  }
}
