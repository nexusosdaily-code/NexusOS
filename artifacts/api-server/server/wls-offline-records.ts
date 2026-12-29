import { randomBytes, randomUUID } from "node:crypto";
import { p256 } from "@noble/curves/nist.js";
import { hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import type { Pool, PoolClient } from "pg";
import { WlsFileError } from "./wls-file-records";
import { ownWlsInviteAddress } from "./wls-file-recipient";
import type { OfflineReceipt } from "@shared/wls-nearby-receipt";
import {
  OFFLINE_PROFILE, OFFLINE_SOURCE, ackMessage, acceptMessage, checkOfflineOperation, checkOfflineTimes,
  consentMessage, offlineBinding, offlineDigest, offlineEvidence, type OfflineAuthority, type OfflineRole,
} from "@shared/wls-offline";

type Pair = {
  proof: string; confirmation: string; public_key: string; role: OfflineRole; mode: "enrol" | "resume";
  account_id: string | null; authority_id: string | null;
};
type AuthorityRow = {
  id: string; device_id: string; account_id: string; address: string; public_key: string;
  role: OfflineRole; issued_at: Date; expires_at: Date; revoked_at: Date | null;
};
type OfflineActor = { account: string; device: string; grant: string };
const invalid = (message: string, status = 409): never => { throw new WlsFileError(message, status); };
const unavailable = () => invalid("Offline receipt unavailable", 404);
function checkPoint(point: string) {
  if (!/^04[0-9a-f]{128}$/.test(point)) invalid("Invalid P-256 public key", 400);
  try { p256.Point.fromHex(point).assertValidity(); }
  catch { invalid("Invalid P-256 public key", 400); }
}
function signatureMatches(key: string, message: string, sig: string) {
  return p256.verify(hexToBytes(sig), utf8ToBytes(message), hexToBytes(key), {
    format: "der", lowS: true, prehash: true,
  });
}
function project(row: AuthorityRow): OfflineAuthority {
  return { id: row.id, device: row.device_id, account: row.account_id, key: row.public_key, role: row.role,
    address: row.address, issued: row.issued_at.getTime(), expires: row.expires_at.getTime() };
}

export class WlsOfflineRecords {
  constructor(private readonly pool: Pick<Pool, "connect" | "query">) {}
  private async tx<T>(run: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL statement_timeout='5s'");
      const value = await run(c);
      await c.query("COMMIT");
      return value;
    } catch (error) { await c.query("ROLLBACK").catch(() => {}); throw error; }
    finally { c.release(); }
  }
  async start(input: { proof: string; confirmation: string; publicKey: string; role: OfflineRole; mode: Pair["mode"] }) {
    checkPoint(input.publicKey);
    const id = randomUUID();
    await this.tx(async c => {
      await c.query("SELECT pg_advisory_xact_lock(1474,1)");
      await c.query(`DELETE FROM wls_offline_pairings WHERE greatest(expires_at,session_until) <= clock_timestamp()`);
      const { rows: [capacity] } = await c.query(`SELECT count(*)::int AS n FROM wls_offline_pairings`);
      if (capacity.n >= 256) invalid("Pilot sign-in capacity reached", 429);
      await c.query(`INSERT INTO wls_offline_pairings(id,proof,confirmation,public_key,role,mode,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '5 minutes')`,
      [id, input.proof, input.confirmation, input.publicKey, input.role, input.mode]);
    });
    return { id };
  }
  async approve(id: string, confirmation: string, account: string, browserSession: string) {
    await this.tx(async c => {
      const { rows: [pair] } = await c.query<Pair>(`SELECT * FROM wls_offline_pairings
        WHERE id=$1 AND account_id IS NULL AND expires_at>clock_timestamp() FOR UPDATE`, [id]);
      if (!pair || pair.confirmation !== offlineDigest(confirmation)) invalid("Approval code invalid or unavailable", 404);
      const address = await ownWlsInviteAddress(c, account);
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1474))", [account]);
      let device = (await c.query(`SELECT * FROM wls_offline_devices WHERE public_key=$1 FOR UPDATE`, [pair.public_key])).rows[0];
      if (device && (device.account_id !== account || device.role !== pair.role || device.revoked_at))
        invalid("Device key unavailable for this account", 403);
      if (!device) {
        if (pair.mode === "resume") invalid("Enrol this device before signing in", 403);
        const { rows: [count] } = await c.query(`SELECT count(*)::int AS n FROM wls_offline_devices
          WHERE account_id=$1 AND revoked_at IS NULL`, [account]);
        if (count.n >= 4) invalid("Pilot device limit reached");
        device = (await c.query(`INSERT INTO wls_offline_devices(id,account_id,role,public_key)
          VALUES($1,$2,$3,$4) RETURNING *`, [randomUUID(), account, pair.role, pair.public_key])).rows[0];
      }
      let authority = (await c.query<AuthorityRow>(`SELECT * FROM wls_offline_authorities
        WHERE device_id=$1 ORDER BY issued_at DESC LIMIT 1`, [device.id])).rows[0];
      if (pair.mode === "enrol") {
        const { rows: [count] } = await c.query(`SELECT count(*)::int AS n FROM wls_offline_authorities
          WHERE device_id=$1 AND issued_at>clock_timestamp()-interval '24 hours'`, [device.id]);
        if (count.n >= 12) invalid("Pilot enrolment limit reached", 429);
        authority = (await c.query<AuthorityRow>(`INSERT INTO wls_offline_authorities(id,device_id,address,issued_at,expires_at)
          SELECT $1,$2,$3,t,t+interval '24 hours' FROM (SELECT clock_timestamp() AS t) n RETURNING *`,
        [randomUUID(), device.id, address])).rows[0];
      }
      if (!authority) invalid("Enrol this device before signing in", 403);
      const confirmed = await c.query(`UPDATE wls_offline_pairings SET account_id=$2,authority_id=$3,browser_session_id=$4
        WHERE id=$1 AND expires_at>clock_timestamp() AND EXISTS (
          SELECT 1 FROM sessions WHERE id=$4 AND user_id=$2 AND expires_at>clock_timestamp())`,
      [id, account, authority.id, browserSession]);
      if (!confirmed.rowCount) invalid("Device approval expired", 404);
    });
  }
  async exchange(id: string, secret: string, signature: string) {
    return this.tx(async c => {
      const { rows: [pair] } = await c.query<Pair>(`SELECT p.* FROM wls_offline_pairings p
        JOIN sessions s ON s.id=p.browser_session_id AND s.user_id=p.account_id AND s.expires_at>clock_timestamp()
        WHERE p.id=$1 AND p.expires_at>clock_timestamp() AND p.authority_id IS NOT NULL FOR UPDATE OF p`, [id]);
      const proof = offlineDigest(secret);
      if (!pair || pair.proof !== proof || !signatureMatches(pair.public_key, offlineBinding("browser-pairing", { id, proof }), signature))
        invalid("Approve the device in NexusOS first, or start again", 401);
      const authority = (await this.authorities(c, [pair.authority_id!]))[0];
      if (!authority || authority.revoked_at) invalid("Device unavailable", 403);
      const token = offlineDigest(offlineBinding("companion-session", { id, secret }));
      await c.query(`UPDATE wls_offline_pairings SET token_hash=$2,
        session_until=COALESCE(session_until,clock_timestamp()+interval '12 hours') WHERE id=$1`, [id, offlineDigest(token)]);
      return { authority: project(authority), token };
    });
  }
  async actor(token: string): Promise<OfflineActor> {
    const { rows: [row] } = await this.pool.query<OfflineActor>(`SELECT d.id AS device,d.account_id AS account,p.id AS grant
      FROM wls_offline_pairings p JOIN wls_offline_authorities a ON a.id=p.authority_id
      JOIN wls_offline_devices d ON d.id=a.device_id JOIN users u ON u.id=d.account_id
      JOIN sessions s ON s.id=p.browser_session_id AND s.user_id=u.id AND s.expires_at>clock_timestamp()
      WHERE p.token_hash=$1 AND p.session_until>clock_timestamp() AND d.revoked_at IS NULL AND u.is_active=true`,
    [offlineDigest(token)]);
    if (!row) return invalid("Sign in to NexusOS again to sync", 401);
    return row;
  }
  async peer(actor: OfflineActor, device: string, address: string) {
    return this.tx(async c => {
      const { rows: [row] } = await c.query<AuthorityRow>(`SELECT a.*,d.account_id,d.public_key,d.role,d.revoked_at
        FROM wls_offline_authorities a JOIN wls_offline_devices d ON d.id=a.device_id JOIN users u ON u.id=d.account_id
        WHERE d.id=$1 AND a.address=$2 AND d.account_id<>$3 AND d.revoked_at IS NULL
          AND u.is_active=true AND a.expires_at>clock_timestamp()
        ORDER BY a.issued_at DESC,a.id DESC LIMIT 1`, [device, address, actor.account]);
      if (!row || await ownWlsInviteAddress(c, row.account_id) !== address)
        return invalid("Enrolled peer unavailable for that address and device ID", 404);
      return project(row);
    });
  }
  async revoke(actor: OfflineActor, device: string) {
    await this.pool.query(`UPDATE wls_offline_devices SET revoked_at=coalesce(revoked_at,clock_timestamp())
      WHERE id=$1 AND account_id=$2`, [device, actor.account]);
    return { ok: true };
  }
  private async authorities(c: PoolClient, ids: string[]) {
    const { rows } = await c.query<AuthorityRow>(`SELECT a.*,d.account_id,d.public_key,d.role,d.revoked_at
      FROM wls_offline_authorities a JOIN wls_offline_devices d ON d.id=a.device_id
      JOIN users u ON u.id=d.account_id
      WHERE a.id=ANY($1::uuid[]) AND u.is_active=true ORDER BY d.id,a.id FOR SHARE OF d,u`, [ids]);
    return rows;
  }
  async reconcile(actor: OfflineActor, submitted: unknown): Promise<OfflineReceipt> {
    const evidence = offlineEvidence.parse(submitted);
    const { operation: op, consent, acceptance, acknowledgement } = evidence;
    if (![op.senderAccount, op.recipientAccount].includes(actor.account)) return unavailable();
    const binding = offlineDigest(offlineBinding("evidence", evidence));
    return this.tx(async c => {
      // Use the same operation lock as online admission. Never reuse another
      // request's ID. Reconciliation cannot invoke the public block writer.
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1412))", [op.id]);
      const authorities = await this.authorities(c, [op.sender, op.recipient]);
      const senderRow = authorities.find(a => a.id === op.sender);
      const recvRow = authorities.find(a => a.id === op.recipient);
      const actorRow = (await c.query(`SELECT id FROM wls_offline_devices
        WHERE id=$1 AND account_id=$2 AND revoked_at IS NULL FOR SHARE`, [actor.device, actor.account])).rows[0];
      if (!senderRow || !recvRow || !actorRow || senderRow.revoked_at || recvRow.revoked_at)
        return invalid("Participant authority is unavailable or revoked", 403);
      const grant = await c.query(`SELECT p.id FROM wls_offline_pairings p
        JOIN wls_offline_authorities a ON a.id=p.authority_id AND a.device_id=$3
        JOIN sessions s ON s.id=p.browser_session_id AND s.user_id=$2
        WHERE p.id=$1 AND p.account_id=$2 AND p.session_until>clock_timestamp()
          AND s.expires_at>clock_timestamp() FOR SHARE OF p,s`, [actor.grant, actor.account, actor.device]);
      if (!grant.rowCount) return invalid("Sign in to NexusOS again to sync", 401);
      const sender = project(senderRow), receiver = project(recvRow);
      if (await ownWlsInviteAddress(c, sender.account) !== sender.address ||
          await ownWlsInviteAddress(c, receiver.account) !== receiver.address)
        return invalid("Participant registration changed", 403);
      const now = (await c.query("SELECT clock_timestamp() AS now")).rows[0].now as Date;
      if ([sender, receiver].some(a => now.getTime() >= a.expires)) return invalid("Participant enrolment expired", 410);
      let program;
      try {
        program = checkOfflineOperation(op, sender, receiver);
        checkOfflineTimes(evidence, sender, receiver, now.getTime());
        checkPoint(op.exchange.central.ephemeral);
        checkPoint(op.exchange.peripheral.ephemeral);
        if (!signatureMatches(sender.key, consentMessage(op), consent) ||
            !signatureMatches(receiver.key, acceptMessage({ operation: op, consent }, acceptance.accepted), acceptance.signature) ||
            !signatureMatches(receiver.key, ackMessage({ operation: op, consent }, acceptance, acknowledgement.verified,
              acknowledgement.acknowledged), acknowledgement.signature)) throw new Error("Signature mismatch");
      } catch { return invalid("Signed WLS evidence or device times did not verify", 422); }
      const { rows: [existing] } = await c.query(`SELECT binding,body,sender_id,recipient_id FROM wls_file_operations WHERE id=$1`, [op.id]);
      if (existing) {
        if (existing.binding !== binding || !existing.body.offline || existing.sender_id !== sender.account ||
            existing.recipient_id !== receiver.account) return invalid("Operation identity is already bound to different evidence");
        return existing.body.offline;
      }
      const receipt: OfflineReceipt = {
        id: op.id, receiptId: randomUUID(), profile: OFFLINE_PROFILE, source: OFFLINE_SOURCE,
        name: op.name, size: op.size, digest: op.digest, programHash: op.programHash, cycles: program.cycles,
        senderId: sender.account, recipientId: receiver.account, serverAcceptedAt: now.toISOString(),
        deviceReported: { approved: op.approved, accepted: acceptance.accepted,
          verified: acknowledgement.verified, acknowledged: acknowledgement.acknowledged },
      };
      const body = { id: receipt.id, senderId: sender.account, recipientId: receiver.account,
        state: "receipted", receiptId: receipt.receiptId, block: null, offline: receipt };
      await c.query(`INSERT INTO wls_file_operations(id,sender_id,recipient_id,body,binding,ack_secret,commitment_nonce)
        VALUES($1,$2,$3,$4,$5,'',$6)`,
      [op.id, sender.account, receiver.account, body, binding, randomBytes(32).toString("hex")]);
      await c.query(`INSERT INTO wls_offline_evidence(operation_id,receipt_id,evidence) VALUES($1,$2,$3)`,
        [op.id, receipt.receiptId, evidence]);
      return receipt;
    });
  }
  async receipts(actor: OfflineActor, receiptId?: string): Promise<OfflineReceipt[]> {
    const { rows } = await this.pool.query<{ receipt: OfflineReceipt }>(`SELECT op.body->'offline' AS receipt
      FROM wls_file_operations op JOIN wls_offline_evidence ev ON ev.operation_id=op.id
      JOIN users u ON u.id=$1 AND u.is_active=true
      JOIN wls_offline_devices d ON d.id=$3 AND d.account_id=u.id AND d.revoked_at IS NULL
      WHERE (op.sender_id=$1 OR op.recipient_id=$1) AND ($2::uuid IS NULL OR ev.receipt_id=$2)
      ORDER BY op.created_at DESC,op.id DESC LIMIT 32`, [actor.account, receiptId ?? null, actor.device]);
    if (receiptId && rows.length !== 1) return unavailable();
    return rows.map(row => row.receipt);
  }
}
