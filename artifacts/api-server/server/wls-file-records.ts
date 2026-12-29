import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { executeWlsFile, WLS_FILE_MAX_BYTES, type WlsFileBlock, type WlsFileOperation, type WlsFileSelection } from "@shared/wls-file-execution";
import { WLS_FILE_RECORD_PREFIX, WLS_FILE_BLOCK_INSERT, wlsFileDigest as hash } from "./wls-file-block-append";
import { nonFinancialFileBlockAppend } from "./monetary-policy";
import { ownWlsInviteAddress } from "./wls-file-recipient";
import type { WlsFileRelayRequest } from "./wls-file-relay-policy";
import { offlineBinding, offlineDigest, offlineEvidence } from "@shared/wls-offline";
import { offlineReceiptSchema, type NearbyReceipt, type OfflineReceipt } from "@shared/wls-nearby-receipt";

export const WLS_RECORD_PREFIX = WLS_FILE_RECORD_PREFIX;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const ZERO = "0".repeat(64);
const INVITE_UNAVAILABLE = "Invitation expired, used or unavailable";
type Row = { id: string; sender_id: string; recipient_id: string; body: WlsFileOperation;
  binding: string; ack_secret: string; commitment_nonce: string };
type NearbyRow = Omit<Row, "body"> & { body: {
  id: string; senderId: string; recipientId: string; state: "receipted" | "included";
  receiptId: string; block: WlsFileBlock | null; offline: OfflineReceipt;
} };
type EvidenceRow = { operation_id: string; receipt_id: string; evidence: unknown };
const isNearby = (row: Row | NearbyRow): row is NearbyRow => "offline" in row.body;
export class WlsFileError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}
const reject = (message: string): never => { throw new WlsFileError(message); };

/** A transactional relay model must hold both account rows and the operation until its decision commits. */
export async function readWlsFileRelayRequest(c: PoolClient, actor: string, id: string,
  mode: "snapshot" | "lock"): Promise<WlsFileRelayRequest | null> {
  if (!UUID.test(id)) return null;
  const { rows } = await c.query<Omit<WlsFileRelayRequest, "acceptedAt"> & { acceptedAt: string | null }>(`
    SELECT op.id AS "operationId", op.sender_id AS "senderId", op.recipient_id AS "recipientId",
      sender.is_active AS "senderActive", recipient.is_active AS "recipientActive",
      op.body->>'state' AS state, op.body->>'acceptedAt' AS "acceptedAt"
    FROM wls_file_operations op
    JOIN users sender ON sender.id=op.sender_id
    JOIN users recipient ON recipient.id=op.recipient_id
    WHERE op.id=$1 AND (op.sender_id=$2 OR op.recipient_id=$2)
    ${mode === "lock" ? "FOR SHARE OF op, sender, recipient" : ""}`, [id, actor]);
  const row = rows[0];
  return row ? { ...row, acceptedAt: row.acceptedAt === null ? null : Date.parse(row.acceptedAt) } : null;
}

