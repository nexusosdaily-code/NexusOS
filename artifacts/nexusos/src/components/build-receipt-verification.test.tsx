import { createElement } from "react";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { BuildReceiptVerification } from "./build-receipt-verification";
import type { BuildReceipt } from "@shared/wls-build-contract";
import { readVerifierTarget } from "@shared/wls-verifier-handoff";

const receipt: BuildReceipt = {
  id: "10000000-0000-4000-8000-000000000001", profile: "WLS-PY/1", cycles: 8,
  programDigest: "a".repeat(64), resultDigest: "b".repeat(64), recordedAt: "2026-11-25T06:00:00.000Z",
  inclusion: "included", publicBlockId: "20000000-0000-4000-8000-000000000002", blockLinkAvailable: true,
};
const block = {
  id: receipt.publicBlockId, blockNumber: 28, kind: "wls_build", version: 2,
  recordedAt: receipt.recordedAt, hash: "c".repeat(64), previousHash: "d".repeat(64),
  receiptId: "30000000-0000-4000-8000-000000000003", commitment: "e".repeat(64),
  proofCommitment: "f".repeat(64), transactionCount: 1, integrity: "public_linkage_checked",
};
const clients: QueryClient[] = [];
function mount(value = receipt) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  clients.push(client);
  return render(createElement(QueryClientProvider, { client },
    createElement(BuildReceiptVerification, { owner: "owner-a", receipt: value })));
}
function response(value: unknown, ok = true) {
  return Promise.resolve({ ok, json: async () => value });
}
afterEach(() => {
  cleanup();
  clients.splice(0).forEach(client => client.clear());
  vi.unstubAllGlobals();
});

it("opens this exact public build in a new tab without exporting or leaking private evidence", async () => {
  const fetcher = vi.fn((_url: string, _init?: RequestInit) => response({ block }));
  vi.stubGlobal("fetch", fetcher);
  mount();
  const link = await screen.findByRole("link", { name: "Open in WLS Verifier" });
  const href = link.getAttribute("href")!;
  expect(readVerifierTarget(new URL(href, "https://preview.invalid").hash)?.target).toEqual({
    kind: "build", number: 28, hash: block.hash, commitment: block.proofCommitment,
  });
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  for (const secret of [receipt.id, receipt.programDigest, receipt.resultDigest, "owner-a"]) {
    expect(href).not.toContain(secret);
  }
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toBe(`/api/explorer/blocks/${receipt.publicBlockId}`);
  expect(fetcher.mock.calls[0][1]).toMatchObject({
    credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
  });
  expect(screen.getByText(/cannot recreate a missing proof/)).toBeTruthy();
  expect(screen.getByText(/choose the original/)).toBeTruthy();
});

it.each([
  ["a different block", { ...block, id: "other-block" }],
  ["a legacy build", { ...block, version: 1, proofCommitment: undefined }],
  ["a file record", { ...block, kind: "wls_file", version: 1, proofCommitment: undefined }],
  ["a broken commitment", { ...block, proofCommitment: "bad" }],
])("does not offer an exact-match link for %s", async (_label, value) => {
  vi.stubGlobal("fetch", vi.fn(() => response({ block: value })));
  mount();
  await screen.findByRole("alert");
  expect(screen.queryByRole("link", { name: "Open in WLS Verifier" })).toBeNull();
});

it("offers an explicit retry after an unavailable block rather than a misleading fallback", async () => {
  const fetcher = vi.fn().mockImplementationOnce(() => response({}, false))
    .mockImplementation(() => response({ block }));
  vi.stubGlobal("fetch", fetcher);
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Retry Verifier link" }));
  await screen.findByRole("link", { name: "Open in WLS Verifier" });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("lets a private receipt open the verifier without fetching a block or claiming inclusion", () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  mount({ ...receipt, inclusion: "private", publicBlockId: null, blockLinkAvailable: undefined });
  expect(screen.getByRole("link", { name: "Open in WLS Verifier" }).getAttribute("href")).toBe("/wls-verifier/");
  expect(screen.getByText(/This receipt is private/)).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});

it("hides an old successful link while refreshing its block", async () => {
  let finish: ((value: unknown) => void) | undefined;
  vi.stubGlobal("fetch", vi.fn().mockImplementationOnce(() => response({ block }))
    .mockImplementation(() => new Promise(resolve => { finish = resolve; })));
  mount();
  await screen.findByRole("link", { name: "Open in WLS Verifier" });
  void clients[0].invalidateQueries();
  await screen.findByText("Checking the exact public build block…");
  expect(screen.queryByRole("link", { name: "Open in WLS Verifier" })).toBeNull();
  finish!({ ok: false });
  await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
});
