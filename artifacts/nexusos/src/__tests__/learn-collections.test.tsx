import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import LearnPage from "../pages/learn";
import { RECIPIENT_COLLECTION_SOURCE } from "@shared/wls-recipient-collections";
import { encodeVMName } from "@shared/wnsp-model";

vi.mock("@/hooks/use-page-meta", () => ({ usePageMeta: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
afterEach(cleanup);

function openCollection() {
  render(<LearnPage />);
  fireEvent.change(screen.getByTestId("workspace-profile"), { target: { value: "WLS-COLLECTION/1" } });
}
function edit(id: string, value: string) {
  fireEvent.change(screen.getByTestId(id), { target: { value } });
}
function run() { fireEvent.click(screen.getByTestId("collection-run-all")); }
function example(value: string) {
  fireEvent.change(screen.getByLabelText("Load collection example"), { target: { value } });
}

describe("native collection workspace", () => {
  it.each([
    ["add", ["a", "b", "c"]], ["remove", ["a"]], ["count", 2], ["at", "b"],
  ])("loads inspectable %s source and returns the real result", (key, expected) => {
    openCollection();
    example(key);
    expect(screen.getByTestId("collection-source")).toHaveValue(
      RECIPIENT_COLLECTION_SOURCE[key as keyof typeof RECIPIENT_COLLECTION_SOURCE]);
    edit("collection-inputs", JSON.stringify({ items: ["a", "b"], value: key === "remove" ? "b" : "c", index: 1 }));
    fireEvent.click(screen.getByTestId("collection-compile"));
    expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
    fireEvent.click(screen.getByTestId("collection-execute"));
    expect(JSON.parse(screen.getByTestId("collection-output").textContent!)).toEqual(expected);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows only visited coordinate-tagged instructions, including repeated loop visits", () => {
    openCollection();
    const source = `WLS-COLLECTION/1
CONST ["index",0]
CONST ["limit",2]
:loop
INC ["index"]
LT ["more","index","limit"]
JTRUE ["more","loop"]
RETURN ["index"]
CONST ["unvisited","never"]
RETURN ["unvisited"]`;
    edit("collection-source", source);
    edit("collection-inputs", "{}");
    run();
    expect(screen.getByTestId("collection-output")).toHaveTextContent("2");
    const trace = screen.getByRole("region", { name: "Visited trace" });
    expect(within(trace).getAllByText("INC")).toHaveLength(2);
    expect(trace).toHaveTextContent(String(encodeVMName("INC").nm));
    expect(within(trace).queryByText("L9")).not.toBeInTheDocument();
    expect(within(trace).queryByText("L10")).not.toBeInTheDocument();
    expect(within(trace).getAllByText("L5")).toHaveLength(2);
  });

  it.each([
    ["WLS-COLLECTION/2\nRETURN [\"items\"]", "version"],
    ["WLS-COLLECTION/1\nIMPORT [\"fs\"]\nRETURN [\"items\"]", "Unknown collection instruction"],
    ["WLS-COLLECTION/1\nCONST [\"x\",]\nRETURN [\"x\"]", "Invalid instruction arguments"],
    ["WLS-COLLECTION/1\nJUMP [\"missing\"]\nRETURN [\"items\"]", "branch target"],
    ["print(1)", "version"],
    ['@store key := 1', "version"],
    ['// WLS-PY/1 — pure computation; no external effects\n@500nm HALT {}', "version"],
  ])("fails closed on malformed or foreign source", (source, message) => {
    openCollection(); run();
    edit("collection-source", source);
    expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
    run();
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
  });

  it.each([
    ["{", "valid JSON"], ["[]", "non-null JSON object"], ["null", "non-null JSON object"],
    ['{"items":[1]}', "Invalid collection item"],
    [JSON.stringify({ items: Array(21).fill("x") }), "at most 20"],
    [JSON.stringify({ items: ["x".repeat(257)] }), "Invalid collection item"],
    [JSON.stringify(Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`r${i}`, 0]))), "register limit"],
    [" ".repeat(16385), "character limit"],
  ])("rejects invalid or over-budget inputs without a stale result", (input, message) => {
    openCollection(); run();
    edit("collection-inputs", input); run();
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
  });

  it.each([
    [`WLS-COLLECTION/1\n:loop\nJUMP ["loop"]\nRETURN ["items"]`, "cycle limit"],
    [`WLS-COLLECTION/1\n${'CONST ["x",0]\n'.repeat(128)}RETURN ["x"]`, "instruction limit"],
    [`WLS-COLLECTION/1\n${" ".repeat(8192)}`, "character limit"],
  ])("retains the VM source, instruction and cycle limits", (source, message) => {
    openCollection(); edit("collection-source", source); run();
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
  });

  it("clears stale state on edits, example and profile switches; Python still computes separately", async () => {
    openCollection(); run();
    example("count");
    expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
    fireEvent.change(screen.getByTestId("workspace-profile"), { target: { value: "source-pipeline" } });
    expect(screen.queryByTestId("collection-output")).not.toBeInTheDocument();
    edit("code-input", "print(6 * 7)");
    await waitFor(() => expect(screen.getByTestId("btn-run-all")).toBeEnabled());
    fireEvent.click(screen.getByTestId("btn-run-all"));
    expect(screen.getByTestId("python-output")).toHaveTextContent("42");
    edit("code-input", RECIPIENT_COLLECTION_SOURCE.add);
    expect(screen.getByTestId("pipeline-error")).toHaveTextContent("explicit WLS-COLLECTION/1 profile");
    expect(screen.getByTestId("btn-run-all")).toBeDisabled();
    fireEvent.click(screen.getByTestId("lang-javascript"));
    edit("code-input", RECIPIENT_COLLECTION_SOURCE.count);
    expect(screen.getByTestId("pipeline-error")).toHaveTextContent("explicit WLS-COLLECTION/1 profile");
    fireEvent.change(screen.getByTestId("workspace-profile"), { target: { value: "WLS-COLLECTION/1" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
  });
});
