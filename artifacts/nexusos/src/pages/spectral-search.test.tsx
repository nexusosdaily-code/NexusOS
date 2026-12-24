import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SpectralSearchPage from "./spectral-search";

const RECEIPT_UUID = "22222222-2222-4222-8222-222222222222";
const EXECUTION_UUID = "33333333-3333-4333-8333-333333333333";

const nodesPayload = {
  nodes: [
    {
      id: "node-aurora",
      name: "Aurora Relay",
      purpose: "Public spectral mesh relay",
      wavelengthNm: "512.4",
      psiChannel: "Ψ(34,11,H)",
      emissionBand: "STREAM",
      status: "active",
      capabilities: ["relay", "beacon"],
    },
    {
      id: "node-dormant",
      name: "Dormant Sensor",
      purpose: "Calibration node",
      wavelengthNm: "620.0",
      psiChannel: "Ψ(61,4,V)",
      emissionBand: "STORAGE",
      status: "offline",
      capabilities: [],
    },
  ],
  total: 2,
  active: 1,
};

let client: QueryClient;

function renderPage() {
  return render(
    <QueryClientProvider client={client}>
      <SpectralSearchPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  window.history.replaceState({}, "", "/spectral-search");
});

afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
});

describe("SpectralSearchPage", () => {
  it("searches canonical Hub tools with honest Live/Local/Spec/Archive badges, clickable links, and no stale hardcoded entries", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith("/api/network/nodes")) {
        return new Response(JSON.stringify(nodesPayload), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.startsWith("/api/explorer/search")) {
        return new Response(
          JSON.stringify({ results: [], observedAt: "2026-12-16T00:00:00.000Z" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("unexpected", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();
    const input = screen.getByTestId("input-search");

    // Multi-word query matches canonical Hub tool and should not call /api/explorer/search or /api/directory
    fireEvent.change(input, { target: { value: "Nexus Explorer" } });

    await waitFor(() => {
      expect(screen.getByTestId("result-sublane-102")).toBeTruthy();
    });

    const explorerToolLink = screen.getByTestId("result-sublane-102").closest("a");
    expect(explorerToolLink?.getAttribute("href")).toBe("/nexus-explorer");
    expect(explorerToolLink?.textContent).toContain("Live");
    expect(explorerToolLink?.textContent).toContain("L15.102");

    // Stale hardcoded entries must never appear
    expect(document.body.textContent).not.toContain("10 confirmed blocks");
    expect(document.body.textContent).not.toContain("ReasoningCore");

    // Verify Local, Spec, and Archive badges from the canonical registry
    fireEvent.change(input, { target: { value: "CE-SE Pipeline" } });
    await waitFor(() => {
      const localCard = screen.getByTestId("result-sublane-300").closest("a");
      expect(localCard?.getAttribute("href")).toBe("/ce-se-pipeline");
      expect(localCard?.textContent).toContain("Local");
    });

    fireEvent.change(input, { target: { value: "Hardware Spec" } });
    await waitFor(() => {
      const specCard = screen.getByTestId("result-sublane-312").closest("a");
      expect(specCard?.getAttribute("href")).toBe("/hardware-spec");
      expect(specCard?.textContent).toContain("Spec");
    });

    fireEvent.change(input, { target: { value: "Campaign Hub" } });
    await waitFor(() => {
      const archiveCard = screen.getByTestId("result-sublane-522").closest("a");
      expect(archiveCard?.getAttribute("href")).toBe("/campaign");
      expect(archiveCard?.textContent).toContain("Archive");
    });

    // Private/authenticated directory endpoint is never called
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/api/directory"))).toBe(false);
    // Multi-word queries do not fire Explorer 400 requests
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/api/explorer/search"))).toBe(false);
  });

  it("queries live Explorer search and renders clickable block, receipt, execution, and contract links", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("/api/network/nodes")) {
          return new Response(JSON.stringify(nodesPayload), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.startsWith("/api/explorer/search?q=88")) {
          return new Response(
            JSON.stringify({
              results: [
                { type: "block", id: "88", label: "Block #88" },
                { type: "receipt", id: RECEIPT_UUID, label: "Public receipt commitment" },
                { type: "execution", id: EXECUTION_UUID, label: "Public contract execution" },
                { type: "contract", id: "demo-contract", label: "Demo Spectral App" },
              ],
              observedAt: "2026-12-16T00:00:00.000Z",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({ results: [], observedAt: "2026-12-16T00:00:00.000Z" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    renderPage();
    fireEvent.change(screen.getByTestId("input-search"), { target: { value: "88" } });

    await waitFor(() => {
      expect(screen.getByTestId("result-explorer-block-88")).toBeTruthy();
    });

    expect(screen.getByTestId("result-explorer-block-88").closest("a")?.getAttribute("href")).toBe(
      "/nexus-explorer?view=blocks&type=block&id=88",
    );
    expect(
      screen.getByTestId(`result-explorer-receipt-${RECEIPT_UUID}`).closest("a")?.getAttribute("href"),
    ).toBe(`/nexus-explorer?view=receipts&type=receipt&id=${RECEIPT_UUID}`);
    expect(
      screen
        .getByTestId(`result-explorer-execution-${EXECUTION_UUID}`)
        .closest("a")
        ?.getAttribute("href"),
    ).toBe(`/nexus-explorer?view=executions&type=execution&id=${EXECUTION_UUID}`);
    expect(
      screen.getByTestId("result-explorer-contract-demo-contract").closest("a")?.getAttribute("href"),
    ).toBe("/nexus-explorer?view=contracts&type=contract&id=demo-contract");
  });

  it("matches live public network nodes and links them to /network", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("/api/network/nodes")) {
          return new Response(JSON.stringify(nodesPayload), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({ results: [], observedAt: "2026-12-16T00:00:00.000Z" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    renderPage();
    fireEvent.change(screen.getByTestId("input-search"), { target: { value: "Aurora" } });

    await waitFor(() => {
      expect(screen.getByTestId("result-node-node-aurora")).toBeTruthy();
    });

    const nodeLink = screen.getByTestId("result-node-node-aurora").closest("a");
    expect(nodeLink?.getAttribute("href")).toBe("/network");
    expect(nodeLink?.textContent).toContain("Aurora Relay");
    expect(nodeLink?.textContent).toContain("Live");
    expect(nodeLink?.textContent).toContain("512.4nm");

    fireEvent.change(screen.getByTestId("input-search"), { target: { value: "Dormant" } });
    await waitFor(() => {
      const offlineNode = screen.getByTestId("result-node-node-dormant").closest("a");
      expect(offlineNode?.getAttribute("href")).toBe("/network");
      expect(offlineNode?.textContent).toContain("Offline");
    });
  });

  it("renders an honest empty state when no public records match", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("/api/network/nodes")) {
          return new Response(JSON.stringify(nodesPayload), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({ results: [], observedAt: "2026-12-16T00:00:00.000Z" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    renderPage();
    fireEvent.change(screen.getByTestId("input-search"), {
      target: { value: "zzzz-no-match-99999" },
    });

    await waitFor(() => {
      expect(screen.getByTestId("search-empty")).toBeTruthy();
    });

    expect(screen.getByTestId("search-empty").textContent).toContain("No public matches found");
    expect(screen.queryByTestId("search-results")).toBeNull();
  });

  it("shows explicit error banners when Explorer or network nodes fail while keeping Hub tools searchable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("/api/network/nodes")) {
          return new Response("down", { status: 500 });
        }
        if (url.startsWith("/api/explorer/search")) {
          return new Response("unavailable", { status: 503 });
        }
        return new Response("not found", { status: 404 });
      }),
    );

    renderPage();
    fireEvent.change(screen.getByTestId("input-search"), { target: { value: "wallet" } });

    await waitFor(() => {
      expect(screen.getByTestId("explorer-error")).toBeTruthy();
      expect(screen.getByTestId("nodes-error")).toBeTruthy();
    });

    // Hub tools still render and remain clickable despite backend failures
    const walletLink = screen.getByTestId("result-sublane-501").closest("a");
    expect(walletLink?.getAttribute("href")).toBe("/wallet");
  });
});
