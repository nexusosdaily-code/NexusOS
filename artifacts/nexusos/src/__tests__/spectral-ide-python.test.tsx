import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import SpectralIDEPage from "../pages/spectral-ide";
import { convertSource, ConversionInputError } from "../../../api-server/server/source-conversion";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock("@/hooks/use-page-meta", () => ({ usePageMeta: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

beforeEach(() => {
  toast.mockClear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/contracts") return { ok: true, json: async () => [] };
    if (url !== "/api/ide/transpile") throw new Error(`Unexpected request: ${url}`);
    const input = JSON.parse(String(init?.body));
    try {
      // Real pure compiler and VM; only transport and session are synthetic.
      const result = convertSource(input.source_code, input.source_language, input.contract_name, input.execute);
      return { ok: true, json: async () => ({
        wavelength_script: result.wls, opcode_count: result.opcodeCount,
        spectral_address: result.spectralAddress, execution_profile: result.executionProfile,
        diagnostics: result.diagnostics, execution: result.execution,
      }) };
    } catch (error) {
      if (!(error instanceof ConversionInputError)) throw error;
      return { ok: false, json: async () => ({ error: error.message }) };
    }
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function openImport() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={queryClient}><SpectralIDEPage /></QueryClientProvider>);
  fireEvent.click(screen.getByTestId("btn-toggle-import"));
  fireEvent.change(screen.getByTestId("textarea-import-src"), { target: { value: "print(1 + 2)" } });
}

describe("IDE real Python conversion workflow", () => {
  it("compiles without executing, then computes and displays 3 on explicit run", async () => {
    openImport();
    fireEvent.click(screen.getByTestId("btn-import-transpile"));
    await waitFor(() => expect(screen.getByTestId("btn-import-transpile")).toBeEnabled());
    expect(screen.getByTestId("import-execution-result")).not.toHaveTextContent("Execution completed");
    fireEvent.click(screen.getByTestId("btn-import-run-python"));
    await waitFor(() => expect(screen.getByTestId("import-execution-result")).toHaveTextContent("Execution completed"));
    expect(screen.getByTestId("import-execution-result").querySelector("pre")?.textContent).toBe("3");
    expect(screen.getByTestId("btn-import-load")).toHaveTextContent("Inspect bytecode");
  });
  it("shows runtime errors without retaining the previous success", async () => {
    openImport();
    fireEvent.click(screen.getByTestId("btn-import-run-python"));
    await waitFor(() => expect(screen.getByTestId("import-execution-result")).toHaveTextContent("Execution completed"));
    fireEvent.change(screen.getByTestId("textarea-import-src"), { target: { value: 'print("partial")\nprint(1 // 0)' } });
    expect(screen.queryByTestId("import-execution-result")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("btn-import-run-python"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringMatching(/zero/), variant: "destructive" })));
    expect(screen.queryByTestId("import-execution-result")).not.toBeInTheDocument();
  });
  it("keeps other languages preview-only and removes the Python run control", async () => {
    openImport();
    fireEvent.change(screen.getByTestId("select-import-lang"), { target: { value: "typescript" } });
    expect(screen.queryByTestId("btn-import-run-python")).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId("textarea-import-src"), { target: { value: "console.log(1 + 2)" } });
    fireEvent.click(screen.getByTestId("btn-import-transpile"));
    await waitFor(() => expect(screen.getByTestId("btn-import-load")).toHaveTextContent("Load preview"));
    expect(screen.getByTestId("import-execution-result")).not.toHaveTextContent("Execution completed");
  });
  it("labels a loaded Solidity preview and returns to editable native WLS via the template", async () => {
    openImport();
    fireEvent.click(screen.getByTestId("btn-compile"));
    expect(screen.getByTestId("btn-run")).toBeEnabled();
    fireEvent.change(screen.getByTestId("select-import-lang"), { target: { value: "solidity" } });
    fireEvent.change(screen.getByTestId("textarea-import-src"), { target: {
      value: "pragma solidity ^0.8.0;\ncontract Example {\n function read() public pure returns (uint256) { return 3; }\n}",
    } });
    fireEvent.click(screen.getByTestId("btn-import-transpile"));
    fireEvent.click(await screen.findByRole("button", { name: "Load preview into Editor" }));
    const editor = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "WavelengthScript editor" });
    expect(editor.value).toContain("WLS-ENCODING-PREVIEW/1");
    expect(editor).toHaveAccessibleDescription(/Encoding preview — not executable/);
    expect(screen.getByTestId("btn-compile")).toBeDisabled();
    expect(screen.getByTestId("btn-run")).toBeDisabled();
    fireEvent.click(screen.getByTestId("btn-template-hello-photon"));
    expect(editor).toHaveAccessibleDescription(/Write native WavelengthScript/);
    expect(screen.getByTestId("btn-compile")).toBeEnabled();
    fireEvent.change(editor, { target: { value: "tune(540nm)" } });
    fireEvent.click(screen.getByTestId("btn-compile"));
    expect(screen.getByTestId("btn-run")).toBeEnabled();
  });
  it("runs JavaScript arithmetic and native Map operations, not an encoding preview", async () => {
    openImport();
    fireEvent.change(screen.getByTestId("select-import-lang"), { target: { value: "javascript" } });
    fireEvent.change(screen.getByTestId("textarea-import-src"), {
      target: { value: 'const result = 1 + 2; const m = new Map(); m.set("a", "x"); console.log(result, m.get("a"));' },
    });
    fireEvent.click(screen.getByTestId("btn-import-run-javascript"));
    await waitFor(() => expect(screen.getByTestId("import-execution-result")).toHaveTextContent("Execution completed"));
    expect(screen.getByTestId("import-execution-result").querySelector("pre")?.textContent).toBe("3 x");
    expect(screen.getByTestId("btn-import-load")).toHaveTextContent("Inspect bytecode");
  });
});
