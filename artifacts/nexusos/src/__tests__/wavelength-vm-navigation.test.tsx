// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WavelengthLangPage from "@/pages/wavelength-lang";
import WnspVmPage from "@/pages/wnsp-vm";
import { consumeVmSource, queueVmSource } from "@/lib/vm-source-handoff";
import { translatePython } from "@shared/wavelength-python";
import {
  WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE,
  WLS_SPECTRAL_GAP_SELF_VERIFIER_SOURCE,
  runWlsSpectralGapStandaloneSelfVerifier,
} from "@shared/wls-spectral-gap-self-verifier";

const mocks = vi.hoisted(() => ({ navigate: vi.fn(), toast: vi.fn() }));
vi.mock("@/hooks/use-page-meta", () => ({ usePageMeta: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("wouter", () => ({
  Link: ({ href, ...props }: React.ComponentProps<"a">) => <a href={href} {...props} />,
  useLocation: () => ["/wavelength-lang", mocks.navigate],
}));
const source = "tune(540nm)\n@540nm let message := \"hello\"\nbroadcast(message)";
function compiler() {
  const view = render(<WavelengthLangPage />);
  fireEvent.click(screen.getByRole("button", { name: "Compiler → Bytecode" }));
  fireEvent.change(screen.getByTestId("textarea-compiler-source"), { target: { value: source } });
  fireEvent.click(screen.getByTestId("button-compile"));
  return view;
}
beforeEach(() => { consumeVmSource(); vi.clearAllMocks(); });
afterEach(() => { cleanup(); consumeVmSource(); vi.useRealTimers(); });

describe("WavelengthScript to VM navigation", () => {
  it("translates real Python, compiles it, transfers it and executes its actual output", () => {
    render(<WavelengthLangPage />);
    fireEvent.click(screen.getByRole("button", { name: "Transpiler" }));
    const originalPython = (screen.getByTestId("textarea-source") as HTMLTextAreaElement).value;
    fireEvent.click(screen.getByTestId("button-transpile"));
    expect(screen.getByTestId("transpiler-output")).toHaveTextContent("WLS-PY/1");
    fireEvent.click(screen.getByTestId("button-transpiler-to-compiler"));
    expect(screen.getByTestId("button-open-in-vm")).toBeDisabled();
    fireEvent.click(screen.getByTestId("button-compile"));
    fireEvent.click(screen.getByTestId("button-open-in-vm"));
    const transferred = consumeVmSource()!;
    expect(transferred).toBe(`# WLS-PY/1\n${originalPython}`);
    expect(transferred.startsWith("// WLS-PY/1 ")).toBe(false);
    cleanup(); queueVmSource(transferred);
    render(<WnspVmPage />);
    expect(screen.getByRole("status")).toHaveTextContent("No program has run yet");
    expect(screen.queryByText("Hello from WLS", { exact: true })).not.toBeInTheDocument();
    expect(screen.getByTestId("button-vm-step")).toBeDisabled();
    fireEvent.click(screen.getByTestId("button-vm-run"));
    expect(screen.getByText("Hello from WLS", { exact: true })).toBeInTheDocument();
    expect(screen.getAllByText("7", { exact: true }).length).toBeGreaterThan(0);
    expect(screen.getByText(/HALTED ·/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it.each([
    ["import os", /Transpilation stopped/],
    ["import socket", /Transpilation stopped/],
    ["while True:\\n    pass", /Transpilation stopped/],
  ])("rejects unsupported Python without retaining successful output: %s", (input, message) => {
    render(<WavelengthLangPage />);
    fireEvent.click(screen.getByRole("button", { name: "Transpiler" }));
    fireEvent.click(screen.getByTestId("button-transpile"));
    expect(screen.getByTestId("button-transpiler-to-compiler")).toBeEnabled();
    fireEvent.change(screen.getByTestId("textarea-source"), { target: { value: input.split("\\n").join("\n") } });
    expect(screen.getByTestId("button-transpiler-to-compiler")).toBeDisabled();
    expect(screen.getByTestId("transpiler-output")).not.toHaveTextContent("WLS-PY/1");
    fireEvent.click(screen.getByTestId("button-transpile"));
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByTestId("button-transpiler-to-compiler")).toBeDisabled();
  });
  it.each([
    ['"""\\nWNSP Protocol documentation\\n"""\\nprint(1.5)'],
    ["from dataclasses import dataclass\\n@dataclass\\nclass Frame:\\n    value: float\\ndef inspect():\\n    return Frame(1.25).value"],
  ])("routes richer valid Python through the separately identified module compiler: %s", input => {
    render(<WavelengthLangPage />);
    fireEvent.click(screen.getByRole("button", { name: "Transpiler" }));
    fireEvent.change(screen.getByTestId("textarea-source"), { target: { value: input.split("\\n").join("\n") } });
    fireEvent.click(screen.getByTestId("button-transpile"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByTestId("transpiler-output")).toHaveTextContent("WLS-PY/2");
    fireEvent.click(screen.getByTestId("button-transpiler-to-compiler"));
    fireEvent.click(screen.getByTestId("button-compile"));
    expect(screen.getByTestId("button-open-in-vm")).toBeEnabled();
  });
  it("marks the older JavaScript preview as non-executable and clears stale Python output", () => {
    render(<WavelengthLangPage />);
    fireEvent.click(screen.getByRole("button", { name: "Transpiler" }));
    fireEvent.click(screen.getByTestId("button-transpile"));
    fireEvent.click(screen.getByRole("button", { name: "javascript" }));
    expect(screen.getByTestId("button-transpiler-to-compiler")).toBeDisabled();
    expect(screen.getByTestId("transpiler-output")).not.toHaveTextContent("WLS-PY/1");
    fireEvent.click(screen.getByTestId("button-transpile"));
    expect(screen.getByTestId("transpiler-output")).toHaveTextContent("WLS-ENCODING-PREVIEW/1");
    expect(screen.getByTestId("button-transpiler-to-compiler")).toBeDisabled();
  });
  it("reports actual Python execution errors rather than HALT success and resets cleanly", () => {
    queueVmSource(translatePython('print("before failure")\nvalue = 1 // 0'));
    render(<WnspVmPage />);
    fireEvent.click(screen.getByTestId("button-vm-run"));
    expect(screen.getByRole("alert")).toHaveTextContent("Division by zero");
    expect(screen.getByText(/FAILED ·/)).toBeInTheDocument();
    expect(screen.getByText("before failure", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText(/WLS-PY\/1 · HALT/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-vm-reset"));
    expect(screen.getByTestId("button-vm-run")).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("offers a VM tab before compilation without queuing any source", () => {
    render(<WavelengthLangPage />);
    expect(screen.getByTestId("tab-open-vm")).toHaveAttribute("href", "/wnsp-vm");
    expect(consumeVmSource()).toBeNull();
  });
  it.each(["button-open-in-vm", "tab-open-vm"])("carries a compiled program through %s without putting source in the URL", control => {
    compiler();
    fireEvent.click(screen.getByTestId(control));
    expect(mocks.navigate).toHaveBeenCalledWith("/wnsp-vm");
    expect(consumeVmSource()).toBe(source);
    expect(consumeVmSource()).toBeNull();
  });
  it("invalidates the compiled handoff after source edits", () => {
    compiler();
    fireEvent.change(screen.getByTestId("textarea-compiler-source"), { target: { value: source + "\ntune(620nm)" } });
    expect(screen.getByTestId("button-open-in-vm")).toBeDisabled();
    expect(screen.getByTestId("button-open-vm-new-tab")).toBeDisabled();
    expect(consumeVmSource()).toBeNull();
  });
  it("loads supported source but only executes on an explicit user action", async () => {
    vi.useFakeTimers();
    queueVmSource(source);
    render(<WnspVmPage />);
    expect(screen.getByTestId("textarea-vm-source")).toHaveValue(source);
    expect(screen.getByRole("status")).toHaveTextContent("No program has run yet");
    expect(screen.getByTestId("button-vm-run")).toBeEnabled();
    fireEvent.click(screen.getByTestId("button-vm-run"));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByText(/HALTED/)).toBeInTheDocument();
  });
  it("rejects preview envelopes without enabling execution", () => {
    queueVmSource("// WLS-ENCODING-PREVIEW/1\n" + source);
    render(<WnspVmPage />);
    expect(screen.getByRole("alert")).toHaveTextContent("cannot run in this VM");
    expect(screen.getByTestId("button-vm-run")).toBeDisabled();
  });
  it("rejects a malformed field declaration rather than using logging-only execution", () => {
    queueVmSource("field transfer {\nchannel amount: @550nm,\n}");
    render(<WnspVmPage />);
    expect(screen.getByRole("alert")).toHaveTextContent("Expected (, found {");
    expect(screen.getByTestId("button-vm-step")).toBeDisabled();
  });
  it("runs a structured field with explicit arguments and shows the actual result", async () => {
    vi.useFakeTimers();
    queueVmSource("field add(channel a: @540nm, channel b: @540nm) → @540nm {\n collapse a + b\n}");
    render(<WnspVmPage />);
    expect(screen.getByTestId("select-vm-field")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("select-vm-field"), { target: { value: "add" } });
    fireEvent.change(screen.getByTestId("textarea-vm-arguments"), { target: { value: "[3, 4]" } });
    fireEvent.click(screen.getByTestId("button-vm-run"));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByText(/Result: 7 · HALT/)).toBeInTheDocument();
  });
  it("cannot resume an older run after arguments are edited and a new run starts", async () => {
    vi.useFakeTimers();
    queueVmSource("field compute(channel a: @540nm) {\n channel b := a + 1\n channel c := b + 1\n collapse c\n}");
    render(<WnspVmPage />);
    fireEvent.change(screen.getByTestId("select-vm-field"), { target: { value: "compute" } });
    fireEvent.change(screen.getByTestId("textarea-vm-arguments"), { target: { value: "[1]" } });
    fireEvent.click(screen.getByTestId("button-vm-run"));
    fireEvent.change(screen.getByTestId("textarea-vm-arguments"), { target: { value: "[20]" } });
    fireEvent.click(screen.getByTestId("button-vm-run"));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByText(/Result: 22 · HALT/)).toBeInTheDocument();
    expect(screen.queryByText(/Result: 3 · HALT/)).not.toBeInTheDocument();
  });
  it("rejects oversized handoffs and clears any earlier pending program", () => {
    queueVmSource(source);
    expect(() => queueVmSource("x".repeat(65_537))).toThrow("64 KB");
    expect(consumeVmSource()).toBeNull();
  });

  it("surfaces line-numbered compile-time lane errors in both Compiler and VM before execution and runs valid WLS-CORE-GAP/1 programs", async () => {
    vi.useFakeTimers();
    const badGapSource =
      'WLS-CORE-GAP/1\nchannel msg := spectral_gap.encode_text(1, "Send 5000 sats")\ncollapse spectral_gap.decode_text(msg, 5)';
    const goodGapSource =
      'WLS-CORE-GAP/1\nchannel msg := spectral_gap.encode_text(1, "Kia ora", "private")\ncollapse spectral_gap.decode_text(msg, 1)';

    // Compiler rejects cross-lane misuse with structured line-numbered diagnostics
    render(<WavelengthLangPage />);
    fireEvent.click(screen.getByRole("button", { name: "Compiler → Bytecode" }));
    fireEvent.change(screen.getByTestId("textarea-compiler-source"), { target: { value: badGapSource } });
    fireEvent.click(screen.getByTestId("button-compile"));
    const compilerDiag = screen.getByTestId("compiler-lane-diagnostics");
    expect(compilerDiag).toHaveTextContent("Line 3");
    expect(compilerDiag).toHaveTextContent("[CROSS_LANE_MISMATCH]");
    expect(compilerDiag).toHaveTextContent("spectral_gap.decode_text");
    expect(screen.getByTestId("button-open-in-vm")).toBeDisabled();

    // Compiler accepts valid WLS-CORE-GAP/1 program
    fireEvent.change(screen.getByTestId("textarea-compiler-source"), { target: { value: goodGapSource } });
    fireEvent.click(screen.getByTestId("button-compile"));
    expect(screen.getByTestId("compiler-lane-check-passed")).toHaveTextContent("WLS_SPECTRAL_LANE_CHECK/1");
    expect(screen.getByTestId("button-open-in-vm")).toBeEnabled();
    cleanup();

    // VM rejects cross-lane misuse on Compile & Load before any instruction executes
    render(<WnspVmPage />);
    fireEvent.change(screen.getByTestId("textarea-vm-source"), { target: { value: badGapSource } });
    fireEvent.click(screen.getByTestId("button-vm-compile"));
    const vmDiag = screen.getByTestId("vm-lane-diagnostics");
    expect(vmDiag).toHaveTextContent("Line 3");
    expect(vmDiag).toHaveTextContent("[CROSS_LANE_MISMATCH]");
    expect(vmDiag).toHaveTextContent("spectral_gap.decode_text");
    expect(screen.getByTestId("button-vm-run")).toBeDisabled();

    // VM compiles and runs valid WLS-CORE-GAP/1 program cleanly
    fireEvent.change(screen.getByTestId("textarea-vm-source"), { target: { value: goodGapSource } });
    fireEvent.click(screen.getByTestId("button-vm-compile"));
    expect(screen.getByTestId("vm-lane-check-passed")).toHaveTextContent("WLS_SPECTRAL_LANE_CHECK/1");
    fireEvent.click(screen.getByTestId("button-vm-run"));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByText(/Result: "Kia ora" · HALT/)).toBeInTheDocument();
  });

  it("loads and executes the canonical WLS-CORE-GAP/1 self-verifier in one click and renders the 5-check audit and Merkle root", async () => {
    vi.useFakeTimers();
    const expected = runWlsSpectralGapStandaloneSelfVerifier();

    render(<WnspVmPage />);
    expect(screen.queryByTestId("wls-self-verifier-audit")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("button-run-wls-self-verifier"));

    expect(screen.getByTestId("textarea-vm-source")).toHaveValue(WLS_SPECTRAL_GAP_SELF_VERIFIER_SOURCE);
    expect(screen.getByTestId("vm-lane-check-passed")).toHaveTextContent("WLS_SPECTRAL_LANE_CHECK/1");

    const auditPanel = screen.getByTestId("wls-self-verifier-audit");
    expect(auditPanel).toHaveTextContent(WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE);
    expect(screen.getByTestId("wls-self-verifier-status")).toHaveTextContent(`PASS · ${expected.checksPassed}/${expected.checksTotal} checks`);
    expect(screen.getByTestId("audit-check-grid-boundaries")).toHaveTextContent("PASS");
    expect(screen.getByTestId("audit-check-ulp-512")).toHaveTextContent("PASS");
    expect(screen.getByTestId("audit-check-negative-rejections")).toHaveTextContent("PASS");
    expect(screen.getByTestId("audit-check-lane-isolation")).toHaveTextContent("PASS");
    expect(screen.getByTestId("audit-check-merkle-anchors")).toHaveTextContent("PASS");
    expect(screen.getByTestId("audit-check-tuple-bijection")).toHaveTextContent("PASS");
    expect(screen.getByTestId("wls-self-verifier-merkle-root")).toHaveTextContent(expected.merkleRoot);
    expect(screen.getByText(/HALTED ·/)).toBeInTheDocument();

    // Reset clears the rendered audit output
    fireEvent.click(screen.getByTestId("button-vm-reset"));
    expect(screen.queryByTestId("wls-self-verifier-audit")).not.toBeInTheDocument();

    // Editing a check to fail and running via Compile & Load -> Run All surfaces FAIL accurately
    const mutated = WLS_SPECTRAL_GAP_SELF_VERIFIER_SOURCE.replace(
      "channel gridBoundariesOk := b0Ok and b127Ok and orderOk",
      "channel gridBoundariesOk := false",
    );
    fireEvent.change(screen.getByTestId("textarea-vm-source"), { target: { value: mutated } });
    fireEvent.click(screen.getByTestId("button-vm-compile"));
    fireEvent.click(screen.getByTestId("button-vm-run"));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });

    expect(screen.getByTestId("wls-self-verifier-status")).toHaveTextContent(`FAIL · ${expected.checksTotal - 1}/${expected.checksTotal} checks`);
    expect(screen.getByTestId("audit-check-grid-boundaries")).toHaveTextContent("FAIL");
    expect(screen.getByTestId("audit-check-ulp-512")).toHaveTextContent("PASS");
    expect(screen.getByTestId("audit-check-negative-rejections")).toHaveTextContent("PASS");
    expect(screen.getByTestId("audit-check-lane-isolation")).toHaveTextContent("PASS");
    expect(screen.getByTestId("audit-check-merkle-anchors")).toHaveTextContent("PASS");
    expect(screen.getByTestId("audit-check-tuple-bijection")).toHaveTextContent("PASS");
  });
});
