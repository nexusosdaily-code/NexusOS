import { createHash, randomUUID } from "node:crypto";
import express, { type Express, type RequestHandler, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import {
  AGREEMENT_COMMENT_MAX, AGREEMENT_MAX_COMMENTS, AGREEMENT_MAX_PARTICIPANTS, AGREEMENT_MAX_VERSIONS, AGREEMENT_NOTE_MAX,
  AGREEMENT_TITLE_MAX, AGREEMENT_ZERO_HASH, agreementAnchorNm, agreementCharacters, agreementLinkHash, agreementTextProblem,
  type AgreementProofBundle,
} from "@shared/wave-agreement";
import { isContractSignedRecord, verifyContractSignedRecord } from "@shared/wls-contract-signature";
import { contractSignatureService, type ContractSigner, type ContractSignOptions } from "./wls-contract-signatures";
import { LatticeSecretUnavailable } from "./lattice-identity";
import { monetaryReceiptOwnerBoundary } from "./monetary-policy";
import { ownRegisteredWaveAddress, resolveRegisteredWaveParticipant } from "./wave-recipient-directory";
import { queueAgreementEvent } from "./agreement-agent";

/**
 * Wave Agreements: participant-only drafting, amendments, comments and
 * version-bound signatures. Signatures go through the existing contract-signing
 * service (operator-custodial ML-DSA-65 key per account). The agreement becomes
 * final only when every participant has signed the same version; it is then
 * linked into each participant's own agreement chain by wavelength anchor.
 * Not end-to-end encrypted: NexusOS stores the text for the participants.
 * Non-financial: no wallet, balance or fee is read or written here.
 *
 * Follow-up work (participant prompts, limited reminders and clearing
 * signatures bound to earlier text) is queued for the Agreement Agent in the
 * same transaction as the event, so it is visible in the Coordinator.
 */
export const AGREEMENT_ROOT = "/api/wave-agreements";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
export class WaveAgreementError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

type Agreement = { id: string; title: string; creator_id: string; status: "drafting" | "final"; current_version: number;
  final_version: number | null; created_at: Date; finalised_at: Date | null };
type Participant = { user_id: string; username: string; wave_address: string; role: "initiator" | "participant"; position: number; last_seen_version: number };
type Version = { version: number; author_id: string; kind: "draft" | "amendment"; note: string; content: string; content_hash: string;
  characters: number; anchor_nm: number; created_at: Date };
type SignatureRow = { version: number; user_id: string; request_id: string; receipt_id: string | null; signed_at: Date | null; cleared_at: Date | null };
type LinkRow = { user_id: string; position: number; agreement_id: string; version: number; content_hash: string; signer_key_id: string; anchor_nm: number;
  previous_anchor_nm: number | null; previous_link_hash: string; link_hash: string; linked_at: Date };

export type WaveAgreementDeps = {
  loadSigner: (userId: string) => Promise<ContractSigner | null>;
  contractOptions?: ContractSignOptions;
  /** Wakes the Agreement Agent after its work was queued (the periodic tick also picks it up). */
  agentQueued?: () => void;
};

export function waveAgreementService(pool: Pool, deps: WaveAgreementDeps) {
  const contracts = contractSignatureService(pool, deps.contractOptions);
  async function transaction<T>(mode: "read" | "write", work: (c: PoolClient) => Promise<T>) {
    const c = await pool.connect();
    try {
      await c.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN");
      await c.query("SET LOCAL statement_timeout='5s'");
      if (mode === "write") await c.query("SET LOCAL lock_timeout='3s'");
      const result = await work(c);
      await c.query("COMMIT");
      return result;
    } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
    finally { c.release(); }
  }
  /** Same response for "missing" and "not a participant", so existence is not disclosed. */
  async function participantAgreement(c: PoolClient, userId: string, id: string, lock = false) {
    if (!UUID.test(id)) throw new WaveAgreementError("No matching agreement for this account", 404);
    const agreement = (await c.query<Agreement>(`SELECT * FROM wave_agreements WHERE id=$1${lock ? " FOR UPDATE" : ""}`, [id])).rows[0];
    const participants = agreement ? (await c.query<Participant>(
      "SELECT user_id,username,wave_address,role,position,last_seen_version FROM wave_agreement_participants WHERE agreement_id=$1 ORDER BY position", [id])).rows : [];
    if (!agreement || !participants.some(p => p.user_id === userId)) throw new WaveAgreementError("No matching agreement for this account", 404);
    return { agreement, participants };
  }
  const versionOf = async (c: PoolClient, id: string, version: number) =>
    (await c.query<Version>("SELECT * FROM wave_agreement_versions WHERE agreement_id=$1 AND version=$2", [id, version])).rows[0];

  async function eligibility(userId: string) {
    const own = await ownRegisteredWaveAddress(pool, userId);
    return { registered: !!own, waveAddress: own?.waveAddress ?? null, username: own?.username ?? null };
  }

  async function create(userId: string, input: { title: string; content: string; recipients: string[] }) {
    const own = await ownRegisteredWaveAddress(pool, userId);
    if (!own) throw new WaveAgreementError("Register a public wave address for your account before starting an agreement.", 403, "WAVE_ADDRESS_REQUIRED");
    const problem = agreementTextProblem(input.content);
    if (problem) throw new WaveAgreementError(problem, 400);
    const unique = [...new Set(input.recipients)];
    if (!unique.length) throw new WaveAgreementError("Choose at least one recipient from the directory.", 400);
    if (unique.length + 1 > AGREEMENT_MAX_PARTICIPANTS)
      throw new WaveAgreementError(`An agreement can have at most ${AGREEMENT_MAX_PARTICIPANTS} participants, including you.`, 400);
    const resolved: { userId: string; username: string; waveAddress: string }[] = [];
    for (const address of unique) {
      const r = await resolveRegisteredWaveParticipant(pool, userId, address);
      if (!r) throw new WaveAgreementError(`${address.slice(0, 120)} is not a registered wave address in the directory. ` +
        "Only registered people can take part; ask them to register a public wave address first. Nothing was created.", 422, "RECIPIENT_NOT_REGISTERED");
      if (r.userId === userId || resolved.some(x => x.userId === r.userId))
        throw new WaveAgreementError("Each person can be added only once. Nothing was created.", 400);
      resolved.push(r);
    }
    const id = randomUUID();
    await transaction("write", async c => {
      await c.query("INSERT INTO wave_agreements(id,title,creator_id,current_version) VALUES($1,$2,$3,1)", [id, input.title.trim(), userId]);
      const people = [{ userId, username: own.username, waveAddress: own.waveAddress }, ...resolved];
      for (const [position, p] of people.entries())
        await c.query(`INSERT INTO wave_agreement_participants(agreement_id,user_id,username,wave_address,role,position,last_seen_version)
          VALUES($1,$2,$3,$4,$5,$6,$7)`, [id, p.userId, p.username, p.waveAddress, position ? "participant" : "initiator", position, position ? 0 : 1]);
      await insertVersion(c, id, 1, userId, "draft", "", input.content);
      await queueAgreementEvent(c, { agreementId: id, version: 1, textChanged: false });
    });
    deps.agentQueued?.();
    return { id };
  }

  async function insertVersion(c: PoolClient, id: string, version: number, authorId: string, kind: "draft" | "amendment", note: string, content: string) {
    await c.query(`INSERT INTO wave_agreement_versions(agreement_id,version,author_id,kind,note,content,content_hash,characters,anchor_nm)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, version, authorId, kind, note, content, sha(content), agreementCharacters(content), agreementAnchorNm(content)]);
  }

  async function list(userId: string) {
    return transaction("read", async c => {
      const rows = (await c.query(`SELECT a.id,a.title,a.status,a.current_version,a.final_version,a.created_at,a.finalised_at,
          me.last_seen_version,
          (SELECT count(*)::int FROM wave_agreement_participants p WHERE p.agreement_id=a.id) AS participants,
          (SELECT count(*)::int FROM wave_agreement_signatures s WHERE s.agreement_id=a.id AND s.version=a.current_version
             AND s.signed_at IS NOT NULL AND s.cleared_at IS NULL) AS signed,
          EXISTS (SELECT 1 FROM wave_agreement_signatures s WHERE s.agreement_id=a.id AND s.version=a.current_version
             AND s.user_id=$1 AND s.signed_at IS NOT NULL AND s.cleared_at IS NULL) AS signed_by_me
        FROM wave_agreements a JOIN wave_agreement_participants me ON me.agreement_id=a.id AND me.user_id=$1
        ORDER BY a.created_at DESC, a.id LIMIT 100`, [userId])).rows;
      return { items: rows.map(r => ({ id: r.id, title: r.title, status: r.status, currentVersion: r.current_version,
        participants: r.participants, signed: r.signed, signedByMe: r.signed_by_me,
        newVersion: r.last_seen_version < r.current_version, createdAt: r.created_at.toISOString(),
        finalisedAt: r.finalised_at ? r.finalised_at.toISOString() : null })) };
    });
  }

  async function detail(userId: string, id: string) {
    const result = await transaction("read", async c => {
      const { agreement, participants } = await participantAgreement(c, userId, id);
      const versions = (await c.query<Version>("SELECT * FROM wave_agreement_versions WHERE agreement_id=$1 ORDER BY version", [id])).rows;
      const comments = (await c.query("SELECT id,version,author_id,body,created_at FROM wave_agreement_comments WHERE agreement_id=$1 ORDER BY created_at,id", [id])).rows;
      const signatures = (await c.query<SignatureRow>("SELECT version,user_id,request_id,receipt_id,signed_at,cleared_at FROM wave_agreement_signatures WHERE agreement_id=$1 ORDER BY version,created_at", [id])).rows;
      const links = agreement.status === "final" ? (await c.query<LinkRow>("SELECT * FROM wave_agreement_chain_links WHERE agreement_id=$1", [id])).rows : [];
      const name = new Map(participants.map(p => [p.user_id, p.username]));
      const me = participants.find(p => p.user_id === userId)!;
      const active = (p: Participant) => signatures.find(s => s.user_id === p.user_id && s.version === agreement.current_version && !s.cleared_at);
      return {
        id: agreement.id, title: agreement.title, status: agreement.status, currentVersion: agreement.current_version,
        finalVersion: agreement.final_version, createdAt: agreement.created_at.toISOString(),
        finalisedAt: agreement.finalised_at?.toISOString() ?? null, lastSeenVersion: me.last_seen_version,
        // Earlier signatures the Agreement Agent has not cleared yet (they never count).
        signatureClearingPending: signatures.some(s => s.version < agreement.current_version && !s.cleared_at),
        me: { username: me.username, waveAddress: me.wave_address },
        participants: participants.map(p => {
          const s = active(p);
          const link = links.find(l => l.user_id === p.user_id);
          return { username: p.username, waveAddress: p.wave_address, role: p.role, isMe: p.user_id === userId,
            signature: s?.signed_at ? "signed" : s ? "pending" : "unsigned", signedAt: s?.signed_at?.toISOString() ?? null,
            chainPosition: link?.position ?? null };
        }),
        versions: versions.map(v => ({ version: v.version, kind: v.kind, note: v.note, author: name.get(v.author_id) ?? "former participant",
          content: v.content, contentHash: v.content_hash, characters: v.characters, anchorNm: Number(v.anchor_nm), createdAt: v.created_at.toISOString() })),
        comments: comments.map(m => ({ id: m.id, version: m.version, author: name.get(m.author_id) ?? "former participant", body: m.body, createdAt: m.created_at.toISOString() })),
        signatureHistory: signatures.filter(s => s.signed_at).map(s => ({ version: s.version, username: name.get(s.user_id) ?? "former participant",
          signedAt: s.signed_at!.toISOString(), cleared: !!s.cleared_at, clearedAt: s.cleared_at?.toISOString() ?? null,
          ...(s.user_id === userId ? { receiptId: s.receipt_id } : {}) })),
        myLink: (() => { const l = links.find(x => x.user_id === userId); return l ? linkView(l) : null; })(),
      };
    });
    await pool.query("UPDATE wave_agreement_participants SET last_seen_version=GREATEST(last_seen_version,$3) WHERE agreement_id=$1 AND user_id=$2",
      [id, userId, result.currentVersion]);
    // Having reviewed the version, what remains for this person is signing it.
    await pool.query(`UPDATE agent_prompts SET prompt_code='sign_pending', updated_at=now()
      WHERE user_id=$1 AND subject_kind='wave_agreement' AND subject_ref=$2 AND prompt_code='review_new_version' AND version<=$3 AND resolved_at IS NULL`,
      [userId, id, result.currentVersion]);
    return result;
  }
  const linkView = (l: LinkRow) => ({ position: l.position, version: l.version, contentHash: l.content_hash, signerKeyId: l.signer_key_id, anchorNm: Number(l.anchor_nm),
    previousAnchorNm: l.previous_anchor_nm === null ? null : Number(l.previous_anchor_nm), previousLinkHash: l.previous_link_hash,
    linkHash: l.link_hash, linkedAt: l.linked_at.toISOString() });

  async function amend(userId: string, id: string, input: { baseVersion: number; content: string; note: string }) {
    const problem = agreementTextProblem(input.content);
    if (problem) throw new WaveAgreementError(problem, 400);
    return transaction("write", async c => {
      const { agreement } = await participantAgreement(c, userId, id, true);
      if (agreement.status === "final") throw new WaveAgreementError("This agreement is final and can no longer be amended. Start a new agreement instead.", 409);
      if (input.baseVersion !== agreement.current_version)
        throw new WaveAgreementError(`Version ${agreement.current_version} was added while you were editing. Review it and propose your amendment again; nothing was overwritten.`, 409, "VERSION_CHANGED");
      if (agreement.current_version >= AGREEMENT_MAX_VERSIONS)
        throw new WaveAgreementError(`An agreement keeps at most ${AGREEMENT_MAX_VERSIONS} versions. Start a new agreement to continue.`, 409);
      const current = await versionOf(c, id, agreement.current_version);
      if (current.content === input.content) throw new WaveAgreementError("This amendment does not change the text.", 400);
      const next = agreement.current_version + 1;
      await insertVersion(c, id, next, userId, "amendment", input.note.trim(), input.content);
      await c.query("UPDATE wave_agreements SET current_version=$2 WHERE id=$1", [id, next]);
      // Any change clears every earlier signature: they bind to the earlier text only.
      // The Agreement Agent does the clearing as a visible Coordinator job queued
      // in this transaction. Until it runs, earlier-version signatures still
      // cannot count: signing and finalising only ever count the current version.
      const toClear = (await c.query(`SELECT count(*)::int AS n FROM wave_agreement_signatures
        WHERE agreement_id=$1 AND cleared_at IS NULL AND version<$2 AND signed_at IS NOT NULL`, [id, next])).rows[0].n as number;
      await queueAgreementEvent(c, { agreementId: id, version: next, textChanged: true });
      await c.query("UPDATE wave_agreement_participants SET last_seen_version=$3 WHERE agreement_id=$1 AND user_id=$2", [id, userId, next]);
      return { version: next, signaturesToClear: toClear, clearing: "queued" as const };
    }).then(result => { deps.agentQueued?.(); return result; });
  }

  async function comment(userId: string, id: string, input: { version: number; body: string }) {
    return transaction("write", async c => {
      const { agreement } = await participantAgreement(c, userId, id, true);
      if (input.version < 1 || input.version > agreement.current_version) throw new WaveAgreementError("That version does not exist.", 400);
      const count = (await c.query("SELECT count(*)::int AS n FROM wave_agreement_comments WHERE agreement_id=$1", [id])).rows[0].n;
      if (count >= AGREEMENT_MAX_COMMENTS) throw new WaveAgreementError(`An agreement keeps at most ${AGREEMENT_MAX_COMMENTS} comments.`, 409);
      const commentId = randomUUID();
      await c.query("INSERT INTO wave_agreement_comments(id,agreement_id,version,author_id,body) VALUES($1,$2,$3,$4,$5)",
        [commentId, id, input.version, userId, input.body.trim()]);
      return { id: commentId };
    });
  }

  /**
   * Signs the current version with the existing contract-signing flow. The
   * request ID is stored first, so a retry after a lost response reuses it and
   * cannot sign twice. If the text changes while signing, the new signature is
   * recorded but cleared, and does not count toward the agreement.
   */
  async function sign(userId: string, id: string, input: { version: number }) {
    const slot = await transaction("write", async c => {
      const { agreement } = await participantAgreement(c, userId, id, true);
      if (agreement.status === "final") throw new WaveAgreementError("This agreement is already final.", 409);
      if (input.version !== agreement.current_version)
        throw new WaveAgreementError(`The text changed to version ${agreement.current_version}. Review that version, then sign it.`, 409, "VERSION_CHANGED");
      let row = (await c.query<SignatureRow>("SELECT * FROM wave_agreement_signatures WHERE agreement_id=$1 AND version=$2 AND user_id=$3",
        [id, input.version, userId])).rows[0];
      if (!row) row = (await c.query<SignatureRow>(`INSERT INTO wave_agreement_signatures(agreement_id,version,user_id,request_id)
        VALUES($1,$2,$3,$4) RETURNING *`, [id, input.version, userId, randomUUID()])).rows[0];
      const version = await versionOf(c, id, input.version);
      return { requestId: row.request_id, content: version.content, contentHash: version.content_hash };
    });
    const signer = await deps.loadSigner(userId);
    if (!signer || signer.id !== userId) throw new WaveAgreementError("Account unavailable. Nothing was signed.", 401);
    const receipt = await contracts.sign(signer, { requestId: slot.requestId, content: slot.content });
    if (receipt.contentHash !== slot.contentHash) throw new Error("Contract signature does not match the agreement text");
    return transaction("write", async c => {
      const { agreement, participants } = await participantAgreement(c, userId, id, true);
      await c.query(`UPDATE wave_agreement_signatures SET receipt_id=$4, signed_at=now()
        WHERE agreement_id=$1 AND version=$2 AND user_id=$3 AND receipt_id IS NULL`, [id, input.version, userId, receipt.receiptId]);
      const counted = agreement.status === "drafting" && agreement.current_version === input.version;
      let finalised = false;
      if (counted) {
        const signed = (await c.query<{ user_id: string }>(`SELECT user_id FROM wave_agreement_signatures
          WHERE agreement_id=$1 AND version=$2 AND signed_at IS NOT NULL AND cleared_at IS NULL`, [id, input.version])).rows;
        if (participants.every(p => signed.some(s => s.user_id === p.user_id))) {
          await finalise(c, agreement, participants);
          finalised = true;
        }
        // The person acted: their prompt is resolved. Finalising resolves everyone's.
        await c.query(`UPDATE agent_prompts SET resolved_at=now(), updated_at=now()
          WHERE subject_kind='wave_agreement' AND subject_ref=$1 AND resolved_at IS NULL AND (user_id=$2 OR $3::boolean)`,
          [id, userId, finalised]);
      }
      return { receiptId: receipt.receiptId, blockNumber: receipt.blockNumber, replayed: receipt.replayed, counted, finalised };
    });
  }

  async function finalise(c: PoolClient, agreement: Agreement, participants: Participant[]) {
    const version = await versionOf(c, agreement.id, agreement.current_version);
    const anchorNm = Number(version.anchor_nm);
    // Lock each participant's own chain in a stable order to avoid deadlocks between agreements.
    for (const p of [...participants].sort((a, b) => a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0))
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended('wave-agreement-chain:' || $1::text, 0))", [p.user_id]);
    for (const p of participants) {
      const signerKeyId = (await c.query<{ k: string }>(`SELECT c.signed_record->>'signerKeyId' AS k FROM wave_agreement_signatures s
        JOIN wls_contract_signatures c ON c.id=s.receipt_id AND c.owner_id=s.user_id AND c.content_hash=$4
        WHERE s.agreement_id=$1 AND s.version=$2 AND s.user_id=$3 AND s.cleared_at IS NULL`,
        [agreement.id, version.version, p.user_id, version.content_hash])).rows[0]?.k;
      if (!signerKeyId) throw new Error("Agreement signature linkage requires review");
      const last = (await c.query<LinkRow>("SELECT * FROM wave_agreement_chain_links WHERE user_id=$1 ORDER BY position DESC LIMIT 1", [p.user_id])).rows[0];
      const link = { agreementId: agreement.id, version: version.version, contentHash: version.content_hash, anchorNm, signerKeyId,
        position: (last?.position ?? 0) + 1, previousAnchorNm: last ? Number(last.anchor_nm) : null,
        previousLinkHash: last?.link_hash ?? AGREEMENT_ZERO_HASH };
      await c.query(`INSERT INTO wave_agreement_chain_links(user_id,position,agreement_id,version,content_hash,signer_key_id,anchor_nm,previous_anchor_nm,previous_link_hash,link_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [p.user_id, link.position, link.agreementId, link.version, link.contentHash, signerKeyId, link.anchorNm,
        link.previousAnchorNm, link.previousLinkHash, await agreementLinkHash(link)]);
    }
    await c.query("UPDATE wave_agreements SET status='final', final_version=$2, finalised_at=now() WHERE id=$1", [agreement.id, version.version]);
  }

  /** Re-derives every element of the final record from stored evidence before it is offered for a WLS proof. */
  async function proofBundle(userId: string, id: string): Promise<AgreementProofBundle & { myReceiptId: string }> {
    const gathered = await transaction("read", async c => {
      const { agreement, participants } = await participantAgreement(c, userId, id);
      if (agreement.status !== "final" || agreement.final_version === null)
        throw new WaveAgreementError("The proof is available once every participant has signed the same version.", 409);
      const version = await versionOf(c, id, agreement.final_version);
      const rows = [];
      for (const p of participants) {
        const s = (await c.query<SignatureRow>(`SELECT * FROM wave_agreement_signatures WHERE agreement_id=$1 AND version=$2 AND user_id=$3
          AND signed_at IS NOT NULL AND cleared_at IS NULL`, [id, agreement.final_version, p.user_id])).rows[0];
        const contract = s && (await c.query("SELECT owner_id,content_hash,signed_record FROM wls_contract_signatures WHERE id=$1", [s.receipt_id])).rows[0];
        const link = (await c.query<LinkRow>("SELECT * FROM wave_agreement_chain_links WHERE user_id=$1 AND agreement_id=$2", [p.user_id, id])).rows[0];
        if (!s || !contract || !link) throw new Error("Agreement evidence requires review");
        rows.push({ p, s, contract, link });
      }
      return { agreement, version, rows };
    });
    const { agreement, version, rows } = gathered;
    const anchorNm = Number(version.anchor_nm);
    if (sha(version.content) !== version.content_hash || agreementAnchorNm(version.content) !== anchorNm)
      throw new Error("Agreement evidence requires review");
    const signatures = [], links = [];
    let myReceiptId = "";
    for (const { p, s, contract, link } of rows) {
      if (contract.owner_id !== p.user_id || contract.content_hash !== version.content_hash || !isContractSignedRecord(contract.signed_record))
        throw new Error("Agreement evidence requires review");
      const signed = await verifyContractSignedRecord(contract.signed_record);
      const evidence = await contracts.publicRecord(s.receipt_id!);
      if (evidence.record.contentHash !== version.content_hash) throw new Error("Agreement evidence requires review");
      const view = linkView(link);
      const expected = await agreementLinkHash({ agreementId: id, version: view.version, contentHash: view.contentHash, anchorNm: view.anchorNm,
        signerKeyId: view.signerKeyId, position: view.position, previousAnchorNm: view.previousAnchorNm, previousLinkHash: view.previousLinkHash });
      if (expected !== view.linkHash || view.contentHash !== version.content_hash || view.anchorNm !== anchorNm || view.version !== agreement.final_version || view.signerKeyId !== signed.signerKeyId)
        throw new Error("Agreement evidence requires review");
      signatures.push({ receiptId: s.receipt_id!, signerKeyId: signed.signerKeyId, contentHash: signed.contentHash, signedAt: signed.signedAt,
        blockNumber: evidence.block.number, blockHash: evidence.block.hash });
      links.push({ signerKeyId: signed.signerKeyId, position: view.position, anchorNm: view.anchorNm, previousAnchorNm: view.previousAnchorNm,
        previousLinkHash: view.previousLinkHash, linkHash: view.linkHash });
      if (p.user_id === userId) myReceiptId = s.receipt_id!;
    }
    return { agreementId: id, version: version.version, text: version.content, contentHash: version.content_hash, anchorNm,
      signatures, links, myReceiptId };
  }

  async function chain(userId: string) {
    return transaction("read", async c => {
      const rows = (await c.query(`SELECT l.*, a.title FROM wave_agreement_chain_links l JOIN wave_agreements a ON a.id=l.agreement_id
        WHERE l.user_id=$1 ORDER BY l.position DESC LIMIT 100`, [userId])).rows;
      return { links: rows.map(r => ({ ...linkView(r), agreementId: r.agreement_id, title: r.title })) };
    });
  }

  return { eligibility, create, list, detail, amend, comment, sign, proofBundle, chain };
}

// UTF-16 storage units: 4,096 code points need at most 8,192 units. The exact limit is checked by the service.
const TEXT_UNITS_MAX = 8192;
const waveAddress = z.string().min(1).max(200);
const createBody = z.object({
  title: z.string().trim().min(1).max(AGREEMENT_TITLE_MAX),
  content: z.string().min(1).max(TEXT_UNITS_MAX),
  recipients: z.array(waveAddress).min(1).max(AGREEMENT_MAX_PARTICIPANTS - 1),
}).strict();
const amendBody = z.object({
  baseVersion: z.number().int().min(1), content: z.string().min(1).max(TEXT_UNITS_MAX),
  note: z.string().max(AGREEMENT_NOTE_MAX).default(""),
}).strict();
const commentBody = z.object({ version: z.number().int().min(1), body: z.string().trim().min(1).max(AGREEMENT_COMMENT_MAX) }).strict();
const signBody = z.object({ version: z.number().int().min(1), consent: z.literal(true) }).strict();

/** Mounted before the global parser: agreement bodies are small (≤ 4,096 characters of text). */
export const agreementInputBoundary = [
  express.json({ limit: "64kb", strict: true }),
  ((err, _req, res, _next) => {
    const status = err?.status === 413 ? 413 : 400;
    res.status(status).json({ error: status === 413 ? "Agreement request is too large." : "Invalid agreement request" });
  }) as express.ErrorRequestHandler,
] as const;

export function registerWaveAgreementRoutes(app: Express, getPool: () => Promise<Pool>, authenticate: RequestHandler, deps: WaveAgreementDeps) {
  const windows = new Map<string, { until: number; count: number }>();
  const limited = (key: string, max: number) => {
    const now = Date.now();
    if (windows.size >= 4096) for (const [k, w] of windows) if (w.until <= now) windows.delete(k);
    let window = windows.get(key);
    if (!window || window.until <= now) windows.set(key, window = { until: now + 60_000, count: 0 });
    return ++window.count > max;
  };
  const sameOrigin: RequestHandler = (req, res, next) => {
    try {
      const origin = new URL(req.get("origin") ?? "");
      const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
      if (origin.origin !== req.get("origin") || origin.host !== req.get("host") ||
          (origin.protocol !== "https:" && !(loopback && origin.protocol === "http:"))) throw new Error();
    } catch { res.status(403).json({ error: "A same-origin request is required" }); return; }
    if (!req.is("application/json")) { res.status(415).json({ error: "Unsupported request media type" }); return; }
    next();
  };
  const fail = (res: Response, error: unknown, unavailable: string) => {
    if (error instanceof LatticeSecretUnavailable) { res.status(503).json({ code: "LATTICE_SECRET_REQUIRED", error: error.message }); return; }
    if (error instanceof z.ZodError) { res.status(400).json({ error: "Invalid agreement request" }); return; }
    if (error instanceof WaveAgreementError) { res.status(error.status).json({ error: error.message, ...(error.code ? { code: error.code } : {}) }); return; }
    const status = typeof (error as any)?.status === "number" && (error as any).status >= 400 && (error as any).status < 500 ? (error as any).status : 503;
    res.status(status).json({ error: status === 503 ? unavailable : (error as Error).message });
  };
  const service = async () => waveAgreementService(await getPool(), deps);
  const noStore: RequestHandler = (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); };
  const read = [noStore, authenticate, monetaryReceiptOwnerBoundary] as const;
  const write = [noStore, sameOrigin, authenticate, monetaryReceiptOwnerBoundary] as const;
  const writeLimit = (req: any, res: Response) => {
    if (!limited(`write:${req.user!.id}`, 30)) return false;
    res.status(429).json({ error: "Too many agreement changes. Retry after one minute." }); return true;
  };

  app.get(AGREEMENT_ROOT + "/eligibility", ...read, async (req, res) => {
    try { res.json(await (await service()).eligibility(req.user!.id)); }
    catch (error) { fail(res, error, "Registration status is unavailable right now."); }
  });
  app.get(AGREEMENT_ROOT, ...read, async (req, res) => {
    try { res.json(await (await service()).list(req.user!.id)); }
    catch (error) { fail(res, error, "Your agreements are unavailable right now."); }
  });
  app.get(AGREEMENT_ROOT + "/chain", ...read, async (req, res) => {
    try { res.json(await (await service()).chain(req.user!.id)); }
    catch (error) { fail(res, error, "Your agreement chain is unavailable right now."); }
  });
  app.post(AGREEMENT_ROOT, ...write, async (req, res) => {
    if (writeLimit(req, res)) return;
    try { res.status(201).json(await (await service()).create(req.user!.id, createBody.parse(req.body))); }
    catch (error) { fail(res, error, "The agreement could not be created. Nothing was saved."); }
  });
  app.get(AGREEMENT_ROOT + "/:id", ...read, async (req, res) => {
    try { res.json(await (await service()).detail(req.user!.id, req.params.id)); }
    catch (error) { fail(res, error, "This agreement is unavailable right now."); }
  });
  app.post(AGREEMENT_ROOT + "/:id/amendments", ...write, async (req, res) => {
    if (writeLimit(req, res)) return;
    try { res.status(201).json(await (await service()).amend(req.user!.id, req.params.id, amendBody.parse(req.body))); }
    catch (error) { fail(res, error, "The amendment could not be saved. Nothing was changed."); }
  });
  app.post(AGREEMENT_ROOT + "/:id/comments", ...write, async (req, res) => {
    if (writeLimit(req, res)) return;
    try { res.status(201).json(await (await service()).comment(req.user!.id, req.params.id, commentBody.parse(req.body))); }
    catch (error) { fail(res, error, "The comment could not be saved."); }
  });
  app.post(AGREEMENT_ROOT + "/:id/sign", ...write, async (req, res) => {
    if (limited(`sign:${req.user!.id}`, 10)) { res.status(429).json({ error: "Signing limit reached. Retry after one minute." }); return; }
    try { res.json(await (await service()).sign(req.user!.id, req.params.id, signBody.parse(req.body))); }
    catch (error) { fail(res, error, "Signing is unavailable. Press Sign again to check whether it was recorded; it will not sign twice."); }
  });
  app.get(AGREEMENT_ROOT + "/:id/proof-bundle", ...read, async (req, res) => {
    try { res.json(await (await service()).proofBundle(req.user!.id, req.params.id)); }
    catch (error) { fail(res, error, "The final agreement record could not be confirmed, so no proof is offered."); }
  });
}
