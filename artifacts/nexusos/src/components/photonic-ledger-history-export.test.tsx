import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PhotonicLedgerHistoryExport } from "./photonic-ledger-history-export";

afterEach(() => { vi.restoreAllMocks(); });

it("states consent and limits, and saves the history and checkpoint locally without any request", async () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  const saved: string[] = [];
  const blobs: Blob[] = [];
  Object.assign(URL, { createObjectURL: (b: Blob) => { blobs.push(b); return "blob:local"; }, revokeObjectURL: () => {} });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
  render(<PhotonicLedgerHistoryExport commits={[{ payload: "Kia ora", timestamp: 1796191568000 }]} />);
  expect(screen.getByText(/Nothing is\s+uploaded/)).toBeTruthy();
  expect(screen.getByText(/who may write this history, finality or consensus, the real time/)).toBeTruthy();
  expect(screen.getByText(/Bitcoin settlement/)).toBeTruthy();
  expect(screen.getByText(/neither is automatically the true one/)).toBeTruthy();
  expect(screen.getByText(/disposable key created on this device for this export only/)).toBeTruthy();
  fireEvent.click(screen.getByTestId("btn-download-history"));
  await waitFor(() => expect(screen.getByTestId("text-history-saved").textContent).toMatch(/block #1 with a checkpoint/));
  expect(saved).toEqual(["photonic-ledger-history-1.wlshistory", "photonic-ledger-checkpoint-1.wlscheckpoint"]);
  const history = JSON.parse(await blobs[0].text());
  expect(history).toMatchObject({ format: "PHOTONIC-LEDGER-HISTORY/1", head: { number: 1 } });
  expect(history.checkpoint.statement.number).toBe(1);
  expect(fetchSpy).not.toHaveBeenCalled();
});
