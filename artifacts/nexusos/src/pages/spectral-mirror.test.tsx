import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SpectralMirrorPage from "./spectral-mirror";

const statsPayload = {
  total: 1,
  bands: {
    USER: { count: 1, pct: 100 },
  },
  avgNm: 540.5,
  dominantBand: "USER",
  dominantNm: 540.5,
  uniqueChannels: 1,
  recordingSince: "2026-05-02T00:00:00.000Z",
};

const feedPayload = {
  records: [
    {
      id: 101,
      messageText: "CAST_LIVE · Public Passport Signal · Ψ(10,2,H)",
      senderHandle: null,
      chatId: null,
      nm: 540.5,
      band: "USER",
      psiChannel: "Ψ(10,2,H)",
      energy: 1,
      createdAt: "2026-12-15T11:55:00.000Z",
    },
  ],
};

const blocksPayload = {
  items: [
    {
      id: "11111111-1111-4111-8111-111111111111",
      blockNumber: 88,
      recordedAt: "2026-12-15T11:58:00.000Z",
      kind: "monetary",
      version: 1,
      hash: "a".repeat(64),
      previousHash: "b".repeat(64),
      receiptId: "deadbeef-2222-4222-8222-222222222222",
      commitment: "c".repeat(64),
      transactionCount: 1,
      integrity: "public_linkage_checked",
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      blockNumber: 87,
      recordedAt: "2026-12-15T11:40:00.000Z",
      kind: "wls_file",
      version: 1,
      hash: "d".repeat(64),
      previousHash: "e".repeat(64),
      receiptId: "cafebabe-4444-4444-8444-444444444444",
      commitment: "f".repeat(64),
      transactionCount: 1,
      integrity: "reconciliation_required",
    },
    {
      id: "55555555-5555-4555-8555-555555555555",
      blockNumber: 12,
      recordedAt: null,
      kind: "legacy",
      version: null,
      hash: null,
      previousHash: null,
      receiptId: null,
      commitment: null,
      transactionCount: null,
      integrity: "legacy_unverified",
    },
  ],
  total: 89,
  limit: 15,
  offset: 0,
  observedAt: "2026-12-15T12:00:00.000Z",
};

let client: QueryClient;

function renderPage() {
  return render(
    <QueryClientProvider client={client}>
      <SpectralMirrorPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const payload = url.includes("public-stats")
        ? statsPayload
        : url.includes("/api/explorer/blocks")
          ? blocksPayload
          : feedPayload;
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});

afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
});

describe("SpectralMirrorPage", () => {
  it("renders privacy-safe public chain activity, Explorer links, updated privacy copy, and existing mirror sections", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("public-chain-activity")).toBeTruthy();
    });

    const chainSection = screen.getByTestId("public-chain-activity");
    expect(chainSection.textContent).toContain("Block #88");
    expect(chainSection.textContent).toContain("Monetary record");
    expect(chainSection.textContent).toContain("Receipt: deadbeef…");
    expect(chainSection.textContent).not.toContain("deadbeef-2222-4222-8222-222222222222");
    expect(chainSection.textContent).toContain("Public linkage checked");

    expect(chainSection.textContent).toContain("Block #87");
    expect(chainSection.textContent).toContain("WLS file receipt");
    expect(chainSection.textContent).toContain("Receipt: cafebabe…");
    expect(chainSection.textContent).toContain("Reconciliation required");

    expect(chainSection.textContent).toContain("Block #12");
    expect(chainSection.textContent).toContain("Legacy record");
    expect(chainSection.textContent).toContain("No receipt ID");
    expect(chainSection.textContent).toContain("Legacy · unverified");

    const openExplorerLink = screen.getByTestId("link-open-explorer").closest("a");
    expect(openExplorerLink?.getAttribute("href")).toBe("/nexus-explorer");

    const block88Link = screen.getByTestId("chain-block-88").closest("a");
    expect(block88Link?.getAttribute("href")).toBe("/nexus-explorer?view=blocks&type=block&id=88");

    // Existing passport broadcast stats, transmission feed, and reconciliation remain intact.
    expect(screen.getByTestId("stat-card-0").textContent).toContain("1");
    expect(screen.getByTestId("tx-event-101").textContent).toContain("Public Passport Signal");
    expect(document.getElementById("transaction-reconciliation")).toBeTruthy();

    // Updated privacy copy describes the privacy boundary and drops removed viewer-join claims.
    const about = screen.getByTestId("what-the-mirror-is").textContent ?? "";
    expect(about).toContain("Public passport broadcasts");
    expect(about).toContain("Privacy-safe public block headers");
    expect(about).toContain("Browser-local online/offline reconciliation");
    expect(document.body.textContent).not.toContain("who tuned in");
    expect(document.body.textContent).not.toContain("viewer join");
    expect(document.body.textContent).not.toContain("The mirror sees everything");
  });

  it("handles Explorer block fetch failures gracefully without breaking stats or transmissions", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/explorer/blocks")) {
          return new Response("unavailable", { status: 503 });
        }
        const payload = url.includes("public-stats") ? statsPayload : feedPayload;
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("public-chain-activity").textContent).toContain(
        "Public chain activity is temporarily unavailable.",
      );
    });
    expect(screen.getByTestId("stat-card-0").textContent).toContain("1");
    expect(screen.getByTestId("tx-event-101")).toBeTruthy();
  });
});
