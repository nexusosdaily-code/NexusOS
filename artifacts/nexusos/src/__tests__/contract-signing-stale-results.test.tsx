// @vitest-environment happy-dom
import "@testing-library/jest-dom/vitest";
/**
 * A signing response or an offline text comparison that completes after the
 * input changed must never be shown as describing the text now on screen.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ value: { user: { id: "owner-a" } as { id: string } | null, isAuthenticated: true, isLoading: false } }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => auth.value }));

const textCheck = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("../../../wls-verifier/src/verifier-client", () => ({
  checkLocalContractText: (...args: unknown[]) => textCheck.fn(...args),
  verifyLocalContractLink: vi.fn(),
}));

// The verifier artifact has its own React copy; render it with this renderer's React.
vi.mock("../../../wls-verifier/node_modules/react/index.js", async () => await import("react"));

import SpectralContractsPage from "../pages/spectral-contracts";
import type { ComponentType } from "react";

// Loaded by path so the root type check does not traverse the separately
// type-checked verifier artifact (it targets a newer standard library).
const verifierComponent = new URL("../../../wls-verifier/src/ContractBlockLinkCheck.tsx", import.meta.url).pathname;
const { ContractBlockLinkCheck } = (await import(/* @vite-ignore */ verifierComponent)) as {
  ContractBlockLinkCheck: ComponentType<{ view: unknown }>;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) }) as Response;
const signature = {
  receiptId: "ctr_A", blockNumber: 7, blockHash: "b".repeat(64), contentHash: "a".repeat(64),
  signerKeyId: "c".repeat(64), signedAt: "2026-11-30T00:00:00.000Z", scheme: "ML-DSA-65", replayed: false,
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><SpectralContractsPage /></QueryClientProvider>);
}

describe("contract signing page", () => {
  let pendingSign: ReturnType<typeof deferred<Response>>;
  beforeEach(() => {
    auth.value = { user: { id: "owner-a" }, isAuthenticated: true, isLoading: false };
    pendingSign = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      String(url).endsWith("/sign") ? pendingSign.promise : json(200, { items: [] })));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  async function submit(text: string) {
    fireEvent.change(screen.getByTestId("textarea-contract"), { target: { value: text } });
    fireEvent.click(screen.getByTestId("checkbox-contract-consent"));
    fireEvent.click(screen.getByTestId("button-sign"));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).endsWith("/sign"))).toBe(true));
  }

  it("shows a matching completion as signed (control)", async () => {
    renderPage();
    await submit("text A");
    await act(async () => { pendingSign.resolve(json(200, signature)); });
    expect(await screen.findByTestId("result-contract-signature")).toHaveTextContent("Signed and recorded");
  });

  it("does not show a completion for text A after the text became B", async () => {
    renderPage();
    await submit("text A");
    const sent = vi.mocked(fetch).mock.calls.find(([u]) => String(u).endsWith("/sign"))!;
    expect(JSON.parse(String((sent[1] as RequestInit).body)).content).toBe("text A");
    fireEvent.change(screen.getByTestId("textarea-contract"), { target: { value: "text B" } });
    await act(async () => { pendingSign.resolve(json(200, signature)); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(screen.queryByTestId("result-contract-signature")).not.toBeInTheDocument();
    expect(screen.queryByTestId("error-contract-sign")).not.toBeInTheDocument();
    expect(screen.getByTestId("textarea-contract")).toHaveValue("text B");
  });

  it("does not show a completion for the previous account after the account changed", async () => {
    const view = renderPage();
    await submit("text A");
    auth.value = { user: { id: "owner-b" }, isAuthenticated: true, isLoading: false };
    view.rerender(<QueryClientProvider client={new QueryClient()}><SpectralContractsPage /></QueryClientProvider>);
    await act(async () => { pendingSign.resolve(json(200, signature)); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(screen.queryByTestId("result-contract-signature")).not.toBeInTheDocument();
  });
});

describe("verifier contract text comparison", () => {
  const view = { kind: "contract", contractSigned: { signerKeyId: "c".repeat(64) }, contractRecord: { contentHash: "a".repeat(64) } } as never;
  beforeEach(() => { textCheck.fn.mockReset(); });

  function compare(text: string) {
    fireEvent.change(screen.getByTestId("input-contract-text"), { target: { value: text } });
    fireEvent.click(screen.getByTestId("button-check-contract-text"));
  }

  it("shows a match for the text that was compared (control)", async () => {
    textCheck.fn.mockResolvedValue({ hash: "a".repeat(64), matches: true });
    render(<ContractBlockLinkCheck view={view} />);
    compare("text A");
    expect(await screen.findByTestId("result-contract-text")).toHaveTextContent("Match");
  });

  it("does not publish a pending match after the text was edited", async () => {
    const pending = deferred<{ hash: string; matches: boolean }>();
    textCheck.fn.mockReturnValue(pending.promise);
    render(<ContractBlockLinkCheck view={view} />);
    compare("text A");
    fireEvent.change(screen.getByTestId("input-contract-text"), { target: { value: "text B" } });
    await act(async () => { pending.resolve({ hash: "a".repeat(64), matches: true }); });
    expect(screen.queryByTestId("result-contract-text")).not.toBeInTheDocument();
  });

  it("an older overlapping comparison cannot replace the newer result", async () => {
    const first = deferred<{ hash: string; matches: boolean }>();
    const second = deferred<{ hash: string; matches: boolean }>();
    textCheck.fn.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    render(<ContractBlockLinkCheck view={view} />);
    compare("text A");
    fireEvent.click(screen.getByTestId("button-check-contract-text"));
    await act(async () => { second.resolve({ hash: "d".repeat(64), matches: false }); });
    await act(async () => { first.resolve({ hash: "a".repeat(64), matches: true }); });
    expect(screen.getByTestId("result-contract-text")).toHaveTextContent("No match");
  });

  it("does not publish a pending match after the proof changed", async () => {
    const pending = deferred<{ hash: string; matches: boolean }>();
    textCheck.fn.mockReturnValue(pending.promise);
    const r = render(<ContractBlockLinkCheck view={view} />);
    compare("text A");
    const other = { kind: "contract", contractSigned: { signerKeyId: "e".repeat(64) }, contractRecord: { contentHash: "f".repeat(64) } } as never;
    r.rerender(<ContractBlockLinkCheck view={other} />);
    await act(async () => { pending.resolve({ hash: "a".repeat(64), matches: true }); });
    expect(screen.queryByTestId("result-contract-text")).not.toBeInTheDocument();
  });
});
