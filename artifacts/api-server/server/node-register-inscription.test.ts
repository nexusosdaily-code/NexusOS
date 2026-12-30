/**
 * node-register-inscription.test.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Node registration is not a financial record, so the NODE_REGISTER bridge
 * event queued for Bitcoin inscription must not carry the owner's username,
 * user ID (via the node key), wallet address or name-derived Ψ channel.
 * Synthetic data only — no database access.
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import {
  btcBridge,
  buildNodeRegisterEvent,
  buildInscriptionContent,
} from "./btc-bridge-service";

const SYNTHETIC = {
  userId: "synthetic-user-7f3a",
  username: "synthetic_owner_name",
  wallet: "bc1qsyntheticwalletaddressxxxxxxxxxxxxxxxx",
  psi: "Ψ(41,77,V)",
  nodeRowId: "00000000-0000-4000-8000-000000000abc",
};

afterEach(() => vi.restoreAllMocks());

describe("NODE_REGISTER bridge event", () => {
  it("contains only the opaque row reference and coarse spectral fields", () => {
    const event = buildNodeRegisterEvent({
      nodeRowId: SYNTHETIC.nodeRowId,
      band: "GREEN",
      wavelengthNm: "540.12345",
    });
    expect(event).toEqual({
      type: "NODE_REGISTER",
      ref: `node-${SYNTHETIC.nodeRowId}`,
      triggeredBy: "network",
      data: { band: "GREEN", wavelength: "540.1235 nm", network: "WNSP Spectral Mesh" },
    });
  });

  it("drops identity, wallet and Ψ fields even if a caller passes them", async () => {
    const queued: unknown[] = [];
    vi.spyOn(btcBridge, "queueEvent").mockImplementation(async (e) => {
      queued.push(e);
      return { id: 1, content: "", psi: "" };
    });
    await btcBridge.triggerFromNodeRegister({
      nodeRowId: SYNTHETIC.nodeRowId,
      band: "GREEN",
      wavelengthNm: "540",
      // Simulate a careless future caller passing extra fields.
      ...({
        nodeId: `${SYNTHETIC.userId}-my-node`,
        walletAddress: SYNTHETIC.wallet,
        triggeredBy: SYNTHETIC.username,
        psiChannel: SYNTHETIC.psi,
      } as object),
    });
    expect(queued).toHaveLength(1);
    const serialised = JSON.stringify(queued[0]);
    const content = buildInscriptionContent(queued[0] as any);
    for (const secret of [SYNTHETIC.userId, SYNTHETIC.username, SYNTHETIC.wallet, SYNTHETIC.psi]) {
      expect(serialised).not.toContain(secret);
      expect(content).not.toContain(secret);
    }
    expect(Object.keys((queued[0] as any).data).sort()).toEqual(["band", "network", "wavelength"]);
  });

  it("route hook passes no username, wallet, node key or Ψ channel", () => {
    const src = readFileSync(join(__dirname, "routes.ts"), "utf8");
    const start = src.indexOf("btcBridge.triggerFromNodeRegister(");
    expect(start).toBeGreaterThan(-1);
    const call = src.slice(start, src.indexOf("})", start));
    expect(call).toContain("nodeRowId:");
    for (const forbidden of ["username", "walletAddress", "nodeKey", "psiChannel", "user?.", "user!."]) {
      expect(call).not.toContain(forbidden);
    }
  });
});
