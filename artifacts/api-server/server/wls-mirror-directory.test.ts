import { describe, it, expect, beforeEach } from "vitest";
import express from "express";
import type { Server } from "node:http";
import type { Pool, PoolClient } from "pg";
import {
  WlsMirrorDirectoryService,
  registerWlsMirrorDirectoryRoutes,
  normalizePublicMirrorUrl,
  computeReleaseCosignAttestationSha256,
} from "./wls-mirror-directory";
import type { FinanceEvidenceReader } from "./wls-builder-apps";

const PINNED_SHA = "7ef7df175fdefb1d574bd5f356a79190767b56d906e49b72d944292297b5a189";
const OLD_SHA = "778d9335fe113f08d9c136e8f73c54a3eadee5f520bf536f7034340d7961ef4d";
const CHECKPOINT_HEX = "c".repeat(64);
const RECEIPT_1 = "11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RECEIPT_2 = "22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function createFakePool() {
  const users = new Map([
    ["op-1", { id: "op-1", is_active: true }],
    ["sponsor-1", { id: "sponsor-1", is_active: true }],
  ]);
  const wallets = new Map([
    ["op-1", "NXT-OPERATOR-WALLET-001"],
    ["sponsor-1", "NXT-SPONSOR-WALLET-001"],
  ]);
  const operators = new Map<string, any>();
  const bounties = new Map<string, any>(); // keyed by receipt_id
  const cosigns: any[] = [];

  const client: Partial<PoolClient> = {
    query: (async (sql: string, params: any[] = []) => {
      const q = sql.replace(/\s+/g, " ").trim();
      if (/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL)/.test(q)) return { rows: [], rowCount: 0 };

      if (q.startsWith("SELECT id FROM users WHERE id = $1")) {
        const u = users.get(params[0]);
        return { rows: u?.is_active ? [{ id: u.id }] : [], rowCount: u?.is_active ? 1 : 0 };
      }
      if (q.startsWith("SELECT address FROM wallets WHERE user_id = $1")) {
        const addr = wallets.get(params[0]);
        return { rows: addr ? [{ address: addr }] : [], rowCount: addr ? 1 : 0 };
      }
      if (q.startsWith("SELECT id FROM wls_mirror_operators WHERE mirror_url = $1")) {
        const found = [...operators.values()].filter((o) => o.mirror_url === params[0]);
        return { rows: found.map((o) => ({ id: o.id })), rowCount: found.length };
      }
      if (q.startsWith("INSERT INTO wls_mirror_operators")) {
        const row = {
          id: params[0], owner_id: params[1], operator_wallet_address: params[2], mirror_url: params[3],
          label: params[4], operator_kind: params[5], declared_release_sha256: params[6],
          latest_checkpoint_height: params[7], latest_checkpoint_hash: params[8],
          operator_disclosure: params[9], status: "active", created_at: new Date("2026-12-04T04:00:00Z"),
        };
        operators.set(row.id, row);
        return { rows: [row], rowCount: 1 };
      }
      if (q.startsWith("UPDATE wls_mirror_operators SET status = 'retired'")) {
        const o = operators.get(params[0]);
        if (!o || o.owner_id !== params[1]) return { rows: [], rowCount: 0 };
        o.status = "retired";
        return { rows: [{ id: o.id }], rowCount: 1 };
      }
      if (q.includes("FROM wls_mirror_operators WHERE id = $1")) {
        const o = operators.get(params[0]);
        return { rows: o ? [o] : [], rowCount: o ? 1 : 0 };
      }
      if (q.includes("FROM wls_mirror_bounties WHERE receipt_id = $1")) {
        const b = bounties.get(params[0]);
        return { rows: b ? [b] : [], rowCount: b ? 1 : 0 };
      }
      if (q.startsWith("INSERT INTO wls_mirror_bounties")) {
        const row = {
          id: params[0], operator_id: params[1], receipt_id: params[2], sponsor_wallet_address: params[3],
          operator_wallet_address: params[4], amount_sats: params[5], note: params[6],
          recorded_at: new Date("2026-12-04T05:00:00Z"),
        };
        bounties.set(row.receipt_id, row);
        return { rows: [row], rowCount: 1 };
      }
      if (q.includes("FROM wls_mirror_bounties WHERE operator_id = ANY($1::uuid[])")) {
        const ids = new Set(params[0] as string[]);
        const rows = [...bounties.values()].filter((b) => ids.has(b.operator_id));
        return { rows, rowCount: rows.length };
      }
      if (q.includes("FROM wls_mirror_operators o") && q.includes("WHERE o.status = 'active'")) {
        const rows = [...operators.values()].filter((o) => o.status === "active").map((o) => {
          const ob = [...bounties.values()].filter((b) => b.operator_id === o.id);
          return {
            ...o,
            bounties_count: String(ob.length),
            bounties_sats: String(ob.reduce((s, b) => s + BigInt(b.amount_sats), 0n)),
          };
        });
        return { rows, rowCount: rows.length };
      }
      if (q.includes("AS total_bounties")) {
        const all = [...bounties.values()];
        const total = all.reduce((s, b) => s + BigInt(b.amount_sats), 0n);
        return { rows: [{ total_bounties: String(all.length), total_sats: total.toString() }], rowCount: 1 };
      }
      if (q.includes("FROM wls_mirror_operators o") && q.includes("WHERE o.owner_id = $1")) {
        const rows = [...operators.values()].filter((o) => o.owner_id === params[0]).map((o) => ({
          ...o, bounties_count: "0", bounties_sats: "0",
        }));
        return { rows, rowCount: rows.length };
      }
      if (q.startsWith("SELECT id FROM wls_release_cosigns WHERE release_tag = $1 AND owner_id = $2")) {
        const found = cosigns.filter((c) => c.release_tag === params[0] && c.owner_id === params[1]);
        return { rows: found.map((c) => ({ id: c.id })), rowCount: found.length };
      }
      if (q.startsWith("INSERT INTO wls_release_cosigns")) {
        const row = {
          id: params[0], release_tag: params[1], owner_id: params[2], operator_id: params[3],
          operator_wallet_address: params[4], rebuilt_release_sha256: params[5],
          build_environment: params[6], notes: params[7], attestation_sha256: params[8],
          cosigned_at: new Date(params[9]),
        };
        if (cosigns.some((c) => c.release_tag === row.release_tag && c.owner_id === row.owner_id)) {
          const err: any = new Error("duplicate key");
          err.code = "23505";
          throw err;
        }
        cosigns.push(row);
        return { rows: [row], rowCount: 1 };
      }
      if (q.includes("FROM wls_release_cosigns rc")) {
        const rows = [...cosigns].reverse().map((c) => {
          const op = operators.get(c.operator_id);
          return {
            ...c,
            operator_label: op?.label ?? "",
            mirror_url: op?.mirror_url ?? "",
          };
        });
        return { rows, rowCount: rows.length };
      }
      throw new Error(`Unhandled query in mirror test fake: ${q}`);
    }) as any,
    release: () => {},
  };

  return { pool: { connect: async () => client as PoolClient } as unknown as Pick<Pool, "connect"> };
}

