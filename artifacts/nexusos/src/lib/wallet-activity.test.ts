import { describe, expect, it } from "vitest";
import { receivingActivity, paymentActivity, internalSendActivity } from "./wallet-activity";
const idle = { isPending: false, isError: false, isSuccess: false };
const pending = { ...idle, isPending: true };
const success = { ...idle, isSuccess: true };
const error = { ...idle, isError: true };

describe("wallet activity truthfulness", () => {
  it("distinguishes invoice creation, awaiting payment and confirmation", () => {
    expect(receivingActivity(pending, false, false).state).toBe("working");
    expect(receivingActivity(success, true, false)).toEqual({ state: "waiting", label: "Waiting for payment" });
    expect(receivingActivity(success, false, true).state).toBe("success");
    expect(receivingActivity(error, true, false).state).toBe("error");
  });
  it("never calls a prepared reserve or queued HTTP result a settled payment", () => {
    expect(paymentActivity(success, null, true)).toEqual({ state: "waiting", label: "Reservation recorded—check evidence" });
    for (const status of ["queued", "unknown", "processing", "pending_manual", "anything-new"]) {
      expect(paymentActivity(success, { status }).state).toBe("waiting");
    }
    expect(paymentActivity(success, { status: "paid" }).state).toBe("success");
  });
  it("prioritises the current pending or failed attempt over old paid data", () => {
    expect(paymentActivity(pending, { status: "paid" }).state).toBe("working");
    expect(paymentActivity(error, { status: "paid" }).state).toBe("error");
    expect(paymentActivity(success, { status: "failed" }).state).toBe("error");
  });
  it("uses the internal send response rather than a click to mark a transfer recorded", () => {
    expect(internalSendActivity(idle).state).toBe("idle");
    expect(internalSendActivity(pending).state).toBe("working");
    expect(internalSendActivity(error).state).toBe("error");
    expect(internalSendActivity(success)).toEqual({ state: "success", label: "Transfer recorded" });
  });
});
