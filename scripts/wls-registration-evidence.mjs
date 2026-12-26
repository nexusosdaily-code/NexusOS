// Static, public-source facts only. Never import an application or execute a handler.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { discover, registrationCoverage } from "./wls-inventory.mjs";

export const evidencePath = "shared/wls-registration-evidence.json";
export const publicEvidencePath = "client/public/wls-registration-evidence.json";
const read = path => readFileSync(path, "utf8");
const hash = value => createHash("sha256").update(value).digest("hex");
const routeReceiver = /^(?:app|router|[A-Za-z_$][\w$]*Router)$/;
const methods = new Set(["get", "post", "put", "patch", "delete", "head", "options", "all", "use"]);
const unique = values => [...new Set(values)].sort();
function binds(pattern, name) {
  return ts.isIdentifier(pattern) ? pattern.text === name :
    (ts.isObjectBindingPattern(pattern) || ts.isArrayBindingPattern(pattern)) &&
    pattern.elements.some(element => ts.isBindingElement(element) && binds(element.name, name));
}

function symbol(node) {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return `${symbol(node.expression)}.${node.name.text}`;
  if (ts.isElementAccessExpression(node)) return `${symbol(node.expression)}[computed]`;
  if (ts.isCallExpression(node)) return `${symbol(node.expression)}()`;
  return "(computed)";
}

// Resolve immutable lexical string constants only. Never eval, read env, assume
// parameter defaults, resolve imports, or conflate same-named function scopes.
export function resolveLocalString(node, depth = 0, seen = new Set()) {
  if (!node || depth > 24 || seen.has(node)) return null;
  const next = new Set(seen); next.add(node);
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isParenthesizedExpression(node)) return resolveLocalString(node.expression, depth + 1, next);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = resolveLocalString(node.left, depth + 1, next);
    const right = resolveLocalString(node.right, depth + 1, next);
    return left === null || right === null ? null : left + right;
  }
  if (ts.isTemplateExpression(node)) {
    let result = node.head.text;
    for (const span of node.templateSpans) {
      const value = resolveLocalString(span.expression, depth + 1, next);
      if (value === null) return null;
      result += value + span.literal.text;
    }
    return result;
  }
  if (!ts.isIdentifier(node)) return null;
  const name = node.text;
  for (let scope = node.parent; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && (scope.parameters.some(p => binds(p.name, name)) ||
        scope.name && ts.isIdentifier(scope.name) && scope.name.text === name)) return null;
    if (ts.isCatchClause(scope) && scope.variableDeclaration && binds(scope.variableDeclaration.name, name)) return null;
    if ((ts.isForOfStatement(scope) || ts.isForInStatement(scope) || ts.isForStatement(scope)) &&
        scope.initializer && ts.isVariableDeclarationList(scope.initializer) &&
        scope.initializer.declarations.some(d => binds(d.name, name))) return null;
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue;
    for (const statement of scope.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return null;
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (!binds(declaration.name, name)) continue;
        if (!ts.isIdentifier(declaration.name)) return null;
        if (!(statement.declarationList.flags & ts.NodeFlags.Const) ||
            declaration.getStart() >= node.getStart()) return null;
        return resolveLocalString(declaration.initializer, depth + 1, next);
      }
    }
  }
  return null;
}

