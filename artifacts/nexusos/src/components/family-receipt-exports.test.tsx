import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { FamilyReceiptExports } from "./family-receipt-exports";
import { TransactionReconciliation } from "@shared/TransactionReconciliation";
import { portableCanonical } from "@shared/wls-portable-proof";
import {
  buildFamilyReceiptBlock,
  familyPrivateCommitment,
  familyReceiptBlockLink,
  lightningReceiptId,
  type FamilyPublicRecord,
} from "@shared/wls-family-receipt";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("FamilyReceiptExports", () => {
  it("renders nothing when signed out and exports .wlsproof + .wlslink with owner header when signed in", async () => {
    const id = lightningReceiptId(12);
    const { rerender } = render(<FamilyReceiptExports family="lightning_tx" receiptId={id} ownerId={null} />);
    expect(screen.queryByTestId(`button-family-wlsproof-lightning_tx-${id}`)).toBeNull();

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ proof: '{"ok":true}', link: '{"ok":true}' }),
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    rerender(<FamilyReceiptExports family="lightning_tx" receiptId={id} ownerId="user-alice-1" />);
    fireEvent.click(screen.getByTestId(`button-family-wlsproof-lightning_tx-${id}`));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/chain-receipts/lightning_tx/${encodeURIComponent(id)}/portable-proof`);
    expect(fetchMock.mock.calls[0][1].headers["X-Monetary-Owner"]).toBe("user-alice-1");

    fireEvent.click(screen.getByTestId(`button-family-block-link-lightning_tx-${id}`));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1][0]).toBe(`/api/chain-receipts/lightning_tx/${encodeURIComponent(id)}/block-link`);
  });
});

describe("TransactionReconciliation with remaining transaction families", () => {
  it("auto-observes and matches a saved WNUSD block-link against its Explorer observation", async () => {
    const receiptId = "11111111-2222-4333-8444-555555555555";
    const privateCommitment = await familyPrivateCommitment("wnusd_tx", receiptId, { positionId: null });
    const record: FamilyPublicRecord = {
      version: 1,
      profile: "wnusd_tx_public_v1",
      receiptId,
      family: "wnusd_tx",
      walletAddress: "NXT-ALICE-0001",
      txType: "mint",
      satsDelta: "-100000",
      wnusdDelta: "50.00000000",
      nxtFee: "0.10000000",
      colRatioPct: "150.00",
      btcUsdAtTime: "75000.00",
      recordedAt: "2026-12-10T10:00:00.000Z",
      privateCommitment,
    };
    const block = await buildFamilyReceiptBlock(record, { anchorType: "table_record", blockNumber: null });
    const observed = { version: 1 as const, kind: "wnusd_tx" as const, record, block };
    const savedLink = portableCanonical(familyReceiptBlockLink(observed));
    const observe = vi.fn(async () => JSON.stringify(observed));

    render(<TransactionReconciliation surface="explorer" observe={observe} />);
    const input = screen.getByTestId("original-receipt");
    const file = new File([savedLink], "wls-wnusd-tx-block-link.wlslink", { type: "application/json" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(observe).toHaveBeenCalledWith(receiptId, expect.any(AbortSignal), "wnusd_tx"));
    await waitFor(() => expect(screen.getByTestId("download-observation")).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("prepare-receipts"));
    await waitFor(() => expect(screen.getByTestId("comparison-status")).toHaveTextContent("Matched supported checks"));
  });
});
