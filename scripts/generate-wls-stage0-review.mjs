// One-time assembly of the reviewed Stage 0 source observations. Not a reviewer:
// changing source or analysis requires a new explicit corroboration pass.
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import ts from "typescript";
import { buildRegistrationEvidence } from "./wls-registration-evidence.mjs";
import { registrationId, sha, stage0ReviewPath, stage0CatalogPath, buildStage0SourceCatalog, validateStage0Reviews } from "./wls-stage0-inventory.mjs";
const read=p=>readFileSync(p,"utf8");
const root="generated-artifacts/wls-semantic-review/source-closure-2";
const data=JSON.parse(read("shared/wls-capability-inventory.json"));
const facts=buildRegistrationEvidence();
const analyses=new Map();
for(const path of readdirSync(root).filter(p=>/^stage0-analysis-\d+\.json$/.test(p))){
  const input=JSON.parse(read(`${root}/${path}`));
  if(!input.identityValid||input.sourceSha256!==sha(read(input.source)))throw Error(`Uncorroborated input/source drift: ${path}`);
  for(const row of input.rows){
    if(analyses.has(row.id))throw Error("Duplicate review observation");
    analyses.set(row.id,row);
  }
}
// Corroborated boundary decisions. These correct material ambiguities in the
// source summaries instead of treating a route name or missing session middleware
// as proof of authority, privacy or a bypass.
const corrections={
  "/api/auth/nostr":{authority:"Signed Nostr event verification and event-age checks; no pre-existing session is expected for a login. Founder access remains constrained by shared authenticate/founder-session policy.",
    evidenceGap:"Signed-event purpose/replay/future-time robustness needs separate adversarial review. This is not an approved alternative founder sign-in or proof of external identity."},
  "/api/auth/nsec-login":{effects:"Retired endpoint returns a refusal; do not count retained or historical secret-login code as active execution."},
  "/api/guide/ask":{authority:"Intentionally public question lookup against the shipped guide knowledge base.",
    effects:"Bounded question lookup and JSON response; this handler does not call an external LLM.",
    evidenceGap:"Source lookup is not proof of correctness or independent validation of the knowledge base."},
  "/api/wnsp/wascii/lookup":{effects:"Computes numeric wavelength/frequency/energy representations from a character in host software.",
    evidenceGap:"These numerical representations do not demonstrate physical electromagnetic computation or hardware."},
  "/api/spectral-db/encode-preview":{effects:"Forwards caller text/label to the configured spectral service and returns the response; do not call this wholly local computation.",
    privacy:"Caller text leaves the browser and is sent to the configured service. No no-upload or operator-inaccessible secrecy claim applies.",
    evidenceGap:"Configured service ownership, behavior, resource limits and runtime availability are not established by this source review."},
  "/api/nostr/publish":{authority:"The local handler has no authenticate middleware; content type/length checks precede provider publication.",
    evidenceGap:"Public external-write authority/rate limits and unified receipts require explicit later review before claiming the common verified transaction workflow."},
  "/api/telegram/webhook":{authority:"The local webhook has no authenticate middleware; it interprets provider-shaped updates and performs duplicate checks.",
    evidenceGap:"Provider-origin authentication/replay limits and external effects require separate review; source presence does not establish a trusted Telegram sender."},
  "/api/wls/files/offline/pair":{authority:"Development-only pilot registration; bounded schema carries proof, confirmation, device public key, role and enrollment mode, delegated to records.start.",
    evidenceGap:"Absence of website-session middleware is not evidence of unrestricted enrollment. Record-layer challenge/approval behavior remains a protocol and physical-device evidence dependency."},
  "/api/wls/files/offline/exchange":{authority:"Development-only pilot exchange validates id, secret and signature, then delegates to records.exchange. It is not an anonymous bearer-token issuance assertion.",
    evidenceGap:"Challenge/session issuance depends on the record implementation; deployment and device compatibility are not certified. Bluetooth expansion remains stopped."},
};
const modules={
  "client/src/App.tsx":"Ordered Wouter navigation; ProtectedRoutes wraps its branch in ProtectedRoute. Public routes and fallback dispatch are separate. UI gates do not grant server data authority.",
  "server/routes.ts":"Root application registrar mounted by server/index.ts. Monetary boundary is installed first. Session/API-key, role, ownership, optional-auth, provider and intentionally public handlers remain distinct.",
  "server/index.ts":"Server lifecycle and ordered middleware: diagnostics, cookies/session request guard, traffic controls, bounded parsers, route installation, API 404 and error/static/development handlers. This is not a blanket authenticated router.",
  "server/explorer.ts":"Root-mounted public projections and separately authenticated expected-owner reads. Public source/commitments are not consent to disclose execution output, private state or wallet balances.",
  "server/community-election-handler.ts":"Root-mounted community-election registrar. Public records/overview are distinct from authenticated person, nomination, ballot and mandate operations; governance functions retain their own authority rules.",
  "server/private-trust-handler.ts":"Root-mounted authenticated private trust workspace with private input/error boundary; delegated governance services preserve private lineage and distinct legal purposes.",
  "server/wallet-wave-handler.ts":"Root-mounted authenticated communications before generic message routes; consent, identity resolution, private delivery and stored receipts remain separate from public disclosure.",
  "server/p2p-file-routes.ts":"Root-mounted P2P session/file registrar with SessionSockets and shared user sessions; WLS file routes are delegated. The offline pilot is conditional, not a new production/native release.",
  "server/p2p-commerce-routes.ts":"Root-mounted commerce/hold actions under the global monetary policy; market visibility is not buyer consent or authority to release held funds.",
  "server/wave-vault-routes.ts":"Root-mounted user-scoped draft/media storage and delivery interfaces. Stored objects, signed URLs and provider metadata are not public merely because a page exists.",
  "server/manual-social-routes.ts":"Root-mounted manually approved publishing with provider readback and uncertain-write finality; no automatic replay of an uncertain external write.",
  "server/internal-finance.ts":"Root-mounted reviewed internal adapters and public/private receipt projections under monetary/owner controls; denomination and internal accounting are not external custody or settlement.",
  "server/wls-build-routes.ts":"Root-mounted owner-bound build/asset/receipt routes, consent-controlled inclusion and private proof/block-link export; a proof authenticates the declared assertion, not external-world truth.",
  "server/wls-channel-lab-route.ts":"Built-in scenario comparison only; browser custom drafts/traces stay local. No general user-source server runner is authorised.",
  "server/wls-file-routes.ts":"Registered through the P2P file registrar: authenticated owners/participants, selected-file storage, acknowledgements and private signed evidence. Receipt is not proof a person read bytes.",
  "server/wls-offline-routes.ts":"Conditional development-only enrollment/device pilot with per-IP budgets, private/no-store responses, human approval and challenge/device credentials. Retained code is not Bluetooth/device certification.",
  "server/hardware-review-hold.ts":"Installed before the real hardware/promotion mutations; a GET reports readiness and an array of POST targets enforces the existing hold before writes.",
  "server/static.ts":"Production/static/SEO delivery, cache and route fallbacks. Serving JavaScript or a disclosure does not authenticate the release or prove the client executed it.",
  "server/vite.ts":"Development-only Vite middleware, module delivery/HMR and app fallback. This is a trusted development distribution boundary, not independent production hosting.",
  "server/safety/authority-app.ts":"Separate authority-process factory, not a main-app router. The standalone entry point requires configured key/journal/checkpoint and founder-only governance mode; independent hosting/control is not demonstrated.",
  "server/social-broadcast.browser.fixture.ts":"Browser test fixture registrations, not production product endpoints. They remain in the census to avoid silently deleting discovered declarations.",
  "artifacts/api-server/src/app.ts":"Retained scaffold application, distinct from the configured package's serve:development legacy application. Ordered request logging, CORS and body parsers mount the scaffold router at /api. Source presence does not establish live reachability.",
  "artifacts/api-server/src/routes/index.ts":"Scaffold router mounts healthRouter without another prefix; the parent app contributes /api. It is not a second financial or WLS authority.",
  "artifacts/api-server/src/routes/health.ts":"Scaffold public GET /api/healthz validates a static health response; it does not check database, providers, language conformance or the live legacy service.",
};
const extraSources=["server/auth.ts","server/founder-access.ts","server/monetary-policy.ts","server/storage.ts",
  "server/spectral-record-privacy.ts","server/safety/authority-main.ts","server/safety/controller.ts",
  "server/session-sockets.ts","server/p2p-file-routes.ts","server/wls-offline-records.ts","client/src/hooks/use-auth.tsx"];
