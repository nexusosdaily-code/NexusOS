// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TransactionReconciliation } from "@shared/TransactionReconciliation";
import { preparedReconciliationExample } from "@shared/transaction-reconciliation-example";
import { portableCanonical } from "@shared/wls-portable-proof";
import { buildBlockHashInput } from "@shared/wls-build-link";
import { createHash, randomUUID } from "node:crypto";

const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const dg = (v: unknown) => sha(portableCanonical(v));
const mblock = (receiptId: string, commitment: string) => {
  const u = { version: 1, blockNumber: 21, receiptId, commitment, previousHash: "c".repeat(64) };
  return { ...u, hash: dg(u) };
};
/** Saved participant file and the matching public Explorer record, per receipt type. */
function fixture(kind: "external_funding" | "verified_lightning" | "wls_build" | "wls_file") {
  const receiptId = randomUUID();
  if (kind === "external_funding") {
    const nonce = "a".repeat(64);
    const record = { version: 1, profile: "prospective_bitcoin_entitlement", receiptId, operation: "funding_verified",
      address: "NXT-PAYER-0001", asset: "BTC", network: "bitcoin-mainnet", amountSats: "25000", feeSats: "0", priorReceiptId: null };
    const observed = { version: 1, kind, record, nonce, block: mblock(receiptId, dg({ nonce, receipt: record })) };
    const saved = { version: 1, kind: "receipt", keyId: "k", issuedAt: "t", signature: "s",
      claim: { receiptKind: kind, receiptId, recordDigest: "0".repeat(64) }, payload: { record } };
    return { receiptId, saved, observed, name: "wls-receipt.wlsproof" };
  }
  if (kind === "verified_lightning") {
    const record = { version: 1, profile: "verified_lightning_public_v1", receiptId, operation: "lightning_payment",
      address: "NXT-PAYER-0001", asset: "BTC", network: "bitcoin-mainnet", amountSats: "1200", feeSats: "3",
      settlement: "provider_settled", fundingReservationReceiptId: null, privateCommitment: "e".repeat(64) };
    const observed = { version: 1, kind, record, nonce: null, block: mblock(receiptId, record.privateCommitment) };
    const saved = { schema: "wls-receipt-block-link/1", receiptKind: kind, opening: null, block: observed.block };
    return { receiptId, saved, observed, name: "wls-receipt-block-link.wlslink" };
  }
  if (kind === "wls_build") {
    const u = { version: 2 as const, number: 4, receiptId, previousHash: "1".repeat(64), commitment: "2".repeat(64), proofCommitment: "3".repeat(64) };
    const block = { ...u, hash: sha(buildBlockHashInput(u)) };
    return { receiptId, saved: { schema: "wls-build-block-link/1", opening: "4".repeat(64), block },
      observed: { version: 1, kind, record: { receiptId }, block }, name: "wls-build-block-link.wlslink" };
  }
  const u = { version: 1, number: 9, receiptId, previousHash: "6".repeat(64), commitment: "7".repeat(64) };
  const block = { ...u, hash: dg({ domain: "NEXUS_WLS_FILE_V1:", ...u }) };
  return { receiptId, name: "wls-file.wlsproof", observed: { version: 1, kind, record: { receiptId }, block },
    saved: { version: 1, kind: "file", keyId: "k", issuedAt: "t", signature: "s",
      claim: { domain: "NEXUS_WLS_FILE_V1:", targetHash: block.hash, checkpointHash: block.hash, checkpointNumber: 9 }, payload: { chain: [block] } } };
}

function findEvidence(v: any): any {
  if (!v || typeof v !== "object") return null;
  if (v.kind === "internal_finance" && v.record) return v;
  for (const x of Object.values(v)) { const f = findEvidence(x); if (f) return f; }
  return null;
}
const setOnline = (on: boolean) => {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => on });
  window.dispatchEvent(new Event(on ? "online" : "offline"));
};
afterEach(() => { cleanup(); setOnline(true); vi.unstubAllGlobals(); });

