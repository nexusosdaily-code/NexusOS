import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SpectralIDEPage from "../pages/spectral-ide";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock("@/hooks/use-page-meta", () => ({ usePageMeta: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

const clients: QueryClient[] = [];
let saveResponse: () => Promise<unknown>;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url === "/api/contracts" && !init?.method) return { ok: true, json: async () => [] };
  if ((url === "/api/contracts" && init?.method === "POST") ||
      (url === "/api/contracts/contract-1" && init?.method === "PATCH")) return saveResponse();
  throw new Error(`Unexpected request: ${url}`);
});

beforeEach(() => {
  toast.mockClear();
  fetchMock.mockClear();
  saveResponse = async () => ({
    ok: true, json: async () => ({ id: "contract-1", name: "Saved example" }),
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function openIDE() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  render(<QueryClientProvider client={client}><SpectralIDEPage /></QueryClientProvider>);
}
function compile(source = "tune(540nm)\n".repeat(20)) {
  fireEvent.change(screen.getByTestId("textarea-editor"), { target: { value: source } });
  fireEvent.click(screen.getByTestId("btn-compile"));
  expect(screen.getByTestId("btn-run")).toBeEnabled();
}
function writes() {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === "POST" || init?.method === "PATCH");
}

describe("IDE program replacement and keyboard editing", () => {
  it("detects pasted historical previews without treating ordinary mentions as previews", () => {
    openIDE();
    const editor = screen.getByRole("textbox", { name: "WavelengthScript editor" });
    fireEvent.change(editor, { target: {
      value: "// SOLIDITY → WLS · Historical converter\n tune(540nm)",
    } });
    expect(editor).toHaveAccessibleDescription(/Encoding preview — not executable/);
    expect(screen.getByTestId("btn-compile")).toBeDisabled();
    compile('broadcast("WLS-ENCODING-PREVIEW/1")');
    expect(editor).toHaveAccessibleDescription(/Write native WavelengthScript/);
  });
  it("stops the previous run on template changes and runs only the newly compiled program", () => {
    vi.useFakeTimers();
    openIDE();
    compile();
    fireEvent.click(screen.getByTestId("btn-run"));
    act(() => vi.advanceTimersByTime(120));
    expect(screen.getByText(/TUNE\s+λ=540nm/, { selector: "div" })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("btn-template-spectral-wallet"));
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.queryByText(/TUNE\s+λ=540nm/)).not.toBeInTheDocument();
    expect(screen.getByText(/No output — run the VM/)).toBeInTheDocument();
    expect(screen.getByTestId("btn-run")).toBeDisabled();
    fireEvent.click(screen.getByTestId("btn-compile"));
    fireEvent.click(screen.getByTestId("btn-run"));
    act(() => vi.advanceTimersByTime(120));
    expect(screen.getByText(/TUNE\s+λ=620nm/, { selector: "div" })).toBeInTheDocument();
    expect(screen.queryByText(/TUNE\s+λ=540nm/)).not.toBeInTheDocument();
  });

  it.each([false, true])("invalidates Tab-edited bytecode, output and save eligibility with running=%s", running => {
    vi.useFakeTimers();
    openIDE();
    compile();
    fireEvent.click(screen.getByTestId(running ? "btn-run" : "btn-step"));
    if (running) act(() => vi.advanceTimersByTime(120));
    const editor = screen.getByTestId("textarea-editor") as HTMLTextAreaElement;
    editor.setSelectionRange(8, 8);
    fireEvent.keyDown(editor, { key: "Tab" });
    expect(editor.value).toMatch(/^tune\(540  nm\)/);
    expect(editor.selectionStart).toBe(10);
    for (const id of ["btn-run", "btn-step", "btn-reset"]) expect(screen.getByTestId(id)).toBeDisabled();
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByText(/No output — run the VM/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("btn-save"));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Compile first" }));
    expect(writes()).toHaveLength(0);
  });

  it("replaces a selected range with two spaces rather than keeping selected text", () => {
    openIDE();
    const editor = screen.getByTestId("textarea-editor") as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: "tune(540nm)" } });
    editor.setSelectionRange(5, 8);
    fireEvent.keyDown(editor, { key: "Tab" });
    expect(editor.value).toBe("tune(  nm)");
    expect(editor.selectionStart).toBe(7);
    expect(editor.selectionEnd).toBe(7);
  });

  it("still resets and recompiles normally after a paused run", () => {
    vi.useFakeTimers();
    openIDE();
    compile("tune(540nm)");
    fireEvent.click(screen.getByTestId("btn-run"));
    act(() => vi.advanceTimersByTime(120));
    fireEvent.click(screen.getByTestId("btn-run"));
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.queryByText(/HALT\s+—/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("btn-reset"));
    expect(screen.getByText(/No output — run the VM/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("btn-run"));
    act(() => vi.advanceTimersByTime(360));
    expect(screen.getByText(/HALT\s+—/)).toBeInTheDocument();
  });
});

describe("IDE save feedback without touching the real contract service", () => {
  it.each(["json", "non-json", "network"])("reports a %s failure and preserves the source and compilation", async kind => {
    saveResponse = async () => {
      if (kind === "network") throw new Error("Network unavailable");
      return {
        ok: false, status: 503,
        json: async () => {
          if (kind === "non-json") throw new SyntaxError("Not JSON");
          return { error: "Storage unavailable" };
        },
      };
    };
    openIDE();
    compile("tune(540nm)");
    fireEvent.click(screen.getByTestId("btn-save"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Save failed", variant: "destructive",
      description: expect.stringMatching(kind === "json" ? /Storage unavailable/ :
        kind === "network" ? /Network unavailable/ : /HTTP 503/),
    })));
    expect(screen.getByTestId("textarea-editor")).toHaveValue("tune(540nm)");
    expect(screen.getByTestId("btn-run")).toBeEnabled();
    expect(screen.getByTestId("btn-deploy")).toBeDisabled();
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Contract saved" }));
    expect(writes()).toHaveLength(1);
  });

  it("keeps successful Save feedback and reports a failed update of an existing contract", async () => {
    openIDE();
    compile("tune(540nm)");
    fireEvent.click(screen.getByTestId("btn-save"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Contract saved" })));
    expect(screen.getByTestId("btn-deploy")).toBeEnabled();
    saveResponse = async () => ({ ok: false, status: 403, json: async () => ({ error: "Update denied" }) });
    fireEvent.click(screen.getByTestId("btn-save"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Save failed", description: expect.stringContaining("Update denied"),
    })));
    expect(writes().map(([url]) => url)).toEqual(["/api/contracts", "/api/contracts/contract-1"]);
    expect(screen.getByTestId("textarea-editor")).toHaveValue("tune(540nm)");
  });

  it("produces deterministic assembly without wall-clock drift and collapses the mobile sidebar on template select", () => {
    vi.useFakeTimers();
    openIDE();
    vi.setSystemTime(new Date("2026-12-07T01:00:00Z"));
    compile("// leading comment\ntune(540nm)\nbroadcast(msg)");
    const firstAsm = screen.getByText(/WNSP Bytecode Assembly/).textContent;
    vi.setSystemTime(new Date("2026-12-07T02:30:45Z"));
    fireEvent.click(screen.getByTestId("btn-compile"));
    const secondAsm = screen.getByText(/WNSP Bytecode Assembly/).textContent;
    expect(secondAsm).toBe(firstAsm);

    const toggle = screen.getByTestId("btn-toggle-sidebar");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByTestId("btn-template-ai-agent"));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});
