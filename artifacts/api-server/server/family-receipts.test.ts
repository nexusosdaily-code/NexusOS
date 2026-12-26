import { describe, it, expect } from "vitest";
import { createPublicKey, generateKeyPairSync, randomUUID } from "node:crypto";
import { portableCanonical, type PortablePins } from "@shared/wls-portable-proof";
import {
  FAMILY_RECEIPT_KINDS,
  checkFamilyReceiptBlockLink,
  familyReceiptBlockLink,
  isFamilyPublicRecord,
  lightningReceiptId,
  parseLightningReceiptId,
  verifyFamilyReceiptEvidence,
  verifyFamilyReceiptProof,
  waveCommitmentPrefix,
  waveReceiptId,
  type FamilyReceiptKind,
} from "@shared/wls-family-receipt";
import { compareObservation, observationSubject } from "@shared/receipt-observation";
import { portableKeyId, sealPortableProof } from "./wls-portable-issuer";
import { FamilyReceiptError, familyReceiptService, signFamilyReceiptProof } from "./family-receipts";
import { waveCanonical, waveCommitment } from "./wallet-wave-service";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("hex");
const keyId = portableKeyId(spki);
const pins: PortablePins = { [keyId]: { spki, kind: "pilot", notBefore: "2026-01-01T00:00:00.000Z" } };
const issuer = { keyId, pin: pins[keyId], seal: (p: any) => sealPortableProof(p, privateKey) } as any;
const now = Date.now() + 60_000;

const SENSITIVE_MARKERS = [
  "Alice Personal Name",
  "bob_secret_username",
  "Ψ(52,14,H)",
  "Ψ(19,7,V)",
  "wnsp://Ψ(52,14,H)/alice",
  "SECRET_PRIVATE_MEMO_XYZ",
  "lnbc100n1secretinvoicepayload",
  "payhash_secret_998877",
  "confidential-medical-scan.pdf",
  "user-alice-uuid-0001",
  "user-bob-uuid-0002",
  "wallet-id-secret-from",
  "wallet-id-secret-to",
  "bc1qsecretexternaladdress0000",
  "lnbits-provider-secret-id",
  "spectral-sig-secret-value",
  "a1b2c3d4".repeat(8), // wave salt
];

