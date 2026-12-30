import { describe, expect, it, vi } from "vitest";
import { walletWorkflowFor, assertMonetarySqlAllowed, installMonetaryPoolBoundary, isPausedMonetaryRequest,
  MonetaryVerificationRequired, MONETARY_TABLES, nonFinancialWalletWaveBlockAppend, verifiedPosting } from "./monetary-policy";
import { ELECTION_RECORD_BLOCK_INSERT, electionRecordDigest } from "./governance/wallet-wave-block";
import { monetaryDigest, nxtUnits, reviewMonetarySegment } from "./monetary-verification";
import { randomUUID } from "node:crypto";
import { monetaryRouteInventory } from "../../../scripts/audit-monetary-coverage";
import express from "express";
import { createServer } from "node:http";
import { monetaryRequestBoundary,monetaryReceiptOwnerBoundary } from "./monetary-policy";

describe("mandatory monetary boundary", () => {
  it("rejects stale-tab identity reads before loading any private receipt",async()=>{
    const app=express(),called=vi.fn();
    app.use((req,_res,next)=>{req.user={id:"current-owner"} as any;next();});
    app.get("/receipts",monetaryReceiptOwnerBoundary,(_req,res)=>{called();res.json({receipts:[]});});
    const server=createServer(app);
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    try{
      const {port}=server.address() as {port:number},url=`http://127.0.0.1:${port}/receipts`;
      for(const owner of ["","stale-owner"]){
        const r=await fetch(url,{headers:{"X-Monetary-Owner":owner}});
        expect(r.status).toBe(409);expect(r.headers.get("cache-control")).toBe("no-store");
        expect(called).not.toHaveBeenCalled();
      }
      expect((await fetch(url,{headers:{"X-Monetary-Owner":"current-owner"}})).status).toBe(200);
      expect(called).toHaveBeenCalledTimes(1);
    }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
  });
  it("requires an explicit disposition for every discovered monetary route candidate",()=>{
    const inventory=monetaryRouteInventory();
    expect(inventory.length).toBeGreaterThan(100);
    expect(inventory.filter(row=>row.state==="review_candidate")).toEqual([]);
    expect(inventory.filter(row=>row.state==="integrated").map(row=>row.route).sort()).toEqual([
      "/api/files/upload","/api/keys","/api/lightning/verified-payments/:id/:action","/api/secure-documents",
      "/api/secure-documents/:docId/read","/api/spectral-bundles/create","/api/verified-sats-staking"]);
  });
  it("rejects native HTTP submissions before legacy handlers or providers execute",async()=>{
    const app=express(),called=vi.fn();
    app.use(monetaryRequestBoundary);
    app.post("/api/lightning/pay",(_req,res)=>{called();res.json({ok:true});});
    app.get("/api/lightning/invoice/:hash",(_req,res)=>{called();res.json({ok:true});});
    const server=createServer(app);
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    try{
      const {port}=server.address() as {port:number};
      for(const [method,route] of [["POST","/api/lightning/pay"],["POST","/api/lightning/verified-pay"],["HEAD","/api/lightning/invoice/synthetic"]]){
        const response=await fetch(`http://127.0.0.1:${port}${route}`,{method});
        expect(response.status).toBe(423);
        expect(response.headers.get("cache-control")).toBe("no-store");
        if(method!=="HEAD")expect(await response.json()).toMatchObject({code:"MONETARY_VERIFICATION_REQUIRED"});
      }
      expect(called).not.toHaveBeenCalled();
    }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
  });
  it.each(MONETARY_TABLES)("holds writes to %s outside the receipt transaction", table => {
    const moneyColumn=table==="lightning_wallets"?"sats_balance":"balance";
    for (const query of [`UPDATE "${table}" SET balance=$1`, `INSERT INTO public."${table}"(${moneyColumn}) VALUES($1)`,
      `DELETE FROM ${table}`, `/* context */ TRUNCATE TABLE ${table}`]) {
      expect(() => assertMonetarySqlAllowed(query,["100"])).toThrow(MonetaryVerificationRequired);
    }
    expect(() => assertMonetarySqlAllowed(`SELECT * FROM ${table} FOR UPDATE`)).not.toThrow();
  });
  it("does not hold general nonfinancial logging or profile changes", () => {
    expect(() => assertMonetarySqlAllowed("INSERT INTO audit_logs (id) VALUES ($1)")).not.toThrow();
    expect(() => assertMonetarySqlAllowed("UPDATE users SET last_seen=now()")).not.toThrow();
  });
  it("permits one exact zero-value WALLET_WAVE message/receipt block append without granting monetary authority", async () => {
    const content = 'WALLET_WAVE[v1]:{"commitment":"abc","kind":"private-communication"}';
    const params = [42, content, 630.98, "Ψ(160,0,H)", 3.15e-19, 3.5e-36, 4.75e14, "Ψ(160,0,H)",
      JSON.stringify([{ type: "WALLET_WAVE", digest: electionRecordDigest(content) }])];
    await nonFinancialWalletWaveBlockAppend(ELECTION_RECORD_BLOCK_INSERT, params, async () => {
      expect(() => assertMonetarySqlAllowed("UPDATE wallets SET balance=0")).toThrow(MonetaryVerificationRequired);
      expect(() => assertMonetarySqlAllowed(ELECTION_RECORD_BLOCK_INSERT, params)).not.toThrow();
      expect(() => assertMonetarySqlAllowed(ELECTION_RECORD_BLOCK_INSERT, params)).toThrow(MonetaryVerificationRequired);
    });
    expect(() => assertMonetarySqlAllowed(ELECTION_RECORD_BLOCK_INSERT, params)).toThrow(MonetaryVerificationRequired);
    const badType = [...params.slice(0, 8), JSON.stringify([{ type: "COMMUNITY_ELECTION", digest: electionRecordDigest(content) }])];
    await expect(nonFinancialWalletWaveBlockAppend(ELECTION_RECORD_BLOCK_INSERT, badType, async () => {})).rejects.toThrow(MonetaryVerificationRequired);
  });
  it("permits zero-only provisioning and PIN protection but never a funded opening or upsert credit",()=>{
    expect(()=>assertMonetarySqlAllowed("INSERT INTO wallets (user_id,balance) VALUES ($1,$2) RETURNING id",["a","0"])).not.toThrow();
    expect(()=>assertMonetarySqlAllowed("INSERT INTO lightning_wallets (user_id,sats_balance) VALUES ($1,0) ON CONFLICT DO NOTHING",["a"])).not.toThrow();
    expect(()=>assertMonetarySqlAllowed("UPDATE wallets SET wallet_pin=$1,pin_set=$2 WHERE user_id=$3",["hash",true,"a"])).not.toThrow();
    for(const query of ["INSERT INTO wallets (user_id,balance) VALUES ($1,$2)",
      "INSERT INTO wallets (user_id,balance) VALUES ($1,0) ON CONFLICT(id) DO UPDATE SET balance=100",
      "UPDATE wallets SET wallet_pin=$1,pin_set=$2,balance=$3 WHERE id=$4"]) {
      expect(()=>assertMonetarySqlAllowed(query,["a","100"])).toThrow();
    }
  });
  it("propagates only a short-lived code-owned scope, not sibling async jobs", async () => {
    let late!: () => void;
    let finished!: Promise<void>;
    await verifiedPosting(async () => {
      expect(() => assertMonetarySqlAllowed("UPDATE wallets SET balance=0")).not.toThrow();
      finished = new Promise<void>(resolve => {
        late = () => { expect(() => assertMonetarySqlAllowed("UPDATE wallets SET balance=0")).toThrow(); resolve(); };
      });
    });
    late(); await finished;
    expect(() => assertMonetarySqlAllowed("UPDATE wallets SET balance=0")).toThrow();
  });
  it("covers pool, promise-client, callback-client, and callback-query interfaces", async () => {
    const write = vi.fn(async () => ({ rows: [] }));
    const client = { query: write };
    const pool = { query: write, connect(callback?: any): any {
      if (callback) { callback(null, client, () => {}); return; }
      return Promise.resolve(client);
    } };
    installMonetaryPoolBoundary(pool);
    await expect(pool.query("INSERT INTO wallets VALUES(1)" as never)).rejects.toThrow();
    await expect((await pool.connect()).query({ text: "UPDATE lightning_wallets SET sats_balance=0" })).rejects.toThrow();
    await new Promise<void>(resolve => pool.connect((_e: any, c: any) =>
      c.query("DELETE FROM transactions", (error: any) => { expect(error.code).toBe("MONETARY_VERIFICATION_REQUIRED"); resolve(); })));
    expect(write).not.toHaveBeenCalled();
    await verifiedPosting(() => pool.query("UPDATE wallets SET balance=0" as never));
    expect(write).toHaveBeenCalledTimes(1);
  });
  it("reads Drizzle-style (config, values) parameters with pg.Query precedence", async () => {
    const write = vi.fn(async () => ({ rows: [] }));
    const pool = { query: write, connect: () => Promise.resolve({ query: write }) };
    installMonetaryPoolBoundary(pool);
    const insertWallet = `insert into "wallets" ("id", "user_id", "address", "balance", "locked_balance", "wallet_pin", "pin_set", "created_at", "updated_at") values (default, $1, $2, $3, default, default, default, default, default) returning "id"`;
    await expect(pool.query({ text: insertWallet, rowMode: "array" }, ["u1", "NXT-123", "0"])).resolves.toEqual({ rows: [] });
    expect(write).toHaveBeenCalledTimes(1);
    await expect(pool.query({ text: insertWallet, rowMode: "array" }, ["u1", "NXT-123", "100"])).rejects.toMatchObject({ code: "MONETARY_VERIFICATION_REQUIRED" });
    await expect(pool.query({ text: insertWallet, values: ["u1", "NXT-123", "0"] }, ["u1", "NXT-123", "100"])).rejects.toMatchObject({ code: "MONETARY_VERIFICATION_REQUIRED" });
    expect(write).toHaveBeenCalledTimes(1);
  });
  it.each([
    "/api/wallet/transfer", "/api/lightning/pay", "/api/lightning/queue/retry/1", "/api/staking/stake",
    "/api/lightning/unstake/id", "/api/lightning/extend/id", "/api/wnusd/redeem", "/api/wsats/mint",
    "/api/airdrop/claim/id", "/api/rune/claim/id", "/api/rune-swap/sats-to-rune",
    "/api/btc/broadcast", "/api/btc-bridge/inscribe-manual", "/api/fractal/inscribe",
    "/api/contracts/id/executions", "/api/app/slug/run", "/api/campaign/donate",
    "/api/p2p/tips", "/api/p2p/orders/id/action", "/api/p2p/listings/id/buy",
    "/api/blockchain/mine", "/api/blockchain/transact", "/api/blockchain-auditor/trigger",
    "/api/admin/fix-ln-balance", "/api/admin/orders/id", "/api/admin/founding-owner-gift",
  ])("pauses %s before provider submission or financial success", path => {
    expect(isPausedMonetaryRequest("POST", path)).toBe(true);
    expect(isPausedMonetaryRequest("POST", path.toUpperCase())).toBe(true);
  });
  it("reopens only the exact converted service-fee actions", () => {
    for (const path of ["/api/keys", "/api/files/upload", "/api/secure-documents", "/api/secure-documents/id/read"]) {
      expect(isPausedMonetaryRequest("POST", path)).toBe(false);
    }
    for (const path of ["/api/secure-documents/id/verify", "/api/files/upload/x", "/api/secure-documents/id/read/x", "/api/secure-documents/a/b/read"]) {
      expect(isPausedMonetaryRequest("POST", path)).toBe(true);
    }
    expect(isPausedMonetaryRequest("GET", "/api/service-fees/quote")).toBe(false);
  });
  it("points every closed legacy balance route to the matching Wallet tab", () => {
    expect(walletWorkflowFor("/api/staking/unstake").url).toBe("/lightning?tab=stake");
    expect(walletWorkflowFor("/api/lightning/unstake/1").url).toBe("/lightning?tab=stake");
    expect(walletWorkflowFor("/api/nxt-fb/swap").url).toBe("/lightning?tab=swap");
    expect(walletWorkflowFor("/api/rune-swap/sats-to-rune").url).toBe("/lightning?tab=swap");
    expect(walletWorkflowFor("/api/btc/deposit/claim").url).toBe("/lightning?tab=receive");
    expect(walletWorkflowFor("/api/lightning/pay").url).toBe("/lightning?tab=transmit");
    for (const path of ["/api/wallet/transfer", "/api/lightning/tip", "/api/lightning/send", "/api/campaign/donate", "/api/app/x/run"])
      expect(walletWorkflowFor(path).url).toBe("/lightning?tab=send");
  });
  it("keeps reads and ordinary communication available, holds settlement-by-GET", () => {
    for (const path of ["/api/lightning/invoice/check", "/api/lightning/invoice/hash"]) {
      expect(isPausedMonetaryRequest("GET", path)).toBe(true);
    }
    expect(isPausedMonetaryRequest("GET", "/api/wallet/balance")).toBe(false);
    expect(isPausedMonetaryRequest("HEAD", "/api/lightning/invoice/hash")).toBe(true);
    expect(isPausedMonetaryRequest("POST", "/api/messages/send")).toBe(false);
    expect(isPausedMonetaryRequest("POST", "/api/spectral-db/encode-preview")).toBe(false);
    expect(isPausedMonetaryRequest("POST", "/api/spectral-bundles/create")).toBe(false);
  });
  it("blocks new external reservations but retains exact existing-obligation actions", () => {
    const id = randomUUID();
    for (const path of ["/api/lightning/verified-pay", "/API/LIGHTNING/VERIFIED-PAY/"])
      expect(isPausedMonetaryRequest("POST",path)).toBe(true);
    for (const action of ["submit","reconcile","include"]) {
      expect(isPausedMonetaryRequest("POST",`/api/lightning/verified-payments/${id}/${action}`)).toBe(false);
      expect(isPausedMonetaryRequest("GET",`/api/lightning/verified-payments/${id}/${action}`)).toBe(false); // No GET handler exists.
    }
    for (const action of ["retry","refund","pay"]) {
      expect(isPausedMonetaryRequest("POST",`/api/lightning/verified-payments/${id}/${action}`)).toBe(true);
    }
    expect(isPausedMonetaryRequest("POST","/api/lightning/pay")).toBe(true);
    expect(isPausedMonetaryRequest("POST","/api/lightning/send-to-ln-address")).toBe(true);
  });
});

