import { describe, expect, it } from "vitest";
import { wlsFileActivity, wlsSenderRequestStatus } from "./wls-file-activity";
import type { WlsFileOperation } from "@shared/wls-file-execution";

const operation = (state: WlsFileOperation["state"]) => ({ state, verifiedAt: null, acknowledgedAt: null } as WlsFileOperation);

describe("WLS file activity evidence", () => {
  it("distinguishes a waiting request, transfer work, verification and failure", () => {
    expect(wlsFileActivity(operation("requested"))).toEqual({ state: "waiting", label: "Waiting for acceptance" });
    expect(wlsFileActivity(operation("accepted"), { progress: 50, status: "transferring" }).state).toBe("working");
    expect(wlsFileActivity(operation("accepted"), { progress: 100, status: "Verifying file", verifying: true }).state).toBe("verifying");
    expect(wlsFileActivity(operation("accepted"), { progress: 100, status: "File verification failed", failed: true }).state).toBe("error");
  });

  it("does not conflate verified bytes with acknowledgement or retain stale 99% work after acknowledgement", () => {
    const stale = { progress: 99, status: "transferring" };
    expect(wlsFileActivity(operation("verified"), stale)).toEqual({ state: "waiting", label: "Verified—awaiting acknowledgement" });
    expect(wlsFileActivity(operation("acknowledged"), stale)).toEqual({ state: "success", label: "Recipient acknowledged" });
    expect(wlsFileActivity(operation("included"), stale)).toEqual({ state: "success", label: "Receipt included" });
    expect(wlsFileActivity(operation("cancelled"), stale)).toEqual({ state: "idle", label: "Cancelled" });
  });

  it("shows reconnection separately from failure or verified delivery", () => {
    const local = { progress: 40, status: "transferring", reconnecting: true };
    expect(wlsFileActivity(operation("accepted"), local)).toEqual({ state: "working", label: "Reconnecting · Keep both tabs open" });
    expect(wlsSenderRequestStatus(operation("accepted"), local).label).toBe("Reconnecting · Keep both tabs open");
    expect(wlsFileActivity(operation("accepted"), { ...local, reconnecting: false }).label).toBe("Transferring");
    expect(wlsFileActivity(operation("accepted"), { ...local, failed: true, status: "Direct connection failed" }).state).toBe("error");
  });

  it("reports the last confirmed stage before cancellation without calling it a delivery", () => {
    const at = "2026-11-21T04:49:00.000Z";
    expect(wlsSenderRequestStatus(operation("requested")).label).toBe("Request created · Waiting for acceptance");
    expect(wlsSenderRequestStatus(operation("accepted")).label).toBe("Accepted · Waiting for peer connection");
    expect(wlsSenderRequestStatus(operation("cancelled")).label).toBe("Cancelled before acceptance");
    expect(wlsSenderRequestStatus({ ...operation("cancelled"), acceptedAt: at }).label).toBe("Cancelled before delivery was verified");
    expect(wlsSenderRequestStatus({ ...operation("cancelled"), acceptedAt: at, verifiedAt: at }).label).toBe("Cancelled before acknowledgement");
  });
});
