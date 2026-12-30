import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import ts from "typescript";
import { isPausedMonetaryRequest } from "./monetary-policy";

/**
 * Founder rule: balances change only through the designed posting workflow.
 * This guard enumerates every NXT/sats balance writer in server code and fails
 * when one appears outside the approved posting files, unless it sits inside an
 * HTTP route that the monetary boundary closes (423 + Wallet workflow pointer).
 *
 * Approved posting code produces a public receipt, Explorer block, .wlsproof
 * and block link (internal finance) or is the separately reviewed verified
 * Lightning/staking/bundle/external-funding posting path.
 */
const APPROVED_POSTING = new Set([
  "internal-finance.ts", "verified-lightning.ts", "verified-sats-staking.ts",
  "spectral-bundle-create-handler.ts", "external-funding.ts",
]);
/**
 * Writers outside HTTP handlers that are already unreachable or held. Each
 * entry names why; adding to this list needs founder review.
 */
const HELD_HELPERS: Record<string, string> = {
  "storage.ts": "updateWalletBalance/legacy helpers; every caller is a paused route (checked below)",
  "legacy-sats.ts": "changeLegacySats/Nxt arithmetic helpers; every caller is a paused route (checked below)",
  "legacy-invoice-settlement.ts": "legacy invoice settlement; only reachable from paused invoice routes",
  "legacy-lightning-payments.ts": "legacy queue worker; held by automaticFinancialJobsAllowed and the pool guard",
  "lightning-balance-correction.ts": "retired correction path; requires APPROVED_CORRECTION_REQUIRED",
  "withdrawal-reconciliation.ts": "founder-reviewed reconciliation of unknown withdrawals only",
  "p2p-commerce.ts": "held: P2P_PAYMENTS_RELEASED=false; recheck before any real-money release",
  "founding-owner-service.ts": "founding-owner gift; route paused at the monetary boundary",
};
const SQL_WRITER = /UPDATE\s+(?:lightning_wallets|wallets)\b|INSERT\s+INTO\s+lightning_wallets[\s\S]*DO\s+UPDATE\s+SET\s+sats_balance/i;
const HELPER_WRITERS = new Set(["changeLegacySats", "changeLegacyNxt", "updateWalletBalance"]);
const WRITER = /UPDATE\s+(?:lightning_wallets|wallets)\b|INSERT\s+INTO\s+lightning_wallets[\s\S]*DO\s+UPDATE\s+SET\s+sats_balance|\.update\(\s*(?:lightningWallets|wallets)\s*\)|\bchangeLegacy(?:Sats|Nxt)\s*\(|\bupdateWalletBalance\s*\(/;

/**
 * Founder rule (6 December 2026): pre-workflow rows in transactions and
 * lightning_transactions are kept untouched as historical records. No server
 * code may DELETE or TRUNCATE rows in either table, and UPDATE / upsert paths
 * may exist only in explicitly reviewed allowlisted files or paused routes.
 */
const ALLOWED_LEDGER_UPDATERS: Record<string, string> = {
  "verified-lightning.ts": "reviewed verified Lightning withdrawal settlement; marks a processing reservation completed after payment proof",
  "btc-withdrawal-attempt.ts": "reviewed BTC withdrawal queue worker; transitions active queued_btc/processing reservations only",
  "withdrawal-reconciliation.ts": "founder-reviewed reconciliation of processing/unknown withdrawals only",
  "legacy-lightning-payments.ts": "legacy Lightning queue worker; held by automaticFinancialJobsAllowed and the pool guard",
  "legacy-invoice-settlement.ts": "legacy invoice settlement; only reachable from paused invoice routes",
  "storage.ts": "updateTransactionStatus legacy helper; every caller is a paused route (checked below)",
  "kernel_agents.ts": "schedulerTick confirms pending transactions older than 30s; never modifies confirmed/historical rows",
};
const LEDGER_TABLE = '(?:"(?:lightning_transactions|transactions)"|\\b(?:lightning_transactions|transactions)\\b)';
const LEDGER_SQL_DELETE = new RegExp(`\\b(?:DELETE\\s+FROM|TRUNCATE(?:\\s+TABLE)?)\\s+(?:ONLY\\s+)?(?:public\\.)?${LEDGER_TABLE}`, "i");
const LEDGER_SQL_UPDATE = new RegExp(
  `\\b(?:UPDATE\\s+(?:ONLY\\s+)?(?:public\\.)?${LEDGER_TABLE}|MERGE\\s+INTO\\s+(?:public\\.)?${LEDGER_TABLE}|INSERT\\s+INTO\\s+(?:public\\.)?${LEDGER_TABLE}[\\s\\S]*\\bDO\\s+UPDATE\\b)`,
  "i",
);
const LEDGER_HELPER_MUTATORS = new Set(["updateTransactionStatus"]);
const LEDGER_DRIZZLE_TABLE = /^(?:[A-Za-z_$][\w$]*\.)?(?:lightningTransactions|transactions)$/;
const LEDGER_MUTATION_QUICK = /\b(?:UPDATE|DELETE|TRUNCATE|MERGE|DO\s+UPDATE)\b[\s\S]*?\b(?:lightning_transactions|transactions)\b|\b(?:lightning_transactions|transactions)\b[\s\S]*?\bDO\s+UPDATE\b|\.(?:update|delete)\s*\(\s*(?:[A-Za-z_$][\w$]*\.)?(?:lightningTransactions|transactions)\s*\)|\bonConflictDoUpdate\s*\(|\bupdateTransactionStatus\s*\(/i;

function serverFiles(dir = "server"): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : serverFiles(path);
    return /\.ts$/.test(name) && !/\.test\.ts$|\.d\.ts$/.test(name) ? [path] : [];
  });
}
type Route = { method: string; path: string };
type Finding = { file: string; route?: Route; callers?: Array<Route | undefined>; text: string };
type LedgerFinding = Finding & { kind: "update" | "delete" };

function routeOf(node: ts.Node, source: ts.SourceFile): Route | undefined {
  for (let n: ts.Node | undefined = node; n; n = n.parent) {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) &&
        /^(?:app|router)$/.test(n.expression.expression.getText(source)) &&
        /^(?:get|post|put|patch|delete|all)$/.test(n.expression.name.text) && ts.isStringLiteralLike(n.arguments[0])) {
      return { method: n.expression.name.text.toUpperCase(), path: n.arguments[0].text };
    }
  }
}

