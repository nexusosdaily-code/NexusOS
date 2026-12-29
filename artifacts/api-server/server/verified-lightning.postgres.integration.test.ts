import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { bech32 } from "bech32";
import { SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import * as schema from "@shared/schema";
import { verifiedLightningService, lightningInvoiceUnits } from "./verified-lightning";
import { installMonetaryPoolBoundary } from "./monetary-policy";
import { createVerifiedBlinkProvider } from "./verified-lightning-provider";
import { bitcoinFundingService, fundingOwnerBinding, publicBitcoinReceipts } from "./external-funding";
import { assertNewExternalSpendingApproved } from "./external-spending-gate";
import { verifiedPosting } from "./monetary-policy";
import { createInternalFinance } from "./internal-finance";
import { appendMonetaryReceipt } from "./monetary-verification";
import { EXTERNAL_FUNDING_NOTICE } from "@shared/external-funding";

// Exercise the dormant funded path only in disposable PostgreSQL. Production
// has no flag or injectable policy to open the code-owned release gate.
vi.mock("./external-spending-gate", () => ({ assertNewExternalSpendingApproved: vi.fn() }));

let pool: pg.Pool, directory: string, started = false, service: ReturnType<typeof verifiedLightningService>;
let open = 0, failIntent = false, failInclusion = false, failSettlement = false, loseCommit = false, proof: any, sequence = 0;
let funding: ReturnType<typeof bitcoinFundingService>, fundingProof: any;
const incoming = vi.fn();
const owner = randomUUID(), other = randomUUID(), account = "synthetic-btc-account";
const submit = vi.fn(), read = vi.fn(), lookup = vi.fn();
function invoice(prefix = "lnbc1u", hash?: string) {
  const preimage = (++sequence).toString(16).padStart(64, "0");
  const paymentHash = hash ?? createHash("sha256").update(Buffer.from(preimage, "hex")).digest("hex");
  const bolt11 = bech32.encode(prefix, [...Array(7).fill(0),1,1,20,
    ...bech32.toWords(Buffer.from(paymentHash, "hex")), ...Array(104).fill(0)], 20000);
  return { preimage, paymentHash, bolt11 };
}
function input(i = invoice()) {
  proof = { provider: "blink", account, reference: "synthetic-payment", network: "bitcoin-mainnet",
    direction: "SEND", invoice: i.bolt11, paymentHash: i.paymentHash, amountSats: "100", feeSats: "2",
    outcome: "paid", definitive: false, preimage: i.preimage };
  return { requestId: randomUUID(), bolt11: i.bolt11, feeReserveSats: "10" };
}
const hostEnv = Object.fromEntries(["PATH","HOME","TMPDIR","LANG","LC_ALL","NIX_PATH","NIX_CONFIG"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]!]));
beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "verified-ln-pg-"));
  execFileSync("initdb", ["-D",join(directory,"data"),"-A","trust","--no-locale","-U",userInfo().username], { env: hostEnv, stdio: "pipe" });
  execFileSync("pg_ctl", ["-D",join(directory,"data"),"-l",join(directory,"postgres.log"),
    "-o",`-h '' -k ${directory} -p 55446 -c max_connections=12`,"-w","start"], { env: hostEnv, stdio: "pipe" });
  started = true;
  pool = new pg.Pool({ host: directory, port: 55446, user: userInfo().username, database: "postgres", password: "", max: 3 });
  const dialect = new PgDialect();
  const literal = (v: any): string => typeof v === "string" ? `'${v.replaceAll("'","''")}'` :
    typeof v === "object" ? `'${JSON.stringify(v).replaceAll("'","''")}'` : String(v);
  for (const table of [schema.users,schema.wallets,schema.lightningWallets,schema.lightningTransactions,schema.auditLogs,schema.blockchainBlocks,
    schema.satsStakes,schema.wnusdPositions,schema.wnusdTransactions,schema.transactions,
    schema.externalFundingSources,schema.externalPaymentHolds]) {
    const config = getTableConfig(table);
    const columns = config.columns.map(col => {
      let d = "";
      if (col.default !== undefined) {
        if (col.default instanceof SQL) {
          const q = dialect.sqlToQuery(col.default);
          d = " DEFAULT " + q.sql.replace(/\$(\d+)/g, (_s,n) => literal(q.params[Number(n)-1]));
        } else d = " DEFAULT " + literal(col.default);
      }
      return `"${col.name}" ${col.getSQLType()}${col.primary ? " PRIMARY KEY" : ""}${col.notNull ? " NOT NULL" : ""}${col.isUnique ? " UNIQUE" : ""}${d}`;
    });
    await pool.query(`CREATE TABLE "${config.name}" (${columns.join(",")})`);
    for (const constraint of config.checks) {
      await pool.query(`ALTER TABLE "${config.name}" ADD CONSTRAINT "${constraint.name}" CHECK (${dialect.sqlToQuery(constraint.value).sql})`);
    }
    for (const idx of config.indexes) {
      if (idx.config.unique) await pool.query(`CREATE UNIQUE INDEX "${idx.config.name}" ON "${config.name}" (${idx.config.columns.map((col: any) => `"${col.name}"`).join(",")})`);
    }
  }
  await pool.query(`CREATE TABLE lightning_payment_queue(id serial PRIMARY KEY,user_id varchar(36),tx_id integer,invoice text,amount_sats bigint,status text)`);
  // Execute the exact scoped development DDL against disposable PostgreSQL too.
  // Twice proves idempotence; constraints/index definitions also come from schema above.
  const migration = readFileSync("migrations/20261127_external_bitcoin_entitlements.sql","utf8");
  await pool.query(migration); await pool.query(migration);
  const connect = pool.connect.bind(pool);
  const instrumented = { async connect() {
    const c = await connect();
    return { release: () => c.release(), async query(...args: any[]) {
      const text = typeof args[0] === "string" ? args[0] : args[0]?.text ?? "";
      if (text === "BEGIN") open++;
      if (text === "COMMIT" || text === "ROLLBACK") open = Math.max(0, open-1);
      if (failIntent && /INSERT INTO audit_logs/.test(text) && args[1]?.[2] === "verified_lightning_intent_v1") throw new Error("Synthetic intent failure");
      // Target the original private inclusion, not mandatory public entitlement
      // receipts inside the settlement transaction.
      if (failInclusion && typeof args[0] === "string" && text.startsWith("SELECT id FROM audit_logs WHERE id=")) throw new Error("Synthetic inclusion failure");
      if (failSettlement && /UPDATE audit_logs SET details/.test(text) &&
          String(args[1]?.[1]).includes('"state":"settled"')) throw new Error("Synthetic settlement persistence failure");
      const result = await (c.query as any)(...args);
      if (loseCommit && text === "COMMIT") { loseCommit = false; throw new Error("Lost COMMIT confirmation"); }
      return result;
    } } as unknown as pg.PoolClient;
  } };
  installMonetaryPoolBoundary(pool);
  service = verifiedLightningService(instrumented, {
    account: lookup, submit, reader: { outgoingLightning: read, bitcoinTransaction: vi.fn() },
  });
  funding = bitcoinFundingService(instrumented, {account: lookup, incoming});
});
afterAll(async () => {
  await pool?.end();
  if (started) execFileSync("pg_ctl", ["-D",join(directory,"data"),"-m","immediate","-w","stop"], { env: hostEnv, stdio: "pipe" });
  if (directory) rmSync(directory,{recursive:true,force:true});
});
beforeEach(async () => {
  failIntent = failInclusion = failSettlement = loseCommit = false; open = 0;
  await pool.query("TRUNCATE users,wallets,lightning_wallets,lightning_transactions,audit_logs,blockchain_blocks,lightning_payment_queue,external_funding_sources,external_payment_holds,sats_stakes,wnusd_positions,wnusd_transactions,transactions RESTART IDENTITY");
  await pool.query("INSERT INTO users(id,username,password_hash,is_active) VALUES($1,'fixture','synthetic',true),($2,'other','synthetic',true)",[owner,other]);
  // Zero provisioning is allowed by the real guard. Synthetic initial balances
  // are fixture setup, not an application path exempted from that guard.
  const { verifiedPosting } = await import("./monetary-policy");
  await verifiedPosting(() => pool.query(`INSERT INTO lightning_wallets(user_id,sats_balance,total_withdrawn,total_deposited)
    VALUES($1,1000000,0,1000000),($2,1000000,0,1000000)`,[owner,other]));
  await verifiedPosting(() => pool.query("INSERT INTO wallets(user_id,address) VALUES($1,'NXT-OWNER'),($2,'NXT-OTHER')", [owner,other]));
  vi.mocked(assertNewExternalSpendingApproved).mockReset().mockImplementation(() => undefined);
  lookup.mockReset().mockImplementation(async () => { expect(open).toBe(0); return account; });
  submit.mockReset().mockImplementation(async () => { expect(open).toBe(0); });
  read.mockReset().mockImplementation(async () => { expect(open).toBe(0); return structuredClone(proof); });
  incoming.mockReset().mockImplementation(async () => { expect(open).toBe(0); return structuredClone(fundingProof); });
  await fund();
});
async function fund(amountSats = "1000000", user = owner, requestId = randomUUID(), paymentHash = createHash("sha256").update(randomUUID()).digest("hex")) {
  const request = candidate(amountSats,user,requestId,paymentHash);
  return funding.admit(user,request);
}
function candidate(amountSats = "100", user = owner, requestId = randomUUID(), paymentHash = createHash("sha256").update(randomUUID()).digest("hex")) {
  const request = {requestId,paymentHash,amountSats};
  fundingProof = {provider:"blink",account,asset:"BTC",network:"bitcoin-mainnet",direction:"RECEIVE",outcome:"settled",
    paymentHash,amountSats,reference:randomUUID(),ownerBinding:fundingOwnerBinding(user, user === owner ? "NXT-OWNER" : "NXT-OTHER", account, request)};
  return request;
}
async function emptyFunding() {
  await verifiedPosting(() => pool.query("TRUNCATE external_funding_sources,external_payment_holds,audit_logs,blockchain_blocks"));
}
async function wallet() {
  // The new entitlement is independent of the mixed internal wallet.
  expect((await pool.query("SELECT sats_balance::text,total_withdrawn::text FROM lightning_wallets WHERE user_id=$1",[owner])).rows[0])
    .toEqual({sats_balance:"1000000",total_withdrawn:"0"});
  const row = (await pool.query(`SELECT COALESCE(sum(remaining_sats),0)::text AS available FROM external_funding_sources WHERE owner=$1`,[owner])).rows[0];
  return {sats_balance:row.available,total_withdrawn:String(1000000n-BigInt(row.available))};
}

