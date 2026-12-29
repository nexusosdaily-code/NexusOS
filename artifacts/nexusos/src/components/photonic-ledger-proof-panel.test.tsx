import { cleanup, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LambdaStateMachine } from "@/utils/lambda-state";
import PhotonicLedgerProofPanel from "./photonic-ledger-proof-panel";

it("states what the proof shows and does not show, and sends nothing before sign-in and launch", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  const machine = new LambdaStateMachine();
  machine.commitBlock([machine.compileTransaction("Kia ora")]);
  machine.commitBlock([machine.compileTransaction("a".repeat(4096))]);
  machine.commitBlock(Array.from({ length: 4 }, () => machine.compileTransaction("b".repeat(4096))));
  const { unmount } = render(<PhotonicLedgerProofPanel chain={machine.getChain()} blockIndex={1} />);
  expect(screen.getByText(/gives exactly this demonstration block/)).toBeTruthy();
  expect(screen.getByText(/real time \(the device clock sets the timestamp\)/)).toBeTruthy();
  expect(screen.getByText(/transaction ID and block fingerprint \(still computed by host code\)/)).toBeTruthy();
  expect(screen.getByText(/no money, wallet or fee/)).toBeTruthy();
  expect(screen.getByText(/Nothing has left this device yet/)).toBeTruthy();
  expect(screen.getByRole("link", { name: /Sign in to launch this build/ })).toBeTruthy();
  unmount();
  render(<PhotonicLedgerProofPanel chain={machine.getChain()} blockIndex={2} />);
  // A full 4,096-character entry is provable: the launch step is offered, no refusal.
  expect(screen.getByText(/up to the full 4,096-character ledger limit/)).toBeTruthy();
  expect(screen.queryByTestId("proof-unavailable-2")).toBeNull();
  expect(screen.getByRole("link", { name: /Sign in to launch this build/ })).toBeTruthy();
  cleanup();
  render(<PhotonicLedgerProofPanel chain={machine.getChain()} blockIndex={3} />);
  expect(screen.getByTestId("proof-unavailable-3").textContent).toMatch(/2,048-cycle/);
  expect(fetchSpy).not.toHaveBeenCalled();
});