export function describeRegistrations(path, text) {
  const ast = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true,
    path.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  if (ast.parseDiagnostics.length) throw new Error(`Cannot parse registration evidence: ${path}`);
  const records = [], occurrences = new Map();
  function add(node, method, pathNode, args = []) {
    const literal = method === "PAGE" ? !pathNode ? "(fallback)" :
      ts.isStringLiteral(pathNode) ? pathNode.text : "(dynamic path — review pending)" :
      pathNode && (ts.isStringLiteral(pathNode) || ts.isNoSubstitutionTemplateLiteral(pathNode)) ?
        pathNode.text : "(dynamic path or middleware — review pending)";
    const key = JSON.stringify([path, method, literal]);
    const occurrence = occurrences.get(key) ?? 0; occurrences.set(key, occurrence + 1);
    const called = [], delegated = [];
    function calls(n) {
      if (ts.isCallExpression(n)) called.push(symbol(n.expression));
      ts.forEachChild(n, calls);
    }
    for (const arg of args) {
      if (ts.isIdentifier(arg) || ts.isPropertyAccessExpression(arg)) delegated.push(symbol(arg));
      calls(arg);
    }
    const location = ast.getLineAndCharacterOfPosition(node.getStart(ast));
    const allCalls = unique(called), handlerReferences = unique(delegated);
    const resolved = resolveLocalString(pathNode);
    records.push({
      source: path, method, path: literal, occurrence,
      line: location.line + 1, column: location.character + 1,
      sourceSha256: hash(text),
      resolvedLocalPath: resolved,
      mountStatus: method === "PAGE" ? "page declaration; runtime navigation not tested" :
        "local declaration only; effective mount and preceding middleware require review",
      handlerReferences, directCallSymbols: allCalls,
      authorizationCandidates: unique([...allCalls, ...handlerReferences].filter(s =>
        /auth|session|owner|permission|role|admin|founder|access|approve|review|verify|guard|policy|hold|limit/i.test(s))),
      effectCandidates: allCalls.filter(s =>
        /wallet|balance|treasury|ledger|mint|burn|stake|payment|lightning|invoice|storage|db\.|insert|update|delete|write|fetch|send|publish|broadcast|queue|create|transaction/i.test(s)),
      evidenceLimit: "Static occurrences are not enforcement, reachability, transitive call-graph review or successful execution evidence.",
    });
  }
  function visit(node) {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(ast) === "Route") {
      const attr = node.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText(ast) === "path");
      add(node, "PAGE", attr?.initializer);
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        routeReceiver.test(node.expression.expression.getText(ast)) && methods.has(node.expression.name.text))
      add(node, node.expression.name.text.toUpperCase(), node.arguments[0], [...node.arguments].slice(1));
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return records;
}

export function buildRegistrationEvidence(readSource = read, current = discover(readSource)) {
  const data = JSON.parse(readSource("shared/wls-capability-inventory.json"));
  const pinned=data.stage0Review ? JSON.parse(readSource("shared/wls-capability-census.json")) : {};
  const matching=JSON.stringify(pinned.registrations)===JSON.stringify(current.registrations)&&
    JSON.stringify(pinned.registrationFiles)===JSON.stringify(current.files);
  const coverage = registrationCoverage(data, { registrations: current.registrations,
    ...(matching?{stage0ReviewSha256:pinned.stage0ReviewSha256,stage0Coverage:pinned.stage0Coverage}:{}) });
  const facts = new Map();
  for (const path of Object.keys(current.files))
    for (const row of describeRegistrations(path, readSource(path)))
      facts.set(JSON.stringify([row.source, row.method, row.path, row.occurrence]), row);
  const rows = coverage.map(row => {
    const fact = facts.get(JSON.stringify([row.source, row.method, row.path, row.occurrence]));
    if (!fact) throw new Error(`Missing registration evidence: ${row.source}:${row.method}:${row.occurrence}`);
    return { ...fact, reviewStatus: row.status, reviewId: row.reviewId, componentId: row.componentId };
  });
  return {
    schema: "WLS_REGISTRATION_EVIDENCE/1",
    scope: "Financial and non-financial declarations. Source-derived review aids, not completed semantic reviews or verified transactions.",
    privacy: "No handler arguments, request bodies, account identities, credentials or private records exported.",
    counts: {
      total: rows.length, pendingSemanticReview: rows.filter(r => r.reviewStatus === "pending").length,
      resolvedLocalPaths: rows.filter(r => r.resolvedLocalPath !== null).length,
      unresolvedLocalPaths: rows.filter(r => r.resolvedLocalPath === null).length,
    },
    rows,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const expected = JSON.stringify(buildRegistrationEvidence(), null, 2) + "\n";
  for (const path of [evidencePath, publicEvidencePath]) {
    if (process.argv.includes("--capture")) writeFileSync(path, expected);
    else if (read(path) !== expected) throw new Error(`Registration evidence drift: ${path}`);
  }
  console.log(JSON.stringify(JSON.parse(expected).counts));
}
