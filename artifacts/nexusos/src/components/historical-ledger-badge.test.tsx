import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  HistoricalLedgerBadge,
  WorkflowProofShortcut,
  WorkflowReceiptLink,
  isPreWorkflowLedgerRow,
  workflowExplorerHref,
  workflowProofRoute,
} from "./historical-ledger-badge";

const LEGACY_NXT_TYPES = [
  "treasury_deposit",
  "staking_reward",
  "transfer",
  "message_earning",
  "protocol_burn",
  "airdrop_claim",
  "stream_fee",
  "owner_reassignment",
] as const;

const LEGACY_SATS_TYPES = [
  "swap_to_sats",
  "withdrawal",
  "swap_to_nxt",
  "deposit",
  "send_p2p",
  "receive_p2p",
  "unstake",
] as const;

const INTERNAL_WORKFLOW_TYPES = [
  "internal_transfer_v1",
  "internal_swap_v1",
  "internal_claim_v1",
  "internal_mint_v1",
  "internal_redeem_v1",
  "internal_fee_v1",
  "internal_purchase_v1",
] as const;

const VERIFIED_WORKFLOW_TYPES = [
  "verified_stake",
  "verified_extend",
  "verified_unstake",
  "verified_claim",
  "staking_reward_reserve",
  "staking_reward_release",
] as const;

describe("isPreWorkflowLedgerRow", () => {
  it.each([...LEGACY_NXT_TYPES, ...LEGACY_SATS_TYPES])(
    "classifies legacy pre-workflow type %s as historical",
    (type) => {
      expect(isPreWorkflowLedgerRow({ type })).toBe(true);
    },
  );

  it.each([...INTERNAL_WORKFLOW_TYPES, ...VERIFIED_WORKFLOW_TYPES])(
    "does not classify workflow type %s as historical",
    (type) => {
      expect(isPreWorkflowLedgerRow({ type })).toBe(false);
    },
  );

  it("distinguishes verified Lightning withdrawals from legacy withdrawals", () => {
    expect(
      isPreWorkflowLedgerRow({
        type: "withdrawal",
        memo: "Verified Lightning: reserved; provider settlement not yet established",
      }),
    ).toBe(false);
    expect(
      isPreWorkflowLedgerRow({
        type: "withdrawal",
        memo: "Legacy sweep to external wallet",
      }),
    ).toBe(true);
    expect(isPreWorkflowLedgerRow({ type: "withdrawal", memo: null })).toBe(true);
  });

  it("treats missing or blank types as pre-workflow historical records", () => {
    expect(isPreWorkflowLedgerRow({})).toBe(true);
    expect(isPreWorkflowLedgerRow({ type: "" })).toBe(true);
    expect(isPreWorkflowLedgerRow({ type: null })).toBe(true);
  });
});

describe("HistoricalLedgerBadge and WorkflowReceiptLink", () => {
  it("renders a clear pre-workflow historical label with explanatory title", () => {
    render(createElement(HistoricalLedgerBadge));
    const badge = screen.getByTestId("badge-historical-pre-workflow");
    expect(badge).toHaveTextContent("Historical record (pre-workflow)");
    expect(badge.getAttribute("title")).toMatch(/pre-workflow/i);
    expect(badge.getAttribute("title")).toMatch(/\.wlsproof/);
  });

  it("renders a general Explorer & .wlsproof link when no block or receipt metadata is present", () => {
    render(createElement(WorkflowReceiptLink));
    const link = screen.getByTestId("link-workflow-explorer");
    expect(link).toHaveTextContent("Explorer block & .wlsproof");
    expect(link.getAttribute("href")).toBe("/nexus-explorer");
  });

  it("links directly to the matching Explorer block when blockNumber is provided", () => {
    render(
      createElement(WorkflowReceiptLink, {
        receiptId: "11111111-1111-4111-8111-111111111111",
        blockNumber: 42,
      }),
    );
    const link = screen.getByTestId("link-workflow-explorer");
    expect(link).toHaveTextContent("Block #42 & .wlsproof");
    expect(link.getAttribute("href")).toBe("/nexus-explorer?view=blocks&type=block&id=42");
    expect(link.getAttribute("title")).toContain("block #42");
    expect(link.getAttribute("title")).toContain("11111111-1111-4111-8111-111111111111");
  });

  it("links directly to the matching Explorer receipt when only receiptId is provided", () => {
    render(
      createElement(WorkflowReceiptLink, {
        receiptId: "22222222-2222-4222-8222-222222222222",
        blockNumber: null,
      }),
    );
    const link = screen.getByTestId("link-workflow-explorer");
    expect(link).toHaveTextContent("Explorer receipt & .wlsproof");
    expect(link.getAttribute("href")).toBe(
      "/nexus-explorer?view=receipts&type=receipt&id=22222222-2222-4222-8222-222222222222",
    );
  });

  it("rejects invalid block numbers in workflowExplorerHref and falls back cleanly", () => {
    expect(workflowExplorerHref({ blockNumber: -1, receiptId: null })).toBe("/nexus-explorer");
    expect(workflowExplorerHref({ blockNumber: 0, receiptId: null })).toBe(
      "/nexus-explorer?view=blocks&type=block&id=0",
    );
    expect(workflowExplorerHref({ blockNumber: 1.5, receiptId: "abc" })).toBe(
      "/nexus-explorer?view=receipts&type=receipt&id=abc",
    );
  });
});

