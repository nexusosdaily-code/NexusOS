// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FinanceRecipientBrowser } from "./finance-recipient-browser";

const wave = "wnsp://Ψ(12,3,H)/ari";
const ok = (payload: unknown) => ({ ok: true, json: async () => payload }) as Response;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("FinanceRecipientBrowser", () => {
  it("looks up a wallet only after the sender taps a wave channel address", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => url.startsWith("/api/directory/recipients")
      ? ok({ recipients: [{ username: "Ari", waveAddress: wave }], hasMore: false })
      : ok({ username: "Ari", waveAddress: wave, walletAddress: "NXT-ARI-1234" }));
    vi.stubGlobal("fetch", fetchMock);
    const onChoose = vi.fn();
    render(<FinanceRecipientBrowser ownerId="owner-1" reserveAddress="NXT-PUBLIC-RESERVE" onChoose={onChoose} />);
    fireEvent.click(screen.getByTestId("recipient-picker-open"));
    await screen.findByText("Ari");
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("recipient-wallet"))).toBe(false);
    expect(onChoose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("recipient-picker-select"));
    await waitFor(() => expect(onChoose).toHaveBeenCalledWith({ label: "Ari", waveAddress: wave, walletAddress: "NXT-ARI-1234" }));
    const call = fetchMock.mock.calls.find(([u]) => String(u).includes("recipient-wallet"))!;
    expect(call[0]).toBe(`/api/internal-finance/recipient-wallet?wave=${encodeURIComponent(wave)}`);
    expect((call[1] as RequestInit).headers).toEqual({ "X-Monetary-Owner": "owner-1" });
  });

  it("does not fill anything when the lookup is refused", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.startsWith("/api/directory/recipients")
      ? ok({ recipients: [{ username: "Ari", waveAddress: wave }], hasMore: false })
      : ({ ok: false, json: async () => ({ error: "This wave channel address is not a listed recipient with one wallet." }) }) as Response));
    const onChoose = vi.fn();
    render(<FinanceRecipientBrowser ownerId="owner-1" reserveAddress="NXT-PUBLIC-RESERVE" onChoose={onChoose} />);
    fireEvent.click(screen.getByTestId("recipient-picker-open"));
    await screen.findByText("Ari");
    fireEvent.click(screen.getByTestId("recipient-picker-select"));
    expect(await screen.findByTestId("error-recipient-browser")).toHaveTextContent("not a listed recipient");
    expect(onChoose).not.toHaveBeenCalled();
  });
});