export class WlsFileRecords {
  constructor(private readonly pool: Pick<Pool, "connect">) {}
  private async transaction<T>(run: (c: PoolClient) => Promise<T>, readonly = false) {
    const c = await this.pool.connect();
    try {
      await c.query(readonly ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN");
      await c.query("SET LOCAL statement_timeout='5s'");
      const result = await run(c); await c.query("COMMIT"); return result;
    } catch (error) { await c.query("ROLLBACK").catch(() => {}); throw error; }
    finally { c.release(); }
  }
  private async active(c: PoolClient, ids: string[]) {
    const expected = [...new Set(ids)];
    const rows = (await c.query("SELECT id FROM users WHERE id=ANY($1::varchar[]) AND is_active=true", [expected])).rows;
    if (rows.length !== expected.length) throw new WlsFileError("Active participant accounts required", 403);
  }
  private async row(c: PoolClient, id: string, actor: string, lock = true): Promise<Row> {
    if (!UUID.test(id)) throw new WlsFileError("File operation unavailable", 404);
    const r = (await c.query(`SELECT * FROM wls_file_operations WHERE id=$1
      AND body->'offline' IS NULL AND (sender_id=$2 OR recipient_id=$2)${lock ? " FOR UPDATE" : ""}`, [id, actor])).rows[0] as Row | undefined;
    if (!r) throw new WlsFileError("File operation unavailable", 404);
    await this.active(c, [actor]);
    return r;
  }
  private async save(c: PoolClient, row: Row | NearbyRow) {
    await c.query("UPDATE wls_file_operations SET body=$2 WHERE id=$1", [row.id, row.body]);
  }
  private commitment(row: Row | NearbyRow) {
    if (isNearby(row)) return hash({ domain: WLS_RECORD_PREFIX, kind: "nearby-acknowledgement",
      nonce: row.commitment_nonce, signedEvidence: row.binding, receipt: row.body.offline });
    return hash({ domain: WLS_RECORD_PREFIX, nonce: row.commitment_nonce,
      operation: { ...row.body, state: "receipted", block: null } });
  }
  // The exact evidence accepted by reconcile is authoritative, not the file
  // digest or a device timestamp alone. Recheck its persisted binding before
  // including it or relying on a previously included nearby block.
  private nearbyMatches(row: NearbyRow, saved?: EvidenceRow) {
    const receipt = offlineReceiptSchema.safeParse(row.body.offline);
    const parsed = offlineEvidence.safeParse(saved?.evidence);
    if (!saved || !receipt.success || !parsed.success || saved.receipt_id !== row.body.receiptId ||
        saved.operation_id !== row.id) return false;
    const r = receipt.data, e = parsed.data, op = e.operation;
    return offlineDigest(offlineBinding("evidence", e)) === row.binding &&
      r.id === row.id && op.id === row.id && row.body.id === row.id &&
      r.receiptId === row.body.receiptId && r.senderId === op.senderAccount && r.recipientId === op.recipientAccount &&
      r.senderId === row.sender_id && r.recipientId === row.recipient_id &&
      row.body.senderId === row.sender_id && row.body.recipientId === row.recipient_id &&
      r.name === op.name && r.size === op.size && r.digest === op.digest && r.programHash === op.programHash &&
      r.deviceReported.approved === op.approved && r.deviceReported.accepted === e.acceptance.accepted &&
      r.deviceReported.verified === e.acknowledgement.verified && r.deviceReported.acknowledged === e.acknowledgement.acknowledged;
  }
  private async nearbyEvidence(c: PoolClient, ids: string[], lock = false) {
    const { rows } = await c.query<EvidenceRow>(`SELECT operation_id,receipt_id,evidence FROM wls_offline_evidence
      WHERE operation_id=ANY($1::uuid[])${lock ? " FOR SHARE" : ""}`, [ids]);
    return new Map(rows.map(row => [row.operation_id, row]));
  }
  private projectNearby(row: NearbyRow, saved: EvidenceRow | undefined, checked: WlsFileBlock[]): NearbyReceipt {
    if (!this.nearbyMatches(row, saved)) reject("Saved nearby acknowledgement requires review");
    const stored = row.body.block;
    const found = checked.find(b => b.id === stored?.id && b.receiptId === row.body.receiptId &&
      b.commitment === this.commitment(row));
    if ((row.body.state === "included") !== !!stored) reject("Saved nearby inclusion requires review");
    return { offline: row.body.offline, block: stored ? found ?? { ...stored, integrity: "unavailable" } : null,
      canInclude: row.body.state === "receipted" && HASH.test(row.commitment_nonce) };
  }
  async nearbyReceipts(actor: string, receiptId?: string) {
    return this.transaction(async c => {
      await this.active(c, [actor]);
      const { rows } = await c.query<NearbyRow>(`SELECT * FROM wls_file_operations
        WHERE (sender_id=$1 OR recipient_id=$1) AND body->'offline' IS NOT NULL
          AND ($2::text IS NULL OR body->>'receiptId'=$2)
        ORDER BY created_at DESC,id DESC LIMIT 32`, [actor, receiptId ?? null]);
      if (!rows.length) return [];
      if (receiptId && rows.length !== 1) reject("Saved nearby receipt requires review");
      const evidence = await this.nearbyEvidence(c, rows.map(row => row.id));
      const checked = rows.some(row => row.body.block) ? await this.blocks(c) : [];
      return rows.map(row => this.projectNearby(row, evidence.get(row.id), checked));
    }, true);
  }
  async includeNearby(actor: string, receiptId: string) {
    return this.transaction(async c => {
      const { rows } = await c.query<NearbyRow>(`SELECT * FROM wls_file_operations
        WHERE body->'offline' IS NOT NULL AND body->>'receiptId'=$1 AND (sender_id=$2 OR recipient_id=$2)
        LIMIT 2 FOR UPDATE`, [receiptId, actor]);
      if (rows.length !== 1) throw new WlsFileError("Nearby receipt unavailable", 404);
      const row = rows[0];
      await this.active(c, [actor]);
      const saved = (await this.nearbyEvidence(c, [row.id], true)).get(row.id);
      if (!this.nearbyMatches(row, saved)) reject("Saved nearby acknowledgement requires review");
      if (row.body.state === "receipted" && !row.body.block && HASH.test(row.commitment_nonce)) {
        await this.active(c, [row.sender_id, row.recipient_id]);
        await this.appendBlock(c, row);
      } else if (row.body.state !== "included" || !row.body.block) {
        reject("This nearby receipt is not eligible for public inclusion");
      }
      return this.projectNearby(row, saved, await this.blocks(c));
    });
  }
  private async project(c: PoolClient, row: Row, actor: string, checked?: WlsFileBlock[]): Promise<WlsFileOperation> {
    const result = structuredClone(row.body);
    if (result.block) {
      const blocks = checked ?? await this.blocks(c);
      const found = blocks.find(b => b.id === result.block!.id);
      result.block = found && found.receiptId === result.receiptId && found.commitment === this.commitment(row)
        ? found : { ...result.block, integrity: "unavailable" };
    }
    if (actor === row.recipient_id && result.state === "verified") result.ackToken = row.ack_secret;
    return result;
  }
  async issueInvite(actor: string) {
    return this.transaction(async c => {
      const address = await ownWlsInviteAddress(c, actor);
      const token = randomBytes(32).toString("hex");
      const { rows: [row] } = await c.query(`INSERT INTO wls_file_invites(recipient_id,wave_address,token_hash,expires_at)
        VALUES($1,$2,$3,clock_timestamp()+interval '5 minutes')
        ON CONFLICT (recipient_id) DO UPDATE SET wave_address=EXCLUDED.wave_address, token_hash=EXCLUDED.token_hash,
          expires_at=clock_timestamp()+interval '5 minutes' RETURNING expires_at`, [actor, address, hash(token)]);
      return { token, expiresAt: (row.expires_at as Date).toISOString() };
    });
  }
  async revokeInvite(actor: string, token: string) {
    return this.transaction(async c => {
      await this.active(c, [actor]);
      await c.query("DELETE FROM wls_file_invites WHERE recipient_id=$1 AND token_hash=$2", [actor, hash(token)]);
    });
  }
  async resolveInvite(actor: string, token: string) {
    return this.transaction(async c => {
      await this.active(c, [actor]);
      const { rows: [row] } = await c.query(`SELECT recipient_id,wave_address,expires_at
        FROM wls_file_invites WHERE token_hash=$1 AND expires_at>clock_timestamp() AND recipient_id<>$2`, [hash(token), actor]);
      if (!row || !await this.inviteAddressMatches(c, row.recipient_id, row.wave_address))
        throw new WlsFileError(INVITE_UNAVAILABLE, 404);
      return { address: row.wave_address as string, expiresAt: (row.expires_at as Date).toISOString() };
    }, true);
  }
  private async inviteAddressMatches(c: PoolClient, recipient: string, address: string) {
    try { return await ownWlsInviteAddress(c, recipient) === address; }
    catch (error) {
      if (error instanceof WlsFileError) return false;
      throw error;
    }
  }
  async admit(actor: string, recipientId: string, source: string, selection: WlsFileSelection, permission: boolean, invite?: string) {
    if (!permission || actor === recipientId) reject("Explicit permission and a different recipient are required");
    if (!UUID.test(selection.id) || !HASH.test(selection.digest) ||
        !Number.isInteger(selection.size) || selection.size < 1 || selection.size > WLS_FILE_MAX_BYTES ||
        !selection.name || selection.name.length > 128 || /[\u0000-\u001f]/.test(selection.name))
      reject("Invalid bounded file selection");
    let execution: ReturnType<typeof executeWlsFile>;
    try { execution = executeWlsFile(source, selection); }
    catch { throw new WlsFileError("WLS compilation or capability execution rejected", 400); }
    const programHash = hash({ profile: execution.profile, capability: execution.capability, code: execution.code });
    const inviteHash = invite === undefined ? undefined : hash(invite);
    const binding = hash({ actor, recipientId, source, selection, programHash,
      ...(inviteHash === undefined ? {} : { inviteHash }) });
    return this.transaction(async c => {
      await this.active(c, [actor, recipientId]);
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1412))", [selection.id]);
      const existing = (await c.query("SELECT * FROM wls_file_operations WHERE id=$1", [selection.id])).rows[0] as Row | undefined;
      if (existing) {
        if (existing.sender_id !== actor || existing.binding !== binding) reject("Operation identity is already bound to other content");
        return this.project(c, existing, actor);
      }
      // Bound open requests per sender without racing different operation IDs.
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1413))", [actor]);
      const count = (await c.query(`SELECT count(*)::int AS n FROM wls_file_operations
        WHERE sender_id=$1 AND body->>'state' IN ('requested','accepted','verified')`, [actor])).rows[0].n;
      if (count >= 20) reject("Cancel or finish existing WLS file requests before creating more");
      if (inviteHash) {
        // Lock before checking time: waiting behind a rotate/revoke must not
        // admit an expired invitation. Delete and operation insert commit together.
        const locked = await c.query(`SELECT recipient_id FROM wls_file_invites
          WHERE recipient_id=$1 AND token_hash=$2 FOR UPDATE`, [recipientId, inviteHash]);
        if (locked.rowCount !== 1 || !await this.inviteAddressMatches(c, recipientId, selection.recipient))
          throw new WlsFileError(INVITE_UNAVAILABLE, 404);
        const used = await c.query(`DELETE FROM wls_file_invites WHERE recipient_id=$1 AND token_hash=$2
          AND wave_address=$3 AND expires_at>clock_timestamp()`, [recipientId, inviteHash, selection.recipient]);
        if (used.rowCount !== 1) throw new WlsFileError(INVITE_UNAVAILABLE, 404);
      }
      const body: WlsFileOperation = { ...selection, senderId: actor, recipientId, source, programHash,
        profile: execution.profile, cycles: execution.cycles, state: "requested",
        acceptedAt: null, verifiedAt: null, acknowledgedAt: null, receiptId: null, block: null };
      const row: Row = { id: selection.id, sender_id: actor, recipient_id: recipientId, body, binding,
        ack_secret: randomBytes(32).toString("hex"), commitment_nonce: randomBytes(32).toString("hex") };
      await c.query("INSERT INTO wls_file_operations(id,sender_id,recipient_id,body,binding,ack_secret,commitment_nonce) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [row.id, actor, recipientId, body, binding, row.ack_secret, row.commitment_nonce]);
      return this.project(c, row, actor);
    });
  }
  async list(actor: string) {
    return this.transaction(async c => {
      await this.active(c, [actor]);
      const rows = (await c.query(`SELECT * FROM wls_file_operations WHERE (sender_id=$1 OR recipient_id=$1) AND body->'offline' IS NULL
        ORDER BY created_at DESC,id DESC LIMIT 50`, [actor])).rows as Row[];
      const checked = rows.some(row => row.body.block) ? await this.blocks(c) : [];
      return Promise.all(rows.map(row => this.project(c, row, actor, checked)));
    }, true);
  }
  async incoming(actor: string, id: string) {
    return this.transaction(async c => {
      const row = await this.row(c, id, actor, false);
      if (row.recipient_id !== actor) throw new WlsFileError("File operation unavailable", 404);
      return this.project(c, row, actor);
    }, true);
  }
  async includedReceipt(actor: string, receiptId: string) {
    const unavailable = () => new WlsFileError("WLS file receipt unavailable", 404);
    if (!UUID.test(receiptId)) throw unavailable();
    return this.transaction(async c => {
      await this.active(c, [actor]);
      const { rows } = await c.query<Row>(`SELECT * FROM wls_file_operations
        WHERE body->>'receiptId'=$1 AND body->>'state'='included'
          AND (sender_id=$2 OR recipient_id=$2) LIMIT 2`, [receiptId, actor]);
      if (rows.length !== 1 || !rows[0].body.block || !rows[0].body.verifiedAt || !rows[0].body.acknowledgedAt)
        throw unavailable();
      return this.project(c, rows[0], actor);
    }, true);
  }
  async accept(actor: string, id: string) {
    return this.transaction(async c => {
      const row = await this.row(c, id, actor);
      await this.active(c, [row.sender_id, row.recipient_id]);
      if (actor !== row.recipient_id || !["requested", "accepted"].includes(row.body.state)) reject("Request cannot be accepted");
      row.body.acceptedAt ??= new Date().toISOString(); row.body.state = "accepted";
      await this.save(c, row); return this.project(c, row, actor);
    });
  }
  /** Offline policy snapshot only. A live issuer would need transactional revalidation. */
  async readRelayRequest(actor: string, id: string): Promise<WlsFileRelayRequest | null> {
    if (!UUID.test(id)) return null;
    return this.transaction(c => readWlsFileRelayRequest(c, actor, id, "snapshot"), true);
  }
  async verify(actor: string, id: string, digest: string, size: number) {
    return this.transaction(async c => {
      const row = await this.row(c, id, actor);
      if (actor !== row.recipient_id || !row.body.acceptedAt || row.body.state === "cancelled" ||
          digest !== row.body.digest || size !== row.body.size) reject("Receiver integrity assertion rejected");
      if (row.body.state === "accepted") {
        row.body.verifiedAt = new Date().toISOString(); row.body.state = "verified"; await this.save(c, row);
      }
      return this.project(c, row, actor);
    });
  }
  async acknowledge(actor: string, id: string, token: string) {
    return this.transaction(async c => {
      const row = await this.row(c, id, actor);
      const received = Buffer.from(token), expected = Buffer.from(row.ack_secret);
      if (actor !== row.recipient_id || !row.body.verifiedAt || row.body.state === "cancelled" ||
          received.length !== expected.length || !timingSafeEqual(received, expected)) reject("Acknowledgement rejected");
      if (row.body.state === "verified") {
        row.body.acknowledgedAt = new Date().toISOString(); row.body.state = "acknowledged"; await this.save(c, row);
      }
      return this.project(c, row, actor);
    });
  }
  async cancel(actor: string, id: string) {
    return this.transaction(async c => {
      const row = await this.row(c, id, actor);
      if (row.body.acknowledgedAt) reject("Acknowledged evidence cannot be cancelled");
      row.body.state = "cancelled"; await this.save(c, row); return this.project(c, row, actor);
    });
  }
  async recover(actor: string, id: string) {
    // Two transactions deliberately preserve receipt persistence independently
    // of record inclusion. Retrying never sends a file or invents consent.
    await this.transaction(async c => {
      const row = await this.row(c, id, actor);
      if (!row.body.acknowledgedAt || row.body.state === "cancelled") reject("Explicit durable acknowledgement required");
      if (row.body.state === "acknowledged") {
        row.body.receiptId = randomUUID(); row.body.state = "receipted"; await this.save(c, row);
      }
    });
    return this.transaction(async c => {
      const row = await this.row(c, id, actor);
      if (row.body.state !== "receipted") return this.project(c, row, actor);
      await this.appendBlock(c, row);
      return this.project(c, row, actor);
    });
  }
  private async appendBlock(c: PoolClient, row: Row | NearbyRow) {
    // Share allocation serialization with the existing monetary block writer,
    // not its receipt format, financial authority or settlement semantics.
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended('nexus-monetary-chain-v1',0))");
    const chain = await this.blocks(c);
    if (chain.some(b => b.integrity !== "linkage_checked")) reject("WLS linkage requires review before appending");
    const prior = chain.at(-1);
    const latest = (await c.query("SELECT block_number,psi_channel FROM blockchain_blocks ORDER BY block_number DESC LIMIT 1 FOR UPDATE")).rows[0];
    const number = Number(latest?.block_number ?? -1) + 1;
    const unsigned = { version: 1, number, receiptId: row.body.receiptId!, previousHash: prior?.hash ?? ZERO,
      commitment: this.commitment(row) };
    const block: WlsFileBlock = { id: randomUUID(), ...unsigned,
      hash: hash({ domain: WLS_RECORD_PREFIX, ...unsigned }), integrity: "linkage_checked" };
    const params = [block.id, number, WLS_RECORD_PREFIX + JSON.stringify({ ...unsigned, hash: block.hash }),
      latest?.psi_channel ?? null, JSON.stringify([unsigned.receiptId])];
    await nonFinancialFileBlockAppend(WLS_FILE_BLOCK_INSERT, params, () => c.query(WLS_FILE_BLOCK_INSERT, params));
    row.body.block = block; row.body.state = "included"; await this.save(c, row);
  }
  private async blocks(c: PoolClient): Promise<WlsFileBlock[]> {
    const rows = (await c.query(`SELECT id,block_number,
      CASE WHEN octet_length(content)<=2048 THEN content ELSE NULL END AS content,
      tx_count,nxt_reward::text,
      CASE WHEN jsonb_typeof(transactions)='array' THEN
        CASE WHEN jsonb_array_length(transactions)<=2 THEN transactions ELSE NULL END
        ELSE NULL END AS transactions
      FROM blockchain_blocks WHERE content LIKE $1 ORDER BY block_number LIMIT 1001`, [WLS_RECORD_PREFIX + "%"])).rows;
    if (rows.length > 1000) throw new WlsFileError("WLS linkage verifier capacity unavailable", 503);
    if (!rows.length) return [];
    const bodies = rows.map(r => {
      try { return JSON.parse(r.content.slice(WLS_RECORD_PREFIX.length)); } catch { return {}; }
    });
    const receiptIds = bodies.map(b => b.receiptId).filter((id): id is string => typeof id === "string" && UUID.test(id));
    const receipts = (await c.query(`SELECT * FROM wls_file_operations
      WHERE body->>'receiptId'=ANY($1::text[])`, [receiptIds])).rows as (Row | NearbyRow)[];
    const owned = new Map<string | null, Row | NearbyRow | null>();
    for (const row of receipts) owned.set(row.body.receiptId, owned.has(row.body.receiptId) ? null : row);
    const nearby = receipts.filter(isNearby);
    const evidence = nearby.length ? await this.nearbyEvidence(c, nearby.map(row => row.id)) : new Map();
    let previousHash = ZERO, valid = true;
    return rows.map((r, index) => {
      const b = bodies[index], receipt = owned.get(b.receiptId);
      const unsigned = { version: b.version, number: b.number, receiptId: b.receiptId,
        previousHash: b.previousHash, commitment: b.commitment };
      valid &&= Object.keys(b).sort().join(",") === "commitment,hash,number,previousHash,receiptId,version" &&
        b.version === 1 && b.number === r.block_number && UUID.test(b.receiptId) &&
        HASH.test(b.commitment) && b.previousHash === previousHash && HASH.test(b.hash) &&
        b.hash === hash({ domain: WLS_RECORD_PREFIX, ...unsigned }) && r.tx_count === 1 &&
        Number(r.nxt_reward) === 0 && JSON.stringify(r.transactions) === JSON.stringify([b.receiptId]) &&
        !!receipt && receipt.body.state === "included" &&
        (isNearby(receipt) ? HASH.test(receipt.commitment_nonce) && this.nearbyMatches(receipt, evidence.get(receipt.id))
          : !!receipt.body.verifiedAt && !!receipt.body.acknowledgedAt) &&
        receipt.body.senderId === receipt.sender_id && receipt.body.recipientId === receipt.recipient_id &&
        receipt.body.block?.id === r.id && receipt.body.block?.number === r.block_number &&
        this.commitment(receipt) === b.commitment;
      const safe = (v: unknown) => typeof v === "string" && HASH.test(v) ? v : ZERO;
      previousHash = safe(b.hash);
      return { id: UUID.test(r.id) ? r.id : "unavailable", number: r.block_number,
        hash: safe(b.hash), previousHash: safe(b.previousHash), commitment: safe(b.commitment),
        receiptId: UUID.test(b.receiptId) ? b.receiptId : "unavailable", integrity: valid ? "linkage_checked" : "unavailable" };
    });
  }
  async publicBlocks() { return this.transaction(c => this.blocks(c), true); }
  async portableFileSuffix(id: string, notBefore: string) {
    if (!UUID.test(id)) throw new WlsFileError("Public pilot evidence unavailable", 404);
    return this.transaction(async c => {
      const target = await c.query("SELECT id FROM blockchain_blocks WHERE id=$1 AND mined_at >= $2", [id,notBefore]);
      if (!target.rows.length) throw new WlsFileError("Public pilot evidence unavailable", 404);
      const blocks = await this.blocks(c);
      const index = blocks.findIndex(b => b.id === id);
      if (index < 0 || blocks.some(b => b.integrity !== "linkage_checked"))
        throw new WlsFileError("Public pilot evidence unavailable", 404);
      return blocks.slice(index).map(({number,receiptId,previousHash,commitment,hash}) =>
        ({version: 1 as const,number,receiptId,previousHash,commitment,hash}));
    }, true);
  }
  /** Reuse an explorer-owned read-only snapshot, without opening a transaction. */
  async readPublicBlocks(c: PoolClient) { return this.blocks(c); }
  async signal(actor: string, id: string, body: unknown) {
    return this.transaction(async c => {
      const row = await this.row(c, id, actor);
      const signal = body as { type?: string };
      if ((signal.type === "offer" && actor !== row.sender_id) || (signal.type === "answer" && actor !== row.recipient_id))
        reject("Signaling role does not match this request");
      const encoded = JSON.stringify(body);
      if (encoded.length > 64000) reject("Signaling limit exceeded");
      // The operation lock serializes admission and exact-repeat checking.
      // A lost reply must not create a second offer/answer or consume another slot.
      const { n, replayed } = (await c.query(`SELECT count(*)::int AS n,
        coalesce(bool_or(sender_id=$2 AND body=$3::jsonb), false) AS replayed
        FROM wls_file_signals WHERE operation_id=$1`, [id, actor, encoded])).rows[0];
      if (replayed) return;
      if (row.body.state !== "accepted") reject("Accept the request before signaling");
      if (n >= 64) reject("Signaling limit exceeded");
      await c.query("INSERT INTO wls_file_signals(operation_id,sender_id,body) VALUES($1,$2,$3)", [id, actor, body]);
    });
  }
  async signals(actor: string, id: string, after: number) {
    return this.transaction(async c => {
      await this.row(c, id, actor, false);
      return (await c.query(`SELECT sequence::text,body FROM wls_file_signals
        WHERE operation_id=$1 AND sender_id<>$2 AND sequence>$3 ORDER BY sequence LIMIT 64`, [id, actor, after])).rows;
    }, true);
  }
}