describe("Explorer observation in reconciliation", () => {
  it("waits while offline, records the Explorer record when Wi-Fi returns, and compares it", async () => {
    const evidence = findEvidence(JSON.parse(await preparedReconciliationExample()));
    expect(evidence).toBeTruthy();
    const text = JSON.stringify(evidence, null, 2), id = evidence.record.receiptId;
    setOnline(false);
    const observe = vi.fn(async (receiptId: string) => { expect(receiptId).toBe(id); return text; });
    render(<TransactionReconciliation surface="spectral-mirror" observe={observe} />);
    fireEvent.change(screen.getByTestId("original-receipt"), { target: { files: [new File([text], `${id}.wlsfinance`)] } });
    expect(await screen.findByText(/recorded automatically when the connection returns/)).toBeTruthy();
    expect(observe).not.toHaveBeenCalled();
    setOnline(true);
    expect(await screen.findByText("Explorer observation recorded")).toBeTruthy();
    expect(observe).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("prepare-receipts"));
    await waitFor(() => expect(screen.getByTestId("comparison-status").textContent).toContain("Matched supported checks"));
  });

  for (const kind of ["external_funding", "verified_lightning", "wls_build", "wls_file"] as const) {
    it(`${kind}: waits offline, records its Explorer entry online, then matches or shows the differing field`, async () => {
      const f = fixture(kind);
      setOnline(false);
      let served: any = f.observed;
      const observe = vi.fn(async (receiptId: string, _signal: AbortSignal, observedKind: string) => {
        expect(receiptId).toBe(f.receiptId); expect(observedKind).toBe(kind);
        return JSON.stringify(served);
      });
      render(<TransactionReconciliation surface="spectral-mirror" observe={observe} />);
      fireEvent.change(screen.getByTestId("original-receipt"), { target: { files: [new File([JSON.stringify(f.saved)], f.name)] } });
      expect(await screen.findByText(/recorded automatically when the connection returns/)).toBeTruthy();
      expect(observe).not.toHaveBeenCalled();
      setOnline(true);
      expect(await screen.findByText("Explorer observation recorded")).toBeTruthy();
      expect(observe).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("download-observation")).toBeTruthy();
      fireEvent.click(screen.getByTestId("prepare-receipts"));
      await waitFor(() => expect(screen.getByTestId("comparison-status").textContent).toContain("Matched supported checks"));
      // Explorer later serves a different block for the same receipt: the exact field is shown.
      served = structuredClone(f.observed);
      let field = "block.previousHash";
      if (kind === "external_funding") { served.record.amountSats = "30000"; field = "record.amountSats";
        served.block = mblock(f.receiptId, dg({ nonce: served.nonce, receipt: served.record })); }
      else if (kind === "verified_lightning") { served.block.previousHash = "9".repeat(64);
        const { hash: _h, ...u } = served.block; served.block.hash = dg(u); }
      else if (kind === "wls_build") { served.block.previousHash = "9".repeat(64);
        const { hash: _h, ...u } = served.block; served.block.hash = sha(buildBlockHashInput(u)); }
      else { served.block.previousHash = "9".repeat(64);
        const { hash: _h, ...u } = served.block; served.block.hash = dg({ domain: "NEXUS_WLS_FILE_V1:", ...u }); }
      fireEvent.click(screen.getByTestId("refresh-observation"));
      await waitFor(() => expect(observe).toHaveBeenCalledTimes(2));
      await new Promise(r => setTimeout(r, 20));
      fireEvent.click(screen.getByTestId("prepare-receipts"));
      await waitFor(() => expect(screen.getByText(field)).toBeTruthy());
    });
  }

  it("compares a receipt proof with a saved observation on the verifier surface without network", async () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    const f = fixture("external_funding");
    render(<TransactionReconciliation surface="wls-verifier" />);
    fireEvent.change(screen.getByTestId("original-receipt"), { target: { files: [new File([JSON.stringify(f.saved)], f.name)] } });
    fireEvent.change(screen.getByTestId("observed-receipt"), { target: { files: [new File([JSON.stringify(f.observed)], "o.wlsreceipt")] } });
    await new Promise(r => setTimeout(r, 20));
    fireEvent.click(screen.getByTestId("prepare-receipts"));
    await waitFor(() => expect(screen.getByTestId("comparison-status").textContent).toContain("Matched supported checks"));
    expect(screen.queryByTestId("explorer-observation")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("makes no network request on the verifier surface", async () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    render(<TransactionReconciliation surface="wls-verifier" />);
    fireEvent.change(screen.getByTestId("original-receipt"), { target: { files: [new File(['{"record":{"receiptId":"8d029ee1-794e-4906-800e-0d77ab823836"}}'], "a.wlsfinance")] } });
    await new Promise(r => setTimeout(r, 50));
    expect(screen.queryByTestId("explorer-observation")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