function makeFakePool() {
  const nxtId = randomUUID();
  const lnRowId = 4242;
  const wnusdId = randomUUID();
  const wnusdPosId = randomUUID();
  const p2pId = randomUUID();
  const commId = randomUUID();
  const broadcastCommId = randomUUID();
  const waveSalt = "a1b2c3d4".repeat(8);
  const waveCreatedAt = new Date("2026-12-10T12:00:00.000Z");
  const waveEnvelope = {
    communicationId: commId,
    recipientId: "user-bob-uuid-0002",
    communicationCommitment: "1".repeat(64),
    readAt: waveCreatedAt.toISOString(),
    proof: "authenticated-recipient-acknowledgement",
  };
  const waveCommHash = waveCommitment(waveSalt, waveEnvelope);
  const waveLedgerContent = `WALLET_WAVE[v1]:${waveCanonical({ kind: "private-receipt", commitment: waveCommHash })}`;

  const bSalt = "b2c3d4e5".repeat(8);
  const bEnvelope = {
    communicationId: broadcastCommId,
    recipientId: "user-bob-uuid-0002",
    communicationCommitment: "2".repeat(64),
    readAt: waveCreatedAt.toISOString(),
    proof: "authenticated-recipient-acknowledgement",
  };
  const bCommHash = waveCommitment(bSalt, bEnvelope);
  const bLedgerContent = `WALLET_WAVE[v1]:${waveCanonical({ kind: "private-receipt", commitment: bCommHash })}`;

  let tamperWaveChain = false;

  const pool = {
    connect: async () => ({
      query: async (sqlText: string, params?: any[]) => {
        if (/^(?:BEGIN|SET LOCAL|COMMIT|ROLLBACK)/.test(sqlText.trim())) return { rows: [] };
        if (sqlText.includes("FROM transactions t")) {
          if (params?.[0] !== nxtId) return { rows: [] };
          return {
            rows: [{
              id: nxtId,
              from_wallet_id: "wallet-id-secret-from",
              to_wallet_id: "wallet-id-secret-to",
              amount: "125.50000000",
              fee: "0.00100000",
              type: "transfer",
              status: "confirmed",
              wavelength: "550.000000000000",
              frequency: "545077196363636.36",
              energy_cost: "0.00000100",
              metadata: { memo: "SECRET_PRIVATE_MEMO_XYZ", senderName: "Alice Personal Name" },
              spectral_sig: "spectral-sig-secret-value",
              created_at: new Date("2026-12-10T10:00:00.000Z"),
              confirmed_at: new Date("2026-12-10T10:00:05.000Z"),
              from_address: "NXT-ALICE-0001",
              from_user_id: "user-alice-uuid-0001",
              to_address: "NXT-BOB-0002",
              to_user_id: "user-bob-uuid-0002",
            }],
          };
        }
        if (sqlText.includes("FROM lightning_transactions lt")) {
          if (params?.[0] !== lnRowId) return { rows: [] };
          return {
            rows: [{
              id: lnRowId,
              user_id: "user-alice-uuid-0001",
              type: "deposit",
              amount_sats: "50000",
              nxt_amount: null,
              payment_hash: "payhash_secret_998877",
              payment_request: "lnbc100n1secretinvoicepayload",
              memo: "SECRET_PRIVATE_MEMO_XYZ",
              btc_address: "bc1qsecretexternaladdress0000",
              btc_txid: "f".repeat(64),
              status: "completed",
              lnbits_payment_id: "lnbits-provider-secret-id",
              spectral_sig: "spectral-sig-secret-value",
              created_at: new Date("2026-12-10T11:00:00.000Z"),
              completed_at: new Date("2026-12-10T11:00:02.000Z"),
              wallet_address: "NXT-ALICE-0001",
            }],
          };
        }
        if (sqlText.includes("FROM wnusd_transactions wt")) {
          if (params?.[0] !== wnusdId) return { rows: [] };
          return {
            rows: [{
              id: wnusdId,
              user_id: "user-alice-uuid-0001",
              position_id: wnusdPosId,
              type: "mint",
              sats_delta: "-200000",
              wnusd_delta: "100.00000000",
              nxt_fee: "0.25000000",
              col_ratio_pct: "150.00",
              btc_usd_at_time: "75000.00",
              created_at: new Date("2026-12-10T11:30:00.000Z"),
              wallet_address: "NXT-ALICE-0001",
            }],
          };
        }
        if (sqlText.includes("FROM p2p_receipts")) {
          if (params?.[0] !== p2pId) return { rows: [] };
          return {
            rows: [{
              id: p2pId,
              transmission_id: "tx-video-secret-id",
              transmission_type: "video",
              filename: "confidential-medical-scan.pdf",
              peer_id: "user-bob-uuid-0002",
              peer_name: "Alice Personal Name",
              peer_psi_channel: "Ψ(52,14,H)",
              peer_wavelength_nm: "550.0000",
              peer_frequency_hz: "545077196363636.3600",
              peer_band: "USER",
              src_psi_channel: "Ψ(19,7,V)",
              bytes_received: 1048576,
              status: "received",
              received_at: new Date("2026-12-10T11:45:00.000Z"),
            }],
          };
        }
        if (sqlText.includes("FROM transmission_reports")) {
          return { rows: [{ uploader_id: "user-alice-uuid-0001" }] };
        }
        if (sqlText.includes("FROM wave_receipts r")) {
          const likePrefix = String(params?.[0] ?? "").replace(/%$/, "");
          const candidates = [
            {
              communication_id: commId,
              recipient_id: "user-bob-uuid-0002",
              salt: waveSalt,
              envelope: waveEnvelope,
              commitment: waveCommHash,
              ledger_content: waveLedgerContent,
              block_number: 77,
              created_at: waveCreatedAt,
              chain_content: tamperWaveChain ? "WALLET_WAVE[v1]:tampered" : waveLedgerContent,
              sender_id: "user-alice-uuid-0001",
              comm_kind: "private",
              comm_commitment: "1".repeat(64),
            },
            {
              communication_id: broadcastCommId,
              recipient_id: "user-bob-uuid-0002",
              salt: bSalt,
              envelope: bEnvelope,
              commitment: bCommHash,
              ledger_content: bLedgerContent,
              block_number: 78,
              created_at: waveCreatedAt,
              chain_content: bLedgerContent,
              sender_id: "user-alice-uuid-0001",
              comm_kind: "broadcast",
              comm_commitment: "2".repeat(64),
            },
          ];
          return { rows: candidates.filter(c => c.commitment.startsWith(likePrefix)) };
        }
        return { rows: [] };
      },
      release: () => {},
    }),
  };

  const ids: Record<FamilyReceiptKind, string> = {
    nxt_transfer: nxtId,
    lightning_tx: lightningReceiptId(lnRowId),
    wnusd_tx: wnusdId,
    p2p_receipt: p2pId,
    wave_receipt: waveReceiptId(waveCommHash),
  };

  return {
    pool,
    ids,
    broadcastWaveId: waveReceiptId(bCommHash),
    setTamperWaveChain: (v: boolean) => { tamperWaveChain = v; },
  };
}

describe("Deterministic family receipt identifiers", () => {
  it("round-trips Lightning integer IDs and Wave commitment IDs", () => {
    const id = lightningReceiptId(987654);
    expect(parseLightningReceiptId(id)).toBe(987654);
    expect(parseLightningReceiptId(randomUUID())).toBeNull();

    const commit = "0123456789abcdef".repeat(4);
    const wId = waveReceiptId(commit);
    expect(waveCommitmentPrefix(wId)).toBe("0123456789ab");
    expect(waveCommitmentPrefix(randomUUID())).toBeNull();
  });
});