describe("durable verified Lightning flow with mock provider and disposable PostgreSQL", () => {
  it("reserves, submits once outside locks, verifies independently, releases only unused fee and includes", async () => {
    const request = input(), id = await service.prepare(owner,request);
    expect(await wallet()).toEqual({sats_balance:"999890",total_withdrawn:"110"});
    expect(submit).not.toHaveBeenCalled();
    expect((await service.list(owner))[0]).toMatchObject({state:"pending",inclusion:"not_included"});
    await service.submit(owner,id);
    expect(submit).toHaveBeenCalledExactlyOnceWith(account,request.bolt11);
    expect(read).toHaveBeenCalledExactlyOnceWith(account,proof.paymentHash,"blink");
    expect(await wallet()).toEqual({sats_balance:"999898",total_withdrawn:"102"});
    expect((await service.list(owner))[0]).toMatchObject({state:"settled",feeSats:"2",inclusion:"verified"});
    await service.submit(owner,id); await service.reconcile(owner,id);
    expect(submit).toHaveBeenCalledTimes(1); expect(read).toHaveBeenCalledTimes(1);
    expect((await pool.query("SELECT count(*) FROM blockchain_blocks")).rows[0].count).toBe("4");
    expect((await pool.query("SELECT details::text FROM audit_logs")).rows.every(r => !r.details.includes(proof.preimage))).toBe(true);
  });
  it("rolls back the reservation when the durable intent cannot be saved", async () => {
    failIntent = true;
    await expect(service.prepare(owner,input())).rejects.toThrow("Synthetic intent");
    expect(await wallet()).toEqual({sats_balance:"1000000",total_withdrawn:"0"});
    expect((await pool.query("SELECT count(*) FROM lightning_transactions")).rows[0].count).toBe("0");
    expect(submit).not.toHaveBeenCalled();
  });
  it("recovers a lost preparation acknowledgement using the same identity without another debit", async () => {
    const request = input();
    // First COMMIT is the read-only replay lookup; lose the subsequent commit.
    lookup.mockImplementation(async () => { loseCommit = true; return account; });
    await expect(service.prepare(owner,request)).rejects.toThrow("Lost COMMIT");
    const id = await service.prepare(owner,request);
    expect((await service.list(owner))[0].intentId).toBe(id);
    expect(await wallet()).toEqual({sats_balance:"999890",total_withdrawn:"110"});
    expect(submit).not.toHaveBeenCalled();
    await expect(service.prepare(owner,{...request,feeReserveSats:"11"})).rejects.toThrow("different fields");
  });
  it("keeps a crashed send claim held and never resubmits it, even with no provider record", async () => {
    const id = await service.prepare(owner,input());
    loseCommit = true;
    await expect(service.submit(owner,id)).rejects.toThrow("Lost COMMIT");
    read.mockRejectedValue(new Error("No record / timeout"));
    await service.submit(owner,id); await service.reconcile(owner,id);
    expect(submit).not.toHaveBeenCalled();
    expect((await service.list(owner))[0].state).toBe("reconciliation_required");
    expect(await wallet()).toEqual({sats_balance:"999890",total_withdrawn:"110"});
  });
  it("holds timeout and rejected results; later evidence resolves without resending", async () => {
    const id = await service.prepare(owner,input()), paidProof = structuredClone(proof);
    submit.mockRejectedValue(new Error("timeout"));
    proof = {...proof,outcome:"rejected",definitive:true,preimage:undefined};
    await service.submit(owner,id);
    expect((await service.list(owner))[0].state).toBe("reconciliation_required");
    expect(await wallet()).toEqual({sats_balance:"999890",total_withdrawn:"110"});
    proof = paidProof;
    await service.reconcile(owner,id);
    expect((await service.list(owner))[0]).toMatchObject({state:"settled",inclusion:"verified"});
    expect(submit).toHaveBeenCalledTimes(1);
  });
  it("recovers a post-payment persistence crash after a fresh service instance, without another send", async () => {
    const id = await service.prepare(owner,input());
    failSettlement = true;
    await expect(service.submit(owner,id)).rejects.toThrow("persistence");
    expect(await wallet()).toEqual({sats_balance:"999890",total_withdrawn:"110"});
    expect((await pool.query("SELECT status FROM lightning_transactions")).rows[0].status).toBe("processing");
    const recovered = verifiedLightningService(pool, {
      account: lookup, submit, reader: {outgoingLightning:read,bitcoinTransaction:vi.fn()},
    });
    await recovered.submit(owner,id);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(await wallet()).toEqual({sats_balance:"999898",total_withdrawn:"102"});
    expect((await recovered.list(owner))[0]).toMatchObject({state:"settled",inclusion:"verified"});
  });
  it.each([
    ["account","wrong"],["network","signet"],["provider","coinos"],["direction","RECEIVE"],["reference",""],
    ["invoice","lnbc-wrong"],["paymentHash","f".repeat(64)],["amountSats","101"],["amountSats",100],
    ["feeSats",2],["feeSats","0.002"],["feeSats","11"],["feeSats","-1"],["feeSats",undefined],
    ["outcome","pending"],["preimage","f".repeat(64)],
  ])("does not settle mismatched %s evidence (%s)", async (field,value) => {
    const id = await service.prepare(owner,input());
    proof[field] = value;
    await service.submit(owner,id);
    expect((await service.list(owner))[0]).toMatchObject({state:"reconciliation_required",inclusion:"not_included"});
    expect(await wallet()).toEqual({sats_balance:"999890",total_withdrawn:"110"});
  });
  it("recovers inclusion separately after failure, and readback tampering never causes another payment", async () => {
    const id = await service.prepare(owner,input()); failInclusion = true;
    await service.submit(owner,id);
    expect((await service.list(owner))[0]).toMatchObject({state:"settled",inclusion:"reconciliation_required"});
    const settledWallet = await wallet(); failInclusion = false;
    await service.include(owner,id);
    expect((await service.list(owner))[0].inclusion).toBe("verified");
    const { verifiedPosting } = await import("./monetary-policy");
    await verifiedPosting(() => pool.query("UPDATE blockchain_blocks SET transactions='[]'::jsonb"));
    expect((await service.list(owner))[0]).toMatchObject({state:"reconciliation_required",inclusion:"reconciliation_required"});
    await expect(service.include(owner,id)).rejects.toThrow("membership or linkage");
    await service.submit(owner,id);
    expect(submit).toHaveBeenCalledTimes(1); expect(read).toHaveBeenCalledTimes(1);
    expect(await wallet()).toEqual(settledWallet);
  });
  it("serializes more concurrent tabs than pool connections, with one invoice reservation and send", async () => {
    const request = input();
    // The isolated no-lock assertion is tested above. Other concurrent calls
    // can legitimately hold unrelated database transactions during a read.
    lookup.mockResolvedValue(account); submit.mockResolvedValue(undefined); read.mockImplementation(async () => structuredClone(proof));
    const ids = await Promise.all(Array.from({length:12},() => service.prepare(owner,request)));
    expect(new Set(ids).size).toBe(1);
    await Promise.all(ids.map(id => service.submit(owner,id)));
    expect(submit).toHaveBeenCalledTimes(1);
    expect(await wallet()).toEqual({sats_balance:"999898",total_withdrawn:"102"});
    await expect(service.prepare(owner,{...request,requestId:randomUUID()})).rejects.toThrow("already");
    await expect(service.prepare(other,{...request,requestId:randomUUID()})).rejects.toThrow("already");
    expect(await service.list(other)).toEqual([]);
    await expect(service.submit(other,ids[0])).rejects.toThrow("Owned");
  });
  it("checks outgoing restrictions both before reservation and at submission", async () => {
    const request = input();
    await pool.query("UPDATE users SET withdrawals_blocked=true WHERE id=$1",[owner]);
    await expect(service.prepare(owner,request)).rejects.toThrow("locked");
    await pool.query("UPDATE users SET withdrawals_blocked=false WHERE id=$1",[owner]);
    const id = await service.prepare(owner,request);
    await pool.query("UPDATE users SET withdrawals_blocked=true WHERE id=$1",[owner]);
    await expect(service.submit(owner,id)).rejects.toThrow("locked");
    expect(submit).not.toHaveBeenCalled();
    expect((await service.list(owner))[0].state).toBe("pending");
    await pool.query("UPDATE users SET withdrawals_blocked=false,is_active=false WHERE id=$1",[owner]);
    await expect(service.submit(owner,id)).rejects.toThrow("Active account");
    expect(submit).not.toHaveBeenCalled();
  });
  it("retains the founder-held wallet rule and leaves custody destinations untouched", async () => {
    await pool.query("UPDATE users SET username='uncjuddy',lightning_address='synthetic@invalid.test',sweep_btc_address='synthetic-custody' WHERE id=$1",[owner]);
    await expect(service.prepare(owner,input())).rejects.toThrow("locked");
    expect((await pool.query("SELECT lightning_address,sweep_btc_address FROM users WHERE id=$1",[owner])).rows[0])
      .toEqual({lightning_address:"synthetic@invalid.test",sweep_btc_address:"synthetic-custody"});
    expect(submit).not.toHaveBeenCalled();
  });
  it("does not call a changed source a settled payment or re-send to repair it", async () => {
    const id = await service.prepare(owner,input());
    await service.submit(owner,id);
    const { verifiedPosting } = await import("./monetary-policy");
    await verifiedPosting(() => pool.query("UPDATE lightning_transactions SET amount_sats=101"));
    expect((await service.list(owner))[0]).toMatchObject({state:"reconciliation_required",inclusion:"reconciliation_required",feeSats:null});
    await expect(service.include(owner,id)).rejects.toThrow("source mismatch");
    await service.submit(owner,id);
    expect(submit).toHaveBeenCalledTimes(1);
  });
  it("preserves the rolling 500,000-sat limit including ambiguous reservations", async () => {
    const { verifiedPosting } = await import("./monetary-policy");
    await verifiedPosting(() => pool.query(`INSERT INTO lightning_transactions(user_id,type,amount_sats,status)
      VALUES($1,'withdrawal',499950,'unknown')`,[owner]));
    await expect(service.prepare(owner,input())).rejects.toThrow("500,000");
    expect(submit).not.toHaveBeenCalled();
  });
  it("does not adopt an ambiguous legacy invoice, including another invoice with the same hash", async () => {
    const original = invoice(), request = input(invoice("lnbc2u",original.paymentHash));
    const { verifiedPosting } = await import("./monetary-policy");
    await verifiedPosting(() => pool.query(`INSERT INTO lightning_payment_queue(user_id,tx_id,invoice,amount_sats,status)
      VALUES($1,42,$2,100,'unknown')`,[owner,original.bolt11]));
    await expect(service.prepare(owner,request)).rejects.toThrow("already");
    expect((await pool.query("SELECT status FROM lightning_payment_queue")).rows[0].status).toBe("unknown");
    expect(submit).not.toHaveBeenCalled();
  });
});

