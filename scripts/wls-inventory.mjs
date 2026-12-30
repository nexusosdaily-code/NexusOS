import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { stage0ReviewPath, stage0CatalogPath, validateStage0Reviews, validateStage0Capabilities, buildStage0SourceCatalog, stage0SourcePaths, stage0ScopeAccepted } from "./wls-stage0-inventory.mjs";

export const inventoryPath = "shared/wls-capability-inventory.json";
export const censusPath = "shared/wls-capability-census.json";
export const markdownPath = "docs/wls-capability-trust-inventory.md";
export const publicMarkdownPath = "client/public/wls-capability-trust-inventory.md";
export const publicCensusPath = "client/public/wls-capability-census.json";
export const metadataPath = "shared/wls-capability-inventory-meta.json";
const read = p => readFileSync(p, "utf8");
const hash = text => createHash("sha256").update(text).digest("hex");
const methods = new Set(["get", "post", "put", "patch", "delete", "head", "options", "all", "use"]);
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]);
}

// AST extraction avoids matching route-shaped comments, strings or test fixtures.
// Deliberately does not claim mounted-path resolution or runtime reachability.
export function extractRoutes(path, text) {
  const ast = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true,
    path.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  if (ast.parseDiagnostics.length) throw new Error(`Cannot parse census source: ${path}`);
  const rows = [];
  function visit(n) {
    if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && n.tagName.getText(ast) === "Route") {
      const attr = n.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText(ast) === "path");
      const literal = attr?.initializer;
      rows.push({ source: path, method: "PAGE", path: !attr ? "(fallback)" :
        literal && ts.isStringLiteral(literal) ? literal.text : "(dynamic path — review pending)" });
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const { expression: receiver, name } = n.expression;
      if (/^(?:app|router|[A-Za-z_$][\w$]*Router)$/.test(receiver.getText(ast)) && methods.has(name.text)) {
        const arg = n.arguments[0];
        rows.push({ source: path, method: name.text.toUpperCase(),
          path: arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) ? arg.text :
            "(dynamic path or middleware — review pending)" });
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(ast);
  return rows;
}