describe("canonical NexusOS financial commitments", () => {
  it("preserves sub-NXT and above-safe-integer units, rejects rounding and prefixes", () => {
    expect(nxtUnits("0.00000001")).toBe("1");
    expect(nxtUnits("999999999999.12345678")).toBe("99999999999912345678");
    for (const bad of ["1.000000001", "1x", "-1", "1e8"]) expect(() => nxtUnits(bad)).toThrow();
    expect(monetaryDigest({ b: "2", a: "1" })).toBe(monetaryDigest({ a: "1", b: "2" }));
    expect(() => monetaryDigest({ amount: .1 })).toThrow();
  });
  function block(previousHash = "0".repeat(64), block_number = 0) {
    const unsigned = { version: 1, blockNumber:block_number, receiptId: randomUUID(), commitment: "a".repeat(64), previousHash };
    const body = { ...unsigned, hash: monetaryDigest(unsigned) };
    return { block_number, body, content: `NEXUS_MONETARY_V1:${JSON.stringify(body)}`, tx_count: 1,
      nxt_reward: "0.00000000", transactions: [body.receiptId] };
  }
  it("checks actual membership, uniqueness, zero rewards and every segment link", () => {
    const a = block(), b = block(a.body.hash, 2);
    expect(reviewMonetarySegment([a,b]).size).toBe(2);
    for (const changed of [
      [{ ...a, tx_count: 0 }, b], [a, { ...b, transactions: [] }],
      [a, { ...b, nxt_reward: "1.00000000" }], [b], [a,a],
      [{ ...a, content: a.content.replace('"version":1', '"version":2') }, b],
    ]) expect(() => reviewMonetarySegment(changed)).toThrow();
  });
});