describe("Privacy-safe public observations, participant exports, and offline reconciliation", () => {
  for (const kind of FAMILY_RECEIPT_KINDS) {
    describe(`family: ${kind}`, () => {
      it("publishes wallet-address/commitment-only observations with zero private leaks", async () => {
        const { pool, ids } = makeFakePool();
        const svc = familyReceiptService(pool as any);
        const { record: observed } = await svc.publicRecord(kind, ids[kind]);
        await verifyFamilyReceiptEvidence(observed);

        const serialized = JSON.stringify(observed);
        for (const secret of SENSITIVE_MARKERS) {
          expect(serialized).not.toContain(secret);
        }
        expect(serialized).not.toMatch(/Ψ\(/);
        expect(serialized).not.toContain("wnsp://");
        expect(serialized).not.toContain("peerName");
        expect(serialized).not.toContain("paymentHash");
        expect(serialized).not.toContain("paymentRequest");
        expect(serialized).not.toContain("filename");
        expect(serialized).not.toContain("salt");
      });

      it("enforces participant-only proof/link export and verifies offline", async () => {
        const { pool, ids } = makeFakePool();
        const svc = familyReceiptService(pool as any);

        await expect(svc.participantEvidence("user-outsider-9999", kind, ids[kind]))
          .rejects.toMatchObject({ status: 403 });

        const participant = kind === "wave_receipt" ? "user-bob-uuid-0002" : "user-alice-uuid-0001";
        const { evidence, privateDetails } = await svc.participantEvidence(participant, kind, ids[kind]);
        const proof = signFamilyReceiptProof(issuer, evidence, privateDetails);
        const link = portableCanonical(familyReceiptBlockLink(evidence));

        const view = await verifyFamilyReceiptProof(proof, pins, now);
        expect(view).toMatchObject({ kind: "family_receipt", authenticity: "verified", integrity: "verified" });
        expect(view.familyClaim).toMatchObject({ family: kind, receiptId: ids[kind] });

        const matchedLink = await checkFamilyReceiptBlockLink(link, view.familyClaim, view.familyRecord);
        expect(matchedLink.hash).toBe(evidence.block.hash);
        expect(matchedLink.anchorType).toBe(kind === "wave_receipt" ? "blockchain_block" : "table_record");

        // Compare proof, block-link, and complete evidence against the public Explorer observation.
        const observedJson = JSON.stringify((await svc.publicRecord(kind, ids[kind])).record);
        expect(observationSubject(proof)).toMatchObject({ kind, receiptId: ids[kind], source: "proof" });
        expect(observationSubject(link)).toMatchObject({ kind, receiptId: ids[kind], source: "block-link" });
        expect((await compareObservation(proof, observedJson)).status).toBe("matched");
        expect((await compareObservation(link, observedJson)).status).toBe("matched");
        expect((await compareObservation(observedJson, observedJson)).status).toBe("matched");
        expect((await compareObservation(proof, "")).status).toBe("missing-evidence");

        // Tampering with the public observation must be caught.
        const altered = JSON.parse(observedJson);
        altered.record.recordedAt = "2026-12-11T00:00:00.000Z";
        const badReport = await compareObservation(proof, JSON.stringify(altered));
        expect(badReport.status).toBe("mismatch");
        expect(badReport.findings[0].path).toBe("observation");

        // Tampering with the saved proof's record or privateDetails must fail offline verification.
        const badProof = JSON.parse(proof);
        badProof.payload.record.recordedAt = "2026-12-11T00:00:00.000Z";
        await expect(verifyFamilyReceiptProof(portableCanonical(badProof), pins, now)).rejects.toThrow(/signature|does not match/);
      });

      it("rejects extra private keys injected into public records", async () => {
        const { pool, ids } = makeFakePool();
        const svc = familyReceiptService(pool as any);
        const { record: observed } = await svc.publicRecord(kind, ids[kind]);
        const leaked = { ...observed.record, username: "alice", memo: "private", peerPsiChannel: "Ψ(52,14,H)" };
        expect(isFamilyPublicRecord(leaked)).toBe(false);
        await expect(verifyFamilyReceiptEvidence({ ...observed, record: leaked })).rejects.toThrow();
      });
    });
  }

  it("keeps broadcast Wave receipts recipient-only and fails closed when chain_content is altered", async () => {
    const { pool, ids, broadcastWaveId, setTamperWaveChain } = makeFakePool();
    const svc = familyReceiptService(pool as any);

    // Broadcast sender must not be able to export a subscriber's acknowledgement receipt.
    await expect(svc.participantEvidence("user-alice-uuid-0001", "wave_receipt", broadcastWaveId))
      .rejects.toBeInstanceOf(FamilyReceiptError);
    // The acknowledging subscriber CAN export their own receipt.
    const own = await svc.participantEvidence("user-bob-uuid-0002", "wave_receipt", broadcastWaveId);
    expect(own.evidence.block.blockNumber).toBe(78);

    // Tampered blockchain_blocks content fails closed.
    setTamperWaveChain(true);
    await expect(svc.publicRecord("wave_receipt", ids.wave_receipt))
      .rejects.toThrow(/permanent-record verification failed/);
  });
});
