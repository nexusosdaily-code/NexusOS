import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import ts from "typescript";

export const digest = text => createHash("sha256").update(text).digest("hex");
const read = path => readFileSync(path, "utf8");
const dataPath = "shared/transaction-coverage.json";
export const censusPath = "shared/transaction-coverage-census.json";
// Canonical directories only: server/client compatibility symlinks are not scanned twice.
export const roots = ["artifacts/api-server/server", "artifacts/nexusos/src",
  "artifacts/nexusos-offline", "artifacts/wls-verifier/src", "shared", "scripts", "lib/db"];
function walk(path) {
  if (!existsSync(path)) return [];
  return readdirSync(path, { withFileTypes: true }).flatMap(e =>
    e.isSymbolicLink() || /^(?:node_modules|dist|build|generated-artifacts|__tests__|\.|files$)/.test(e.name) ? [] :
    e.isDirectory() ? walk(`${path}/${e.name}`) : [`${path}/${e.name}`]);
}
export function sourcePaths() {
  return [...roots.flatMap(walk), ...readdirSync(".").filter(p => /\.(?:py|sql)$/.test(p))]
    .filter(p => /\.(?:ts|tsx|js|mjs|cjs|py|sql)$/.test(p) && !/\.(?:test|spec|integration)\.|(?:^|\/)test[-_/]|specimens|fixtures/.test(p)).sort();
}
const monetary = /wallet|lightning|sats|wnusd|wsats|rune|treasury|balance|payment|purchase|stake|mint|airdrop|collateral|withdraw|deposit|liquidity|reward|fee|grant|donat|contract/i;
const dml = /\b(?:insert\s+into|update|delete\s+from|truncate(?:\s+table)?|merge\s+into)\s+["\w.]+/i;
const helper = /changeLegacy(?:Sats|Nxt)|updateWalletBalance|verifiedPosting|settleLegacyInvoice|reserveBitcoinFunding|settleBitcoinFunding|appendMonetaryReceipt|include(?:Bundle|Staking|AdapterPublic)Receipt|sendPayment|payInvoice|sendRawTransaction|broadcastTransaction/i;
const methods = new Set(["get","post","put","patch","delete","head","options","all","use"]);
// Source-traced route families. These are bounded assessments, not universal
// authority assertions. Exact policy behavior is checked separately in tests.
export function routeFamily(anchor) {
  const [method,path] = anchor.split(" ");
  if (!path?.startsWith("/api/")) return null;
  if (/^\/api\/internal-finance(?:\/|$)/.test(path)) return "internal-finance";
  if (/^\/api\/verified-sats-staking\/?$/.test(path) ||
      method==="POST" && path==="/api/spectral-bundles/create") return "public-adapters";
  if (path==="/api/external-funding/receipts") return "external-funding";
  if (/^\/api\/lightning\/verified-payments/.test(path)) return "provider-recovery";
  if (/^\/api\/(?:p2p\/.*(?:purchase|buy|hold|release|refund|pay|accept|tips|orders))/.test(path)) return "p2p";
  if (/^\/api\/(?:staking|wnusd|wsats|lp|spectral-bundles)/.test(path)) return "legacy-defi";
  if (/^\/api\/(?:rune|btc|fractal|nxt-fb|pipeline|transmit\/ordinal)/.test(path)) return "runes-bridges";
  if (/^\/api\/(?:governance\/proposals|community\/mint|campaign\/donate|crowdfund\/zap-goal|airdrop)/.test(path)) return "governance-donations";
  if (/^\/api\/(?:contracts|app\/[^/]+\/run|dev\/contract)/.test(path)) return "contracts-vm";
  if (/^\/api\/(?:files\/upload|secure-documents|spectral-db\/(?:store|store-file|audit-mine|audit-backfill)|agent-bus\/send|dev\/message|keys$)/.test(path)) return "metered-services";
  if (/^\/api\/(?:lightning|wallet\/transfer|swap\/)/.test(path)) return "legacy-wallet";
  if (path==="/api/admin/founding-owner-gift") return "treasury-admin-background";
  if (/^\/api\/(?:admin\/(?:fix-ln-balance|.*correction|reconcile-ledger|watched-wallets|orders)|dev\/(?:transfer|pay|mint))/.test(path)) return "treasury-admin-background";
  return null;
}
export function extractCandidates(source, text) {
  const rows = [];
  const add = (kind, anchor, start, scope = "(module)") => rows.push({
    source, line: text.slice(0, start).split("\n").length, kind, anchor: anchor.slice(0, 240), scope
  });
  if (/\.(?:py|sql)$/.test(source)) {
    text.split("\n").forEach((line, index, lines) => {
      if (dml.test(line) || monetary.test(line) && /\b(?:execute|commit|send|pay|balance|credit|debit)\b/i.test(line))
        add("non-js-review", digest(line), lines.slice(0,index).join("\n").length + (index ? 1 : 0));
    });
    return rows;
  }
  const ast = ts.createSourceFile(source, text, ts.ScriptTarget.Latest, true,
    source.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  if (ast.parseDiagnostics.length) throw new Error(`Cannot parse discovery source ${source}`);
  const scopeOf = n => {
    for (let p = n.parent; p; p = p.parent)
      if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p) || ts.isVariableDeclaration(p)) && p.name)
        return p.name.getText(ast).slice(0,120);
    return "(module)";
  };
  function visit(n) {
    const start = n.getStart(ast), scope = scopeOf(n);
    if (ts.isCallExpression(n)) {
      const call = n.expression.getText(ast);
      if (ts.isPropertyAccessExpression(n.expression)) {
        const { expression: receiver, name } = n.expression;
        if (/^(?:app|router|[\w$]*Router)$/.test(receiver.getText(ast)) && methods.has(name.text)) {
          const arg = n.arguments[0];
          const path = arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) ? arg.text : "(dynamic-or-middleware)";
          add("route", `${name.text.toUpperCase()} ${path}`, start, scope);
          const row=rows.at(-1);
          // Direct lexical evidence only, not resolved imports or transitive reachability.
          const calls=new Set(), writes=new Set();
          const inspect=child=>{
            if(ts.isCallExpression(child)){
              const target=child.expression.getText(ast);
              if(helper.test(target) || monetary.test(target)) calls.add(target.slice(0,160));
            }
            if(ts.isStringLiteral(child) || ts.isNoSubstitutionTemplateLiteral(child) || ts.isTemplateExpression(child)){
              const sql=ts.isTemplateExpression(child)?child.getText(ast):child.text;
              for(const match of sql.matchAll(/\b(?:insert\s+into|update|delete\s+from|truncate(?:\s+table)?|merge\s+into)\s+(["\w.]+)/gi))
                writes.add(match[1]);
            }
            ts.forEachChild(child,inspect);
          };
          n.arguments.slice(1).forEach(inspect);
          row.lexicalCalls=[...calls].sort(); row.literalMutationTargets=[...writes].sort();
        }
        // Include all ORM writer candidates, even unknown tables. Query strings are separately inspected.
        if (/^(?:insert|update|delete|execute|query)$/.test(name.text)) {
          const arg=n.arguments[0];
          // Do not publish raw SQL or static values: repository code can contain
          // historical identity literals. Keep a locator/hash and table symbols.
          const target=!arg?"":ts.isIdentifier(arg)||ts.isPropertyAccessExpression(arg)
            ?arg.getText(ast):`source-expression-sha256:${digest(arg.getText(ast))}`;
          add("writer-or-query", `${call}(${target})`, start, scope);
        }
      }
      if (helper.test(call)) add("money-helper", call, start, scope);
      if (/^(?:setInterval|setTimeout)$/.test(call) || /(?:cron|schedule)\./i.test(call))
        add("background", call, start, scope);
      if (monetary.test(call) && /(?:pay|send|submit|broadcast|refund|settle|credit|debit|mint|claim|fund|reserve|transfer)/i.test(call))
        add("economic-call", call, start, scope);
    }
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n)) {
      const value = ts.isTemplateExpression(n) ? n.getText(ast) : n.text;
      if (dml.test(value)) {
        add("sql-mutation", digest(value), start, scope);
        rows.at(-1).literalMutationTargets=[...new Set([...value.matchAll(/\b(?:insert\s+into|update|delete\s+from|truncate(?:\s+table)?|merge\s+into)\s+(["\w.]+)/gi)].map(m=>m[1]))].sort();
      }
      if (source.includes("/src/") && /\/api\//.test(value))
        add("client-api", value.match(/\/api\/[\w/:${}.-]*/)?.[0] ?? "(dynamic)", start, scope);
    }
    ts.forEachChild(n, visit);
  }
  visit(ast);
  return rows;
}
export function discover(paths = sourcePaths(), readSource = read) {
  const files = {}, candidates = [];
  for (const source of paths) {
    const text = readSource(source);
    files[source] = digest(text); // Even files without matches: new aliases/code require review.
    candidates.push(...extractCandidates(source, text));
  }
  return { files, candidates };
}
function traceRows(discovery, data) {
  return discovery.candidates.map((row, index) => {
    const routeReview=row.kind==="route"?routeFamily(row.anchor):null;
    const family = routeReview ?? data.families.find(f => f.sources.some(p =>
      row.source === p.replace(/^server\//,"artifacts/api-server/server/")) &&
      f.id !== "internal-finance" && f.id !== "public-adapters" && f.id !== "provider-recovery")?.id ?? null;
    // Family membership is a source index, never a transitive proof of a caller's safety.
    const assessment=routeReview?data.families.find(f=>f.id===routeReview):null;
    // GET rows can be metadata-only, read-triggered writers, or guarded reads.
    // Retain that distinction instead of declaring a whole route family active.
    return { candidate: index, familyHint: family, status: assessment?.status ?? "unreviewed",
      review: assessment?"bounded-family-source-trace":"unresolved",
      traceFields:assessment?`families/${assessment.id}`:"traceDefaults",
      actualWriter: row.kind === "sql-mutation" || row.kind === "writer-or-query" ? "candidate-source-location" : "call-graph-unresolved" };
  });
}
const traceDefaults = {
  authority:"Not individually resolved; see named family trace where applicable",
  economicEffects:"Candidate only; inspect source and callers",
  receiptProfile:"Not proven for this candidate", publicProjection:"Not proven for this candidate",
  verifier:"Not proven for this candidate", restrictions:"No execution authority granted by inventory",
  recovery:"Unreviewed; never retry an economic effect based on this register"
};
export function validateCoverage(data, census, current, readSource = read) {
  if (data.contract !== "NEXUS_TRANSACTION_INTEGRATION/1" || !/^[a-f0-9]{40}$/.test(census.baseCommit)) throw new Error("Invalid contract/revision pin");
  if (JSON.stringify({ files:census.files, candidates:census.candidates }) !== JSON.stringify(current))
    throw new Error("Unregistered entry point/writer or source drift; review and explicitly recapture transaction coverage");
  const required = ["authority","effects","writer","receipt","public","verifier","restrictions","recovery","sources"];
  if (!data.mandatoryReleaseGates || Object.keys(data.mandatoryReleaseGates).length!==6)
    throw new Error("Mandatory ecosystem verification, recording and resolution gates are missing");
  for (const family of data.families) {
    if(!data.familyMigrationGates?.[family.id]) throw new Error(`Missing migration/release gate ${family.id}`);
    if (!data.statuses.includes(family.status) || required.some(k => !family[k]?.length)) throw new Error(`Incomplete family ${family.id}`);
    for (const p of family.sources) if (census.reviewedSources[p] !== digest(readSource(p))) throw new Error(`Family source drift ${p}`);
  }
  if (JSON.stringify(census.traces) !== JSON.stringify(traceRows(current,data))) throw new Error("Candidate trace drift");
  if (JSON.stringify(census.traceDefaults)!==JSON.stringify(traceDefaults)) throw new Error("Unresolved trace defaults drift");
  if (census.traces.some(r => r.status === "active-covered")) throw new Error("No current candidate has complete contract coverage");
}
export function renderCoverage(data, census) {
  return [`# Unified transaction coverage register`, "",
    `Revision ${data.version} — ${data.reviewDate}. **${data.status}.**`, "", data.summary, "",
    `Contract: \`${data.contract}\`. Source base: \`${census.baseCommit}\`. SHA-256 file pins plus every candidate and unresolved trace are in [the machine-readable register](transaction-coverage-census.json).`,
    "", "Source pins include workspace changes atop that base; neither is a deployed-revision claim.",
    "", "## Status vocabulary", "",
    "- active-covered: satisfies every applicable integration gate (no current family claims this).",
    "- active-partially-covered: named host adapter enforces some checks, but mandatory WLS and independent checking remain gaps.",
    "- paused-unintegrated: restricted, not a delivered transparent workflow.",
    "- recovery-only: retained obligations only, no new financial authority.",
    "- synthetic-only: isolated fixtures/scaffolding, no live evidence adapter.",
    "- unreviewed: unresolved candidate; unknown never becomes verified.",
    "", "## Mandatory gates for every financial family", "",
    ...Object.entries(data.mandatoryReleaseGates).map(([key,value])=>`- **${key}:** ${value}`),
    "", "## Discovery and residual limits", "", ...data.limitations.map(x => `- ${x}`),
    "", `Scanned ${Object.keys(census.files).length} production/source-tool files; retained ${census.candidates.length} candidate occurrences (not distinct financial workflows). ${census.traces.filter(r=>r.review==="bounded-family-source-trace").length} route occurrences link to bounded family assessments and lexical calls/literal mutation targets; all other candidates remain individually unreviewed. Family status concerns the economic workflow: it does not imply metadata-only GET routes are paused, establish runtime reachability, or certify indirect callers. Candidate traces inherit unresolved fields from traceDefaults or the explicitly referenced family; source/line plus lexicalCalls and literalMutationTargets locate direct writers without claiming a complete transitive call graph. No row is active-covered.`,
    "", ...data.families.flatMap(f => [`## ${f.name}`, "", `**Status:** ${f.status}.`, "",
      ...["entry","authority","effects","writer","receipt","public","verifier","restrictions","recovery"].flatMap(k => [`**${k}:** ${f[k]}`, ""]),
      `**Mandatory migration and release gate:** ${data.familyMigrationGates[f.id]} All mandatory gates above apply.`, "",
      "**Source fingerprints:** " + f.sources.map(p => `\`${p}\` (${census.reviewedSources[p]})`).join(" · "), ""]),
    "## Integration and convergence", "",
    "See [the versioned contract and migration gates](transaction-integration-contract.md). Run `node scripts/transaction-coverage.mjs --check` and the transaction-integration conformance tests. Explicit `--capture` refreshes fingerprints and candidates after source review; it does not certify candidate coverage or approve execution.",
    ""].join("\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = JSON.parse(read(dataPath)), current = discover();
  if (process.argv.includes("--capture")) {
    const census = { version:1, baseCommit:execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim(),
      ...current, reviewedSources:Object.fromEntries([...new Set(data.families.flatMap(f => f.sources))].sort().map(p => [p,digest(read(p))])),
      traceDefaults, traces:traceRows(current,data) };
    // Compact generated data; repeated unresolved evidence lives in traceDefaults.
    writeFileSync(censusPath, JSON.stringify(census)+"\n");
  }
  const census = JSON.parse(read(censusPath));
  validateCoverage(data,census,current);
  const outputs = {
    "docs/transaction-coverage-register.md":renderCoverage(data,census),
    "artifacts/nexusos/public/transaction-coverage-register.md":renderCoverage(data,census),
    "artifacts/nexusos/public/transaction-coverage-census.json":read(censusPath),
    "artifacts/nexusos/public/transaction-integration-contract.md":read("docs/transaction-integration-contract.md"),
    "artifacts/nexusos/public/wls-fin-exact.md":read("docs/wls-fin-exact.md"),
    "artifacts/nexusos/public/transaction-reconciliation.md":read("docs/transaction-reconciliation.md"),
    "artifacts/nexusos/public/transaction-coverage.json":read(dataPath)
  };
  for (const [path, text] of Object.entries(outputs)) {
    if (process.argv.includes("--check")) {
      if (!existsSync(path) || read(path) !== text) throw new Error(`Disclosure drift: ${path}`);
    } else writeFileSync(path,text);
  }
  console.log(`PASS transaction register: ${Object.keys(current.files).length} files, ${current.candidates.length} unresolved candidates; ${data.families.length} bounded family assessments.`);
}