function fakeFinance(receipts: Record<string, any>): FinanceEvidenceReader {
  return {
    async participantEvidence(_userId: string, receiptId: string) {
      const r = receipts[receiptId];
      if (!r) {
        const err: any = new Error("Receipt not found");
        err.status = 404;
        throw err;
      }
      return { record: r };
    },
  };
}

describe("WLS Community Mirror & Observer Bounties (Phase 2)", () => {
  let pool: Pick<Pool, "connect">;

  beforeEach(() => {
    pool = createFakePool().pool;
  });

  it("enforces strict public HTTPS mirror URLs and blocks localhost/private/non-https", () => {
    expect(normalizePublicMirrorUrl("https://mirror.example.org/")).toBe("https://mirror.example.org");
    expect(() => normalizePublicMirrorUrl("http://mirror.example.org")).toThrow();
    expect(() => normalizePublicMirrorUrl("https://localhost/mirror")).toThrow();
    expect(() => normalizePublicMirrorUrl("https://127.0.0.1/")).toThrow();
    expect(() => normalizePublicMirrorUrl("https://192.168.1.10/")).toThrow();
    expect(() => normalizePublicMirrorUrl("https://10.0.0.5/")).toThrow();
    expect(() => normalizePublicMirrorUrl("https://user:pass@mirror.example.org/")).toThrow();
    expect(() => normalizePublicMirrorUrl("https://mirror.example.org/?a=1")).toThrow();
  });

  it("registers mirrors, flags pinned release match, omits ownerId publicly, and enforces ownership", async () => {
    const svc = new WlsMirrorDirectoryService(pool, undefined, () => PINNED_SHA);
    const { operator: op1 } = await svc.register("op-1", {
      mirrorUrl: "https://au-mirror.example.org/",
      label: "Perth Static Mirror",
      operatorKind: "both",
      declaredReleaseSha256: PINNED_SHA,
      latestCheckpointHeight: 14,
      latestCheckpointHash: CHECKPOINT_HEX,
      operatorDisclosure: "Independent community static mirror in Perth.",
    });
    expect(op1.matchesPinnedRelease).toBe(true);
    expect((op1 as any).owner_id).toBeUndefined();
    expect((op1 as any).ownerId).toBeUndefined();

    const { operator: op2 } = await svc.register("op-1", {
      mirrorUrl: "https://old-mirror.example.org",
      label: "Older Mirror",
      operatorKind: "mirror",
      declaredReleaseSha256: OLD_SHA,
      operatorDisclosure: "Independent mirror pending upgrade.",
    });
    expect(op2.matchesPinnedRelease).toBe(false);

    // Duplicate mirror URL rejected.
    await expect(svc.register("op-1", {
      mirrorUrl: "https://au-mirror.example.org",
      label: "Duplicate",
      operatorKind: "mirror",
      declaredReleaseSha256: PINNED_SHA,
      operatorDisclosure: "Duplicate entry test.",
    })).rejects.toMatchObject({ status: 409 });

    // Non-owner cannot retire.
    await expect(svc.retire("sponsor-1", op1.id)).rejects.toMatchObject({ status: 404 });

    const pub = await svc.listPublic();
    expect(pub.stats.activeOperators).toBe(2);
    expect(pub.stats.matchingPinnedCount).toBe(1);
  });

  it("verifies sats bounty receipts, allows idempotent retry, and blocks cross-operator replay", async () => {
    const finance = fakeFinance({
      [RECEIPT_1]: {
        receiptId: RECEIPT_1, operation: "transfer", asset: "SATS",
        from: "NXT-SPONSOR-WALLET-001", to: "NXT-OPERATOR-WALLET-001",
        amountUnits: "5000", recordedAt: "2026-12-04T04:30:00Z",
      },
      [RECEIPT_2]: {
        receiptId: RECEIPT_2, operation: "transfer", asset: "NXT",
        from: "NXT-SPONSOR-WALLET-001", to: "NXT-OPERATOR-WALLET-001",
        amountUnits: "100", recordedAt: "2026-12-04T04:35:00Z",
      },
    });
    const svc = new WlsMirrorDirectoryService(pool, finance, () => PINNED_SHA);
    const { operator: op1 } = await svc.register("op-1", {
      mirrorUrl: "https://mirror-one.example.org",
      label: "Mirror One",
      operatorKind: "mirror",
      declaredReleaseSha256: PINNED_SHA,
      operatorDisclosure: "Independent community static mirror.",
    });
    const { operator: op2 } = await svc.register("op-1", {
      mirrorUrl: "https://mirror-two.example.org",
      label: "Mirror Two",
      operatorKind: "observer",
      declaredReleaseSha256: PINNED_SHA,
      operatorDisclosure: "Independent checkpoint observer.",
    });

    // Non-SATS receipt rejected.
    await expect(svc.recordBounty("sponsor-1", op1.id, { receiptId: RECEIPT_2, note: "Invalid NXT bounty" }))
      .rejects.toMatchObject({ status: 400 });

    // Valid sats bounty succeeds.
    const first = await svc.recordBounty("sponsor-1", op1.id, { receiptId: RECEIPT_1, note: "Verified e8ea7efe mirror uptime" });
    expect(first.alreadyRecorded).toBe(false);
    expect(first.bounty.amountSats).toBe("5000");

    // Idempotent retry on same operator succeeds.
    const retry = await svc.recordBounty("sponsor-1", op1.id, { receiptId: RECEIPT_1, note: "Verified e8ea7efe mirror uptime" });
    expect(retry.alreadyRecorded).toBe(true);

    // Replaying RECEIPT_1 on another operator rejected with 409.
    await expect(svc.recordBounty("sponsor-1", op2.id, { receiptId: RECEIPT_1, note: "Replay attempt" }))
      .rejects.toMatchObject({ status: 409 });

    const pub = await svc.listPublic();
    expect(pub.stats.totalBounties).toBe(1);
    expect(pub.stats.totalBountySats).toBe("5000");
  });

  it("enforces same-origin and authentication on write routes", async () => {
    const app = express();
    app.use(express.json());
    registerWlsMirrorDirectoryRoutes(
      app,
      async () => pool as Pool,
      (req, res, next) => {
        if (req.get("x-test-user")) { (req as any).user = { id: req.get("x-test-user") }; next(); }
        else res.status(401).json({ error: "Auth required" });
      },
      undefined,
      () => PINNED_SHA,
    );
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const pubRes = await fetch(`${base}/api/wls-mirrors`);
      expect(pubRes.status).toBe(200);
      expect(pubRes.headers.get("cache-control")).toBe("no-store");

      const crossRes = await fetch(`${base}/api/wls-mirrors`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-test-user": "op-1" },
        body: JSON.stringify({
          mirrorUrl: "https://mirror-route.example.org", label: "Route Mirror", operatorKind: "mirror",
          declaredReleaseSha256: PINNED_SHA, operatorDisclosure: "Independent community static mirror.",
        }),
      });
      expect(crossRes.status).toBe(403);

      const okRes = await fetch(`${base}/api/wls-mirrors`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base, "x-test-user": "op-1" },
        body: JSON.stringify({
          mirrorUrl: "https://mirror-route.example.org", label: "Route Mirror", operatorKind: "mirror",
          declaredReleaseSha256: PINNED_SHA, operatorDisclosure: "Independent community static mirror.",
        }),
      });
      expect(okRes.status).toBe(200);
      const body = await okRes.json();
      expect(body.operator.matchesPinnedRelease).toBe(true);

      // Co-sign route: public GET allowed, cross-origin POST rejected (403), unauthenticated POST rejected (401), valid POST succeeds.
      const cosignListRes = await fetch(`${base}/api/wls-mirrors/release-cosigns`);
      expect(cosignListRes.status).toBe(200);
      expect(cosignListRes.headers.get("cache-control")).toBe("no-store");

      const cosignCrossRes = await fetch(`${base}/api/wls-mirrors/release-cosigns`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-test-user": "op-1" },
        body: JSON.stringify({
          releaseTag: "wls-verifier-2026-12", operatorId: body.operator.id,
          rebuiltReleaseSha256: PINNED_SHA, buildEnvironment: "Ubuntu 24.04 · Node 22.23.4",
        }),
      });
      expect(cosignCrossRes.status).toBe(403);

      const cosignOkRes = await fetch(`${base}/api/wls-mirrors/release-cosigns`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base, "x-test-user": "op-1" },
        body: JSON.stringify({
          releaseTag: "wls-verifier-2026-12", operatorId: body.operator.id,
          rebuiltReleaseSha256: PINNED_SHA, buildEnvironment: "Ubuntu 24.04 · Node 22.23.4",
        }),
      });
      expect(cosignOkRes.status).toBe(200);
      const csBody = await cosignOkRes.json();
      expect(csBody.cosign.matchesPinnedRelease).toBe(true);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("enforces one release co-signature per person per release, blocks non-owner/retired mirrors, and tallies matching vs divergent hashes", async () => {
    const svc = new WlsMirrorDirectoryService(pool, undefined, () => PINNED_SHA);
    const { operator: op1a } = await svc.register("op-1", {
      mirrorUrl: "https://op1-a.example.org",
      label: "Op1 Primary Mirror",
      operatorKind: "mirror",
      declaredReleaseSha256: PINNED_SHA,
      operatorDisclosure: "Independent community static mirror.",
    });
    const { operator: op1b } = await svc.register("op-1", {
      mirrorUrl: "https://op1-b.example.org",
      label: "Op1 Backup Mirror",
      operatorKind: "observer",
      declaredReleaseSha256: PINNED_SHA,
      operatorDisclosure: "Independent backup mirror.",
    });
    const { operator: op2 } = await svc.register("sponsor-1", {
      mirrorUrl: "https://op2.example.org",
      label: "Op2 Independent Observer",
      operatorKind: "both",
      declaredReleaseSha256: OLD_SHA,
      operatorDisclosure: "Independent second operator.",
    });

    // Non-owner cannot co-sign using someone else's mirror (403).
    await expect(svc.submitReleaseCosign("sponsor-1", {
      releaseTag: "wls-verifier-2026-12",
      operatorId: op1a.id,
      rebuiltReleaseSha256: PINNED_SHA,
      buildEnvironment: "Debian 12 · Node 22.23.4",
    })).rejects.toMatchObject({ status: 403 });

    // Op1 co-signs matching pinned hash.
    const { cosign: cs1 } = await svc.submitReleaseCosign("op-1", {
      releaseTag: "wls-verifier-2026-12",
      operatorId: op1a.id,
      rebuiltReleaseSha256: PINNED_SHA,
      buildEnvironment: "Ubuntu 24.04 · Node 22.23.4",
      notes: "Clean git clone rebuild matched byte-for-byte",
    });
    expect(cs1.matchesPinnedRelease).toBe(true);
    expect((cs1 as any).owner_id).toBeUndefined();
    expect(cs1.attestationSha256).toBe(computeReleaseCosignAttestationSha256({
      releaseTag: cs1.releaseTag,
      operatorWalletAddress: cs1.operatorWalletAddress,
      mirrorUrl: cs1.mirrorUrl,
      rebuiltReleaseSha256: cs1.rebuiltReleaseSha256,
      buildEnvironment: cs1.buildEnvironment,
      notes: cs1.notes,
      cosignedAt: cs1.cosignedAt,
    }));

    // Sybil guard: Op1 CANNOT co-sign the same release again using their second mirror (409).
    await expect(svc.submitReleaseCosign("op-1", {
      releaseTag: "wls-verifier-2026-12",
      operatorId: op1b.id,
      rebuiltReleaseSha256: PINNED_SHA,
      buildEnvironment: "Ubuntu 24.04 · Node 22.23.4",
    })).rejects.toMatchObject({ status: 409 });

    // Second independent operator submits a divergent rebuilt hash — surfaced transparently!
    const { cosign: cs2 } = await svc.submitReleaseCosign("sponsor-1", {
      releaseTag: "wls-verifier-2026-12",
      operatorId: op2.id,
      rebuiltReleaseSha256: OLD_SHA,
      buildEnvironment: "macOS 15 · Node 22.23.4",
    });
    expect(cs2.matchesPinnedRelease).toBe(false);

    // Retired mirror cannot co-sign a new release (409).
    await svc.retire("op-1", op1b.id);
    await expect(svc.submitReleaseCosign("op-1", {
      releaseTag: "wls-verifier-2027-01",
      operatorId: op1b.id,
      rebuiltReleaseSha256: PINNED_SHA,
      buildEnvironment: "Ubuntu 24.04 · Node 22.23.4",
    })).rejects.toMatchObject({ status: 409 });

    const listed = await svc.listReleaseCosigns();
    expect(listed.cosigns).toHaveLength(2);
    expect(listed.releases).toHaveLength(1);
    expect(listed.releases[0]).toMatchObject({
      releaseTag: "wls-verifier-2026-12",
      totalCosigns: 2,
      matchingPinnedCount: 1,
      divergentHashCount: 1,
    });
  });
});