export function discover(readSource = read, paths) {
  const candidates = paths ?? ["client/src/App.tsx", ...walk("server").filter(p =>
    /\.(?:ts|js)$/.test(p) && !/\.(?:test|spec|integration)\./.test(p) && !p.includes("/__tests__/")),
    ...stage0SourcePaths().filter(p=>p.startsWith("artifacts/")&&!p.startsWith("artifacts/nexusos/")&&
      !p.startsWith("artifacts/api-server/server/")&&!p.includes("/public/")&&/\.(?:tsx?|[cm]?js)$/.test(p))];
  const registrations = [];
  const files = {};
  for (const path of candidates.sort()) {
    const text = readSource(path);
    if (path !== "client/src/App.tsx" && !/\.\s*(?:get|post|put|patch|delete|head|options|all|use)\s*\(|<Route\b/.test(text)) continue;
    const rows = extractRoutes(path, text);
    if (rows.length) {
      registrations.push(...rows);
      files[path] = hash(text);
    }
  }
  registrations.sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return { registrations, files };
}

// Occurrence distinguishes repeated unresolved registrations without pretending
// the discovery extractor evaluated a template expression or router mount.
export function registrationCoverage(data, census) {
  const seen = new Map();
  return census.registrations.map(row => {
    const key = JSON.stringify([row.source, row.method, row.path]);
    const occurrence = seen.get(key) ?? 0;
    seen.set(key, occurrence + 1);
    const review = data.serviceReviews.find(service => service.registrationSource === row.source &&
      service.registrations.some(r => r.method === row.method && r.literal === row.path && r.occurrence === occurrence));
    const component = row.method === "PAGE" && data.components.find(c => c.entryPoints.includes(row.path));
    const boundary = data.stage0Review?.registrationReviewSha256 === census.stage0ReviewSha256 &&
      census.stage0Coverage?.find(r => r.source === row.source && r.method === row.method &&
        r.path === row.path && r.occurrence === occurrence);
    return { ...row, occurrence, reviewId: review?.id ?? null, componentId: component?.id ?? null,
      ...(boundary ? { boundaryReviewId: boundary.reviewId } : {}),
      status: review ? "source-reviewed-with-gaps" : boundary ? "registration-boundary-reviewed-with-gaps" :
        component ? "initial-component-review" : "pending" };
  });
}

const reviewedSources = data => [...new Set([
  ...data.components.flatMap(c => c.sources), ...data.serviceReviews.flatMap(c => c.sources),
  ...(data.stage0Review?.sources ?? [])
])].sort();
export const serviceFields = ["mounts","background","providers","identity","storage","financial","privacy","evidence","gaps"];

export function validateInventory(data, census, current, readSource = read) {
  const complete=data.status==="Complete";
  const ready = complete || data.status === "Ready for founder review — Stage 0 inventory work complete";
  if (!/^1\.\d+$/.test(data.version) || !ready && data.status !== "In progress — Stage 0 is not complete")
    throw new Error("Inventory must retain incomplete or evidence-backed review-ready status; no implicit acceptance");
  const validateStage0Evidence=()=>{if (ready) {
    if (!data.stage0Review || (complete ? !stage0ScopeAccepted(data) : data.stage0Review.ownerAcceptance !== "pending"))
      throw new Error("Missing explicit Stage 0 scope acceptance boundary");
    const registerText=readSource(stage0ReviewPath);
    if(hash(registerText)!==data.stage0Review.registrationReviewSha256 ||
      census.stage0ReviewSha256!==hash(registerText))throw new Error("Stage 0 reviewed register drift");
    const register=JSON.parse(registerText);
    validateStage0Reviews(register,census,readSource);
    if(JSON.stringify(census.stage0Coverage)!==JSON.stringify(register.rows.map(r=>({
      source:r.source,method:r.method,path:r.path,occurrence:r.occurrence,reviewId:`stage0:${r.source}`
    }))))throw new Error("Stage 0 boundary review coverage drift");
    const assessments=JSON.parse(readSource("shared/wls-stage0-assessments.json"));
    validateStage0Capabilities({...data,capabilityReviews:assessments.capabilities},readSource);
    if(hash(readSource("shared/wls-stage0-assessments.json"))!==data.stage0Review.assessmentsSha256)
      throw new Error("Stage 0 capability assessment drift");
    const catalogText=readSource(stage0CatalogPath);
    if(hash(catalogText)!==data.stage0Review.sourceCatalogSha256 ||
      catalogText!==JSON.stringify(buildStage0SourceCatalog(readSource),null,2)+"\n")
      throw new Error("Stage 0 source drift: project catalog");
    for(const path of [stage0ReviewPath,stage0CatalogPath,"shared/wls-stage0-assessments.json"])
      if(readSource(path)!==readSource(path.replace("shared/","client/public/")))
        throw new Error(`Stage 0 public evidence copy drift: ${path}`);
  }
  };
  if (!/^[0-9a-f]{40}$/.test(census.baseCommit)) throw new Error("Missing source revision pin");
  if (!census.registrations.length || !census.registrationFiles["client/src/App.tsx"])
    throw new Error("Missing application census coverage");
  const ids = new Set(data.capabilities.map(c => c.id));
  if (ids.size !== data.capabilities.length) throw new Error("Duplicate capability");
  for (const row of [...data.components, ...data.capabilities])
    for (const field of ("entryPoints" in row ?
      ["id","name","implementation","demonstrated","profiles","host","authority","distribution","privacy","gaps","sources","evidence","capabilities"] :
      ["id","name","host","authority","privacy","gap"]))
      if (!row[field]?.length) throw new Error(`Missing ${row.id}.${field}`);
  for (const id of ["wls-execution", "spectral-mirror", "explorer", "verifier"])
    if (data.components.filter(c => c.id === id).length !== 1) throw new Error(`Missing or duplicate component: ${id}`);
  if (!data.serviceReviews?.length || new Set(data.serviceReviews.map(r => r.id)).size !== data.serviceReviews.length)
    throw new Error("Missing or duplicate service reviews");
  if (ready ? data.unreviewedCapabilities.length !== 0 : new Set(data.unreviewedCapabilities).size !== ids.size ||
      data.unreviewedCapabilities.length !== ids.size || data.unreviewedCapabilities.some(id => !ids.has(id)))
    throw new Error("Unreviewed capabilities must explicitly retain every partially reviewed class");
  const assigned = new Set();
  const coverage = registrationCoverage(data, census);
  if(ready && coverage.some(r=>r.status==="pending" || !r.boundaryReviewId))
    throw new Error("Stage 0 registration boundary reviews remain incomplete");
  for (const service of data.serviceReviews) {
    for (const field of ["id","name","registrationSource","registrations","sources","capabilities",...serviceFields])
      if (!service[field]?.length) throw new Error(`Missing service ${service.id}.${field}`);
    if (!service.sources.includes(service.registrationSource))
      throw new Error(`Unpinned registration source: ${service.id}`);
    for (const route of service.registrations) {
      const key = JSON.stringify([service.registrationSource,route.method,route.literal,route.occurrence]);
      if (assigned.has(key)) throw new Error(`Duplicate reviewed registration: ${key}`);
      assigned.add(key);
      if (!Number.isInteger(route.occurrence) || route.occurrence < 0 ||
          !coverage.some(r => r.source === service.registrationSource && r.method === route.method &&
            r.path === route.literal && r.occurrence === route.occurrence))
        throw new Error(`Reviewed registration absent from census: ${key}`);
      if (!route.action?.trim() || !/^\/api\/[\w/:-]+$/.test(route.effectivePath))
        throw new Error(`Missing effective route/action: ${key}`);
    }
  }
  for (const row of [...data.components, ...data.serviceReviews]) {
    for (const id of row.capabilities) if (!ids.has(id)) throw new Error(`Unknown capability: ${id}`);
    for (const path of [...row.sources, ...(Array.isArray(row.evidence) ? row.evidence : [])]) {
      if (!/^(?:client\/src|server|shared|artifacts\/(?:wls-verifier|nexusos|api-server)|docs)\/[\w./-]+$/.test(path) ||
          path.split("/").some(p => p.startsWith("."))) throw new Error(`Unsafe reference: ${path}`);
      readSource(path);
    }
    for (const path of row.entryPoints ?? []) if (path !== "/wls-verifier/" &&
      !census.registrations.some(r => r.method === "PAGE" && r.path === path))
      throw new Error(`Entry point absent from census: ${path}`);
  }
  if (JSON.stringify(census.registrations) !== JSON.stringify(current.registrations) ||
      JSON.stringify(census.registrationFiles) !== JSON.stringify(current.files))
    throw new Error("Route census drift: review changed registrations and explicitly recapture");
  const expectedPins = reviewedSources(data);
  if (JSON.stringify(Object.keys(census.sourcePins).sort()) !== JSON.stringify(expectedPins))
    throw new Error("Reviewed source coverage drift");
  for (const [path, digest] of Object.entries(census.sourcePins))
    if (hash(readSource(path)) !== digest) throw new Error(`Reviewed source drift: ${path}`);
  if (JSON.stringify(census.reviewCoverage) !== JSON.stringify(coverage.filter(r => r.reviewId)))
    throw new Error("Registration review coverage drift");
  const publicText = JSON.stringify({ data, census });
  if (/attached_assets\/|generated-artifacts\/|replit\.dev|-----BEGIN|[?&](?:token|secret)=/i.test(publicText))
    throw new Error("Non-public evidence reference in inventory");
  validateStage0Evidence();
}

export function renderInventory(data, census) {
  const lines = [`# ${data.title}`, "", `Inventory revision ${data.version} — ${data.reviewDate}. **${data.status}.**`, "",
    data.scope, "", `Source base commit: \`${census.baseCommit}\`. Source fingerprints are in [the census](../${censusPath}).`,
    "", data.revisionPolicy, "", "## Boundaries", "", ...data.boundaries.map(s => `- ${s}`), "",
    "## Initial component review", ""];
  for (const row of data.components) {
    lines.push(`### ${row.name}`, "", `Entry points: ${row.entryPoints.map(p => `\`${p}\``).join(", ")}.`, "");
    for (const field of ["implementation","demonstrated","profiles","host","authority","distribution","privacy","gaps"])
      lines.push(`**${field[0].toUpperCase()+field.slice(1)}:** ${row[field]}`, "");
    lines.push(`**Capabilities:** ${row.capabilities.join(", ")}.`, "",
      "**Source evidence (fingerprinted):** " + row.sources.map(p => `[${p}](../${p})`).join(" · "), "",
      "**Disclosure evidence:** " + row.evidence.map(p => `[${p}](../${p})`).join(" · "), "");
  }
  const coverage = registrationCoverage(data, census);
  lines.push("## Bounded service authority reviews", "",
    `${coverage.filter(r => r.reviewId).length} source-reviewed service registrations; ${coverage.filter(r => r.componentId).length} initial component-associated registrations; ${coverage.filter(r => r.status === "pending").length} registrations remain pending. Counts describe source coverage, not runtime verification.`, "");
  for (const service of data.serviceReviews) {
    lines.push(`### ${service.name}`, "", "| Method | Effective source-traced path | Action |", "| --- | --- | --- |");
    for (const route of service.registrations)
      lines.push(`| ${route.method} | \`${route.effectivePath}\` | ${route.action} |`);
    lines.push("");
    for (const field of serviceFields) lines.push(`**${field}:** ${service[field]}`, "");
    lines.push(`**Capability classes:** ${service.capabilities.join(", ")}`, "",
      "**Source evidence (fingerprinted):** " + service.sources.map(p => `[${p}](../${p})`).join(" · "), "");
  }
  if(data.stage0Review) lines.push("## Project-wide source boundary review", "",
    `${coverage.filter(r=>r.boundaryReviewId).length}/${coverage.length} registration boundaries have source-level semantic mappings. This is an inventory, not an independently validated runtime/security audit. Delegated implementations, physical-device evidence and later-stage release gates remain explicitly qualified.`, "",
    "Download the [registration reviews](wls-stage0-registration-reviews.json), [12 capability assessments](wls-stage0-assessments.json) and [authored-source/host catalog](wls-stage0-source-catalog.json). "+
      (stage0ScopeAccepted(data)?"Founder accepted the scope and exclusions on 28 November 2026; Stage 0 is complete.":"Founder review of scope and exclusions is pending;")+" Stage 1 acceptance is governed by its separate supported-profile evidence and readiness record.", "");
  lines.push("## Capability inventory and remaining evidence limits", "",
    data.unreviewedCapabilities.length ? "The following classes still require inventory review." :
      "All 12 capability classes have source-backed inventory assessments. This does not remove their recorded future-stage trust assumptions or release gates.", "",
    ...data.unreviewedCapabilities.map(id => `- ${id}: ${data.capabilities.find(c => c.id === id).gap}`), "",
    "## External and host capability register", "");
  for (const row of data.capabilities)
    lines.push(`### ${row.name} (\`${row.id}\`)`, "", `**Host:** ${row.host}`, "",
      `**Authority:** ${row.authority}`, "", `**Privacy:** ${row.privacy}`, "", `**Evidence gap:** ${row.gap}`, "");
  lines.push("## Coverage gaps and completion gate", "", ...data.coverageGaps.map(s => `- ${s}`), "",
    "## Application and server registration census", "",
    "Every discovered registration is listed below and has a corresponding source-boundary mapping in the review download. Repeated registrations, retained scaffolds and fixtures are explicit, not presumed live endpoints. USE entries may be middleware or unresolved mounts. Source literals are not guaranteed full mounted URLs. Local handler effects remain subject to upstream authority and hold checks.", "",
    "| Method | Source path / route literal | Registration source | Review coverage |",
    "| --- | --- | --- | --- |");
  for (const row of coverage) {
    const component = row.method === "PAGE" && data.components.find(c => c.entryPoints.includes(row.path));
    const service = data.serviceReviews.find(r => r.id === row.reviewId);
    const escape = s => s.replaceAll("|", "\\|").replaceAll("`", "'");
    lines.push(`| ${row.method} | \`${escape(row.path)}\` | \`${row.source}\` | ${row.boundaryReviewId ? "Source boundary reviewed with explicit evidence gaps; see registration-review download" : service ? `${service.name}: source-reviewed with gaps (occurrence ${row.occurrence}); see effective paths above` : component ? `Initial ${component.name} review; gaps remain` : "Pending review — capability, authority, privacy and evidence gap"} |`);
  }
  lines.push("", "## Other named application surfaces", "",
    "| Surface | Current coverage |", "| --- | --- |",
    "| WLS Verifier `/wls-verifier/` | Initial component review above; separate app, distribution gates remain |",
    "| API Server | Literal registration census above; jobs, outbound calls and effective mounts need review |",
    "| NexusOS Offline Sharing native app | Retained code; Bluetooth work stopped, no new device evidence |",
    "| Canvas / mockup sandbox | Development-only design surface; semantic and permission review pending |",
    "", "## Maintaining this inventory", "",
    "Run `npm run check:development-record` for inventory/source drift and disclosure parity. Run `npm run test:browser-wls-inventory` against the running development preview for public-page details, keyboard access, downloads, narrow layouts and enlarged text. For the actual disclosure component without starting the application shell, database, storage probes or background publishers, use `node scripts/test-browser-wls-inventory.mjs --isolated`; this is not full-page or deployed-route verification. After reviewing source drift, `node scripts/wls-inventory.mjs --capture` refreshes only the source census/fingerprints, review associations and generated Markdown; it does not approve any behavior or close gaps. Update the shared component/capability record and increment the inventory revision for a substantive future review. Do not replace dated evidence or infer production deployment from a source check.", "");
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = JSON.parse(read(inventoryPath));
  const current = discover();
  if (process.argv.includes("--capture")) {
    const census = { baseCommit: execFileSync("git", ["rev-parse","HEAD"], {encoding:"utf8"}).trim(),
      registrationFiles: current.files, registrations: current.registrations,
      sourcePins: Object.fromEntries(reviewedSources(data).map(p => [p, hash(read(p))])) };
    if(data.stage0Review){
      const text=read(stage0ReviewPath),register=JSON.parse(text);
      validateStage0Reviews(register,census);
      census.stage0ReviewSha256=hash(text);
      census.stage0Coverage=register.rows.map(r=>({source:r.source,method:r.method,path:r.path,occurrence:r.occurrence,reviewId:`stage0:${r.source}`}));
    }
    census.reviewCoverage = registrationCoverage(data, census).filter(r => r.reviewId);
    writeFileSync(censusPath, JSON.stringify(census, null, 2) + "\n");
  }
  if (!existsSync(censusPath)) throw new Error("Capture the initial source census first");
  const census = JSON.parse(read(censusPath));
  validateInventory(data, census, current);
  const coverage = registrationCoverage(data, census);
  const markdown = renderInventory(data, census);
  const metadata = JSON.stringify({ baseCommit: census.baseCommit,
    censusSha256: hash(read(censusPath)),
    reviewedSourceFiles: Object.keys(census.sourcePins).length,
    registrationSourceFiles: Object.keys(census.registrationFiles).length,
    discoveredRegistrations: census.registrations.length,
    reviewedServiceRegistrations: census.reviewCoverage.filter(r => r.reviewId).length,
    initialComponentRegistrations: coverage.filter(r => r.componentId).length,
    pendingRegistrations: coverage.filter(r => r.status === "pending").length,
    registrationBoundaryReviews: coverage.filter(r => r.boundaryReviewId).length,
    pendingBySource: Object.entries(coverage.filter(r => r.status === "pending").reduce((counts, row) => {
      counts[row.source] = (counts[row.source] ?? 0) + 1; return counts;
    }, {})).map(([source, count]) => ({ source, count })) }, null, 2) + "\n";
  for (const [path, content] of [[markdownPath, markdown], [publicMarkdownPath, markdown],
    [publicCensusPath, read(censusPath)], [metadataPath, metadata]]) {
    if (process.argv.includes("--check")) {
      if (!existsSync(path) || read(path) !== content) throw new Error(`Inventory generated output drift: ${path}`);
    } else writeFileSync(path, content);
  }
  if (process.argv.includes("--check")) {
    console.log(`PASS inventory: ${data.components.length} initial component reviews, ${data.capabilities.length} capability classes, ${census.registrations.length} discovered registrations; ${data.status}.`);
  }
}
