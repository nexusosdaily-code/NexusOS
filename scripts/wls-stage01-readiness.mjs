// Read-only development-stage gate. This is not a financial or governance gate.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { discover, validateInventory, registrationCoverage } from "./wls-inventory.mjs";
import { stage0ScopeAccepted } from "./wls-stage0-inventory.mjs";
import { checkManifest } from "./wls-stage1-manifest.mjs";
import { currentStage1Acceptance } from "./wls-stage1-acceptance.mjs";
import { buildRegistrationEvidence, evidencePath, publicEvidencePath } from "./wls-registration-evidence.mjs";

export const readinessPaths = ["shared/wls-stage01-readiness.json", "client/public/wls-stage01-readiness.json"];
const read = path => readFileSync(path, "utf8");
const hash = text => createHash("sha256").update(text).digest("hex");
// Exact record approved by the founder. Not a signature or device certificate.
const approvedDeviceBaselineSha256 = "8390c8905ff7e041e7561ee38768b66021952e09e6860443d50439497ccf578a";
export function deviceBaselineApproval(baseline) {
  const approved = !!baseline && typeof baseline === "object" && !Array.isArray(baseline) &&
    hash(JSON.stringify(baseline)) === approvedDeviceBaselineSha256;
  return {
    approvalStatus: approved ? "founder-approved" : "unapproved-or-changed",
    revision: approved ? baseline.revision : null,
    approvedOn: approved ? baseline.approval.date : null,
    scope: "documentation-and-test-baseline",
    runtimeAuthorityChanged: false,
    physicalDeviceCoverageExtended: false,
  };
}
export const requiredOpcodes = {
  "WLS-PY/1": ["CONST","LOAD","STORE","ADD","SUB","MUL","FLOORDIV","MOD","POS","NEG","CALL","DROP","FUNC","END","RETURN","HALT","EQ","NE","LT","LE","GT","GE","JUMP","JFALSE","JFALSEKEEP","JTRUEKEEP","NOT"],
  "WLS-CORE/1": ["DEFINE","SET","EVAL","OUTPUT","RETURN","JFALSE","ITER","NEXT","HALT"],
  "WLS-CORE-LAUNCH/2": ["DEFINE","SET","EVAL","OUTPUT","RETURN","JFALSE","ITER","NEXT","HALT"],
};

export function opcodeCoverage(manifest) {
  return Object.entries(requiredOpcodes).map(([profile, required]) => {
    const present = new Set([...manifest.positive, ...manifest.negative]
      .filter(v => v.profile === profile && typeof v.program === "string")
      .flatMap(v => JSON.parse(v.program).instructions.map(i => i.op)));
    return { profile, required, covered: required.filter(op => present.has(op)),
      missing: required.filter(op => !present.has(op)),
      meaning: "Representation in independently specified positive or rejection IR, not proof every opcode dispatch or grammar alternative is covered." };
  });
}

