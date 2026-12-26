// @vitest-environment happy-dom
import { webcrypto } from "node:crypto";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WlsFileWorkspace } from "./wls-file-workspace";

const recipient = { username: "Receiver", waveAddress: "wnsp://Ψ(42,77,H)/receiver" };
const second = { username: "Another receiver", waveAddress: "wnsp://Ψ(43,78,V)/another" };
function setup() {
  vi.stubGlobal("crypto", webcrypto);
  const fetchMock = vi.fn(async (url: string) => ({
    ok: true,
    json: async () => url.startsWith("/api/directory/recipients")
      ? { recipients: [recipient, second], hasMore: false } : [],
  }) as Response);
  vi.stubGlobal("fetch", fetchMock);
  render(<WlsFileWorkspace ownerId="sender" />);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("WLS workspace recipient directory integration", () => {
  it("browses real directory results and selects a canonical address without admitting or sending", async () => {
    const fetchMock = setup();
    await screen.findByTestId("recipient-picker-open");
    expect(fetchMock.mock.calls.some(([url]) => url.startsWith("/api/directory"))).toBe(false);
    fireEvent.click(screen.getByTestId("recipient-picker-open"));
    await screen.findByText(recipient.username);
    fireEvent.click(screen.getAllByTestId("recipient-picker-select")[0]);
    expect(screen.getByTestId("wls-recipient")).toHaveValue(recipient.waveAddress);
    expect(screen.queryByTestId("recipient-picker")).not.toBeInTheDocument();
    expect(screen.getByTestId("wls-file")).toBeEnabled();
    expect(fetchMock.mock.calls.every(([url]) =>
      url.endsWith("/operations") || url.endsWith("/blocks") || url.startsWith("/api/directory/recipients"))).toBe(true);
  });

  it("clears the selected file and prior permission when another directory recipient is chosen", async () => {
    setup();
    await screen.findByTestId("recipient-picker-open");
    fireEvent.click(screen.getByTestId("recipient-picker-open"));
    await screen.findByText(recipient.username);
    fireEvent.click(screen.getAllByTestId("recipient-picker-select")[0]);
    const file = new File(["hello"], "small.txt", { type: "text/plain" });
    Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode("hello").buffer });
    fireEvent.change(screen.getByTestId("wls-file"), { target: { files: [file] } });
    await waitFor(() => expect(screen.getByTestId("wls-permission")).toBeEnabled());
    fireEvent.click(screen.getByTestId("wls-permission"));
    expect(screen.getByTestId("wls-permission")).toBeChecked();
    expect(screen.getByText("small.txt")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("recipient-picker-open"));
    await screen.findByText(second.username);
    fireEvent.click(screen.getAllByTestId("recipient-picker-select")[1]);
    expect(screen.getByTestId("wls-recipient")).toHaveValue(second.waveAddress);
    expect(screen.getByTestId("wls-permission")).not.toBeChecked();
    expect(screen.getByTestId("wls-permission")).toBeDisabled();
    expect(screen.queryByText("small.txt")).not.toBeInTheDocument();
  });
});
