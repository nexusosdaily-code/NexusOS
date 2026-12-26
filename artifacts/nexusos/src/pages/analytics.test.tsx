import { act, createElement, type AnchorHTMLAttributes } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import AnalyticsPage, {
  computeBandDistribution,
  computeBlockKindBreakdown,
  validatePublicNetworkNodes,
} from "./analytics";

vi.mock("wouter", () => ({
  Link: ({ children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) =>
    createElement("a", props, children),
}));

const sampleOverview = {
  blockCount: 142,
  highestBlockNumber: 141,
  numberingGaps: 0,
  monetaryBlockCount: 19,
  publicExecutionCount: 8,
  observedAt: "2026-12-16T10:00:00.000Z",
};

const sampleBlocksPage = {
  items: [
    {
      id: "blk-141",
      blockNumber: 141,
      recordedAt: "2026-12-16T09:58:00.000Z",
      kind: "monetary" as const,
      version: 1 as const,
      hash: "a".repeat(64),
      previousHash: "b".repeat(64),
      receiptId: "00000000-0000-4000-8000-000000000141",
      commitment: "c".repeat(64),
      transactionCount: 1,
      integrity: "public_linkage_checked" as const,
    },
    {
      id: "blk-140",
      blockNumber: 140,
      recordedAt: "2026-12-16T09:50:00.000Z",
      kind: "wls_file" as const,
      version: 1 as const,
      hash: "d".repeat(64),
      previousHash: "e".repeat(64),
      receiptId: "00000000-0000-4000-8000-000000000140",
      commitment: "f".repeat(64),
      transactionCount: 1,
      integrity: "public_linkage_checked" as const,
    },
    {
      id: "blk-139",
      blockNumber: 139,
      recordedAt: "2026-12-16T09:40:00.000Z",
      kind: "legacy" as const,
      version: null,
      hash: null,
      previousHash: null,
      receiptId: null,
      commitment: null,
      transactionCount: null,
      integrity: "legacy_unverified" as const,
    },
  ],
  total: 142,
  limit: 25,
  offset: 0,
  observedAt: "2026-12-16T10:00:00.000Z",
};

const nowIso = new Date().toISOString();
const staleIso = new Date(Date.now() - 600_000).toISOString();

const sampleNodes = {
  nodes: [
    { id: "n1", emissionBand: "BLUE", status: "active", lastBeaconAt: nowIso },
    { id: "n2", emissionBand: "BLUE", status: "active", lastBeaconAt: nowIso },
    { id: "n3", emissionBand: "GREEN", status: "active", lastBeaconAt: staleIso },
    { id: "n4", emissionBand: "RED", status: "inactive", lastBeaconAt: staleIso },
  ],
  total: 4,
  active: 2,
};

function jsonResponse(data: unknown, ok = true, status = ok ? 200 : 503) {
  return Promise.resolve({
    ok,
    status,
    json: async () => data,
  });
}

function setup(fetchMock: ReturnType<typeof vi.fn>) {
  const host = document.createElement("div");
  document.body.append(host);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: 0,
      },
    },
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(host);
  const render = async () =>
    act(async () => {
      root.render(
        createElement(QueryClientProvider, { client: queryClient }, createElement(AnalyticsPage)),
      );
    });
  const cleanup = async () => {
    await act(async () => {
      root.unmount();
    });
    queryClient.clear();
    host.remove();
    vi.unstubAllGlobals();
  };
  return { host, render, cleanup };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Spectral Analytics live telemetry", () => {
  it("renders live Explorer and network node aggregates without simulated counters", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === "/api/explorer/overview") return jsonResponse(sampleOverview);
      if (url === "/api/explorer/blocks?limit=25&offset=0") return jsonResponse(sampleBlocksPage);
      if (url === "/api/network/nodes") return jsonResponse(sampleNodes);
      return jsonResponse({}, false, 404);
    });

    const ui = setup(fetchMock);
    try {
      await ui.render();

      await waitFor(() => {
        expect(ui.host.querySelector('[data-testid="card-confirmed-blocks"]')?.textContent).toContain("142");
      });

      expect(ui.host.querySelector('[data-testid="card-confirmed-blocks"]')?.textContent).toContain("Height #141");
      expect(ui.host.querySelector('[data-testid="card-public-receipts"]')?.textContent).toContain("19");
      expect(ui.host.querySelector('[data-testid="card-active-nodes"]')?.textContent).toContain("2");
      expect(ui.host.querySelector('[data-testid="card-active-nodes"]')?.textContent).toContain("of 4 registered");
      expect(ui.host.querySelector('[data-testid="card-public-executions"]')?.textContent).toContain("8");

      // Spectral band distribution reflects live nodes (2/4 = 50% Blue, 1/4 = 25% Green, 1/4 = 25% Red)
      expect(ui.host.querySelector('[data-testid="band-stats-blue"]')?.textContent).toContain("50%");
      expect(ui.host.querySelector('[data-testid="band-stats-blue"]')?.textContent).toContain("2 nodes");
      expect(ui.host.querySelector('[data-testid="band-stats-blue"]')?.textContent).toContain("2 active");
      expect(ui.host.querySelector('[data-testid="band-stats-green"]')?.textContent).toContain("25%");
      expect(ui.host.querySelector('[data-testid="band-stats-red"]')?.textContent).toContain("25%");

      // Privacy notice confirming public aggregates only
      const privacyNotice = ui.host.querySelector('[data-testid="privacy-notice"]')?.textContent ?? "";
      expect(privacyNotice).toContain("Public aggregates only");
      expect(privacyNotice).toContain("No private messages");

      // Ensure legacy synthetic strings are completely absent
      const fullText = ui.host.textContent ?? "";
      expect(fullText).not.toContain("HELLO WORLD");
      expect(fullText).not.toContain("NEXUSOS V10");
      expect(fullText).not.toContain("1,247");
    } finally {
      await ui.cleanup();
    }
  });

  it("shows explicit loading states while requests are pending without displaying placeholder counters", async () => {
    const neverResolving = new Promise(() => {});
    const fetchMock = vi.fn().mockImplementation(() => neverResolving);

    const ui = setup(fetchMock);
    try {
      await ui.render();

      expect(ui.host.querySelector('[data-testid="loading-spectrum-distribution"]')).not.toBeNull();
      expect(ui.host.querySelector('[data-testid="loading-block-breakdown"]')).not.toBeNull();
      expect(ui.host.querySelector('[data-testid="card-confirmed-blocks"]')?.textContent).toContain("Loading overview");
      expect(ui.host.textContent).not.toContain("1,247");
      expect(ui.host.textContent).not.toContain("HELLO WORLD");
    } finally {
      await ui.cleanup();
    }
  });

  it("renders recent public blocks with kind and integrity badges in the Recent Blocks tab", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === "/api/explorer/overview") return jsonResponse(sampleOverview);
      if (url === "/api/explorer/blocks?limit=25&offset=0") return jsonResponse(sampleBlocksPage);
      if (url === "/api/network/nodes") return jsonResponse(sampleNodes);
      return jsonResponse({}, false, 404);
    });

    const ui = setup(fetchMock);
    try {
      await ui.render();
      await waitFor(() => {
        expect(ui.host.querySelector('[data-testid="card-confirmed-blocks"]')?.textContent).toContain("142");
      });

      const blocksTab = ui.host.querySelector<HTMLButtonElement>('[data-testid="tab-blocks"]')!;
      await act(async () => {
        blocksTab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        blocksTab.click();
      });

      await waitFor(() => {
        expect(ui.host.querySelector('[data-testid="recent-block-141"]')).not.toBeNull();
      });

      expect(ui.host.querySelector('[data-testid="recent-block-141"]')?.textContent).toContain("Monetary Receipt");
      expect(ui.host.querySelector('[data-testid="recent-block-141"]')?.textContent).toContain("Public linkage checked");
      expect(ui.host.querySelector('[data-testid="recent-block-139"]')?.textContent).toContain("Legacy unverified");
    } finally {
      await ui.cleanup();
    }
  });

  it("shows explicit error states instead of fake numbers when endpoints fail, and supports retry", async () => {
    let shouldFail = true;
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (shouldFail) return jsonResponse({ error: "Upstream unavailable" }, false, 503);
      if (url === "/api/explorer/overview") return jsonResponse(sampleOverview);
      if (url === "/api/explorer/blocks?limit=25&offset=0") return jsonResponse(sampleBlocksPage);
      if (url === "/api/network/nodes") return jsonResponse(sampleNodes);
      return jsonResponse({}, false, 404);
    });

    const ui = setup(fetchMock);
    try {
      await ui.render();

      await waitFor(() => {
        expect(ui.host.querySelector('[data-testid="error-explorer-overview"]')).not.toBeNull();
        expect(ui.host.querySelector('[data-testid="error-network-nodes"]')).not.toBeNull();
        expect(ui.host.querySelector('[data-testid="error-block-breakdown"]')).not.toBeNull();
      });

      expect(ui.host.querySelector('[data-testid="card-confirmed-blocks"]')?.textContent).toContain("Unavailable");
      expect(ui.host.querySelector('[data-testid="card-public-receipts"]')?.textContent).toContain("Unavailable");
      expect(ui.host.querySelector('[data-testid="card-active-nodes"]')?.textContent).toContain("Unavailable");
      expect(ui.host.textContent).not.toContain("1,247");

      // Recover via retry
      shouldFail = false;
      const retryBtn = ui.host.querySelector<HTMLButtonElement>('[data-testid="button-refresh"]')!;
      await act(async () => {
        retryBtn.click();
      });

      await waitFor(() => {
        expect(ui.host.querySelector('[data-testid="card-confirmed-blocks"]')?.textContent).toContain("142");
        expect(ui.host.querySelector('[data-testid="error-explorer-overview"]')).toBeNull();
      });
    } finally {
      await ui.cleanup();
    }
  });

  it("renders explicit empty states when no blocks or network nodes exist", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === "/api/explorer/overview") {
        return jsonResponse({
          blockCount: 0,
          highestBlockNumber: null,
          numberingGaps: 0,
          monetaryBlockCount: 0,
          publicExecutionCount: 0,
          observedAt: "2026-12-16T10:00:00.000Z",
        });
      }
      if (url === "/api/explorer/blocks?limit=25&offset=0") {
        return jsonResponse({
          items: [],
          total: 0,
          limit: 25,
          offset: 0,
          observedAt: "2026-12-16T10:00:00.000Z",
        });
      }
      if (url === "/api/network/nodes") {
        return jsonResponse({ nodes: [], total: 0, active: 0 });
      }
      return jsonResponse({}, false, 404);
    });

    const ui = setup(fetchMock);
    try {
      await ui.render();

      await waitFor(() => {
        expect(ui.host.querySelector('[data-testid="empty-spectrum-distribution"]')).not.toBeNull();
        expect(ui.host.querySelector('[data-testid="empty-block-breakdown"]')).not.toBeNull();
      });

      expect(ui.host.querySelector('[data-testid="card-confirmed-blocks"]')?.textContent).toContain("No blocks yet");
      expect(ui.host.querySelector('[data-testid="card-active-nodes"]')?.textContent).toContain("of 0 registered");
    } finally {
      await ui.cleanup();
    }
  });

  it("fails closed on malformed network node payloads", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === "/api/explorer/overview") return jsonResponse(sampleOverview);
      if (url === "/api/explorer/blocks?limit=25&offset=0") return jsonResponse(sampleBlocksPage);
      if (url === "/api/network/nodes") return jsonResponse({ nodes: "bad", total: -1, active: 0 });
      return jsonResponse({}, false, 404);
    });

    const ui = setup(fetchMock);
    try {
      await ui.render();
      await waitFor(() => {
        expect(ui.host.querySelector('[data-testid="error-network-nodes"]')).not.toBeNull();
      });
      expect(ui.host.querySelector('[data-testid="card-active-nodes"]')?.textContent).toContain("Unavailable");
    } finally {
      await ui.cleanup();
    }
  });
});