describe("prospective Bitcoin segregation and independent source evidence", () => {
  it("keeps the real release gate closed even for fully funded owners and avoids provider reads", async () => {
    const actual = await vi.importActual<typeof import("./external-spending-gate")>("./external-spending-gate");
    vi.mocked(assertNewExternalSpendingApproved).mockImplementation(actual.assertNewExternalSpendingApproved);
    lookup.mockClear();
    await expect(service.prepare(owner,input())).rejects.toThrow("closed");
    expect(lookup).not.toHaveBeenCalled(); expect(submit).not.toHaveBeenCalled();
    expect((await pool.query("SELECT count(*) FROM external_payment_holds")).rows[0].count).toBe("0");
  });
  it("cannot reserve using internal issuance/conversion balances or inflated deposit counters", async () => {
    await emptyFunding();
    await verifiedPosting(() => pool.query("UPDATE lightning_wallets SET sats_balance=9000000000000000,total_deposited=9000000000000000"));
    await expect(service.prepare(owner,input())).rejects.toThrow("Insufficient independently verified Bitcoin funding");
    expect((await pool.query("SELECT count(*) FROM lightning_transactions")).rows[0].count).toBe("0");
    expect(submit).not.toHaveBeenCalled();
  });
  it("cannot reserve from an actual founding-rate NXT conversion, even after internal transfer", async () => {
    await emptyFunding();
    const treasuryUser="00000000-0000-4000-8000-0000005e5e7e";
    await pool.query("INSERT INTO users(id,username,password_hash,role,is_active) VALUES($1,'orbital-public-reserve','!sign-in-disabled','system',false)",[treasuryUser]);
    await verifiedPosting(async () => {
      await pool.query("UPDATE wallets SET balance=1 WHERE user_id=$1",[owner]);
      await pool.query("UPDATE lightning_wallets SET sats_balance=0,total_deposited=0");
      // Conversions are paid from the public reserve, never from deposits.
      await pool.query("INSERT INTO wallets(user_id,address) VALUES($1,'NXT-PUBLIC-RESERVE')",[treasuryUser]);
      await pool.query("INSERT INTO lightning_wallets(user_id,sats_balance,total_withdrawn,total_deposited) VALUES($1,5000,0,0)",[treasuryUser]);
    });
    const finance=createInternalFinance(pool);
    const swap=await finance.quote(owner,{intent:{operation:"swap",direction:"nxt_to_sats",amountUnits:"100000000"},confirmPublic:true});
    expect((await finance.post(owner,{quoteId:swap.quoteId,requestId:randomUUID(),confirmPublic:true})).outcome).toBe("posted");
    expect((await pool.query("SELECT sats_balance::text,total_deposited::text FROM lightning_wallets WHERE user_id=$1",[owner])).rows[0])
      .toEqual({sats_balance:"995",total_deposited:"0"});
    await expect(service.prepare(owner,input())).rejects.toThrow("Insufficient independently verified Bitcoin funding");
    const transfer=await finance.quote(owner,{intent:{operation:"transfer",asset:"SATS",recipient:"NXT-OTHER",amountUnits:"500"},confirmPublic:true});
    expect((await finance.post(owner,{quoteId:transfer.quoteId,requestId:randomUUID(),confirmPublic:true})).outcome).toBe("posted");
    await expect(service.prepare(other,input())).rejects.toThrow("Insufficient independently verified Bitcoin funding");
    expect((await pool.query("SELECT count(*) FROM external_payment_holds")).rows[0].count).toBe("0");
    expect(submit).not.toHaveBeenCalled();
  });
  it("spends the entitlement without requiring or moving mixed internal sats", async () => {
    await verifiedPosting(() => pool.query("UPDATE lightning_wallets SET sats_balance=0,total_deposited=0 WHERE user_id=$1", [owner]));
    const id = await service.prepare(owner,input()); await service.submit(owner,id);
    expect((await pool.query("SELECT sats_balance::text,total_deposited::text,total_withdrawn::text FROM lightning_wallets WHERE user_id=$1",[owner])).rows[0])
      .toEqual({sats_balance:"0",total_deposited:"0",total_withdrawn:"0"});
    expect((await service.list(owner))[0]).toMatchObject({state:"settled",inclusion:"verified"});
  });
  it("cannot transfer funding entitlement through an internal sats transfer", async () => {
    await verifiedPosting(async () => {
      await pool.query("UPDATE lightning_wallets SET sats_balance=sats_balance-500 WHERE user_id=$1",[owner]);
      await pool.query("UPDATE lightning_wallets SET sats_balance=sats_balance+500 WHERE user_id=$1",[other]);
    });
    await expect(service.prepare(other,input())).rejects.toThrow("Insufficient independently verified Bitcoin funding");
  });
  it.each([
    ["provider","coinos"],["account","different"],["asset","USD"],["network","signet"],
    ["direction","SEND"],["outcome","pending"],["amountSats","101"],["amountSats",100],
    ["amountSats","1.0"],["amountSats","01"],["reference",""],["ownerBinding","0".repeat(64)],
    ["paymentHash","f".repeat(64)],["extra","identity"],
  ])("rejects incoming funding with mismatched %s (%s)", async (field,value) => {
    const request = candidate(); fundingProof[field] = value;
    await expect(funding.admit(owner,request)).rejects.toThrow();
    expect((await pool.query("SELECT count(*) FROM external_funding_sources")).rows[0].count).toBe("1");
  });
  it("rejects another owner's independent incoming record", async () => {
    const request = candidate("100",other);
    await expect(funding.admit(owner,request)).rejects.toThrow("mismatch");
  });
  it("does not admit an old credited or pending deposit as prospective funding", async () => {
    const request = candidate();
    await verifiedPosting(() => pool.query("INSERT INTO lightning_transactions(user_id,type,amount_sats,payment_hash,status) VALUES($1,'deposit',100,$2,'completed')", [owner,request.paymentHash]));
    await expect(funding.admit(owner,request)).rejects.toThrow("Historical deposit");
  });
  it("commits funding and required receipt together, or neither", async () => {
    const request = candidate();
    // Failure in the mandatory receipt append, before any admission COMMIT.
    const failing = bitcoinFundingService({async connect() {
      const c = await pool.connect();
      return {release:()=>c.release(),query:(...args:any[]) => {
        const text = typeof args[0] === "string" ? args[0] : args[0]?.text;
        if (text?.includes("INSERT INTO blockchain_blocks")) throw new Error("Required receipt unavailable");
        return (c.query as any)(...args);
      }} as pg.PoolClient;
    }}, {account:lookup,incoming});
    await expect(failing.admit(owner,request)).rejects.toThrow();
    expect((await pool.query("SELECT count(*) FROM external_funding_sources")).rows[0].count).toBe("1");
    expect((await pool.query("SELECT count(*) FROM blockchain_blocks")).rows[0].count).toBe("1");
  });
  it("recovers lost admission confirmation under a later hold without another provider read", async () => {
    const request = candidate();
    incoming.mockImplementation(async () => {loseCommit = true; return structuredClone(fundingProof);});
    await expect(funding.admit(owner,request)).rejects.toThrow("Lost COMMIT");
    const calls = incoming.mock.calls.length;
    await pool.query("UPDATE users SET withdrawals_blocked=true WHERE id=$1",[owner]);
    const receiptId = await funding.admit(owner,request);
    expect(receiptId).toMatch(/^[a-f0-9-]{36}$/); expect(incoming).toHaveBeenCalledTimes(calls);
    expect((await pool.query("SELECT count(*) FROM external_funding_sources")).rows[0].count).toBe("2");
    await expect(funding.admit(owner,{...request,amountSats:"101"})).rejects.toThrow("changed");
  });
  it("admits the same independently read event once across concurrent sessions and request IDs", async () => {
    const request = candidate();
    lookup.mockResolvedValue(account); incoming.mockImplementation(async () => structuredClone(fundingProof));
    const ids = await Promise.all(Array.from({length:9},()=>funding.admit(owner,request)));
    expect(new Set(ids).size).toBe(1);
    const duplicate = {...request,requestId:randomUUID()};
    fundingProof.ownerBinding = fundingOwnerBinding(owner,"NXT-OWNER",account,duplicate);
    await expect(funding.admit(owner,duplicate)).rejects.toThrow();
    const newHash = {...duplicate,paymentHash:"f".repeat(64)};
    fundingProof.paymentHash = newHash.paymentHash;
    fundingProof.ownerBinding = fundingOwnerBinding(owner,"NXT-OWNER",account,newHash);
    await expect(funding.admit(owner,newHash)).rejects.toThrow(); // provider reference is independently unique too.
    expect((await pool.query("SELECT count(*) FROM external_funding_sources")).rows[0].count).toBe("2");
  });
  it("accounts above Number.MAX_SAFE_INTEGER without rounding requests into valid sats", async () => {
    for (const amountSats of ["9007199254740993","2100000000000001","100.1","-1","0"]) {
      const request = candidate();
      await expect(funding.admit(owner,{...request,amountSats})).rejects.toThrow();
    }
    await emptyFunding(); await fund("2100000000000000");
    expect((await pool.query("SELECT remaining_sats::text FROM external_funding_sources")).rows[0].remaining_sats).toBe("2100000000000000");
  });
  it("cannot overspend one funded lot with more concurrent requests than pool connections", async () => {
    await emptyFunding(); await fund("330");
    lookup.mockResolvedValue(account);
    const results = await Promise.allSettled(Array.from({length:12},()=>service.prepare(owner,input())));
    expect(results.filter(r=>r.status === "fulfilled")).toHaveLength(3);
    expect((await pool.query("SELECT remaining_sats::text FROM external_funding_sources")).rows[0].remaining_sats).toBe("0");
    expect((await pool.query("SELECT sum(reserved_sats)::text AS reserved FROM external_payment_holds")).rows[0].reserved).toBe("330");
    expect(submit).not.toHaveBeenCalled();
  });
  it("allocates multiple lots and returns only the unused fee to the original lots", async () => {
    await emptyFunding(); await fund("60"); await fund("50");
    const id = await service.prepare(owner,input());
    await service.submit(owner,id);
    expect((await pool.query("SELECT sum(remaining_sats)::text AS available FROM external_funding_sources")).rows[0].available).toBe("8");
    expect((await pool.query("SELECT reserved_sats::text,consumed_sats::text FROM external_payment_holds")).rows[0])
      .toEqual({reserved_sats:"110",consumed_sats:"102"});
    await service.reconcile(owner,id); await service.include(owner,id);
    expect(submit).toHaveBeenCalledTimes(1);
  });
  it("recovers a lost settlement COMMIT acknowledgement without a second fee release or send", async () => {
    const request = input(), id = await service.prepare(owner,request);
    read.mockImplementation(async () => {loseCommit=true;return structuredClone(proof);});
    await expect(service.submit(owner,id)).rejects.toThrow("Lost COMMIT");
    expect(await wallet()).toEqual({sats_balance:"999898",total_withdrawn:"102"});
    const recovered=verifiedLightningService(pool,{account:lookup,submit,reader:{outgoingLightning:read,bitcoinTransaction:vi.fn()}});
    await recovered.submit(owner,id); await recovered.reconcile(owner,id);
    expect((await recovered.list(owner))[0]).toMatchObject({state:"settled",inclusion:"verified"});
    expect(submit).toHaveBeenCalledTimes(1); expect(read).toHaveBeenCalledTimes(1);
    expect(await wallet()).toEqual({sats_balance:"999898",total_withdrawn:"102"});
    expect((await pool.query("SELECT count(*) FROM external_payment_holds WHERE consumed_sats=102")).rows[0].count).toBe("1");
  });
  it("never falls back to mixed sats if the provider account changes", async () => {
    lookup.mockResolvedValue("another-btc-account");
    await expect(service.prepare(owner,input())).rejects.toThrow("Insufficient independently verified Bitcoin funding");
    expect(await wallet()).toEqual({sats_balance:"1000000",total_withdrawn:"0"});
  });
  it("cannot downgrade a funded intent into a legacy obligation by dropping its funding profile", async () => {
    const request = input(), id = await service.prepare(owner,request);
    await pool.query("UPDATE audit_logs SET details=details-'fundingProfile'-'fundingReceiptId' WHERE id=$1",[id]);
    await expect(service.submit(owner,id)).rejects.toThrow("cannot be reclassified");
    expect((await service.list(owner))[0].state).toBe("reconciliation_required");
    expect(submit).not.toHaveBeenCalled();
    expect(await wallet()).toEqual({sats_balance:"999890",total_withdrawn:"110"});
  });
  it("missing or modified holds block submission and never erase the original obligation", async () => {
    const request = input(), id = await service.prepare(owner,request);
    await verifiedPosting(() => pool.query("UPDATE external_payment_holds SET reserved_sats=111 WHERE intent_id=$1",[id]));
    await expect(service.submit(owner,id)).rejects.toThrow("hold mismatch");
    await verifiedPosting(() => pool.query("DELETE FROM external_payment_holds WHERE intent_id=$1",[id]));
    await expect(service.submit(owner,id)).rejects.toThrow("hold mismatch");
    await expect(service.prepare(owner,request)).rejects.toThrow("hold mismatch");
    expect(submit).not.toHaveBeenCalled();
    expect((await pool.query("SELECT status FROM lightning_transactions")).rows[0].status).toBe("processing");
    expect((await pool.query("SELECT remaining_sats::text FROM external_funding_sources")).rows[0].remaining_sats).toBe("999890");
  });
  it("reads prior settled results while owner spending is held, with address-only public receipts", async () => {
    const request = input(), id = await service.prepare(owner,request); await service.submit(owner,id);
    await pool.query("UPDATE users SET withdrawals_blocked=true,is_active=false WHERE id=$1",[owner]);
    expect(await service.prepare(owner,request)).toBe(id);
    const published = await publicBitcoinReceipts(pool);
    expect(published.records.map(r=>r.record.operation)).toEqual(["payment_settled","payment_reserved","funding_verified"]);
    const json = JSON.stringify(published);
    for (const secret of [owner,other,account,"fixture",request.bolt11,proof.preimage,proof.paymentHash,fundingProof.reference,fundingProof.ownerBinding]) {
      expect(json).not.toContain(secret);
    }
    expect(published.records[0].record.priorReceiptId).toBe(published.records[1].record.receiptId);
    const older = await publicBitcoinReceipts(pool,published.records[0].blockNumber);
    expect(older.records).toHaveLength(2);
    await expect(publicBitcoinReceipts(pool,NaN)).rejects.toThrow("cursor");
  });
  it("preserves exact legacy pending/uncertain/settled obligations without creating funding or republishing history", async () => {
    const request = input(), id = await service.prepare(owner,request);
    // Model a pre-cutover persisted intent: original mixed balance was debited,
    // no new entitlement hold, profile or public funding receipts existed.
    const row = (await pool.query("SELECT details FROM audit_logs WHERE id=$1",[id])).rows[0];
    delete row.details.fundingProfile; delete row.details.fundingReceiptId;
    await verifiedPosting(async () => {
      await pool.query("DELETE FROM external_payment_holds WHERE intent_id=$1",[id]);
      await pool.query("DELETE FROM audit_logs WHERE action='external_entitlement_receipt_v1'");
      await pool.query("TRUNCATE blockchain_blocks,external_funding_sources");
      await pool.query("UPDATE audit_logs SET details=$2::jsonb WHERE id=$1",[id,JSON.stringify(row.details)]);
      await pool.query("UPDATE lightning_wallets SET sats_balance=999890,total_withdrawn=110 WHERE user_id=$1",[owner]);
    });
    const actual = await vi.importActual<typeof import("./external-spending-gate")>("./external-spending-gate");
    vi.mocked(assertNewExternalSpendingApproved).mockImplementation(actual.assertNewExternalSpendingApproved);
    expect(await service.prepare(owner,request)).toBe(id);
    const paid = structuredClone(proof); read.mockRejectedValue(new Error("Lost settlement read"));
    await service.submit(owner,id); await service.submit(owner,id);
    expect(submit).toHaveBeenCalledTimes(1);
    expect((await service.list(owner))[0].state).toBe("reconciliation_required");
    read.mockResolvedValue(paid);
    await pool.query("UPDATE users SET withdrawals_blocked=true WHERE id=$1",[owner]);
    await service.reconcile(owner,id);
    expect((await service.list(owner))[0]).toMatchObject({state:"settled",inclusion:"verified"});
    expect((await pool.query("SELECT sats_balance::text,total_withdrawn::text FROM lightning_wallets WHERE user_id=$1",[owner])).rows[0])
      .toEqual({sats_balance:"999898",total_withdrawn:"102"});
    expect((await publicBitcoinReceipts(pool)).records).toEqual([]);
    await expect(service.prepare(owner,input())).rejects.toThrow("closed");
    await expect(service.reconcile(other,id)).rejects.toThrow("Owned");
    expect(submit).toHaveBeenCalledTimes(1);
  });
});

