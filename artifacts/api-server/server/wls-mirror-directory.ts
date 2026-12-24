import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Express, RequestHandler } from "express";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { createInternalFinance } from "./internal-finance";
import type { FinanceEvidenceReader } from "./wls-builder-apps";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX64_RE = /^[0-9a-f]{64}$/;

export class WlsMirrorDirectoryError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = "WlsMirrorDirectoryError";
  }
}

export function readPinnedVerifierReleaseSha256(): string | null {
  try {
    const raw = readFileSync("scripts/wls-verifier-release/mirror/RELEASE_SHA256", "utf8").trim().toLowerCase();
    return HEX64_RE.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** Validates a public HTTPS mirror URL strictly (no localhost, private IPs, credentials, query, or fragment). */
export function normalizePublicMirrorUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new WlsMirrorDirectoryError("Enter a valid https:// mirror URL", 400);
  }
  if (u.protocol !== "https:") {
    throw new WlsMirrorDirectoryError("Mirror URL must use https://", 400);
  }
  if (u.username || u.password) {
    throw new WlsMirrorDirectoryError("Mirror URL must not include credentials", 400);
  }
  if (u.search || u.hash) {
    throw new WlsMirrorDirectoryError("Mirror URL must not include query parameters or fragments", 400);
  }
  const host = u.hostname.toLowerCase();
  if (
    !host ||
    !host.includes(".") ||
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "127.0.0.1" ||
    host === "::1" ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^0\./.test(host) ||
    /^\[/.test(host)
  ) {
    throw new WlsMirrorDirectoryError("Mirror URL must be a public HTTPS domain (not localhost or a private network address)", 400);
  }
  const normalizedPath = u.pathname.replace(/\/+$/, "");
  return `${u.origin}${normalizedPath}`;
}

export const registerMirrorOperatorSchema = z.object({
  mirrorUrl: z.string().trim().min(10).max(200),
  label: z.string().trim().min(3, "Label must be at least 3 characters").max(60, "Label must be at most 60 characters"),
  operatorKind: z.enum(["mirror", "observer", "both"]),
  declaredReleaseSha256: z.string().trim().toLowerCase().regex(HEX64_RE, "Release SHA-256 must be 64 lowercase hex characters"),
  latestCheckpointHeight: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  latestCheckpointHash: z.string().trim().toLowerCase().regex(HEX64_RE, "Checkpoint hash must be 64 lowercase hex characters").nullable().optional(),
  operatorDisclosure: z.string().trim().min(8, "Include a short honest operator disclosure").max(200),
}).strict();

export const recordMirrorBountySchema = z.object({
  receiptId: z.string().regex(UUID_RE, "Valid financial receipt ID is required"),
  note: z.string().trim().min(3, "Add a short public bounty note").max(140),
}).strict();

const RELEASE_TAG_RE = /^[a-zA-Z0-9._-]{3,40}$/;

export const submitReleaseCosignSchema = z.object({
  releaseTag: z.string().trim().regex(RELEASE_TAG_RE, "Release tag must be 3-40 letters, numbers, dots, underscores or hyphens"),
  operatorId: z.string().regex(UUID_RE, "Select one of your active mirror/observer entries"),
  rebuiltReleaseSha256: z.string().trim().toLowerCase().regex(HEX64_RE, "Rebuilt release SHA-256 must be 64 lowercase hex characters"),
  buildEnvironment: z.string().trim().min(6, "Describe your rebuild environment (at least 6 characters)").max(140),
  notes: z.string().trim().max(200).optional().default(""),
}).strict();

export interface PublicReleaseCosign {
  id: string;
  releaseTag: string;
  operatorId: string;
  operatorLabel: string;
  mirrorUrl: string;
  operatorWalletAddress: string;
  rebuiltReleaseSha256: string;
  matchesPinnedRelease: boolean;
  buildEnvironment: string;
  notes: string;
  attestationSha256: string;
  cosignedAt: string;
}

export interface ReleaseCosignSummary {
  releaseTag: string;
  totalCosigns: number;
  matchingPinnedCount: number;
  divergentHashCount: number;
  distinctHashes: Array<{ sha256: string; count: number; matchesPinned: boolean }>;
}

export function computeReleaseCosignAttestationSha256(payload: {
  releaseTag: string;
  operatorWalletAddress: string;
  mirrorUrl: string;
  rebuiltReleaseSha256: string;
  buildEnvironment: string;
  notes: string;
  cosignedAt: string;
}): string {
  const canonical = JSON.stringify({
    schema: "WLS-VERIFIER-COSIGN/1",
    releaseTag: payload.releaseTag,
    operatorWalletAddress: payload.operatorWalletAddress,
    mirrorUrl: payload.mirrorUrl,
    rebuiltReleaseSha256: payload.rebuiltReleaseSha256,
    buildEnvironment: payload.buildEnvironment,
    notes: payload.notes,
    cosignedAt: payload.cosignedAt,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export interface PublicMirrorBountyReceipt {
  receiptId: string;
  sponsorWalletAddress: string;
  amountSats: string;
  note: string;
  recordedAt: string;
}

export interface PublicMirrorOperator {
  id: string;
  operatorWalletAddress: string;
  mirrorUrl: string;
  label: string;
  operatorKind: "mirror" | "observer" | "both";
  declaredReleaseSha256: string;
  matchesPinnedRelease: boolean;
  latestCheckpointHeight: number | null;
  latestCheckpointHash: string | null;
  operatorDisclosure: string;
  status: "active" | "retired";
  createdAt: string;
  verifiedBountiesCount: number;
  verifiedBountySats: string;
  recentBounties: PublicMirrorBountyReceipt[];
}

type OperatorRow = {
  id: string;
  owner_id: string;
  operator_wallet_address: string;
  mirror_url: string;
  label: string;
  operator_kind: "mirror" | "observer" | "both";
  declared_release_sha256: string;
  latest_checkpoint_height: number | null;
  latest_checkpoint_hash: string | null;
  operator_disclosure: string;
  status: "active" | "retired";
  created_at: Date;
  bounties_count?: string;
  bounties_sats?: string;
};

type BountyRow = {
  operator_id: string;
  receipt_id: string;
  sponsor_wallet_address: string;
  operator_wallet_address: string;
  amount_sats: string;
  note: string;
  recorded_at: Date;
};

function toIso(d: Date | string): string {
  return d instanceof Date ? d.toISOString() : new Date(d).toISOString();
}

export class WlsMirrorDirectoryService {
  constructor(
    private readonly pool: Pick<Pool, "connect">,
    private readonly financeReader?: FinanceEvidenceReader,
    private readonly getPinnedSha: () => string | null = readPinnedVerifierReleaseSha256,
  ) {}

  private async tx<T>(mode: "read" | "write", work: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN");
      await c.query("SET LOCAL statement_timeout='5s'");
      if (mode === "write") await c.query("SET LOCAL lock_timeout='3s'");
      const result = await work(c);
      await c.query("COMMIT");
      return result;
    } catch (error) {
      await c.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      c.release();
    }
  }

  private async hydrate(c: PoolClient, rows: OperatorRow[], pinnedSha: string | null): Promise<PublicMirrorOperator[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const bounties = (await c.query<BountyRow>(
      `SELECT operator_id, receipt_id, sponsor_wallet_address, operator_wallet_address, amount_sats::text, note, recorded_at
       FROM wls_mirror_bounties
       WHERE operator_id = ANY($1::uuid[])
       ORDER BY recorded_at DESC
       LIMIT 200`,
      [ids],
    )).rows;
    const byOp = new Map<string, PublicMirrorBountyReceipt[]>();
    for (const b of bounties) {
      const list = byOp.get(b.operator_id) ?? [];
      if (list.length < 5) {
        list.push({
          receiptId: b.receipt_id,
          sponsorWalletAddress: b.sponsor_wallet_address,
          amountSats: b.amount_sats,
          note: b.note,
          recordedAt: toIso(b.recorded_at),
        });
        byOp.set(b.operator_id, list);
      }
    }
    return rows.map((r) => ({
      id: r.id,
      operatorWalletAddress: r.operator_wallet_address,
      mirrorUrl: r.mirror_url,
      label: r.label,
      operatorKind: r.operator_kind,
      declaredReleaseSha256: r.declared_release_sha256,
      matchesPinnedRelease: !!pinnedSha && r.declared_release_sha256 === pinnedSha,
      latestCheckpointHeight: r.latest_checkpoint_height,
      latestCheckpointHash: r.latest_checkpoint_hash,
      operatorDisclosure: r.operator_disclosure,
      status: r.status,
      createdAt: toIso(r.created_at),
      verifiedBountiesCount: Number(r.bounties_count ?? 0),
      verifiedBountySats: String(r.bounties_sats ?? "0"),
      recentBounties: byOp.get(r.id) ?? [],
    }));
  }

  async listPublic(): Promise<{
    pinnedReleaseSha256: string | null;
    operators: PublicMirrorOperator[];
    stats: { activeOperators: number; matchingPinnedCount: number; totalBounties: number; totalBountySats: string };
  }> {
    const pinnedSha = this.getPinnedSha();
    return this.tx("read", async (c) => {
      const rows = (await c.query<OperatorRow>(
        `SELECT o.id, o.owner_id, o.operator_wallet_address, o.mirror_url, o.label, o.operator_kind,
                o.declared_release_sha256, o.latest_checkpoint_height, o.latest_checkpoint_hash,
                o.operator_disclosure, o.status, o.created_at,
                COALESCE(b.cnt, 0)::text AS bounties_count,
                COALESCE(b.total_sats, 0)::text AS bounties_sats
         FROM wls_mirror_operators o
         LEFT JOIN (
           SELECT operator_id, COUNT(*)::bigint AS cnt, COALESCE(SUM(amount_sats), 0)::bigint AS total_sats
           FROM wls_mirror_bounties
           GROUP BY operator_id
         ) b ON b.operator_id = o.id
         WHERE o.status = 'active'
         ORDER BY o.created_at DESC, o.id DESC
         LIMIT 100`,
      )).rows;
      const statsRow = (await c.query<{ total_bounties: string; total_sats: string }>(
        `SELECT COUNT(*)::text AS total_bounties, COALESCE(SUM(amount_sats), 0)::text AS total_sats
         FROM wls_mirror_bounties`,
      )).rows[0];
      const operators = await this.hydrate(c, rows, pinnedSha);
      return {
        pinnedReleaseSha256: pinnedSha,
        operators,
        stats: {
          activeOperators: operators.length,
          matchingPinnedCount: operators.filter((o) => o.matchesPinnedRelease).length,
          totalBounties: Number(statsRow?.total_bounties ?? 0),
          totalBountySats: String(statsRow?.total_sats ?? "0"),
        },
      };
    });
  }

  async listMine(userId: string): Promise<{
    walletAddress: string | null;
    pinnedReleaseSha256: string | null;
    myOperators: PublicMirrorOperator[];
  }> {
    const pinnedSha = this.getPinnedSha();
    return this.tx("read", async (c) => {
      const walletRow = (await c.query<{ address: string }>(
        `SELECT address FROM wallets WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1`,
        [userId],
      )).rows[0];
      const rows = (await c.query<OperatorRow>(
        `SELECT o.id, o.owner_id, o.operator_wallet_address, o.mirror_url, o.label, o.operator_kind,
                o.declared_release_sha256, o.latest_checkpoint_height, o.latest_checkpoint_hash,
                o.operator_disclosure, o.status, o.created_at,
                COALESCE(b.cnt, 0)::text AS bounties_count,
                COALESCE(b.total_sats, 0)::text AS bounties_sats
         FROM wls_mirror_operators o
         LEFT JOIN (
           SELECT operator_id, COUNT(*)::bigint AS cnt, COALESCE(SUM(amount_sats), 0)::bigint AS total_sats
           FROM wls_mirror_bounties
           GROUP BY operator_id
         ) b ON b.operator_id = o.id
         WHERE o.owner_id = $1
         ORDER BY o.created_at DESC
         LIMIT 50`,
        [userId],
      )).rows;
      return {
        walletAddress: walletRow?.address ?? null,
        pinnedReleaseSha256: pinnedSha,
        myOperators: await this.hydrate(c, rows, pinnedSha),
      };
    });
  }

  async register(userId: string, rawInput: unknown): Promise<{ operator: PublicMirrorOperator }> {
    const input = registerMirrorOperatorSchema.parse(rawInput);
    const mirrorUrl = normalizePublicMirrorUrl(input.mirrorUrl);
    if ((input.latestCheckpointHeight !== null && input.latestCheckpointHeight !== undefined) !==
        (input.latestCheckpointHash !== null && input.latestCheckpointHash !== undefined)) {
      throw new WlsMirrorDirectoryError("Provide both checkpoint height and checkpoint hash together, or leave both blank", 400);
    }
    const pinnedSha = this.getPinnedSha();

    return this.tx("write", async (c) => {
      const activeUser = await c.query(`SELECT id FROM users WHERE id = $1 AND is_active = true FOR SHARE`, [userId]);
      if (activeUser.rowCount !== 1) throw new WlsMirrorDirectoryError("An active signed-in account is required", 403);

      const walletRow = (await c.query<{ address: string }>(
        `SELECT address FROM wallets WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1`,
        [userId],
      )).rows[0];
      if (!walletRow?.address) throw new WlsMirrorDirectoryError("A wallet address is required before registering a mirror", 400);

      const dup = await c.query(`SELECT id FROM wls_mirror_operators WHERE mirror_url = $1`, [mirrorUrl]);
      if (dup.rowCount && dup.rowCount > 0) {
        throw new WlsMirrorDirectoryError("This mirror URL is already registered in the directory", 409);
      }

      const id = randomUUID();
      const inserted = (await c.query<OperatorRow>(
        `INSERT INTO wls_mirror_operators (
           id, owner_id, operator_wallet_address, mirror_url, label, operator_kind,
           declared_release_sha256, latest_checkpoint_height, latest_checkpoint_hash,
           operator_disclosure, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active')
         RETURNING id, owner_id, operator_wallet_address, mirror_url, label, operator_kind,
                   declared_release_sha256, latest_checkpoint_height, latest_checkpoint_hash,
                   operator_disclosure, status, created_at`,
        [
          id, userId, walletRow.address, mirrorUrl, input.label, input.operatorKind,
          input.declaredReleaseSha256,
          input.latestCheckpointHeight ?? null,
          input.latestCheckpointHash ?? null,
          input.operatorDisclosure,
        ],
      )).rows[0];

      const [operator] = await this.hydrate(c, [inserted], pinnedSha);
      return { operator };
    });
  }

  async retire(userId: string, operatorId: string): Promise<{ ok: true; id: string; status: "retired" }> {
    if (!UUID_RE.test(operatorId)) throw new WlsMirrorDirectoryError("Invalid operator ID", 400);
    return this.tx("write", async (c) => {
      const updated = await c.query(
        `UPDATE wls_mirror_operators
         SET status = 'retired', updated_at = now()
         WHERE id = $1 AND owner_id = $2
         RETURNING id`,
        [operatorId, userId],
      );
      if (updated.rowCount !== 1) throw new WlsMirrorDirectoryError("Mirror operator entry not found for this account", 404);
      return { ok: true as const, id: operatorId, status: "retired" as const };
    });
  }

  async recordBounty(userId: string, operatorId: string, rawInput: unknown): Promise<{
    bounty: PublicMirrorBountyReceipt & { operatorId: string; operatorWalletAddress: string };
    alreadyRecorded: boolean;
  }> {
    if (!UUID_RE.test(operatorId)) throw new WlsMirrorDirectoryError("Invalid operator ID", 400);
    const input = recordMirrorBountySchema.parse(rawInput);

    const finance = this.financeReader ?? createInternalFinance(this.pool);
    let evidence: Awaited<ReturnType<FinanceEvidenceReader["participantEvidence"]>>;
    try {
      evidence = await finance.participantEvidence(userId, input.receiptId);
    } catch (error: any) {
      const status = [400, 403, 404, 409, 423].includes(error?.status) ? error.status : 503;
      throw new WlsMirrorDirectoryError(
        status === 503 ? "Financial receipt evidence is temporarily unavailable" : (error?.message || "Invalid financial receipt"),
        status,
      );
    }

    const rec = evidence.record;
    if (rec.operation !== "transfer" || rec.asset !== "SATS") {
      throw new WlsMirrorDirectoryError("Only verified internal sats transfer receipts can be linked as a mirror bounty", 400);
    }
    const amount = BigInt(rec.amountUnits);
    if (amount <= 0n) {
      throw new WlsMirrorDirectoryError("Bounty receipt must transfer a positive amount of sats", 400);
    }

    return this.tx("write", async (c) => {
      const opRow = (await c.query<OperatorRow>(
        `SELECT id, owner_id, operator_wallet_address, mirror_url, label, operator_kind,
                declared_release_sha256, latest_checkpoint_height, latest_checkpoint_hash,
                operator_disclosure, status, created_at
         FROM wls_mirror_operators
         WHERE id = $1`,
        [operatorId],
      )).rows[0];
      if (!opRow) throw new WlsMirrorDirectoryError("Mirror operator entry not found", 404);

      const existing = (await c.query<BountyRow>(
        `SELECT operator_id, receipt_id, sponsor_wallet_address, operator_wallet_address, amount_sats::text, note, recorded_at
         FROM wls_mirror_bounties
         WHERE receipt_id = $1`,
        [input.receiptId],
      )).rows[0];
      if (existing) {
        if (existing.operator_id !== operatorId) {
          throw new WlsMirrorDirectoryError("This financial receipt is already linked to a different operator", 409);
        }
        return {
          bounty: {
            operatorId: existing.operator_id,
            receiptId: existing.receipt_id,
            sponsorWalletAddress: existing.sponsor_wallet_address,
            operatorWalletAddress: existing.operator_wallet_address,
            amountSats: existing.amount_sats,
            note: existing.note,
            recordedAt: toIso(existing.recorded_at),
          },
          alreadyRecorded: true,
        };
      }

      if (opRow.status !== "active") {
        throw new WlsMirrorDirectoryError("This mirror operator entry is retired and no longer accepts new bounties", 409);
      }
      if (!rec.to || rec.to !== opRow.operator_wallet_address) {
        throw new WlsMirrorDirectoryError("Receipt recipient does not match this operator's wallet address", 400);
      }

      const callerWallets = new Set(
        (await c.query<{ address: string }>(`SELECT address FROM wallets WHERE user_id = $1`, [userId])).rows.map((r) => r.address),
      );
      if (!callerWallets.has(rec.from)) {
        throw new WlsMirrorDirectoryError("Only the sender of this sats bounty transfer can link the receipt", 403);
      }

      const bountyId = randomUUID();
      const inserted = (await c.query<BountyRow>(
        `INSERT INTO wls_mirror_bounties (
           id, operator_id, receipt_id, sponsor_wallet_address, operator_wallet_address, amount_sats, note
         ) VALUES ($1, $2, $3, $4, $5, $6::bigint, $7)
         RETURNING operator_id, receipt_id, sponsor_wallet_address, operator_wallet_address, amount_sats::text, note, recorded_at`,
        [bountyId, operatorId, input.receiptId, rec.from, opRow.operator_wallet_address, amount.toString(), input.note],
      )).rows[0];

      return {
        bounty: {
          operatorId: inserted.operator_id,
          receiptId: inserted.receipt_id,
          sponsorWalletAddress: inserted.sponsor_wallet_address,
          operatorWalletAddress: inserted.operator_wallet_address,
          amountSats: inserted.amount_sats,
          note: inserted.note,
          recordedAt: toIso(inserted.recorded_at),
        },
        alreadyRecorded: false,
      };
    });
  }

  async listReleaseCosigns(): Promise<{
    pinnedReleaseSha256: string | null;
    releases: ReleaseCosignSummary[];
    cosigns: PublicReleaseCosign[];
    disclosure: string;
  }> {
    const pinnedSha = this.getPinnedSha();
    return this.tx("read", async (c) => {
      type CosignJoinRow = {
        id: string;
        release_tag: string;
        operator_id: string;
        operator_label: string;
        mirror_url: string;
        operator_wallet_address: string;
        rebuilt_release_sha256: string;
        build_environment: string;
        notes: string;
        attestation_sha256: string;
        cosigned_at: Date;
      };
      const rows = (await c.query<CosignJoinRow>(
        `SELECT rc.id, rc.release_tag, rc.operator_id, op.label AS operator_label, op.mirror_url,
                rc.operator_wallet_address, rc.rebuilt_release_sha256, rc.build_environment,
                rc.notes, rc.attestation_sha256, rc.cosigned_at
         FROM wls_release_cosigns rc
         JOIN wls_mirror_operators op ON op.id = rc.operator_id
         ORDER BY rc.cosigned_at DESC, rc.id DESC
         LIMIT 200`,
      )).rows;

      const cosigns: PublicReleaseCosign[] = rows.map((r) => ({
        id: r.id,
        releaseTag: r.release_tag,
        operatorId: r.operator_id,
        operatorLabel: r.operator_label,
        mirrorUrl: r.mirror_url,
        operatorWalletAddress: r.operator_wallet_address,
        rebuiltReleaseSha256: r.rebuilt_release_sha256,
        matchesPinnedRelease: pinnedSha !== null && r.rebuilt_release_sha256 === pinnedSha,
        buildEnvironment: r.build_environment,
        notes: r.notes,
        attestationSha256: r.attestation_sha256,
        cosignedAt: toIso(r.cosigned_at),
      }));

      const byTag = new Map<string, PublicReleaseCosign[]>();
      for (const cs of cosigns) {
        const list = byTag.get(cs.releaseTag) ?? [];
        list.push(cs);
        byTag.set(cs.releaseTag, list);
      }

      const releases: ReleaseCosignSummary[] = Array.from(byTag.entries()).map(([releaseTag, items]) => {
        const hashCounts = new Map<string, number>();
        let matchingPinnedCount = 0;
        for (const item of items) {
          hashCounts.set(item.rebuiltReleaseSha256, (hashCounts.get(item.rebuiltReleaseSha256) ?? 0) + 1);
          if (item.matchesPinnedRelease) matchingPinnedCount += 1;
        }
        const distinctHashes = Array.from(hashCounts.entries())
          .map(([sha256, count]) => ({
            sha256,
            count,
            matchesPinned: pinnedSha !== null && sha256 === pinnedSha,
          }))
          .sort((a, b) => b.count - a.count || a.sha256.localeCompare(b.sha256));
        return {
          releaseTag,
          totalCosigns: items.length,
          matchingPinnedCount,
          divergentHashCount: items.length - matchingPinnedCount,
          distinctHashes,
        };
      });

      return {
        pinnedReleaseSha256: pinnedSha,
        releases,
        cosigns,
        disclosure:
          "Co-signatures record independent operator rebuilds (one per account per release). They build a verifiable public stewardship record and do not automatically transfer domain, repository, or signing authority.",
      };
    });
  }

  async submitReleaseCosign(userId: string, raw: unknown): Promise<{ cosign: PublicReleaseCosign }> {
    const input = submitReleaseCosignSchema.parse(raw);
    const pinnedSha = this.getPinnedSha();

    return this.tx("write", async (c) => {
      const opRow = (await c.query<{
        id: string;
        owner_id: string;
        label: string;
        mirror_url: string;
        operator_wallet_address: string;
        status: "active" | "retired";
      }>(
        `SELECT id, owner_id, label, mirror_url, operator_wallet_address, status
         FROM wls_mirror_operators
         WHERE id = $1`,
        [input.operatorId],
      )).rows[0];

      if (!opRow) {
        throw new WlsMirrorDirectoryError("Selected mirror or observer entry was not found", 404);
      }
      if (opRow.owner_id !== userId) {
        throw new WlsMirrorDirectoryError("You can only co-sign using your own registered mirror or observer entry", 403);
      }
      if (opRow.status !== "active") {
        throw new WlsMirrorDirectoryError("Retired mirror entries cannot submit release co-signatures", 409);
      }

      const existing = (await c.query<{ id: string }>(
        `SELECT id FROM wls_release_cosigns WHERE release_tag = $1 AND owner_id = $2`,
        [input.releaseTag, userId],
      )).rows[0];
      if (existing) {
        throw new WlsMirrorDirectoryError(
          "Your account already co-signed this release (one co-signature per person per release)",
          409,
        );
      }

      const cosignId = randomUUID();
      const cosignedAtIso = new Date().toISOString();
      const attestationSha256 = computeReleaseCosignAttestationSha256({
        releaseTag: input.releaseTag,
        operatorWalletAddress: opRow.operator_wallet_address,
        mirrorUrl: opRow.mirror_url,
        rebuiltReleaseSha256: input.rebuiltReleaseSha256,
        buildEnvironment: input.buildEnvironment,
        notes: input.notes,
        cosignedAt: cosignedAtIso,
      });

      try {
        await c.query(
          `INSERT INTO wls_release_cosigns (
             id, release_tag, owner_id, operator_id, operator_wallet_address,
             rebuilt_release_sha256, build_environment, notes, attestation_sha256, cosigned_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz)`,
          [
            cosignId,
            input.releaseTag,
            userId,
            opRow.id,
            opRow.operator_wallet_address,
            input.rebuiltReleaseSha256,
            input.buildEnvironment,
            input.notes,
            attestationSha256,
            cosignedAtIso,
          ],
        );
      } catch (err: any) {
        if (err?.code === "23505") {
          throw new WlsMirrorDirectoryError(
            "Your account already co-signed this release (one co-signature per person per release)",
            409,
          );
        }
        throw err;
      }

      return {
        cosign: {
          id: cosignId,
          releaseTag: input.releaseTag,
          operatorId: opRow.id,
          operatorLabel: opRow.label,
          mirrorUrl: opRow.mirror_url,
          operatorWalletAddress: opRow.operator_wallet_address,
          rebuiltReleaseSha256: input.rebuiltReleaseSha256,
          matchesPinnedRelease: pinnedSha !== null && input.rebuiltReleaseSha256 === pinnedSha,
          buildEnvironment: input.buildEnvironment,
          notes: input.notes,
          attestationSha256,
          cosignedAt: cosignedAtIso,
        },
      };
    });
  }
}

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
};

const sameOriginJson: RequestHandler = (req, res, next) => {
  try {
    const origin = new URL(req.get("origin") ?? "");
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
    if (origin.origin !== req.get("origin") || origin.host !== req.get("host") ||
        (origin.protocol !== "https:" && !(loopback && origin.protocol === "http:"))) {
      throw new Error();
    }
  } catch {
    res.status(403).json({ error: "Use the same-origin Mirror Directory interface" });
    return;
  }
  if (!req.is("application/json")) {
    res.status(415).json({ error: "Use a JSON request body" });
    return;
  }
  next();
};

export function registerWlsMirrorDirectoryRoutes(
  app: Express,
  getPool: () => Promise<Pool>,
  authenticate: RequestHandler,
  financeReader?: FinanceEvidenceReader,
  getPinnedSha: () => string | null = readPinnedVerifierReleaseSha256,
) {
  const handle = (run: (service: WlsMirrorDirectoryService, req: any) => Promise<unknown>): RequestHandler => async (req, res) => {
    try {
      const pool = await getPool();
      const service = new WlsMirrorDirectoryService(pool, financeReader, getPinnedSha);
      res.json(await run(service, req));
    } catch (error) {
      if (error instanceof WlsMirrorDirectoryError) {
        res.status(error.status).json({ error: error.message });
      } else if (error instanceof z.ZodError) {
        res.status(400).json({ error: error.issues[0]?.message ?? "Invalid Mirror Directory request" });
      } else {
        res.status(503).json({ error: "Mirror Directory service is temporarily unavailable" });
      }
    }
  };

  app.get("/api/wls-mirrors", noStore, handle((service) => service.listPublic()));
  app.get("/api/wls-mirrors/mine", noStore, authenticate, handle((service, req) => service.listMine(req.user!.id)));
  app.post("/api/wls-mirrors", noStore, sameOriginJson, authenticate, handle((service, req) => service.register(req.user!.id, req.body)));
  app.post("/api/wls-mirrors/:id/retire", noStore, sameOriginJson, authenticate, handle((service, req) => service.retire(req.user!.id, String(req.params.id))));
  app.post("/api/wls-mirrors/:id/record-bounty", noStore, sameOriginJson, authenticate, handle((service, req) => service.recordBounty(req.user!.id, String(req.params.id), req.body)));
  app.get("/api/wls-mirrors/release-cosigns", noStore, handle((service) => service.listReleaseCosigns()));
  app.post("/api/wls-mirrors/release-cosigns", noStore, sameOriginJson, authenticate, handle((service, req) => service.submitReleaseCosign(req.user!.id, req.body)));
}
