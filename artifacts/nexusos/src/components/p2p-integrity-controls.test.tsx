import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { P2PTransfer } from "@shared/p2p-files";
import { IncrementalFileMerkle } from "@shared/p2p-integrity";
vi.mock("@/hooks/use-p2p-files", () => ({ useP2PFiles: vi.fn() }));
import { OfferCard, TransferRow } from "./p2p-file-exchange";
import { WLS_PQ_ENVELOPE_SCHEMA, WLS_PQ_KEM_SCHEME } from "@shared/wls-pq-envelope";

const empty = new IncrementalFileMerkle(0).finish();
const transfer: P2PTransfer = { id: "fixture", file: { name: "synthetic.bin", size: 0, type: "" },
  from: "fixture", peer: "fixture", broadcast: false, direction: "receiving",
  status: "complete", progress: 100, downloadUrl: "blob:fixture", integrity: "SHA-256 + Merkle", merkle: empty };
it("exposes a labelled selective verification control on a verified Merkle download without displaying its root", () => {
  const markup = renderToStaticMarkup(createElement(TransferRow, { transfer, onCancel() {},
    onVerifyChunk: async () => true }));
  expect(markup).toContain("Verify chunk");
  expect(markup).toContain("Chunk index for synthetic.bin");
  expect(markup).toContain("Integrity verified: SHA-256 + Merkle");
  expect(markup).toContain("Download received file");
  expect(markup).not.toContain(empty.root);
});
it("does not present unavailable proofs or label pending transfers as verified", () => {
  const legacy = { ...transfer, integrity: "SHA-256" as const, merkle: undefined };
  expect(renderToStaticMarkup(createElement(TransferRow, { transfer: legacy, onCancel() {} }))).not.toContain("Verify chunk");
  const pending = { ...transfer, status: "transferring" as const };
  const markup = renderToStaticMarkup(createElement(TransferRow, { transfer: pending, onCancel() {}, onVerifyChunk: async () => true }));
  expect(markup).not.toContain("Integrity verified:");
  expect(markup).not.toContain("Verify chunk");
});
it("connects the rendered action to selected local verification and displays real callback failure", async () => {
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const verify = vi.fn(async () => { throw new Error("Selected chunk is unavailable"); });
  try {
    await act(async () => root.render(createElement(TransferRow, { transfer, onCancel() {}, onVerifyChunk: verify })));
    const button = [...host.querySelectorAll("button")].find(button => button.textContent === "Verify chunk")!;
    expect(button).toBeTruthy();
    await act(async () => button.click());
    expect(verify).toHaveBeenCalledExactlyOnceWith("fixture", 0);
    expect(host.textContent).toContain("Selected chunk is unavailable");
    expect(button.disabled).toBe(false);
    expect(host.textContent).not.toContain("Chunk 0: verified");
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("displays concise post-quantum session verification status on transfers and offers without exposing raw keys", () => {
  const pqTransfer: P2PTransfer = {
    ...transfer,
    pq: {
      scheme: WLS_PQ_ENVELOPE_SCHEMA,
      kemScheme: WLS_PQ_KEM_SCHEME,
      status: "verified",
      peerAddress: "wls1" + "a".repeat(40),
      peerKemKeyId: "b".repeat(64),
      sessionId: "c".repeat(32),
      epoch: 2,
      ackedReceipts: 2,
      lastReceiptId: "d".repeat(64),
    },
  };
  const verifiedMarkup = renderToStaticMarkup(createElement(TransferRow, { transfer: pqTransfer, onCancel() {} }));
  expect(verifiedMarkup).toContain("PQ E2E verified · ML-KEM-768");
  expect(verifiedMarkup).toContain("epoch 2 · 2 signed −k receipts");
  expect(verifiedMarkup).not.toContain("b".repeat(64));
  expect(verifiedMarkup).not.toContain("d".repeat(64));

  const failedMarkup = renderToStaticMarkup(createElement(TransferRow, {
    transfer: { ...pqTransfer, status: "failed", pq: { ...pqTransfer.pq!, status: "failed" } },
    onCancel() {},
  }));
  expect(failedMarkup).toContain("Encryption check failed · PQ E2E verification failed");

  const interruptedMarkup = renderToStaticMarkup(createElement(TransferRow, {
    transfer: { ...pqTransfer, status: "failed", error: "Couldn't connect the two devices directly", pq: { ...pqTransfer.pq!, status: "interrupted" } },
    onCancel() {},
  }));
  expect(interruptedMarkup).toContain("Encrypted session ended before the transfer finished");
  expect(interruptedMarkup).not.toContain("verification failed ");
  expect(interruptedMarkup).not.toContain("Encryption check failed");

  const offerMarkup = renderToStaticMarkup(createElement(OfferCard, {
    offer: { id: "o1", file: { name: "doc.pdf", size: 128, type: "application/pdf" }, from: "wnsp://Ψ(12,3,H)/alice", broadcast: false, pqProtected: true },
    onAccept() {},
    onDecline() {},
    busy: false,
  }));
  expect(offerMarkup).toContain("PQ E2E · ML-KEM-768");
});

it("renders delivered encrypted P2P notes with verified -k receipt status and exposes a compact composer on active outgoing and incoming PQ transfers", async () => {
  const noteTransfer: P2PTransfer = {
    ...transfer,
    direction: "sending",
    status: "transferring",
    progress: 40,
    pqProtected: true,
    pq: {
      scheme: WLS_PQ_ENVELOPE_SCHEMA,
      kemScheme: WLS_PQ_KEM_SCHEME,
      status: "verified",
      epoch: 1,
      ackedReceipts: 1,
    },
    notes: [
      {
        id: "note-1",
        direction: "sent",
        text: "See page 2 for the receipt",
        status: "verified",
        epoch: 1,
        receiptId: "f".repeat(64),
      },
    ],
  };

  const activeMarkup = renderToStaticMarkup(createElement(TransferRow, {
    transfer: noteTransfer,
    onCancel() {},
    onSendNote: async () => {},
  }));
  expect(activeMarkup).toContain("See page 2 for the receipt");
  expect(activeMarkup).toContain("Verified −k receipt · epoch 1");
  expect(activeMarkup).toContain("Send note");
  expect(activeMarkup).not.toContain("f".repeat(64));

  // Active incoming PQ transfer also exposes the same compact encrypted note composer
  const incomingPqTransfer: P2PTransfer = {
    ...noteTransfer,
    direction: "receiving",
    notes: [
      {
        id: "note-in-1",
        direction: "received",
        text: "Sender note received",
        status: "verified",
        epoch: 1,
        receiptId: "e".repeat(64),
      },
    ],
  };
  const activeIncomingMarkup = renderToStaticMarkup(createElement(TransferRow, {
    transfer: incomingPqTransfer,
    onCancel() {},
    onSendNote: async () => {},
  }));
  expect(activeIncomingMarkup).toContain("Sender note received");
  expect(activeIncomingMarkup).toContain("Send note");
  expect(activeIncomingMarkup).toContain('aria-label="Encrypted note for synthetic.bin"');

  // Completed or finalizing transfers (outgoing or incoming) must not show the live note composer
  const completedMarkup = renderToStaticMarkup(createElement(TransferRow, {
    transfer: { ...noteTransfer, status: "complete" },
    onCancel() {},
    onSendNote: async () => {},
  }));
  expect(completedMarkup).not.toContain("Send note");
  expect(completedMarkup).toContain("See page 2 for the receipt");

  const completedIncomingMarkup = renderToStaticMarkup(createElement(TransferRow, {
    transfer: { ...incomingPqTransfer, status: "complete" },
    onCancel() {},
    onSendNote: async () => {},
  }));
  expect(completedIncomingMarkup).not.toContain("Send note");

  const finalizingMarkup = renderToStaticMarkup(createElement(TransferRow, {
    transfer: { ...noteTransfer, notesFinalizing: true },
    onCancel() {},
    onSendNote: async () => {},
  }));
  expect(finalizingMarkup).not.toContain("Send note");
  expect(finalizingMarkup).toContain("Transfer is finalizing — new encrypted notes are closed.");

  const finalizingIncomingMarkup = renderToStaticMarkup(createElement(TransferRow, {
    transfer: { ...incomingPqTransfer, notesFinalizing: true },
    onCancel() {},
    onSendNote: async () => {},
  }));
  expect(finalizingIncomingMarkup).not.toContain("Send note");
  expect(finalizingIncomingMarkup).toContain("Transfer is finalizing — new encrypted notes are closed.");

  // Interactive composer submission on both outgoing and incoming active PQ transfers
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const sendNote = vi.fn(async () => {});
  try {
    await act(async () => root.render(createElement(TransferRow, {
      transfer: noteTransfer,
      onCancel() {},
      onSendNote: sendNote,
    })));
    const input = host.querySelector('input[aria-label="Encrypted note for synthetic.bin"]') as HTMLInputElement;
    const button = [...host.querySelectorAll("button")].find(b => b.textContent?.includes("Send note"))!;
    expect(input).toBeTruthy();
    expect(button).toBeTruthy();

    // Use native value setter so React picks up the change event
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input, "  Kia ora encrypted  ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { button.click(); });
    expect(sendNote).toHaveBeenCalledExactlyOnceWith("fixture", "Kia ora encrypted");
    expect(input.value).toBe("");

    // Switch to active incoming PQ transfer and submit a receiver reply
    sendNote.mockClear();
    await act(async () => root.render(createElement(TransferRow, {
      transfer: incomingPqTransfer,
      onCancel() {},
      onSendNote: sendNote,
    })));
    const replyInput = host.querySelector('input[aria-label="Encrypted note for synthetic.bin"]') as HTMLInputElement;
    const replyButton = [...host.querySelectorAll("button")].find(b => b.textContent?.includes("Send note"))!;
    await act(async () => {
      setter.call(replyInput, "  Thanks, got chunk 1  ");
      replyInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { replyButton.click(); });
    expect(sendNote).toHaveBeenCalledExactlyOnceWith("fixture", "Thanks, got chunk 1");
    expect(replyInput.value).toBe("");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("renders standalone encrypted note offers and rows without file download or redundant note composer", () => {
  const noteOfferMarkup = renderToStaticMarkup(createElement(OfferCard, {
    offer: {
      id: "o-note",
      file: { name: "Encrypted P2P note", size: 0, type: "application/x-wnsp-p2p-note" },
      from: "wnsp://Ψ(12,3,H)/alice",
      broadcast: false,
      pqProtected: true,
      kind: "note",
    },
    onAccept() {},
    onDecline() {},
    busy: false,
  }));
  expect(noteOfferMarkup).toContain("Standalone encrypted note · no file attached");
  expect(noteOfferMarkup).toContain("PQ E2E · ML-KEM-768");

  const activeNoteTransfer: P2PTransfer = {
    id: "tx-note",
    file: { name: "Encrypted P2P note", size: 0, type: "application/x-wnsp-p2p-note" },
    from: "wnsp://Ψ(12,3,H)/alice",
    peer: "wnsp://Ψ(12,3,H)/bob",
    broadcast: false,
    direction: "sending",
    kind: "note",
    status: "connecting",
    progress: 0,
    pqProtected: true,
    notes: [{ id: "n1", direction: "sent", text: "Standalone hello", status: "sending" }],
  };
  const rowMarkup = renderToStaticMarkup(createElement(TransferRow, {
    transfer: activeNoteTransfer,
    onCancel() {},
    onSendNote: async () => {},
  }));
  expect(rowMarkup).toContain("Encrypted note");
  expect(rowMarkup).toContain("Establishing encrypted note channel");
  expect(rowMarkup).not.toContain("Send note");
  expect(rowMarkup).not.toContain("Download received file");
  expect(rowMarkup).not.toContain("p2p-reply-note-");
});

it("shows a Reply action only on completed received standalone encrypted notes and invokes onReply with the sender wave address", async () => {
  const receivedNote: P2PTransfer = {
    id: "rx-note-done",
    file: { name: "Encrypted P2P note", size: 0, type: "application/x-wnsp-p2p-note" },
    from: "wnsp://Ψ(12,3,H)/alice",
    peer: "wnsp://Ψ(12,3,H)/alice",
    broadcast: false,
    direction: "receiving",
    kind: "note",
    status: "complete",
    progress: 100,
    pqProtected: true,
    notes: [{ id: "n-rx-1", direction: "received", text: "Ping", status: "verified", epoch: 1 }],
  };

  const completedRxMarkup = renderToStaticMarkup(createElement(TransferRow, {
    transfer: receivedNote,
    onCancel() {},
    onReply() {},
  }));
  expect(completedRxMarkup).toContain("Reply");
  expect(completedRxMarkup).toContain("Reply to wnsp://Ψ(12,3,H)/alice");

  // Sent standalone notes, incomplete received notes, and received file transfers must not show Reply
  const sentNoteMarkup = renderToStaticMarkup(createElement(TransferRow, {
    transfer: { ...receivedNote, id: "tx-note-done", direction: "sending" },
    onCancel() {},
    onReply() {},
  }));
  expect(sentNoteMarkup).not.toContain("p2p-reply-note-");

  const failedRxMarkup = renderToStaticMarkup(createElement(TransferRow, {
    transfer: { ...receivedNote, id: "rx-note-failed", status: "failed" },
    onCancel() {},
    onReply() {},
  }));
  expect(failedRxMarkup).not.toContain("p2p-reply-note-");

  const fileTransferMarkup = renderToStaticMarkup(createElement(TransferRow, {
    transfer,
    onCancel() {},
    onReply() {},
  }));
  expect(fileTransferMarkup).not.toContain("p2p-reply-note-");

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const onReply = vi.fn();
  try {
    await act(async () => root.render(createElement(TransferRow, {
      transfer: receivedNote,
      onCancel() {},
      onReply,
    })));
    const replyButton = host.querySelector('[data-testid="p2p-reply-note-rx-note-done"]') as HTMLButtonElement;
    expect(replyButton).toBeTruthy();
    await act(async () => { replyButton.click(); });
    expect(onReply).toHaveBeenCalledExactlyOnceWith("wnsp://Ψ(12,3,H)/alice");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("shows the amber older-version sealed-channels fallback only when content channels were not used", () => {
  const pq: NonNullable<P2PTransfer["pq"]> = {
    scheme: WLS_PQ_ENVELOPE_SCHEMA,
    kemScheme: WLS_PQ_KEM_SCHEME,
    status: "verified",
    peerAddress: "wls1" + "a".repeat(40),
    peerKemKeyId: "b".repeat(64),
    sessionId: "c".repeat(32),
    epoch: 1,
    ackedReceipts: 1,
    lastReceiptId: "d".repeat(64),
  };
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(createElement(TransferRow, {
    transfer: { ...transfer, id: "older-peer", pq: { ...pq, contentChannels: "not-used" } }, onCancel() {},
  }));
  const line = host.querySelector('[data-testid="p2p-content-channels-older-peer"]');
  expect(line).not.toBeNull();
  expect(line!.textContent).toBe("Separate sealed channels not used: the other device has an older version");
  expect(line!.classList.contains("text-amber-300")).toBe(true);
  expect(line!.classList.contains("text-emerald-300")).toBe(false);
  expect(host.textContent).not.toContain("Separate sealed channels:");

  const absent = document.createElement("div");
  absent.innerHTML = renderToStaticMarkup(createElement(TransferRow, {
    transfer: { ...transfer, id: "no-channels", pq }, onCancel() {},
  }));
  expect(absent.querySelector('[data-testid^="p2p-content-channels-"]')).toBeNull();
  expect(absent.textContent).not.toContain("Separate sealed channels");
});

it("shows negotiated GF(2^41) RS FEC active status, recovered symbol counts, and legacy fallback cleanly", () => {
  const activeHost = document.createElement("div");
  activeHost.innerHTML = renderToStaticMarkup(createElement(TransferRow, {
    transfer: {
      ...transfer,
      id: "fec-active",
      status: "transferring",
      progress: 50,
      fec: {
        negotiated: true,
        mode: "active",
        paritySymbols: 10,
        blocksProcessed: 8,
        blocksRecovered: 2,
        correctedSymbolErrors: 3,
        correctedErasures: 5,
        hammingCorrectedBits: 1,
      },
    },
    onCancel() {},
  }));
  const activeLine = activeHost.querySelector('[data-testid="p2p-adaptive-fec-fec-active"]');
  expect(activeLine).not.toBeNull();
  expect(activeLine!.textContent).toContain("GF(2⁴¹) RS FEC active · parity 10");
  expect(activeLine!.textContent).toContain("recovered 3 errors, 5 erasures, 1 Hamming bit");

  const fallbackHost = document.createElement("div");
  fallbackHost.innerHTML = renderToStaticMarkup(createElement(TransferRow, {
    transfer: {
      ...transfer,
      id: "fec-legacy",
      status: "transferring",
      progress: 50,
      fec: {
        negotiated: false,
        mode: "fallback",
        paritySymbols: 0,
        blocksProcessed: 0,
        blocksRecovered: 0,
        correctedSymbolErrors: 0,
        correctedErasures: 0,
        hammingCorrectedBits: 0,
      },
    },
    onCancel() {},
  }));
  const fallbackLine = fallbackHost.querySelector('[data-testid="p2p-adaptive-fec-fec-legacy"]');
  expect(fallbackLine).not.toBeNull();
  expect(fallbackLine!.textContent).toContain("Legacy 16 KiB wire mode");
});