export function assessStage01({ inventory, census, manifest, nativeEvidence, deviceBaseline, readSource }) {
  const coverage = registrationCoverage(inventory, census);
  const pending = coverage.filter(r => r.status === "pending").length;
  const opcodes = opcodeCoverage(manifest);
  const manifestBytes = JSON.stringify(manifest, null, 2) + "\n";
  const expectedEngines = ["chromium","firefox","webkit"];
  const nativeMatches = nativeEvidence?.status === "passed" && nativeEvidence?.phase === "complete" &&
    nativeEvidence.manifestDigest === hash(manifestBytes) &&
    nativeEvidence.results?.length === 3 &&
    expectedEngines.every(engine => nativeEvidence.results.filter(r => r.engine === engine &&
      r.status === "passed" && r.positive === manifest.positive.length && r.negative === manifest.negative.length).length === 1);
  const blockers = [];
  const deviceResourceBaseline = deviceBaselineApproval(deviceBaseline);
  if (deviceResourceBaseline.approvalStatus !== "founder-approved") blockers.push({
    id: "stage0-device-resource-baseline",
    detail: "The separately approved device/resource baseline is missing, changed or unknown; do not infer approval from a display label.",
  });
  if (inventory.status !== "Complete" || !stage0ScopeAccepted(inventory)) blockers.push({
    id: "stage0-acceptance", detail: inventory.stage0Review?.ownerAcceptance === "pending"
      ? "Stage 0 source inventory work is ready; founder review of its scope and exclusions is still required. Stage 1 has not been advanced."
      : "Stage 0 is explicitly incomplete; source facts do not replace the required owner-reviewed mapping and evidence-gap acceptance.",
  });
  if (pending) blockers.push({ id: "stage0-semantic-coverage", count: pending,
    detail: "Registration rows still lack semantic/capability/authority/privacy review. Do not auto-promote AST facts into reviewed operations." });
  if (inventory.unreviewedCapabilities.length) blockers.push({ id: "stage0-capability-coverage",
    count: inventory.unreviewedCapabilities.length, capabilities: inventory.unreviewedCapabilities,
    detail: "Partially reviewed project-wide capability classes remain open." });
  for (const row of opcodes) if (row.missing.length) blockers.push({
    id: `stage1-opcodes:${row.profile}`, missing: row.missing, detail: "No pinned expected IR represents these instructions.",
  });
  // Closure is a separately pinned founder-approved record. Preserve the
  // retained 1.2 manifest and historical assertions, rather than adding display
  // markers to it or reinterpreting proofs.
  let stage1Acceptance={state:"missing-or-stale"};
  try { stage1Acceptance=currentStage1Acceptance(readSource); } catch { /* fail closed below */ }
  if (stage1Acceptance.state !== "accepted") blockers.push({
    id: "stage1-full-acceptance",
    detail: "The reference baseline is not full grammar/operation and boundary acceptance. Opcode representation alone must not close this requirement.",
  });
  if (!nativeMatches) blockers.push({ id: "stage1-native-evidence",
    detail: "No complete three-engine reference report matches the exact current manifest and vector counts." });
  return {
    schema: "WLS_STAGE01_READINESS/1",
    scope: "Stage 0 capability inventory and Stage 1 supported-profile reference semantics. All financial and non-financial operations are in inventory scope.",
    stage2MayBegin: blockers.length === 0,
    policy: "Do not begin Stage 2 while any required Stage 0–1 acceptance criterion is unresolved. This report neither changes runtime authority nor certifies universal transaction integration.",
    inventory: { revision: inventory.version, totalRegistrations: coverage.length, pendingSemanticReviews: pending,
      sourceBoundaryReviews: coverage.filter(r=>r.boundaryReviewId).length,
      stage0ScopeAcceptance: inventory.stage0Review?.ownerAcceptance ?? "not-ready",
      unreviewedCapabilityClasses: inventory.unreviewedCapabilities.length },
    deviceResourceBaseline,
    stage1Acceptance,
    conformance: { revision: manifest.revision, positive: manifest.positive.length, negative: manifest.negative.length,
      manifestSha256: hash(manifestBytes), opcodeCoverage: opcodes },
    nativeReference: nativeMatches ? {
      status: "matched-current-manifest", startedAt: nativeEvidence.startedAt, finishedAt: nativeEvidence.finishedAt,
      engines: nativeEvidence.results.map(({engine,version,positive,negative})=>({engine,version,positive,negative})),
      independence: "Shared implementation reference agreement only; not physical-device, independent implementation or authenticated-distribution evidence.",
    } : { status: "missing-or-not-current" },
    blockers,
  };
}

export function currentStage01Assessment(readSource = read, nativeEvidence) {
  const inventory = JSON.parse(readSource("shared/wls-capability-inventory.json"));
  const census = JSON.parse(readSource("shared/wls-capability-census.json"));
  validateInventory(inventory, census, discover(readSource), readSource);
  checkManifest(readSource);
  const expectedEvidence = JSON.stringify(buildRegistrationEvidence(readSource), null, 2) + "\n";
  for (const path of [evidencePath, publicEvidencePath])
    if (readSource(path) !== expectedEvidence) throw new Error(`Registration evidence drift: ${path}`);
  const deviceBaselineText = readSource("shared/wls-device-resource-baseline.json");
  if (readSource("client/public/wls-device-resource-baseline.json") !== deviceBaselineText)
    throw new Error("Device/resource baseline public copy drift");
  return assessStage01({ inventory, census,
    manifest: JSON.parse(readSource("shared/wls-stage1-conformance.json")), nativeEvidence,
    deviceBaseline: JSON.parse(deviceBaselineText),readSource });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let nativeEvidence;
  if (process.argv.includes("--capture")) {
    // A new capture must use the actual current native run, not an old summary.
    nativeEvidence = JSON.parse(read("generated-artifacts/wls-stage1/browser-results.json"));
  } else {
    // This verifies retained workspace evidence, not that browsers ran now.
    const retained = JSON.parse(read(readinessPaths[0]));
    if (retained.nativeReference.status === "matched-current-manifest") nativeEvidence = {
      status: "passed", phase: "complete", manifestDigest: retained.conformance.manifestSha256,
      startedAt: retained.nativeReference.startedAt, finishedAt: retained.nativeReference.finishedAt,
      results: retained.nativeReference.engines.map(r=>({...r,status:"passed"})),
    };
  }
  const result = currentStage01Assessment(read, nativeEvidence);
  const bytes = JSON.stringify(result, null, 2) + "\n";
  for (const path of readinessPaths) {
    if (process.argv.includes("--capture")) writeFileSync(path, bytes);
    else if (read(path) !== bytes) throw new Error(`Stage 0–1 readiness report drift: ${path}`);
  }
  console.log(`Stage 2 ${result.stage2MayBegin ? "READY" : "BLOCKED"}; ${result.blockers.length} blocker categories; ${result.inventory.pendingSemanticReviews} registrations pending.`);
  if (process.argv.includes("--require-ready") && !result.stage2MayBegin) process.exitCode = 1;
}
