import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import pg from "pg";
import ts from "typescript";

// DESIGN MODEL ONLY. No production exports, application imports, real accounts,
// environment DB URLs, providers, migrations or enabled redemption route.
// These intentionally small tables model the proposed constraints/transaction,
// not the complete admission validator or production financial schema.
let directory: string;
let pool: pg.Pool;
let started = false;

beforeAll(async () => {
  if (process.env.WNSP_PUBLISH_BUILD === "1" || process.env.NODE_ENV === "production") {
    throw new Error("Synthetic return design tests cannot run during publishing");
  }
  directory = mkdtempSync(join(tmpdir(), "nxt-return-design-"));
  execFileSync("initdb", ["-D", join(directory, "data"), "-A", "trust", "--no-locale", "-U", userInfo().username], { stdio: "pipe" });
  execFileSync("pg_ctl", ["-D", join(directory, "data"), "-l", join(directory, "postgres.log"),
    "-o", `-h '' -k ${directory} -p 55438 -c max_connections=12`, "-w", "start"], { stdio: "pipe" });
  started = true;
  pool = new pg.Pool({
    host: directory, port: 55438, database: "postgres", user: userInfo().username,
    password: "", max: 6, connectionTimeoutMillis: 5000,
  });
  await pool.query(`
    CREATE TABLE owners (
      id text PRIMARY KEY, outgoing_hold boolean NOT NULL DEFAULT false,
      agreement_hold boolean NOT NULL DEFAULT false
    );
    CREATE TABLE wallets (
      id text PRIMARY KEY, owner_id text NOT NULL REFERENCES owners,
      balance numeric(20,8) NOT NULL, locked numeric(20,8) NOT NULL DEFAULT 0
    );
    CREATE TABLE bundles (
      id text PRIMARY KEY, owner_id text NOT NULL REFERENCES owners,
      principal numeric(20,8) NOT NULL, sats bigint NOT NULL DEFAULT 0,
      runes bigint NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'active'
    );
    CREATE TABLE positions (
      id text PRIMARY KEY, owner_id text NOT NULL REFERENCES owners,
      liability numeric(20,8) NOT NULL, sats bigint NOT NULL DEFAULT 0,
      stake_id text, status text NOT NULL DEFAULT 'active'
    );
    CREATE TABLE debits (
      id text PRIMARY KEY, wallet_id text NOT NULL REFERENCES wallets,
      bundle_id text NOT NULL REFERENCES bundles, position_id text NOT NULL REFERENCES positions,
      amount numeric(20,8) NOT NULL, confirmed boolean NOT NULL DEFAULT true
    );
    CREATE TABLE postings (
      id text PRIMARY KEY, owner_id text NOT NULL REFERENCES owners,
      wallet_id text NOT NULL REFERENCES wallets,
      bundle_id text NOT NULL UNIQUE REFERENCES bundles,
      position_id text NOT NULL UNIQUE REFERENCES positions,
      debit_id text NOT NULL UNIQUE REFERENCES debits,
      principal numeric(20,8) NOT NULL CHECK (principal > 0),
      liability numeric(20,8) NOT NULL CHECK (liability > 0),
      UNIQUE(id,owner_id,wallet_id,bundle_id,position_id,debit_id)
    );
    CREATE TABLE returns (
      id text PRIMARY KEY, owner_id text NOT NULL, request_key text NOT NULL,
      posting_id text NOT NULL UNIQUE, wallet_id text NOT NULL,
      bundle_id text NOT NULL UNIQUE, position_id text NOT NULL UNIQUE,
      debit_id text NOT NULL UNIQUE, amount numeric(20,8) NOT NULL,
      retired numeric(20,8) NOT NULL, balance_before numeric(20,8) NOT NULL,
      balance_after numeric(20,8) NOT NULL, committed_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(owner_id,request_key),
      FOREIGN KEY(posting_id,owner_id,wallet_id,bundle_id,position_id,debit_id)
        REFERENCES postings(id,owner_id,wallet_id,bundle_id,position_id,debit_id),
      CHECK (amount > 0 AND retired > 0 AND balance_after = balance_before + amount)
    );
    CREATE TABLE credits (
      return_id text PRIMARY KEY REFERENCES returns, debit_id text NOT NULL UNIQUE REFERENCES debits,
      wallet_id text NOT NULL REFERENCES wallets, amount numeric(20,8) NOT NULL CHECK(amount > 0)
    );
    CREATE TABLE retirements (
      return_id text PRIMARY KEY REFERENCES returns, position_id text NOT NULL UNIQUE REFERENCES positions,
      wnusd_delta numeric(20,8) NOT NULL CHECK(wnusd_delta < 0), sats_delta bigint NOT NULL CHECK(sats_delta=0)
    );
    CREATE TABLE audits (return_id text PRIMARY KEY REFERENCES returns, details jsonb NOT NULL);
    CREATE FUNCTION reject_synthetic_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF current_setting('design.fail_at',true)=TG_TABLE_NAME THEN
        RAISE EXCEPTION 'synthetic evidence insert failure'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER fail_return BEFORE INSERT ON returns FOR EACH ROW EXECUTE FUNCTION reject_synthetic_evidence();
    CREATE TRIGGER fail_credit BEFORE INSERT ON credits FOR EACH ROW EXECUTE FUNCTION reject_synthetic_evidence();
    CREATE TRIGGER fail_retirement BEFORE INSERT ON retirements FOR EACH ROW EXECUTE FUNCTION reject_synthetic_evidence();
    CREATE TRIGGER fail_audit BEFORE INSERT ON audits FOR EACH ROW EXECUTE FUNCTION reject_synthetic_evidence();
  `);
}, 60_000);