describe("Spectral Analytics telemetry helpers", () => {
  it("validates public network node payloads strictly", () => {
    expect(validatePublicNetworkNodes(sampleNodes).total).toBe(4);
    expect(() => validatePublicNetworkNodes(null)).toThrow();
    expect(() => validatePublicNetworkNodes({ nodes: [], total: -1, active: 0 })).toThrow();
    expect(() =>
      validatePublicNetworkNodes({
        nodes: [{ id: "", emissionBand: "BLUE", status: "active" }],
        total: 1,
        active: 1,
      }),
    ).toThrow();
  });

  it("computes band distribution including unlisted emission bands", () => {
    const now = Date.parse("2026-12-16T10:00:00.000Z");
    const dist = computeBandDistribution(
      [
        { id: "1", emissionBand: "violet", status: "active", lastBeaconAt: "2026-12-16T09:59:00.000Z" },
        { id: "2", emissionBand: "VISIBLE", status: "active", lastBeaconAt: "2026-12-16T09:58:00.000Z" },
      ],
      now,
    );
    const violet = dist.find((b) => b.key === "VIOLET");
    const visible = dist.find((b) => b.key === "VISIBLE");
    expect(violet?.count).toBe(1);
    expect(violet?.activeCount).toBe(1);
    expect(violet?.percentage).toBe(50);
    expect(visible?.count).toBe(1);
    expect(visible?.percentage).toBe(50);
  });

  it("computes block kind breakdown from public blocks", () => {
    const breakdown = computeBlockKindBreakdown(sampleBlocksPage.items);
    expect(breakdown).toHaveLength(3);
    expect(breakdown.find((b) => b.kind === "monetary")?.count).toBe(1);
    expect(breakdown.find((b) => b.kind === "wls_file")?.count).toBe(1);
    expect(breakdown.find((b) => b.kind === "legacy")?.count).toBe(1);
  });
});
