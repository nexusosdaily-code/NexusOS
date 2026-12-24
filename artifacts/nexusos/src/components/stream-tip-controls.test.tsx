import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import StreamTipControls from "./stream-tip-controls";
import { loadTipIntent } from "@/lib/tip-intent";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
beforeEach(() => { sessionStorage.clear(); toast.mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const confirm = () => {
  fireEvent.click(screen.getByRole("button", { name: "Tip Bea" }));
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "25" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm tip of 25 sats" }));
};
const receipt = (init: RequestInit) => new Response(JSON.stringify({ ok: true, ...JSON.parse(String(init.body)) }));

it("retains a lost confirmation across remount and changed balances, then permits a deliberate second tip", async () => {
  const send = vi.fn().mockRejectedValueOnce(new Error("Network lost"))
    .mockImplementation(async (_url, init) => receipt(init));
  vi.stubGlobal("fetch", send);
  const first = render(<StreamTipControls senderId="a" recipient="Bea" balance={100} />);
  confirm();
  await screen.findByRole("alert");
  const saved = loadTipIntent("a")!;
  expect(saved).toMatchObject({ amountSats: 25, recipientUsername: "Bea" });
  expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Cancel tip" })).not.toBeInTheDocument();
  first.unmount();
  // The receipt lookup must not be prevented by a stale or now-lower balance.
  const second = render(<StreamTipControls senderId="a" recipient="Other" balance={0} />);
  expect(screen.getByRole("status")).toHaveTextContent("25 sats to Bea");
  fireEvent.click(screen.getByRole("button", { name: "Retry same tip" }));
  await waitFor(() => expect(loadTipIntent("a")).toBeNull());
  expect(send.mock.calls[0][1].body).toBe(send.mock.calls[1][1].body);
  second.unmount();
  render(<StreamTipControls senderId="a" recipient="Bea" balance={100} />);
  confirm();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
  expect(JSON.parse(send.mock.calls[2][1].body).requestId).not.toBe(saved.requestId);
});

it("does not let a late response for another account replace the current account's unresolved tip", async () => {
  let resolveFirst!: (value: Response) => void;
  const send = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { resolveFirst = resolve; }))
    .mockRejectedValue(new Error("Network lost"));
  vi.stubGlobal("fetch", send);
  const view = render(<StreamTipControls key="a" senderId="a" recipient="Bea" balance={100} />);
  confirm();
  const a = loadTipIntent("a")!;
  // A second click while submitting cannot allocate a new intent.
  fireEvent.click(screen.getByRole("button", { name: "Checking tip…" }));
  expect(send).toHaveBeenCalledTimes(1);
  view.rerender(<StreamTipControls key="b" senderId="b" recipient="Bea" balance={100} />);
  confirm();
  await screen.findByRole("alert");
  const b = loadTipIntent("b")!;
  resolveFirst(new Response(JSON.stringify({ ok: true, ...a })));
  await waitFor(() => expect(loadTipIntent("a")).toBeNull());
  expect(loadTipIntent("b")).toEqual(b);
  expect(screen.getByRole("button", { name: "Retry same tip" })).toBeEnabled();
});