afterAll(async () => {
  await pool?.end();
  if (started) execFileSync("pg_ctl", ["-D", join(directory, "data"), "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
  if (directory) rmSync(directory, { recursive: true, force: true });
});

beforeEach(async () => {
  await pool.query("TRUNCATE audits,retirements,credits,returns,postings,debits,positions,bundles,wallets,owners");
  await pool.query(`
    INSERT INTO owners(id) VALUES ('alice'),('bob');
    INSERT INTO wallets(id,owner_id,balance) VALUES ('alice-wallet','alice',20),('bob-wallet','bob',20);
    INSERT INTO bundles(id,owner_id,principal) VALUES ('bundle-a','alice',10.00000001),('bundle-b','alice',10.00000001);
    INSERT INTO positions(id,owner_id,liability) VALUES ('position-a','alice',2.12345678),('position-b','alice',2.12345678);
    INSERT INTO debits(id,wallet_id,bundle_id,position_id,amount) VALUES
      ('debit-a','alice-wallet','bundle-a','position-a',10.00000001),
      ('debit-b','alice-wallet','bundle-b','position-b',10.00000001);
    INSERT INTO postings VALUES
      ('posting-a','alice','alice-wallet','bundle-a','position-a','debit-a',10.00000001,2.12345678),
      ('posting-b','alice','alice-wallet','bundle-b','position-b','debit-b',10.00000001,2.12345678);
  `);
});

async function snapshot() {
  const state: Record<string, unknown> = {};
  for (const table of ["owners", "wallets", "bundles", "positions", "debits", "postings", "returns", "credits", "retirements", "audits"]) {
    state[table] = (await pool.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows;
  }
  return state;
}

// Test-only candidate transition. SQL numeric operations never round-trip
// through JavaScript Number. The fixture assumes an approved prospective posting.
async function candidateReturn(bundle: string, key: string, owner = "alice", failAt = "") {
  const client = await pool.connect();
  const exactlyOne = (result: { rowCount: number | null }) => {
    if (result.rowCount !== 1) throw new Error("conditional transition rejected");
  };
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL statement_timeout='5s'");
    await client.query("SELECT set_config('design.fail_at',$1,true)", [failAt]);
    const user = await client.query("SELECT * FROM owners WHERE id=$1 FOR UPDATE", [owner]);
    const owned = await client.query("SELECT id FROM bundles WHERE id=$1 AND owner_id=$2", [bundle, owner]);
    if (user.rowCount !== 1 || owned.rowCount !== 1) throw new Error("not found");
    if (user.rows[0].outgoing_hold || user.rows[0].agreement_hold) throw new Error("held");
    const previous = await client.query("SELECT * FROM returns WHERE owner_id=$1 AND (bundle_id=$2 OR request_key=$3)", [owner, bundle, key]);
    if (previous.rowCount) {
      if (previous.rowCount !== 1 || previous.rows[0].bundle_id !== bundle || previous.rows[0].request_key !== key) {
        throw new Error("replay conflict");
      }
      await client.query("COMMIT");
      return previous.rows[0];
    }
    // The join is by exact identifiers, never by any financial amount.
    const linked = await client.query(`
      SELECT n.*, w.balance::text AS before FROM postings n
      JOIN wallets w ON w.id=n.wallet_id AND w.owner_id=n.owner_id
      JOIN bundles b ON b.id=n.bundle_id AND b.owner_id=n.owner_id
      JOIN positions p ON p.id=n.position_id AND p.owner_id=n.owner_id
      JOIN debits d ON d.id=n.debit_id AND d.wallet_id=n.wallet_id
        AND d.bundle_id=n.bundle_id AND d.position_id=n.position_id
      WHERE n.bundle_id=$1 AND n.owner_id=$2
        AND b.status='active' AND p.status='active' AND w.locked=0
        AND b.sats=0 AND b.runes=0 AND p.sats=0 AND p.stake_id IS NULL
        AND d.confirmed AND d.amount=n.principal AND b.principal=n.principal AND p.liability=n.liability
      FOR UPDATE OF w,n,b,p,d`, [bundle, owner]);
    if (linked.rowCount !== 1) throw new Error("ineligible evidence");
    const n = linked.rows[0];
    exactlyOne(await client.query(`UPDATE positions SET status='redeemed'
      WHERE id=$1 AND owner_id=$2 AND status='active' AND liability=$3`, [n.position_id, owner, n.liability]));
    exactlyOne(await client.query(`UPDATE bundles SET status='unwrapped'
      WHERE id=$1 AND owner_id=$2 AND status='active'`, [bundle, owner]));
    // Claim and evidence are in the same commit; a later failure rolls back both.
    const result = await client.query(`INSERT INTO returns
      (id,owner_id,request_key,posting_id,wallet_id,bundle_id,position_id,debit_id,amount,retired,balance_before,balance_after)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::numeric,$11::numeric+$9::numeric) RETURNING *`,
    [`return-${bundle}`, owner, key, n.id, n.wallet_id, bundle, n.position_id, n.debit_id, n.principal, n.liability, n.before]);
    exactlyOne(await client.query(`UPDATE wallets SET balance=balance+$1::numeric
      WHERE id=$2 AND owner_id=$3 AND locked=0 AND balance<=999999999999.99999999-$1::numeric`,
    [n.principal, n.wallet_id, owner]));
    const record = result.rows[0];
    await client.query("INSERT INTO credits VALUES ($1,$2,$3,$4)", [record.id, n.debit_id, n.wallet_id, n.principal]);
    await client.query("INSERT INTO retirements VALUES ($1,$2,-$3::numeric,0)", [record.id, n.position_id, n.liability]);
    await client.query("INSERT INTO audits VALUES ($1,$2::jsonb)", [record.id, JSON.stringify(record)]);
    await client.query("COMMIT");
    return record;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

describe("proposed exact-receipt return transaction — synthetic PostgreSQL only", () => {
  it("retire/credit is single-use across concurrent distinct keys and later retries", async () => {
    const outcomes = await Promise.allSettled([
      candidateReturn("bundle-a", "key-1"), candidateReturn("bundle-a", "key-2"),
    ]);
    expect(outcomes.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter(r => r.status === "rejected")).toHaveLength(1);
    const winner = outcomes.find(r => r.status === "fulfilled") as PromiseFulfilledResult<any>;
    const beforeRetry = await snapshot();
    // Simulate the committed response being lost: retry returns existing evidence.
    expect(await candidateReturn("bundle-a", winner.value.request_key)).toEqual(winner.value);
    expect(await snapshot()).toEqual(beforeRetry);
    expect((await pool.query("SELECT balance FROM wallets WHERE id='alice-wallet'")).rows[0].balance).toBe("30.00000001");
    for (const table of ["returns", "credits", "retirements", "audits"]) {
      expect((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count).toBe("1");
    }
    expect((await pool.query("SELECT wnusd_delta,sats_delta FROM retirements")).rows)
      .toEqual([{ wnusd_delta: "-2.12345678", sats_delta: "0" }]);
  });

  it("concurrent identical keys return the same committed receipt without a second credit", async () => {
    const [a, b] = await Promise.all([candidateReturn("bundle-a", "same"), candidateReturn("bundle-a", "same")]);
    expect(a).toEqual(b);
    expect((await pool.query("SELECT count(*) FROM credits")).rows[0].count).toBe("1");
  });

  it("isolates equal-value positions, then permits their independent exact returns", async () => {
    const unrelatedBefore = (await pool.query("SELECT * FROM positions WHERE id='position-b'")).rows;
    await candidateReturn("bundle-a", "key-a");
    expect((await pool.query("SELECT * FROM positions WHERE id='position-b'")).rows).toEqual(unrelatedBefore);
    expect((await pool.query("SELECT status FROM bundles WHERE id='bundle-b'")).rows[0].status).toBe("active");
    expect((await pool.query("SELECT position_id,debit_id FROM returns")).rows)
      .toEqual([{ position_id: "position-a", debit_id: "debit-a" }]);
    const beforeConflict = await snapshot();
    await expect(candidateReturn("bundle-b", "key-a")).rejects.toThrow("replay conflict");
    expect(await snapshot()).toEqual(beforeConflict);
    await candidateReturn("bundle-b", "key-b");
    expect((await pool.query("SELECT balance FROM wallets WHERE id='alice-wallet'")).rows[0].balance).toBe("40.00000002");
    expect((await pool.query("SELECT count(*) FROM retirements")).rows[0].count).toBe("2");
  });

  it("rejects another owner both before return and on a known committed replay", async () => {
    const before = await snapshot();
    await expect(candidateReturn("bundle-a", "known", "bob")).rejects.toThrow("not found");
    expect(await snapshot()).toEqual(before);
    await candidateReturn("bundle-a", "known");
    const committed = await snapshot();
    await expect(candidateReturn("bundle-a", "known", "bob")).rejects.toThrow("not found");
    expect(await snapshot()).toEqual(committed);
  });

  it.each([
    "UPDATE owners SET outgoing_hold=true WHERE id='alice'",
    "UPDATE owners SET agreement_hold=true WHERE id='alice'",
    "UPDATE wallets SET locked=1 WHERE id='alice-wallet'",
    "UPDATE wallets SET owner_id='bob' WHERE id='alice-wallet'",
    "UPDATE positions SET owner_id='bob' WHERE id='position-a'",
    "UPDATE positions SET status='liquidated' WHERE id='position-a'",
    "UPDATE positions SET stake_id='synthetic-stake' WHERE id='position-a'",
    "UPDATE positions SET sats=1 WHERE id='position-a'",
    "UPDATE bundles SET runes=1 WHERE id='bundle-a'",
    "UPDATE bundles SET sats=1 WHERE id='bundle-a'",
    "UPDATE debits SET confirmed=false WHERE id='debit-a'",
    "UPDATE debits SET amount=9 WHERE id='debit-a'",
    "UPDATE debits SET position_id='position-b' WHERE id='debit-a'",
    "UPDATE positions SET liability=3 WHERE id='position-a'",
    "DELETE FROM postings WHERE id='posting-a'",
    "UPDATE wallets SET balance=999999999999 WHERE id='alice-wallet'",
  ])("rejects held, unproven, mismatched or uncreditable evidence without changes: %s", async sql => {
    await pool.query(sql);
    const before = await snapshot();
    await expect(candidateReturn("bundle-a", "denied")).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
  });

  it.each(["returns", "credits", "retirements", "audits"])("rolls back retirement and credit if %s cannot be stored", async table => {
    const before = await snapshot();
    await expect(candidateReturn("bundle-a", "retryable", "alice", table)).rejects.toThrow("synthetic evidence insert failure");
    expect(await snapshot()).toEqual(before);
    await candidateReturn("bundle-a", "retryable");
    expect((await pool.query("SELECT count(*) FROM credits")).rows[0].count).toBe("1");
  });

  it.each(["position_id", "debit_id"])("rejects a second posting that reuses %s even with equal values", async column => {
    const before = await snapshot();
    await expect(pool.query(`UPDATE postings SET ${column}=$1 WHERE id='posting-b'`,
      [column === "position_id" ? "position-a" : "debit-a"])).rejects.toMatchObject({ code: "23505" });
    expect(await snapshot()).toEqual(before);
  });
});

it("keeps the actual unwrap route an unconditional non-mutating 409 rejection", async () => {
  const source = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("routes.ts", source, ts.ScriptTarget.Latest, true);
  const bodies: ts.Block[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        node.expression.expression.getText(ast) === "app" && node.expression.name.text === "post" &&
        ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === "/api/spectral-bundles/:id/unwrap") {
      const handler = node.arguments[node.arguments.length - 1];
      if (ts.isArrowFunction(handler) && ts.isBlock(handler.body)) bodies.push(handler.body);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  expect(bodies).toHaveLength(1);
  expect(bodies[0].statements).toHaveLength(1);
  expect(ts.isReturnStatement(bodies[0].statements[0])).toBe(true);
  const emitted = ts.transpileModule(`async function paused(req:any,res:any) ${bodies[0].getText(ast)}; return paused;`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const paused = new Function(emitted)();
  const response = { code: 0, body: null as any,
    status(code: number) { this.code = code; return this; },
    json(body: any) { this.body = body; return this; },
  };
  // No db bindings exist in this function: unexpected database access fails.
  await paused({ user: { id: "synthetic-owner" }, params: { id: "synthetic-bundle" } }, response);
  expect(response.code).toBe(409);
  expect(response.body.code).toBe("BUNDLE_REDEMPTION_PAUSED");
});
