import { afterEach, describe, expect, it, vi } from "vitest";
import { submitBundleIntent } from "../lib/spectral-bundle-intent";
import { createHash } from "node:crypto";
import { financeCanonical } from "@shared/internal-finance";

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/lib/queryClient", () => ({ apiRequest: mocks.request }));
afterEach(() => { sessionStorage.clear(); vi.resetAllMocks(); });
function success(_method: string, _path: string, body: any) {
  const hash=(v:unknown)=>createHash("sha256").update(financeCanonical(v)).digest("hex");
  const [w,f=""]=body.nxtAmount.split("."),n=BigInt(w)*100000000n+BigInt(f.padEnd(8,"0"));
  const round=(a:bigint,b:bigint)=>(2n*a+b)/(2n*b),sats=round(n*1000n,100000000n),issuance=round(sats*6600000000000n*2n,300000000n);
  const record={version:2,domain:"NEXUS_PUBLIC_ADAPTER_FINANCE/2",receiptId:crypto.randomUUID(),operation:"bundle",
    recordedAt:"2030-01-01T00:00:00.000Z",from:"NXT-OWNER",to:null,amountUnits:String(n),asset:"NXT",feeUnits:"0",sourceCommitment:"a".repeat(64),
    authorisation:{kind:"authenticated_wallet_owner",requestDigest:hash({requestId:body.idempotencyKey,nxtUnits:String(n)})},
    effects:[{address:"NXT-OWNER",asset:"NXT",account:"available",deltaUnits:String(-n)},{address:"NXT-OWNER",asset:"NXT",account:"bundle_collateral",deltaUnits:String(n)},
      {address:"NXT-OWNER",asset:"WNUSD",account:"available",deltaUnits:String(issuance)}],
    terms:{internalSatsPerNxt:"1000",externalSettlement:false,btcUsdUnits8:"6600000000000",satsEquivalent:String(sats),issuanceUnits8:String(issuance),
      collateralRatioPercent:"150",rounding:"nonnegative-half-up",satsCustody:"0",runeCustody:"0"}};
  const nonce="e".repeat(64),unsigned={version:1,blockNumber:1,receiptId:record.receiptId,commitment:hash({nonce,receipt:record}),previousHash:"0".repeat(64)};
  return Promise.resolve({ json: async () => ({
    ok: true, requestId: body.idempotencyKey, bundle: { id: "bundle" }, positionId: "position", receiptId: "receipt",
    publicEvidence:{version:2,kind:"internal_finance",record,nonce,block:{...unsigned,hash:hash(unsigned)}},verification:{commitment:"a".repeat(64)},
  }) });
}
describe("bundle submission retry identity", () => {
  it("retains one intent through network, server and unreadable confirmations, then retires it on success", async () => {
    mocks.request.mockRejectedValueOnce(new Error("HTTP lost"))
      .mockRejectedValueOnce(new Error("503: unknown outcome"))
      .mockResolvedValueOnce({ json: async () => { throw new Error("Truncated JSON"); } })
      .mockImplementation(success);
    await expect(submitBundleIntent("a", "12.12345678", true)).rejects.toThrow("HTTP lost");
    await expect(submitBundleIntent("a", "12.12345678", true)).rejects.toThrow("503");
    await expect(submitBundleIntent("a", "12.12345678", true)).rejects.toThrow("Truncated");
    await submitBundleIntent("a", "12.12345678", true);
    const bodies = mocks.request.mock.calls.map(call => call[2]);
    expect(new Set(bodies.map(body => body.idempotencyKey)).size).toBe(1);
    expect(bodies[0]).toMatchObject({ nxtAmount: "12.12345678", runesAmount: 0, satsAmount: 0 });
    await submitBundleIntent("a", "12.12345678", true);
    expect(mocks.request.mock.calls[4][2].idempotencyKey).not.toBe(bodies[0].idempotencyKey);
  });
  it("isolates account and amount changes while preserving pending intents and equivalent decimals", async () => {
    mocks.request.mockRejectedValue(new Error("Unknown"));
    for (const [user, amount] of [["a", "10"], ["b", "10"], ["a", "11"], ["a", "10.00000000"]]) {
      await expect(submitBundleIntent(user, amount, true)).rejects.toThrow();
    }
    const keys = mocks.request.mock.calls.map(call => call[2].idempotencyKey);
    expect(new Set(keys.slice(0, 3)).size).toBe(3);
    expect(keys[3]).toBe(keys[0]);
  });
  it("keeps incomplete or mismatched success responses recoverable", async () => {
    mocks.request.mockResolvedValueOnce({ json: async () => ({ ok: true, bundle: { id: "bundle" } }) })
      .mockImplementation(success);
    await expect(submitBundleIntent("a", "10", true)).rejects.toThrow("incomplete");
    await submitBundleIntent("a", "10", true);
    expect(mocks.request.mock.calls[1][2]).toEqual(mocks.request.mock.calls[0][2]);
  });
  it("fails before sending when retry identity storage is unavailable", async () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => null,
      setItem: () => { throw new Error("Storage denied"); },
    });
    try {
      await expect(submitBundleIntent("a", "10", true)).rejects.toThrow("Storage denied");
      expect(mocks.request).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
  it("requires disclosure and retains retry identity for missing public evidence",async()=>{
    await expect(submitBundleIntent("a","10")).rejects.toThrow(/disclosure/);
    expect(mocks.request).not.toHaveBeenCalled();
    mocks.request.mockImplementation(async(_m,_p,b)=>({json:async()=>({ok:true,requestId:b.idempotencyKey,bundle:{id:"bundle"},positionId:"position",receiptId:"receipt"})}));
    await expect(submitBundleIntent("a","10",true)).rejects.toThrow();
    await expect(submitBundleIntent("a","10",true)).rejects.toThrow();
    expect(mocks.request.mock.calls[0][2]).toEqual(mocks.request.mock.calls[1][2]);
  });
});