for(const path of [...Object.keys(modules),...extraSources])if(!existsSync(path))throw Error(`Missing reviewed source ${path}`);
const appText=read("client/src/App.tsx"),appAst=ts.createSourceFile("App.tsx",appText,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const pageScopes=new Map();
function visit(n,fn=""){
  if(ts.isFunctionDeclaration(n)&&n.name)fn=n.name.text;
  if((ts.isJsxSelfClosingElement(n)||ts.isJsxOpeningElement(n))&&n.tagName.getText(appAst)==="Route"){
    const p=appAst.getLineAndCharacterOfPosition(n.getStart(appAst));pageScopes.set(`${p.line+1}:${p.character+1}`,fn);
  }
  ts.forEachChild(n,child=>visit(child,fn));
}
visit(appAst);
const clean=s=>String(s??"").replace(/\s*\[L?\d+[^\]]*\]/g,"")
  .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,"[private identity reference omitted]")
  .replace(/(?:[\w-]+\.)*replit\.dev(?::\d+)?(?:\/[^\s]*)?/gi,"[development origin omitted]")
  .replace(/(?:attached_assets|generated-artifacts)\/[^\s"',;]+/gi,"[non-public evidence reference omitted]")
  .replace(/[?&](?:token|secret)=[^\s"',;]*/gi,"[credential-bearing query omitted]").trim();
const rows=facts.rows.map(row=>{
  const id=registrationId(row),analysis=analyses.get(id);
  const service=data.serviceReviews.find(r=>r.id===row.reviewId);
  const route=service?.registrations.find(r=>r.method===row.method&&r.literal===row.path&&r.occurrence===row.occurrence);
  let observation;
  if(row.method==="PAGE"){
    const scope=pageScopes.get(`${row.line}:${row.column}`);
    if(!scope)throw Error("Page navigation scope missing");
    observation={action:`${scope}: ${row.path}`,authority:scope==="ProtectedRoutes"?
      "ProtectedRoute UI gate using the shared AuthProvider; backend authorization remains independently required.":
      "No enclosing ProtectedRoute in this declaration branch; internal component guards and server-owned permissions are separate.",
      effects:"Selects/render-delegates a page component. This does not itself prove the effects of that component's event handlers or shared shell.",
      privacy:"A navigable URL does not authorise access to private API data. AuthProvider and shared shell can make session/network requests.",
      workflow:"Navigation is an entry surface into the common workflow, not a receipt, consent, execution or public-inclusion event by itself.",
      gap:"Page implementation and host effects are accounted separately by the server/capability/source catalogs. End-to-end migration/parity and real-device observations remain later-stage obligations."};
  }else if(service){
    observation={action:route.action,authority:service.identity,effects:`${service.storage} ${service.financial}`,
      privacy:service.privacy,workflow:service.evidence,gap:service.gaps};
  }else if(row.source.startsWith("artifacts/api-server/src/")){
    observation={action:row.method==="GET"?"Scaffold health response":"Scaffold ordered middleware/router mount",
      authority:"No user authority granted. This retained app is not the configured legacy service entry point.",
      effects:row.method==="GET"?"Parses and returns the static health response":"Installs logging/CORS/body parsing or delegates to the health router.",
      privacy:"Request logger omits query strings; no private financial, identity or WLS proof payload is returned by the health route.",
      workflow:"Operational scaffolding only; it is not a verified transaction or independent availability witness.",
      gap:"Runtime reachability is not inferred from the declaration. Source review is not deployment validation."};
  }else{
    if(!analysis||analysis.declaration.sourceSha256!==row.sourceSha256)throw Error(`Missing current source analysis: ${row.source}:${row.line}`);
    observation=Object.fromEntries(["action","authority","effects","privacy","workflow","gap"].map(k=>[k,clean(analysis[k])]));
  }
  const effective=row.resolvedLocalPath??(row.method==="PAGE"&&row.path!=="(fallback)"?row.path:
    row.method==="USE"?"Ordered middleware; see module scope and source location":
    row.path==="(fallback)"?"Ordered fallback; no literal URL":
    "Computed/array target; see source and module scope, not a resolved URL claim");
  const correction=corrections[effective]??{};
  const text=read(row.source),line=text.split("\n")[row.line-1];
  const symbol=row.method==="PAGE"?"Route":line.match(/[A-Za-z_$][\w$]*/)?.[0];
  if(!symbol||!line.includes(symbol))throw Error("Missing declaration citation");
  return {id,source:row.source,method:row.method,path:row.path,occurrence:row.occurrence,
    sourceSha256:row.sourceSha256,effectiveEntryPoint:effective,
    entryPointKind:row.source.endsWith(".fixture.ts")?"development-fixture":
      row.source.includes("/safety/")?"separate-authority-process":
      row.method==="PAGE"?"page-navigation":row.method==="USE"?"ordered-middleware":"handler-or-delegated-handler",
    action:observation.action,authority:observation.authority,effects:observation.effects,
    privacy:observation.privacy,workflow:observation.workflow,
    evidenceGap:observation.gap&&observation.gap!=="None"?observation.gap:
      "Source observation only; runtime enforcement, physical behavior and independent review are not established.",
    ...correction,citations:[{source:row.source,line:row.line,symbol}]};
});
const register={schema:"WLS_STAGE0_REGISTRATION_REVIEWS/1",reviewDate:"28 November 2026",
  reviewMethod:"AI-assisted source review; not independent or runtime validation",
  interpretation:"Rows describe local declarations and delegated effects, not observed runtime success. Earlier monetary, session, hold and ownership boundaries can refuse before a handler effect. Read the ordered module scopes in wls-stage0-assessments.json; no absent local session middleware is automatically a protocol bypass.",
  scope:"Every discovered declaration, including repeated branches, middleware, fallbacks, separate-process and fixture declarations. A source-boundary review can retain a named evidence gap; it is not an implemented universal workflow or per-function security certification.",
  rows};
validateStage0Reviews(register,{registrations:facts.rows});
const capSource={
  computation:["shared/wls-build-launch.ts","shared/wls-core-runtime.ts","shared/wavelength-python.ts"],
  network:["server/routes.ts","server/index.ts","server/session-sockets.ts","client/src/lib/queryClient.ts"],
  persistence:["server/storage.ts","server/db.ts","server/wave-vault-storage.ts"],
  cryptography:["shared/wls-portable-proof.ts","shared/wls-verifier-trust.ts","server/safety/protocol.ts"],
  identity:["server/auth.ts","server/founder-access.ts","client/src/hooks/use-auth.tsx"],
  "public-inclusion":["server/wls-build-block.ts","server/wls-build-records.ts","server/internal-finance.ts"],
  "public-feed":["server/explorer.ts","server/spectral-record-privacy.ts"],
  "local-files":["server/wls-file-routes.ts","server/wls-file-records.ts","artifacts/wls-verifier/src/App.tsx"],
  "local-cache":["artifacts/wls-verifier/src/offline-sw.js","artifacts/wls-verifier/src/trust-checkpoint-store.ts"],
  "trust-updates":["shared/wls-verifier-trust.ts","artifacts/wls-verifier/src/verifier-trust-client.ts"],
  "financial-external-effects":["server/monetary-policy.ts","server/internal-finance.ts","server/routes.ts"],
  "native-and-media":["server/p2p-file-routes.ts","server/session-sockets.ts","server/wls-offline-routes.ts"],
};
const capSpecific={
  computation:["WLS source/IR, shared reference VM, browser worker and host-language modules are distinct; not every file named WLS is WLS-authored.","No physical electromagnetic execution or independent VM is established.",1],
  network:["HTTP APIs, signaling/media connections, spectral-service proxies and external social/payment providers have different credentials and egress.","Unauthenticated-looking protocol endpoints must be distinguished from signed challenges. Public publishing/webhook authority is a documented review finding, not a trusted-provider assertion.",3],
  persistence:["PostgreSQL, object storage, filesystem maintenance and private vault data are host authorities, not a WLS proof's intrinsic state.","Storage ACLs and hashes do not establish operator-inaccessible secrecy, custody or a complete retained history.",5],
  cryptography:["Issuer signatures, canonical hashes, transport encryption and independently controlled trust roots are different assurances.","Source cryptography and same-operator keys do not establish independent issuer/distributor/recovery control.",2],
  identity:["Founder BTC-secret access policy, stored sessions, non-founder API keys, roles, ownership and device challenge enrollment remain separate checks.","A public key, source label, browser guard or wallet address is not independently verified human identity.",5],
  "public-inclusion":["Private receipts, consent-controlled non-financial inclusion and address-only financial disclosure are separate boundaries.","Recorded inclusion is not external settlement, reserves, independent consensus or retrospective verification.",4],
  "public-feed":["Explorer and spectral/mirror projections are distinct from private runtime state and a complete independently witnessed history.","Private outputs, state and balances must not be inferred public from public contract source; full genesis/checkpoint/fork validation remains later work.",4],
  "local-files":["Selected proof/file bytes, private stored uploads, P2P delivery, acknowledgements and signed evidence have different owners and meanings.","File selection/acknowledgement does not prove human reading, physical delivery or universal transfer compatibility.",3],
  "local-cache":["Prepared verifier application caching and persisted trust checkpoints are not storage of the selected private proof file.","Offline clients cannot discover revocations or updates they have not received; browser/OS caches remain trusted.",2],
  "trust-updates":["Issuer acceptance, checkpoint floors, expiry, recovery and authenticated software distribution require separately controlled policies.","A second origin or identical shared implementation is not independent control or an independent checker.",2],
  "financial-external-effects":["Internal NXT/sats accounting, reviewed WNUSD/staking reconciliation, existing provider obligations and external settlement are distinct authorities.","The founding conversion ratio is not proof of BTC custody. Existing holds, uncertain-write finality and separately approved operations remain unchanged.",3],
  "native-and-media":["P2P video sharing, livestreams, private calls and the retained native/offline pilot are existing foundations with browser/OS/device/network dependencies.","Signaling is not decoded media delivery, and private access is not a blanket recording/encryption guarantee. BLE expansion remains stopped; affordable-device coverage needs actual observations.",5],
};
const capabilities=data.capabilities.map(c=>{
  const [scope,evidenceLimit,stage]=capSpecific[c.id];
  return {id:c.id,scope,authority:c.authority,effects:c.host,privacy:c.privacy,
    workflow:"All financial and non-financial operation families belong to the target common receipt/verification/Explorer/mirror workflow. The row mappings describe present behavior and gaps; they do not implement migration.",
    sources:capSource[c.id],evidenceLimit,
    residuals:[{description:c.gap,stage,releaseGate:"Do not claim this assurance or enable a migrated authority-bearing path until the corresponding later-stage evidence and existing approvals are satisfied."}]};
});
const assessments={schema:"WLS_STAGE0_ASSESSMENTS/1",scope:"Source inventory, not runtime or independent security certification",
  modules:Object.entries(modules).map(([source,scope])=>({source,sourceSha256:sha(read(source)),scope,
    authoredLanguage:source.endsWith("tsx")?"TypeScript/React":"TypeScript/JavaScript host",
    issuerDistributor:"Application/operator-controlled unless independently established; source presence does not establish distribution ownership.",
    physicalEvidence:"Only the separately dated accepted device observations apply; no new physical test is inferred."})),capabilities,
  sourceFindings:"Public external writers, provider-shaped webhook ingress, cryptographic device exchange, standalone authority configuration and navigation-only gates are explicitly differentiated. These descriptions do not authorise new behavior or suppress existing findings."};
for(const row of capabilities)for(const path of row.sources)read(path);
for(const [path,value] of [[stage0ReviewPath,register],["shared/wls-stage0-assessments.json",assessments],
  [stage0CatalogPath,buildStage0SourceCatalog()]]){
  const bytes=JSON.stringify(value,null,2)+"\n";writeFileSync(path,bytes);writeFileSync(path.replace("shared/","client/public/"),bytes);
}
const previousAcceptance=data.stage0Review?.acceptance;
data.version="1.7";data.status="Ready for founder review — Stage 0 inventory work complete";
data.scope="Source capability/trust inventory across every discovered registration and all 12 capability classes, with authored-language/host provenance and explicit evidence gaps. Every financial and non-financial operation is in the target unified workflow; this Stage 0 source review does not implement migration or certify runtime, physical-device or independent behavior.";
data.unreviewedCapabilities=[];
data.stage0Review={ownerAcceptance:"pending",registrationReviewSha256:sha(read(stage0ReviewPath)),
  assessmentsSha256:sha(read("shared/wls-stage0-assessments.json")),sourceCatalogSha256:sha(read(stage0CatalogPath)),
  sources:[...new Set([...Object.keys(modules),...extraSources,...Object.values(capSource).flat(),
    stage0ReviewPath,"shared/wls-stage0-assessments.json"])].sort()};
const fingerprintFields=["registrationReviewSha256","assessmentsSha256","sourceCatalogSha256"];
if(process.argv.includes("--record-scope-acceptance")){
  data.stage0Review.acceptance={date:"28 November 2026",
    basis:"Founder agreed to consider Stage 0 complete on the recommendation to accept its inventory scope and exclusions. This does not authorise Stage 1, publication or protected runtime changes.",
    ...Object.fromEntries(fingerprintFields.map(k=>[k,data.stage0Review[k]]))};
}else if(previousAcceptance&&fingerprintFields.every(k=>previousAcceptance[k]===data.stage0Review[k])){
  data.stage0Review.acceptance=previousAcceptance;
}
if(data.stage0Review.acceptance){data.stage0Review.ownerAcceptance="founder-approved";data.status="Complete";}
data.coverageGaps=[
  data.stage0Review.acceptance?"Stage 0 inventory scope and exclusions were accepted by the founder on 28 November 2026. Stage 0 is complete; Stage 1 has not been advanced.":
    "Stage 0 source inventory work is ready for founder review of scope/exclusions. This is not founder acceptance or permission to advance Stage 1.",
  "Full language grammar/boundary acceptance belongs to Stage 1 and is unchanged by this inventory.",
  "Independent checking/distribution, whole-project WLS migration, history/finality and external validation remain Stages 2–5 release obligations, not completed Stage 0 capabilities.",
  "Explicit source findings and imported/provider/runtime uncertainty remain visible in the registration and capability downloads; inventory completion is not a security certification.",
];
writeFileSync("shared/wls-capability-inventory.json",JSON.stringify(data,null,2)+"\n");
console.log(`Assembled ${rows.length} registration mappings, ${assessments.modules.length} module scopes and ${capabilities.length} capability assessments. ${data.status}.`);
