import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LedgerBalance } from "./ledger-balance";

afterEach(cleanup);
describe("ledger balance display", () => {
  it("does not turn missing or failed data into a zero balance", () => {
    const view = render(<LedgerBalance asset="sats" failed={false} updatedAt={0} />);
    expect(screen.getByRole("status").textContent).toBe("Loading balance…");
    view.rerender(<LedgerBalance asset="sats" failed updatedAt={0} />);
    expect(screen.getByRole("status").textContent).toBe("Balance unavailable");
  });
  it("retains exact decimal units while compacting the visible NXT amount", () => {
    render(<LedgerBalance amount="123456789.12345678" asset="NXT" failed={false} updatedAt={1000} />);
    expect(screen.getByTitle(/123456789\.12345678 NXT/).textContent).toBe("123.46M NXT");
    expect(screen.getByTitle(/This app's ledger/).title).toContain("Received");
  });
  it("labels a previous successful value when refresh fails", () => {
    render(<LedgerBalance amount={12345678901} asset="sats" failed updatedAt={1000} />);
    expect(screen.getByTitle(/12345678901 sats/).textContent).toContain("12345.68M sats");
    expect(screen.getByRole("status").textContent).toBe("Cached · refresh failed");
  });
  it("displays a genuine zero", () => {
    render(<LedgerBalance amount={0} asset="sats" failed={false} updatedAt={1000} />);
    expect(screen.getByText("0 sats")).toBeTruthy();
  });
  it.each([NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1])("rejects invalid or inexact sats: %s", amount => {
    render(<LedgerBalance amount={amount} asset="sats" failed={false} updatedAt={1000} />);
    expect(screen.getByRole("status").textContent).toBe("Balance unavailable");
  });
  it.each(["", " ", "invalid"])("does not treat a malformed amount as zero: %s", amount => {
    render(<LedgerBalance amount={amount} asset="NXT" failed={false} updatedAt={1000} />);
    expect(screen.getByRole("status").textContent).toBe("Balance unavailable");
  });
});