describe("WorkflowProofShortcut", () => {
  const RECEIPT = "33333333-3333-4333-8333-333333333333";
  const OWNER = "owner-1";
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("routes internal workflow rows to the internal-finance export", () => {
    expect(workflowProofRoute({ type: "internal_transfer_v1", receiptId: RECEIPT })).toEqual({ kind: "internal" });
  });

  it.each(["verified_stake", "verified_extend", "verified_claim", "verified_unstake", "staking_reward_reserve", "staking_reward_release"])(
    "routes verified staking workflow row %s to the internal-finance export",
    async (type) => {
      expect(workflowProofRoute({ type, receiptId: RECEIPT })).toEqual({ kind: "internal" });
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: "No matching financial receipt" }), { status: 404 }));
      vi.stubGlobal("fetch", fetchMock);
      render(createElement(WorkflowProofShortcut, { tx: { type, receiptId: RECEIPT }, ownerId: OWNER }));
      expect(screen.queryByTestId("link-workflow-source-evidence")).toBeNull();
      fireEvent.click(screen.getByTestId(`button-finance-block-link-${RECEIPT}`));
      expect(await screen.findByTestId(`error-finance-export-${RECEIPT}`)).toHaveTextContent("No matching financial receipt");
      const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(path).toBe(`/api/internal-finance/receipts/${RECEIPT}/block-link`);
      expect((init.headers as Record<string, string>)["X-Monetary-Owner"]).toBe(OWNER);
    },
  );

  it("offers staking rows nothing without a receiptId", () => {
    expect(workflowProofRoute({ type: "staking_reward_release", receiptId: null })).toBeNull();
    expect(workflowProofRoute({ type: "verified_stake", receiptId: " " })).toBeNull();
  });

  it("routes verified Lightning withdrawals to the shared chain-receipt export", () => {
    expect(workflowProofRoute({ type: "withdrawal", memo: "Verified Lightning: x", receiptId: RECEIPT }))
      .toEqual({ kind: "chain", receiptKind: "verified_lightning" });
  });

  it.each([...LEGACY_NXT_TYPES, ...LEGACY_SATS_TYPES])(
    "offers no proof shortcut for legacy pre-workflow type %s, even with a receiptId",
    (type) => {
      expect(workflowProofRoute({ type, receiptId: RECEIPT })).toBeNull();
      const { container } = render(createElement(WorkflowProofShortcut, { tx: { type, receiptId: RECEIPT }, ownerId: OWNER }));
      expect(container).toBeEmptyDOMElement();
    },
  );

  it("offers nothing without a receiptId or a signed-in owner", () => {
    expect(workflowProofRoute({ type: "internal_swap_v1", receiptId: null })).toBeNull();
    expect(workflowProofRoute({ type: "internal_swap_v1", receiptId: "  " })).toBeNull();
    const a = render(createElement(WorkflowProofShortcut, { tx: { type: "internal_swap_v1", receiptId: null }, ownerId: OWNER }));
    expect(a.container).toBeEmptyDOMElement();
    const b = render(createElement(WorkflowProofShortcut, { tx: { type: "internal_swap_v1", receiptId: RECEIPT }, ownerId: undefined }));
    expect(b.container).toBeEmptyDOMElement();
  });

  it("offers internal rows the .wlsproof and block-link downloads without a My receipts link Explorer cannot resolve", () => {
    render(createElement(WorkflowProofShortcut, { tx: { type: "internal_transfer_v1", receiptId: RECEIPT }, ownerId: OWNER }));
    expect(screen.queryByTestId("link-workflow-source-evidence")).toBeNull();
    expect(screen.getByTestId(`button-finance-wlsproof-${RECEIPT}`)).toHaveTextContent(".wlsproof");
    expect(screen.getByTestId(`button-finance-block-link-${RECEIPT}`)).toBeInTheDocument();
  });

  it("downloads the .wlsproof in one click from the internal-finance export with the owner header", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ proof: "{}" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const createUrl = vi.fn(() => "blob:proof");
    (URL as any).createObjectURL = createUrl;
    (URL as any).revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(createElement(WorkflowProofShortcut, { tx: { type: "internal_transfer_v1", receiptId: RECEIPT }, ownerId: OWNER }));
    fireEvent.click(screen.getByTestId(`button-finance-wlsproof-${RECEIPT}`));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe(`/api/internal-finance/receipts/${RECEIPT}/portable-proof`);
    expect((init.headers as Record<string, string>)["X-Monetary-Owner"]).toBe(OWNER);
  });

  it("uses the verified Lightning chain-receipt export and links its My receipts source evidence", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: "Not configured" }), { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(WorkflowProofShortcut, {
      tx: { type: "withdrawal", memo: "Verified Lightning: 10 sats", receiptId: RECEIPT }, ownerId: OWNER,
    }));
    expect(screen.getByTestId("link-workflow-source-evidence").getAttribute("href"))
      .toBe(`/nexus-explorer?view=mine&id=${RECEIPT}`);
    fireEvent.click(screen.getByTestId(`button-finance-wlsproof-${RECEIPT}`));
    expect(await screen.findByTestId(`error-finance-export-${RECEIPT}`)).toHaveTextContent("Not configured");
    expect((fetchMock.mock.calls[0] as unknown as [string])[0])
      .toBe(`/api/chain-receipts/verified_lightning/${RECEIPT}/portable-proof`);
  });
});