// A writer in a local helper is reachable through that helper's callers.
function callersOf(node: ts.Node, source: ts.SourceFile): Array<Route | undefined> | undefined {
  let fn: ts.Node | undefined = node;
  while (fn && !(ts.isFunctionDeclaration(fn) && fn.name)) fn = fn.parent;
  if (!fn) return undefined;
  const name = (fn as ts.FunctionDeclaration).name!.text, calls: Array<Route | undefined> = [];
  const scan = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name) calls.push(routeOf(n, source));
    ts.forEachChild(n, scan);
  };
  scan(source);
  return calls;
}

function findings(): Finding[] {
  const out: Finding[] = [];
  for (const file of serverFiles()) {
    const text = readFileSync(file, "utf8");
    if (!WRITER.test(text)) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      let hit = false;
      if ((ts.isTemplateExpression(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isStringLiteral(node)) &&
          SQL_WRITER.test(node.getText(source))) hit = true;
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : "";
        if (HELPER_WRITERS.has(name)) hit = true;
        if (name === "update" && node.arguments[0] && /^(?:lightningWallets|wallets)$/.test(node.arguments[0].getText(source))) hit = true;
      }
      if (hit) {
        const route = routeOf(node, source);
        out.push({ file: file.replace(/^server\//, ""), route, callers: route ? undefined : callersOf(node, source), text: node.getText(source).slice(0, 120) });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return out;
}

function insertTargetOfChain(expr: ts.Expression, source: ts.SourceFile): string | undefined {
  let cur: ts.Expression = expr;
  while (cur) {
    if (ts.isParenthesizedExpression(cur)) {
      cur = cur.expression;
      continue;
    }
    if (ts.isCallExpression(cur)) {
      const callee = cur.expression;
      if (ts.isPropertyAccessExpression(callee)) {
        if (callee.name.text === "insert" && cur.arguments[0]) return cur.arguments[0].getText(source);
        cur = callee.expression;
        continue;
      }
      break;
    }
    if (ts.isPropertyAccessExpression(cur)) {
      cur = cur.expression;
      continue;
    }
    break;
  }
  return undefined;
}

function ledgerFindingsInSource(file: string, text: string): LedgerFinding[] {
  if (!LEDGER_MUTATION_QUICK.test(text)) return [];
  const out: LedgerFinding[] = [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const visit = (node: ts.Node) => {
    let kind: "update" | "delete" | undefined;
    if (ts.isTemplateExpression(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isStringLiteral(node)) {
      const literal = node.getText(source);
      if (LEDGER_SQL_DELETE.test(literal)) kind = "delete";
      else if (LEDGER_SQL_UPDATE.test(literal)) kind = "update";
    }
    if (!kind && ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : "";
      if (LEDGER_HELPER_MUTATORS.has(name)) kind = "update";
      else if ((name === "update" || name === "delete") && node.arguments[0] && LEDGER_DRIZZLE_TABLE.test(node.arguments[0].getText(source))) {
        kind = name;
      } else if (name === "onConflictDoUpdate" && ts.isPropertyAccessExpression(callee)) {
        const target = insertTargetOfChain(callee.expression, source);
        if (target && LEDGER_DRIZZLE_TABLE.test(target)) kind = "update";
      }
    }
    if (kind) {
      const route = routeOf(node, source);
      out.push({
        kind,
        file: file.replace(/^server\//, ""),
        route,
        callers: route ? undefined : callersOf(node, source),
        text: node.getText(source).slice(0, 120),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

function ledgerFindings(): LedgerFinding[] {
  const out: LedgerFinding[] = [];
  for (const file of serverFiles()) {
    out.push(...ledgerFindingsInSource(file, readFileSync(file, "utf8")));
  }
  return out;
}

const concrete = (path: string) => path.replace(/:[A-Za-z_]+/g, "fixture-id");
const isClosedRoute = (r?: Route) => !!r && isPausedMonetaryRequest(r.method, concrete(r.path));

function ledgerViolations(items: LedgerFinding[]): LedgerFinding[] {
  return items.filter(f => {
    // Never allow DELETE or TRUNCATE on transactions or lightning_transactions anywhere in server code.
    if (f.kind === "delete") return true;
    if (f.file in ALLOWED_LEDGER_UPDATERS) return false;
    if (f.route) return !isClosedRoute(f.route);
    return !(f.callers && f.callers.length > 0 && f.callers.every(isClosedRoute));
  });
}

it("finds the known balance writers (the scan itself works)", () => {
  const all = findings();
  expect(all.length).toBeGreaterThan(30);
  expect(all.some(f => f.file === "internal-finance.ts")).toBe(true);
  expect(all.some(f => f.file === "routes.ts" && f.route?.path === "/api/wallet/transfer")).toBe(true);
});

it("allows balance writes only in approved posting code, held helpers or closed routes", () => {
  const violations = findings().filter(f => {
    if (APPROVED_POSTING.has(f.file)) return false;
    const closed = (r?: Route) => !!r && isPausedMonetaryRequest(r.method, concrete(r.path));
    if (f.route) return !closed(f.route);
    if (f.file in HELD_HELPERS) return false;
    // Local helpers pass only when every caller is a closed route.
    return !(f.callers && f.callers.length > 0 && f.callers.every(closed));
  });
  expect(violations, "Route new balance changes through the internal finance workflow, or close the route with the Wallet workflow refusal").toEqual([]);
});

it("keeps the converted service-fee routes free of direct balance writes", () => {
  const reopened = findings().filter(f => f.route && ["/api/keys", "/api/files/upload", "/api/secure-documents"].includes(f.route.path));
  expect(reopened).toEqual([]);
  const routes = readFileSync("server/routes.ts", "utf8");
  for (const service of ["api_key", "file_upload", "document_create"]) expect(routes).toContain(`service: "${service}"`);
});

it("never re-enables automatic deposit crediting in background observers", () => {
  for (const file of ["server/btc-wallet-sentinel.ts", "server/wnsp-io-liquidity.ts", "server/kernel_agents.ts"]) {
    expect(readFileSync(file, "utf8")).not.toMatch(WRITER);
  }
});

it("finds the known ledger row updaters (the historical-ledger scan itself works)", () => {
  const all = ledgerFindings();
  expect(all.length).toBeGreaterThanOrEqual(15);
  for (const file of Object.keys(ALLOWED_LEDGER_UPDATERS)) {
    expect(all.some(f => f.file === file && f.kind === "update"), `expected allowlisted updater ${file}`).toBe(true);
  }
  expect(all.some(f => f.file === "routes.ts" && f.route?.path === "/api/wallet/transfer")).toBe(true);
});

it("blocks any unreviewed UPDATE, DELETE, TRUNCATE, or upsert on transactions or lightning_transactions", () => {
  const violations = ledgerViolations(ledgerFindings());
  expect(
    violations,
    "Historical ledger rows in transactions and lightning_transactions must stay untouched; do not add UPDATE/DELETE/TRUNCATE paths without explicit founder review",
  ).toEqual([]);
});

it("catches synthetic UPDATE, DELETE, TRUNCATE, upsert, and Drizzle mutations targeting historical ledger tables", () => {
  const rejectedSamples: Array<[string, string]> = [
    ["server/new-backfill.ts", 'await pool.query("UPDATE transactions SET type = $1 WHERE id = $2", [t, id]);'],
    ["server/new-backfill.ts", 'await pool.query(`UPDATE public."lightning_transactions" SET status=\'completed\' WHERE id=${id}`);'],
    ["server/new-backfill.ts", 'await pool.query("DELETE FROM transactions WHERE type = \'transfer\'");'],
    ["server/new-backfill.ts", 'await pool.query("DELETE FROM lightning_transactions WHERE id = $1", [id]);'],
    ["server/new-backfill.ts", 'await pool.query("TRUNCATE TABLE lightning_transactions");'],
    ["server/new-backfill.ts", 'await pool.query("INSERT INTO transactions(id) VALUES($1) ON CONFLICT (id) DO UPDATE SET status=\'confirmed\'");'],
    ["server/new-backfill.ts", "await db.update(transactions).set({ status: 'confirmed' });"],
    ["server/new-backfill.ts", "await db.delete(lightningTransactions);"],
    ["server/new-backfill.ts", "await db.insert(transactions).values({ id }).onConflictDoUpdate({ target: transactions.id, set: { status: 'confirmed' } });"],
    ["server/new-backfill.ts", "await db.insert(schema.lightningTransactions).values({ id }).onConflictDoUpdate({ target: schema.lightningTransactions.id, set: { status: 'completed' } });"],
    ["server/new-backfill.ts", 'app.post("/api/keys", async () => { await storage.updateTransactionStatus(id, "confirmed"); });'],
    // DELETE must still fail even if placed inside an allowlisted UPDATE file or a paused route.
    ["server/verified-lightning.ts", 'await c.query("DELETE FROM lightning_transactions WHERE id=$1", [id]);'],
    ["server/routes.ts", 'app.post("/api/wallet/transfer", async () => { await db.delete(transactions); });'],
  ];
  for (const [file, code] of rejectedSamples) {
    const found = ledgerFindingsInSource(file, code);
    expect(found.length, `expected scanner to detect mutation in ${file}: ${code}`).toBeGreaterThan(0);
    expect(ledgerViolations(found).length, `expected guard to reject ${file}: ${code}`).toBeGreaterThan(0);
  }

  // Read-only SELECT, plain INSERT, and conflict-do-nothing are not mutations.
  const benignSamples = [
    'await pool.query("SELECT * FROM transactions WHERE id = $1", [id]);',
    'await pool.query("INSERT INTO lightning_transactions(user_id, type, amount_sats) VALUES($1, $2, $3)", [u, t, a]);',
    "await db.insert(transactions).values({ id });",
    "await db.insert(transactions).values({ id }).onConflictDoNothing();",
    "await db.insert(lightningTransactions).values({ id }).onConflictDoNothing();",
    "await db.insert(otherTable).values({ id }).onConflictDoUpdate({ target: otherTable.id, set: { status: 'ok' } });",
  ];
  for (const code of benignSamples) {
    expect(ledgerFindingsInSource("server/new-reader.ts", code)).toEqual([]);
  }
});
