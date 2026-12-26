import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BUILD_PROFILES, type BuildReceipt } from "@shared/wls-build-contract";
import { ExportWlsProof } from "./export-wls-proof";

vi.mock("@workspace/api-client-react", () => ({
  exportPortableWlsBuild: vi.fn(), exportPortableWlsFile: vi.fn(),
}));
afterEach(cleanup);
const receipt: BuildReceipt = {id: "10000000-0000-4000-8000-000000000001", profile: "WLS-PY/1",
  cycles: 8, programDigest: "a".repeat(64), resultDigest: "b".repeat(64),
  recordedAt: "2026-11-26T00:00:00.000Z", inclusion: "private", publicBlockId: null};

it.each(BUILD_PROFILES)("requires separate private-program export consent for %s", profile => {
  render(<ExportWlsProof kind="build" owner="fixture" receipt={{...receipt, profile}} program='{"instructions":[]}' />);
  const button = screen.getByRole("button", {name: "Download private WLS proof"}) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", {name: /I agree to export/}));
  expect(button.disabled).toBe(false);
  expect(screen.getByText(/Exporting does not create a public block/)).toBeTruthy();
});

it("explains the UTF-8 portable limit instead of offering an impossible export", () => {
  render(<ExportWlsProof kind="build" owner="fixture" receipt={{...receipt, profile: "WLS-CORE-LAUNCH/2"}}
    program={"é".repeat(131073)} />);
  expect((screen.getByRole("button", {name: "Download private WLS proof"}) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("status").textContent).toContain("256 KiB portable proof limit");
  expect(screen.queryByRole("checkbox")).toBeNull();
});