describe("public Bitcoin receipt cursor pagination", () => {
  type Page = Awaited<ReturnType<typeof publicBitcoinReceipts>>;
  const receiptKeys = ["version", "profile", "receiptId", "operation", "address", "asset",
    "network", "amountSats", "feeSats", "priorReceiptId"].sort();
  let privateIds: string[], secrets: string[];

  beforeEach(() => {
    privateIds = [];
    secrets = [owner, other, account, "fixture", "synthetic-private-name", "wnsp://synthetic-private-wave"];
  });

  // These are genuinely included private historical receipts, interspersed
  // through the same chain, not malformed rows the reader could ignore by luck.
  async function privateHistory() {
    const id = randomUUID();
    await verifiedPosting(async () => {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await appendMonetaryReceipt(drizzle(c), id, owner, {
          receiptId: id, userId: owner, account, name: "synthetic-private-name",
          waveAddress: "wnsp://synthetic-private-wave", memo: "private historical payment",
        }, "verified_lightning_receipt_v1");
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK");
        throw e;
      } finally { c.release(); }
    });
    privateIds.push(id);
  }

  async function capturePrivateEvidence() {
    const sources = (await pool.query("SELECT evidence,payment_hash FROM external_funding_sources")).rows;
    for (const s of sources) secrets.push(s.payment_hash, s.evidence.reference, s.evidence.ownerBinding);
  }

  function assertPublicPage(page: Page) {
    expect(Object.keys(page).sort()).toEqual(["nextCursor", "notice", "records"]);
    expect(page.notice).toBe(EXTERNAL_FUNDING_NOTICE);
    expect(page.records.length).toBeLessThanOrEqual(50);
    expect(page.nextCursor).toBe(page.records.length === 50 ? page.records.at(-1)!.blockNumber : null);
    const json = JSON.stringify(page);
    for (const secret of [...secrets, ...privateIds]) expect(json).not.toContain(secret);
    for (const [i, entry] of page.records.entries()) {
      expect(Object.keys(entry).sort()).toEqual(["blockNumber", "commitment", "nonce", "record"]);
      // Literal allowlist, independent of the implementation's Zod schema.
      expect(Object.keys(entry.record).sort()).toEqual(receiptKeys);
      expect(entry.record).toMatchObject({
        version: 1, profile: "prospective_bitcoin_entitlement",
        address: "NXT-OWNER", asset: "BTC", network: "bitcoin-mainnet",
      });
      expect(entry.record.operation).toMatch(/^(funding_verified|payment_reserved|payment_settled)$/);
      expect(entry.nonce).toMatch(/^[a-f0-9]{64}$/);
      expect(entry.commitment).toMatch(/^[a-f0-9]{64}$/);
      expect(Number.isSafeInteger(entry.blockNumber)).toBe(true);
      if (i) expect(page.records[i - 1].blockNumber).toBeGreaterThan(entry.blockNumber);
    }
  }

  it.each([49, 50, 51, 100])("handles exactly %i prospective receipts, ignoring private history at page boundaries", async count => {
    // The shared setup already admitted one prospective source.
    await privateHistory();
    for (let i = 1; i < count; i++) {
      await fund();
      if (i % 17 === 0) await privateHistory();
    }
    await privateHistory();
    await capturePrivateEvidence();
    const expected = (await pool.query(`SELECT id,(details->>'blockNumber')::integer AS block
      FROM audit_logs WHERE action='external_entitlement_receipt_v1' ORDER BY block DESC`)).rows;
    expect(expected).toHaveLength(count);
    const seen: string[] = [];
    let cursor: number | undefined;
    // Exact multiples deliberately require a final empty page, not a cursor
    // pointing back at the last record or an omitted 50th record.
    for (let offset = 0; offset <= count; offset += 50) {
      const page = await publicBitcoinReceipts(pool, cursor);
      assertPublicPage(page);
      expect(page.records.map(r => r.record.receiptId)).toEqual(expected.slice(offset, offset + 50).map(r => r.id));
      expect(page.records.map(r => r.blockNumber)).toEqual(expected.slice(offset, offset + 50).map(r => r.block));
      seen.push(...page.records.map(r => r.record.receiptId));
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
    }
    expect(seen).toEqual(expected.map(r => r.id));
    expect(new Set(seen).size).toBe(count);
    for (const before of [0, expected.at(-1)!.block]) {
      const empty = await publicBitcoinReceipts(pool, before);
      assertPublicPage(empty);
      expect(empty.records).toEqual([]);
    }
    const maximum = await publicBitcoinReceipts(pool, 2147483647);
    assertPublicPage(maximum);
    expect(maximum.records.map(r => r.record.receiptId)).toEqual(expected.slice(0, 50).map(r => r.id));
  });

  it.each([
    ["funding source", "Funding source or receipt mismatch"],
    ["settlement hold", "Bitcoin funding hold mismatch"],
    ["receipt commitment", "Public funding receipt needs reconciliation"],
  ] as const)("rejects the whole later page for a damaged %s while leaving the earlier page readable", async (damage, error) => {
    // Settle against the sole original source before adding unrelated, newer
    // funding. None of the first page's receipts depends on the damaged rows.
    const source = (await pool.query("SELECT id,receipt_id FROM external_funding_sources")).rows[0];
    const request = input(), intent = await service.prepare(owner, request);
    secrets.push(request.bolt11, proof.preimage, proof.paymentHash);
    await service.submit(owner, intent);
    const hold = (await pool.query("SELECT receipt_id,settlement_receipt_id FROM external_payment_holds WHERE intent_id=$1", [intent])).rows[0];
    for (let i = 0; i < 55; i++) await fund();
    await capturePrivateEvidence();

    const first = await publicBitcoinReceipts(pool);
    assertPublicPage(first);
    expect(first.records).toHaveLength(50);
    expect(first.nextCursor).not.toBeNull();
    const cursor = first.nextCursor!;
    const later = await publicBitcoinReceipts(pool, cursor);
    assertPublicPage(later);
    expect(later.records).toHaveLength(8);
    expect(later.records.slice(0, 5).every(r => r.record.operation === "funding_verified")).toBe(true);
    expect(later.records.slice(5).map(r => [r.record.operation, r.record.receiptId])).toEqual([
      ["payment_settled", hold.settlement_receipt_id],
      ["payment_reserved", hold.receipt_id],
      ["funding_verified", source.receipt_id],
    ]);
    expect(later.nextCursor).toBeNull();

    // Change persisted synthetic evidence, not the reader or its queries.
    // Corrupt the audit opening, not the global block chain: an unrelated
    // first page should remain verifiable in all three cases.
    const changed = await verifiedPosting(() => {
      if (damage === "funding source") {
        return pool.query("UPDATE external_funding_sources SET reference='synthetic-damaged-reference' WHERE id=$1", [source.id]);
      }
      if (damage === "settlement hold") {
        return pool.query("UPDATE external_payment_holds SET consumed_sats=consumed_sats+1 WHERE intent_id=$1", [intent]);
      }
      return pool.query(`UPDATE audit_logs SET details=jsonb_set(details,'{commitment}',to_jsonb(repeat('0',64)))
        WHERE id=$1 AND action='external_entitlement_receipt_v1'`, [hold.settlement_receipt_id]);
    });
    expect(changed.rowCount).toBe(1);

    const unaffected = await publicBitcoinReceipts(pool);
    assertPublicPage(unaffected);
    expect(unaffected).toEqual(first);
    // Five valid records precede the damaged settlement. Resolving with that
    // prefix (or silently skipping damaged records) must not count as success.
    await expect(publicBitcoinReceipts(pool, cursor)).rejects.toThrow(error);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it.each(["admissions", "settlements"] as const)("keeps all older receipts exactly once while separate %s append during each page read", async growth => {
    await privateHistory();
    for (let i = 0; i < 120; i++) {
      await fund();
      if (i % 19 === 0) await privateHistory();
    }
    const initial = input(), intent = await service.prepare(owner, initial);
    secrets.push(initial.bolt11, proof.preimage, proof.paymentHash);
    await service.submit(owner, intent);
    const expected = (await pool.query(`SELECT id,(details->>'blockNumber')::integer AS block
      FROM audit_logs WHERE action='external_entitlement_receipt_v1' ORDER BY block DESC`)).rows;
    expect(expected).toHaveLength(123);

    // A separate pool guarantees the writer cannot reuse the checked-out
    // reader connection. All readers/provider writes remain synthetic.
    const writer = new pg.Pool({ host: directory, port: 55446, user: userInfo().username,
      database: "postgres", password: "", max: 2 });
    const writerFunding = bitcoinFundingService(writer, {
      account: async () => account,
      incoming: async (_account, hash) => {
        expect(hash).toBe(fundingProof.paymentHash);
        return structuredClone(fundingProof);
      },
    });
    const writerPayments = verifiedLightningService(writer, {
      account: async () => account, submit: vi.fn(async () => {}),
      reader: { outgoingLightning: async () => structuredClone(proof), bitcoinTransaction: vi.fn() },
    });
    let appendedPages = 0;
    const append = async () => {
      if (growth === "admissions") {
        const request = candidate();
        await writerFunding.admit(owner, request);
      } else {
        const request = input();
        secrets.push(request.bolt11, proof.preimage, proof.paymentHash);
        const id = await writerPayments.prepare(owner, request);
        await writerPayments.submit(owner, id);
      }
      appendedPages++;
      await capturePrivateEvidence();
    };
    // Pause after the real page SELECT has resolved, append and COMMIT on
    // another connection, then let inclusion/source verification proceed.
    // No sleeps or scheduler-dependent Promise.all ordering are needed.
    const readingPool = { async connect() {
      const c = await pool.connect();
      return { release: () => c.release(), async query(...args: any[]) {
        const result = await (c.query as any)(...args);
        if (typeof args[0] === "string" && args[0].startsWith("SELECT user_id,details FROM audit_logs")) await append();
        return result;
      } } as pg.PoolClient;
    } };
    try {
      const seen: string[] = [], blocks: number[] = [];
      let cursor: number | undefined;
      for (const offset of [0, 50, 100]) {
        const page = await publicBitcoinReceipts(readingPool, cursor);
        assertPublicPage(page);
        expect(page.records).toHaveLength(Math.min(50, expected.length - offset));
        expect(page.records.map(r => r.record.receiptId)).toEqual(expected.slice(offset, offset + 50).map(r => r.id));
        expect(page.records.map(r => r.blockNumber)).toEqual(expected.slice(offset, offset + 50).map(r => r.block));
        if (cursor !== undefined) expect(page.records.every(r => r.blockNumber < cursor!)).toBe(true);
        seen.push(...page.records.map(r => r.record.receiptId));
        blocks.push(...page.records.map(r => r.blockNumber));
        // Reusing an older cursor after the append must return identical data.
        if (cursor !== undefined) {
          const replay = await publicBitcoinReceipts(pool, cursor);
          assertPublicPage(replay);
          expect(replay).toEqual(page);
        }
        cursor = page.nextCursor ?? undefined;
      }
      expect(cursor).toBeUndefined();
      expect(appendedPages).toBe(3);
      expect(seen).toEqual(expected.map(r => r.id));
      expect(new Set(seen).size).toBe(123);
      expect(new Set(blocks).size).toBe(123);
      const additions = growth === "admissions" ? 3 : 6;
      expect((await pool.query("SELECT count(*) FROM audit_logs WHERE action='external_entitlement_receipt_v1'")).rows[0].count)
        .toBe(String(123 + additions));
      const refreshed = await publicBitcoinReceipts(pool);
      assertPublicPage(refreshed);
      expect(refreshed.records.slice(0, additions).every(r => r.blockNumber > expected[0].block)).toBe(true);
      expect(refreshed.records.slice(0, additions).every(r => !seen.includes(r.record.receiptId))).toBe(true);
      expect(refreshed.records.slice(additions).map(r => r.record.receiptId)).toEqual(seen.slice(0, 50 - additions));
    } finally { await writer.end(); }
  });

  it.each(["inclusion", "source"] as const)("rolls back and releases failed %s page reads beyond pool capacity", async failure => {
    const request = input(), intent = await service.prepare(owner, request);
    await service.submit(owner, intent);
    await service.prepare(owner, input()); // Preserve an outstanding hold too.
    await privateHistory();
    await capturePrivateEvidence();
    const expected = await publicBitcoinReceipts(pool);
    assertPublicPage(expected);
    expect(expected.records.map(r => r.record.operation))
      .toEqual(["payment_reserved", "payment_settled", "payment_reserved", "funding_verified"]);
    // Reads cannot depend on opening the production spending gate.
    const actual = await vi.importActual<typeof import("./external-spending-gate")>("./external-spending-gate");
    vi.mocked(assertNewExternalSpendingApproved).mockImplementation(actual.assertNewExternalSpendingApproved);
    expect(() => assertNewExternalSpendingApproved()).toThrow("closed");
    const providerCalls = [lookup, incoming, submit, read].map(fn => fn.mock.calls.length);
    const snapshot = async () => {
      const result: Record<string, unknown> = {};
      for (const table of ["users", "wallets", "lightning_wallets", "lightning_transactions",
        "lightning_payment_queue", "external_funding_sources", "external_payment_holds",
        "audit_logs", "blockchain_blocks", "sats_stakes", "wnusd_positions", "wnusd_transactions", "transactions"]) {
        result[table] = (await pool.query(
          `SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) AS rows FROM ${table} t`)).rows[0].rows;
      }
      return result;
    };
    const before = await snapshot();
    const capacity = 3, attempts = capacity * 2 + 1;
    const applicationName = `receipt-failure-${randomUUID()}`;
    const readers = new pg.Pool({ host: directory, port: 55446, user: userInfo().username,
      database: "postgres", password: "", max: capacity, application_name: applicationName,
      connectionTimeoutMillis: 1000, query_timeout: 1000, statement_timeout: 1000 });
    const checkedOut = new Set<pg.PoolClient>();
    const traces: string[][] = [];
    let inject = true, injected = 0;
    const readingPool = { async connect() {
      const c = await readers.connect();
      checkedOut.add(c);
      const trace: string[] = [];
      traces.push(trace);
      return { release() {
        trace.push("release");
        checkedOut.delete(c);
        c.release();
      }, async query(...args: any[]) {
        const text = typeof args[0] === "string" ? args[0] : args[0]?.text ?? "";
        const result = await (c.query as any)(...args);
        if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK") trace.push(text);
        // Alter only this connection's read result, never durable financial
        // rows or the verifier itself. The real validation must reject it.
        if (inject && failure === "inclusion" && text.startsWith("SELECT details FROM audit_logs\n")) {
          expect(result.rows).toHaveLength(1);
          injected++;
          trace.push("inclusion mismatch");
          return { ...result, rows: [], rowCount: 0 };
        }
        if (inject && failure === "source" && text.startsWith("SELECT * FROM external_funding_sources WHERE receipt_id=")) {
          expect(result.rows).toHaveLength(1);
          injected++;
          trace.push("source mismatch");
          const rows = structuredClone(result.rows);
          rows[0].evidence.ownerBinding = "0".repeat(64);
          return { ...result, rows };
        }
        return result;
      } } as pg.PoolClient;
    } };
    const assertIdle = async () => {
      expect(checkedOut.size).toBe(0);
      expect(readers.totalCount).toBe(capacity);
      expect(readers.idleCount).toBe(capacity);
      expect(readers.waitingCount).toBe(0);
      // Inspect through a different pool: borrowing a leaked connection to
      // check its state could itself hang or hide the retained transaction.
      const sessions = (await pool.query(
        "SELECT state,xact_start,backend_xid FROM pg_stat_activity WHERE application_name=$1",
        [applicationName])).rows;
      expect(sessions).toHaveLength(capacity);
      for (const session of sessions) expect(session)
        .toEqual({ state: "idle", xact_start: null, backend_xid: null });
    };
    try {
      // Materialize every pool slot, so success cannot just use an untouched
      // connection after a failure. Acquisition and SQL have bounded deadlines.
      for (let i = 0; i < capacity; i++) checkedOut.add(await readers.connect());
      for (const c of checkedOut) c.release();
      checkedOut.clear();
      for (let i = 0; i < attempts; i++) {
        await expect(publicBitcoinReceipts(readingPool)).rejects.toThrow(
          failure === "inclusion" ? "Public funding receipt needs reconciliation" : "Funding source or receipt mismatch");
        expect(injected).toBe(i + 1);
        expect(traces[i]).toEqual(["BEGIN", `${failure} mismatch`, "ROLLBACK", "release"]);
        await assertIdle();
      }
      expect(attempts).toBeGreaterThan(readers.options.max!);
      expect(await snapshot()).toEqual(before);
      inject = false;
      const recovered = await Promise.all(Array.from({ length: capacity + 1 }, () => publicBitcoinReceipts(readingPool)));
      for (const page of recovered) {
        assertPublicPage(page);
        expect(page).toEqual(expected);
      }
      for (const trace of traces.slice(attempts)) expect(trace).toEqual(["BEGIN", "COMMIT", "release"]);
      await assertIdle();
      expect(await snapshot()).toEqual(before);
      expect([lookup, incoming, submit, read].map(fn => fn.mock.calls.length)).toEqual(providerCalls);
      expect(() => assertNewExternalSpendingApproved()).toThrow("closed");
    } finally {
      // Emergency cleanup only: assertions above must prove normal release.
      // A regression must fail, not strand pool.end()/the fixture shutdown.
      for (const c of checkedOut) c.release(true);
      checkedOut.clear();
      await readers.end();
    }
  });

  it.each([NaN, Infinity, -Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER, 2147483648,
    "50", null, {}, []])("rejects invalid cursor %j before acquiring a database connection", async before => {
    const connect = vi.fn(() => { throw new Error("Invalid cursors must not reach PostgreSQL"); });
    await expect(publicBitcoinReceipts({ connect }, before as number)).rejects.toThrow("Invalid receipt cursor");
    expect(connect).not.toHaveBeenCalled();
  });
});

describe("exact invoice and provider contract", () => {
  it("handles pico units without rounding, and rejects fractional sats, amountless and wrong networks", () => {
    expect(lightningInvoiceUnits(invoice("lnbc10000p").bolt11).amountSats).toBe("1");
    expect(lightningInvoiceUnits(invoice("lnbc1u").bolt11).amountSats).toBe("100");
    for (const prefix of ["lnbc9999p","lnbc","lntb1u","lnbc0u"]) expect(() => lightningInvoiceUnits(invoice(prefix).bolt11)).toThrow();
  });
  it("uses authenticated BTC discovery, the captured wallet, fixed mainnet and a separate outgoing fee-bearing read", async () => {
    const i = invoice(), http = vi.fn(async (_url: any, options: any) => {
      const q = JSON.parse(options.body);
      const data = q.query.includes("VerifiedPaymentAccount") ? {me:{defaultAccount:{wallets:[{id:account,walletCurrency:"BTC"},{id:"usd",walletCurrency:"USD"}]}}}
        : q.query.includes("VerifiedPaymentSend") ? {lnInvoicePaymentSend:{status:"SUCCESS",errors:[]}}
        : {me:{defaultAccount:{walletById:{id:account,walletCurrency:"BTC",transactionsByPaymentHash:[
          {id:"out",status:"SUCCESS",direction:"SEND",settlementAmount:-102,settlementFee:2,settlementCurrency:"BTC",
            initiationVia:{paymentRequest:i.bolt11,paymentHash:i.paymentHash},settlementVia:{preImage:i.preimage}},
        ]}}}};
      return {ok:true,json:async () => ({data})};
    });
    const provider = createVerifiedBlinkProvider(() => "synthetic-key",http as any);
    expect(await provider.account()).toBe(account);
    await provider.submit(account,i.bolt11);
    expect(await provider.reader.outgoingLightning(account,i.paymentHash,"blink")).toMatchObject({
      account,network:"bitcoin-mainnet",amountSats:"100",feeSats:"2",direction:"SEND",outcome:"paid",
    });
    expect(http.mock.calls.every(([url]) => url === "https://api.blink.sv/graphql")).toBe(true);
    expect(JSON.parse(http.mock.calls[1][1].body).variables.input).toEqual({walletId:account,paymentRequest:i.bolt11});
    expect(JSON.parse(http.mock.calls[2][1].body).query).toContain("settlementFee");
  });
});
