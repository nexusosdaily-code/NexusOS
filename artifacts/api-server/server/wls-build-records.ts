import { randomBytes, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { BUILD_DIGEST, BUILD_ID, BUILD_PROFILES, hasValidBuildAssets, type BuildAssetBinding, type BuildProfile, type BuildReceipt } from "@shared/wls-build-contract";
import { BuildProfileCapabilityError, prepareBuild } from "@shared/wls-build-launch";
import { assertBuildSourceCompatibility, prepareReviewedBuild, type BuildSourceCompatibility } from "@shared/wls-build-preparation";
import { executePortableBuild } from "@shared/wls-portable-replay";
import { VM_MAX_CYCLES } from "@shared/vm-security";
import { BUILD_BLOCK_INSERT, BUILD_BLOCK_PREFIX, BUILD_CHAIN_LIMIT, BUILD_ZERO, buildBlockHash, buildDigest, readBuildChain } from "./wls-build-block";
import { nonFinancialBuildBlockAppend } from "./monetary-policy";

import { WlsBuildError } from "./wls-build-error";
import { attachBuildAssets, canonicalAssets, lockBuildOwner } from "./wls-build-assets";
import type { VaultBlobStore } from "./wave-vault-storage";
import { BUILD_LINK_SCHEMA, buildLinkCommitmentInput, checkBuildBlockLink, type BuildBlockLink, type BuildLinkClaim } from "@shared/wls-build-link";
import { PORTABLE_PROGRAM_BYTES, portableCanonical } from "@shared/wls-portable-proof";
export { WlsBuildError } from "./wls-build-error";

type Row = { id: string; owner_id: string; request_id: string; source_digest: string; profile: BuildProfile;
  program_digest: string; result_digest: string; cycles: number; nonce: string;
  public_id: string | null; public_block_id: string | null; recorded_at: Date; asset_manifest: BuildAssetBinding[] | null };
type Chain = Awaited<ReturnType<typeof readBuildChain>>;
type Launch = { requestId: string; profile: BuildProfile; source: string; programDigest: string; assets?: BuildAssetBinding[];
  sourceCompatibility?: BuildSourceCompatibility };
const columns = `id,owner_id,request_id,source_digest,profile,program_digest,result_digest,cycles,nonce,public_id,public_block_id,recorded_at,asset_manifest`;
/** PostgreSQL errors (SQLSTATE codes) are transient availability, never a check verdict. */
export const isDatabaseError = (error: unknown) => typeof (error as { code?: unknown })?.code === "string" &&
  /^[0-9A-Z]{5}$/.test((error as { code: string }).code);
const notFound = () => new WlsBuildError("No matching build receipt for this account", 404);

// Never export the original nonce: the legacy full-receipt commitment uses it.
const linkOpening = (row: Row) => buildDigest(JSON.stringify(["NEXUS_WLS_LINK_OPENING_V1", row.nonce]));
function linkClaim(row: Row): BuildLinkClaim {
  return { receiptTag: buildDigest(JSON.stringify(["NEXUS_WLS_LINK_TAG_V1", row.nonce])), profile: row.profile,
    programDigest: row.program_digest, resultDigest: row.result_digest, cycles: row.cycles,
    recordedAt: row.recorded_at.toISOString() };
}
const proofCommitment = (row: Row) => buildDigest(buildLinkCommitmentInput(linkClaim(row), linkOpening(row)));

function receiptCommitment(row: Row, publicId: string) {
  const binding = [row.asset_manifest ? "NEXUS_WLS_BUILD_RECEIPT_V2" : "NEXUS_WLS_BUILD_RECEIPT_V1", publicId, row.nonce, row.id, row.owner_id,
    row.profile, row.source_digest, row.program_digest, row.result_digest, row.cycles, row.recorded_at.toISOString()];
  return buildDigest(JSON.stringify(row.asset_manifest ? [...binding,
    canonicalAssets(row.asset_manifest).map(a => [a.id,a.size,a.digest,"attached_not_consumed"])] : binding));
}
function project(row: Row, chain?: Chain): BuildReceipt {
  if (!BUILD_ID.test(row.id) || !BUILD_PROFILES.includes(row.profile) ||
      ![row.source_digest,row.program_digest,row.result_digest,row.nonce].every(v => typeof v === "string" && BUILD_DIGEST.test(v)) ||
      !Number.isInteger(row.cycles) || row.cycles < 1 || row.cycles > VM_MAX_CYCLES ||
      !(row.recorded_at instanceof Date) || !Number.isFinite(row.recorded_at.getTime()) ||
      (row.asset_manifest !== null && (!Array.isArray(row.asset_manifest) || !hasValidBuildAssets(row.asset_manifest))))
    throw new Error("Invalid saved build receipt");
  const block = row.public_block_id ? chain?.get(row.public_block_id) : undefined;
  const checked = !!(block && row.public_id && block.receiptId === row.public_id && block.commitment === receiptCommitment(row, row.public_id) &&
    (block.version === 1 || block.proofCommitment === proofCommitment(row)));
  return { id: row.id, profile: row.profile, cycles: row.cycles, programDigest: row.program_digest,
    resultDigest: row.result_digest, recordedAt: row.recorded_at.toISOString(),
    inclusion: checked ? "included" : row.public_id || row.public_block_id ? "unavailable" : "private",
    publicBlockId: checked ? row.public_block_id : null,
    ...(checked && block?.version === 2 ? { blockLinkAvailable:true } : {}),
    ...(row.asset_manifest ? { assets:canonicalAssets(row.asset_manifest).map(({ size,digest }) =>
      ({ size,digest,disposition:"attached_not_consumed" as const })) } : {}) };
}
async function availableChain(c: PoolClient, rows: Row[]) {
  if (!rows.some(row => row.public_block_id)) return undefined;
  try { return await readBuildChain(c); } catch { return undefined; }
}

export class WlsBuildRecords {
  constructor(private readonly pool: Pick<Pool, "connect">, private readonly blobs?: VaultBlobStore) {}
  private async transaction<T>(mode: "read" | "write", work: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN");
      await c.query("SET LOCAL statement_timeout='5s'");
      if (mode === "write") await c.query("SET LOCAL lock_timeout='3s'");
      const result = await work(c);
      await c.query("COMMIT");
      return result;
    } catch (e) {
      await c.query("ROLLBACK").catch(() => {});
      throw e;
    } finally { c.release(); }
  }
  private async active(c: PoolClient, owner: string, write = false) {
    if (!(await c.query("SELECT id FROM users WHERE id=$1 AND is_active=true" + (write ? " FOR SHARE" : ""), [owner])).rows.length)
      throw new WlsBuildError("An active signed-in account is required", 403);
  }
  /**
   * `recorded` runs once, after commit, only for a newly recorded receipt. It
   * hands the compiled program to the proof agent in memory; it is never stored.
   */
  async launch(owner: string, input: Launch, recorded?: (receiptId: string, program: string) => void) {
    // Validate even on a retry before returning any existing evidence.
    try { assertBuildSourceCompatibility(input.profile, input.sourceCompatibility); }
    catch { throw new WlsBuildError("Unsupported source preparation for this build profile", 422); }
    const sourceDigest = buildDigest(JSON.stringify(input.source)); // Preserves exact UTF-16, including escaped surrogate code units.
    if (!hasValidBuildAssets(input.assets ?? [])) throw new WlsBuildError("Invalid attachment manifest");
    const assets = canonicalAssets(input.assets ?? []);
    let created: { id: string; program: string } | undefined;
    const receipt = await this.transaction("write", async c => {
      await this.active(c, owner, true);
      await lockBuildOwner(c,owner);
      const current = (await c.query<Row>(`SELECT ${columns} FROM wls_build_receipts WHERE owner_id=$1 AND request_id=$2`, [owner,input.requestId])).rows[0];
      if (current) {
        if (current.source_digest !== sourceDigest || current.profile !== input.profile || current.program_digest !== input.programDigest ||
            JSON.stringify(canonicalAssets(current.asset_manifest ?? [])) !== JSON.stringify(assets))
          throw new WlsBuildError("This launch already binds a different reviewed build", 409);
        return project(current, await availableChain(c, [current]));
      }
      const count = (await c.query(`SELECT count(*)::int AS value FROM
        (SELECT 1 FROM wls_build_receipts WHERE owner_id=$1 ORDER BY recorded_at DESC LIMIT 1000) recent`, [owner])).rows[0].value;
      if (count >= 1000) throw new WlsBuildError("Build receipt capacity reached for this account", 429);
      // Roll back attachment changes if execution or receipt persistence fails.
      let execution: ReturnType<ReturnType<typeof prepareBuild>["run"]>;
      let program: string;
      try {
        const reviewed = prepareReviewedBuild(input.profile, input.source, input.sourceCompatibility);
        if (buildDigest(reviewed.program) !== input.programDigest)
          throw new WlsBuildError("The compiled program changed; compile and review again", 409);
        await attachBuildAssets(c,owner,input.requestId,assets,this.blobs);
        program = reviewed.program;
        execution = reviewed.run();
      } catch (error) {
        if (error instanceof WlsBuildError) throw error;
        if (error instanceof BuildProfileCapabilityError)
          throw new WlsBuildError(error.message, 422);
        // Never echo source, lexer details or partial execution output.
        throw new WlsBuildError("The supported, effect-free build did not complete within its execution limits", 422);
      }
      const row = (await c.query<Row>(`INSERT INTO wls_build_receipts
        (id,owner_id,request_id,source_digest,profile,program_digest,result_digest,cycles,nonce,asset_manifest)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) RETURNING ${columns}`, [
        randomUUID(), owner, input.requestId, sourceDigest, input.profile, input.programDigest,
        buildDigest(JSON.stringify(execution.result)), execution.cycles, randomBytes(32).toString("hex"), assets.length ? JSON.stringify(assets) : null,
      ])).rows[0];
      created = { id: row.id, program };
      return project(row);
    });
    if (created && recorded) {
      try { recorded(created.id, created.program); } catch { /* the receipt is already committed */ }
    }
    return receipt;
  }
  async owned(owner: string, id?: string) {
    return this.transaction("read", async c => {
      await this.active(c, owner);
      const rows = (await c.query<Row>(`SELECT ${columns} FROM wls_build_receipts WHERE owner_id=$1
        ${id ? "AND id=$2" : ""} ORDER BY recorded_at DESC,id DESC LIMIT 50`, id ? [owner,id] : [owner])).rows;
      if (id && !rows.length) throw notFound();
      const chain = await availableChain(c, rows);
      return { receipts: rows.map(row => project(row,chain)), observedAt: new Date().toISOString() };
    });
  }
  async portableBuild(owner: string, id: string, program: string, notBefore: string) {
    return this.transaction("read", async c => {
      await this.active(c, owner);
      const row = (await c.query<Row>(`SELECT ${columns} FROM wls_build_receipts
        WHERE owner_id=$1 AND id=$2 AND recorded_at >= $3`, [owner,id,notBefore])).rows[0];
      if (!row) throw notFound();
      const receipt = project(row);
      if (buildDigest(program) !== receipt.programDigest)
        throw new WlsBuildError("This program does not match the selected build receipt", 422);
      try {
        const replay = executePortableBuild(program, receipt.profile);
        if (replay.cycles !== receipt.cycles || buildDigest(JSON.stringify(replay.result)) !== receipt.resultDigest)
          throw new Error("Receipt replay mismatch");
      } catch {
        throw new WlsBuildError("This program cannot reproduce the selected receipt in the portable runtime", 422);
      }
      return { ...receipt, receiptTag:linkClaim(row).receiptTag };
    });
  }
  async exportBlockLink(owner: string, id: string, notBefore: string): Promise<BuildBlockLink> {
    return this.transaction("read", async c => {
      await this.active(c, owner);
      const row = (await c.query<Row>(`SELECT ${columns} FROM wls_build_receipts
        WHERE owner_id=$1 AND id=$2 AND recorded_at >= $3`, [owner,id,notBefore])).rows[0];
      if (!row?.public_block_id) throw notFound();
      const chain = await availableChain(c, [row]);
      const block = chain?.get(row.public_block_id);
      if (block?.version !== 2 || !project(row, chain).blockLinkAvailable) throw notFound();
      return { schema:BUILD_LINK_SCHEMA, block, opening:linkOpening(row) };
    });
  }
  /**
   * Proof agent pre-check: the same replay and block-link checks the portable
   * export and WLS Verifier apply, without an owner, signing or any write.
   * Returns a fixed code on failure; never echoes the program or the error.
   */
  async agentProofCheck(id: string, part: "build" | "block_link", program: string | null, notBefore: string | undefined):
      Promise<{ ok: true; cycles: number; blockLinkChecked: boolean } | { ok: false; code: string }> {
    if (!BUILD_ID.test(id)) return { ok: false, code: "receipt_not_found" };
    return this.transaction("read", async c => {
      const row = (await c.query<Row>(`SELECT ${columns} FROM wls_build_receipts WHERE id=$1`, [id])).rows[0];
      if (!row) return { ok: false, code: "receipt_not_found" };
      let chain: Chain | undefined;
      if (row.public_block_id) {
        try { chain = await readBuildChain(c); }
        catch (error) { if (isDatabaseError(error)) throw error; return { ok: false, code: "build_chain_needs_review" }; }
      }
      let receipt: BuildReceipt;
      try { receipt = project(row, chain); } catch { return { ok: false, code: "receipt_invalid" }; }
      if (!notBefore) return { ok: false, code: "proof_export_not_configured" };
      if (row.recorded_at.getTime() < Date.parse(notBefore)) return { ok: false, code: "receipt_predates_proof_key" };
      if (part === "build") {
        if (program === null) return { ok: false, code: "program_not_retained" };
        if (Buffer.byteLength(program, "utf8") > PORTABLE_PROGRAM_BYTES) return { ok: false, code: "program_too_large" };
        if (buildDigest(program) !== receipt.programDigest) return { ok: false, code: "program_digest_mismatch" };
        let replay: ReturnType<typeof executePortableBuild>;
        try { replay = executePortableBuild(program, receipt.profile); }
        catch { return { ok: false, code: "replay_failed" }; }
        if (replay.cycles !== receipt.cycles || buildDigest(JSON.stringify(replay.result)) !== receipt.resultDigest)
          return { ok: false, code: "replay_mismatch" };
      }
      const block = row.public_block_id ? chain?.get(row.public_block_id) : undefined;
      if (!block || block.version !== 2 || !receipt.blockLinkAvailable)
        return part === "block_link" ? { ok: false, code: "block_link_unavailable" } : { ok: true, cycles: receipt.cycles, blockLinkChecked: false };
      try {
        await checkBuildBlockLink(portableCanonical({ schema: BUILD_LINK_SCHEMA, block, opening: linkOpening(row) }), linkClaim(row));
      } catch { return { ok: false, code: "block_link_mismatch" }; }
      return { ok: true, cycles: receipt.cycles, blockLinkChecked: true };
    });
  }
  async include(owner: string, id: string, linkNotBefore?: string) {
    return this.transaction("write", async c => {
      await this.active(c, owner, true);
      const row = (await c.query<Row>(`SELECT ${columns} FROM wls_build_receipts WHERE owner_id=$1 AND id=$2 FOR UPDATE`, [owner,id])).rows[0];
      if (!row) throw notFound();
      if (row.public_id || row.public_block_id) return project(row, await availableChain(c, [row]));
      // Shares only global block-number allocation with existing writers.
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended('nexus-monetary-chain-v1',0))");
      const chain = await readBuildChain(c);
      if (chain.size >= BUILD_CHAIN_LIMIT) throw new WlsBuildError("Public build linkage capacity reached", 503);
      const latest = (await c.query("SELECT block_number,psi_channel FROM blockchain_blocks ORDER BY block_number DESC LIMIT 1 FOR UPDATE")).rows[0];
      const publicId = randomUUID(), publicBlockId = randomUUID();
      const common = { number: (latest?.block_number ?? -1) + 1, receiptId: publicId,
        previousHash: [...chain.values()].at(-1)?.hash ?? BUILD_ZERO, commitment: receiptCommitment(row, publicId) };
      const unsigned = linkNotBefore && row.recorded_at.getTime() >= Date.parse(linkNotBefore)
        ? { ...common, version:2 as const, proofCommitment:proofCommitment(row) } : { ...common, version:1 as const };
      const envelope = { ...unsigned, hash: buildBlockHash(unsigned) };
      const params = [publicBlockId, unsigned.number, BUILD_BLOCK_PREFIX + JSON.stringify(envelope),
        latest?.psi_channel ?? null, JSON.stringify([publicId])];
      await nonFinancialBuildBlockAppend(BUILD_BLOCK_INSERT, params, () => c.query(BUILD_BLOCK_INSERT, params));
      const saved = (await c.query<Row>(`UPDATE wls_build_receipts SET public_id=$3,public_block_id=$4
        WHERE owner_id=$1 AND id=$2 RETURNING ${columns}`, [owner,id,publicId,publicBlockId])).rows[0];
      const receipt = project(saved, await readBuildChain(c));
      if (receipt.inclusion !== "included") throw new Error("Build linkage readback failed");
      return receipt;
    });
  }
}
