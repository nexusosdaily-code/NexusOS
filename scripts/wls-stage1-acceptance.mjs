// Read-only Stage 1 acceptance validation and explicit record preparation.
// This never changes execution profiles, financial/governance authority or
// historical proofs. Preparation alone is not approval: the reviewed record's
// exact digest must also be installed here after the founder's decision.
import { readFileSync,writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
export const acceptancePaths=["shared/wls-stage1-acceptance.json","client/public/wls-stage1-acceptance.json"];
const read=path=>readFileSync(path,"utf8");
const sha=text=>createHash("sha256").update(text,"utf8").digest("hex");
const approvedRecordSha256="7fa75683669a28facb94262ae4b43d91ea54949ac6ac085cfceab06a9fdfcabc";
const profiles=["WLS-CORE/1","WLS-CORE-LAUNCH/2","WLS-PY/1"];

export function validateStage1Acceptance(record,readSource=read,expectedDigest=approvedRecordSha256) {
  const reject=()=>{throw Error("Stage 1 acceptance is missing, unapproved or stale.");};
  if(!record || record.schema!=="WLS_STAGE1_ACCEPTANCE/1" || record.state!=="accepted" ||
    sha(JSON.stringify(record,null,2)+"\n")!==expectedDigest ||
    record.ownerDecision?.status!=="founder-accepted" || record.ownerDecision?.date!=="2026-11-29" ||
    JSON.stringify(record.profiles)!==JSON.stringify(profiles) ||
    record.grammarAndBoundaryCoverage!=="complete")reject();
  if(record.baselineDigest!==sha(readSource("shared/wls-stage1-conformance.json")))reject();
  if(!record.sources || !Object.keys(record.sources).length ||
    Object.entries(record.sources).some(([path,digest])=>! /^(?:shared|scripts|server|docs|artifacts)\/[a-zA-Z0-9_./-]+$/.test(path) ||
      path.split("/").some(p=>p==="." || p==="..") || sha(readSource(path))!==digest))reject();
  return {state:"accepted",revision:record.revision,acceptedOn:record.ownerDecision.date,
    grammarAndBoundaryCoverage:"complete",recordSha256:expectedDigest,
    supplementaryChecks:record.evidence.supplementaryAssertionsPerEngine,
    independence:record.independence};
}
export function currentStage1Acceptance(readSource=read) {
  const text=readSource(acceptancePaths[0]);
  if(text!==readSource(acceptancePaths[1]))throw Error("Stage 1 acceptance public copy drift.");
  return validateStage1Acceptance(JSON.parse(text),readSource);
}
async function prepareApprovedRecord() {
  // Capture checks actual generated evidence, not invented assertion outputs.
  const {assessStage1Candidate,languageSuites}=await import("./test-wls-stage1-acceptance.mjs");
  const {ruleSourceFiles}=await import("./test-browser-wls-stage1-rules.mjs");
  const reference=JSON.parse(read("generated-artifacts/wls-stage1/browser-results.json"));
  const supplement=JSON.parse(read("generated-artifacts/wls-stage1/rule-results.json"));
  const tests=JSON.parse(read("generated-artifacts/wls-stage1/final-language-tests.json"));
  const candidate=assessStage1Candidate({reference,supplement,tests});
  if(candidate.blockers.length)throw Error(`Cannot prepare acceptance: ${candidate.blockers.join(", ")}`);
  const manifest=JSON.parse(read("shared/wls-stage1-conformance.json"));
  const paths=[...new Set([...Object.keys(manifest.sources),...ruleSourceFiles,...languageSuites,
    "scripts/wls-stage01-readiness.mjs","scripts/wls-stage1-closure.test.ts",
    "scripts/wls-inventory.mjs","artifacts/nexusos/src/components/wls-capability-inventory.tsx",
    "shared/nexusos-verifier-disclosure.json","docs/wls-stage01-acceptance.md",
  ])].sort();
  const record={
    schema:"WLS_STAGE1_ACCEPTANCE/1",revision:"1.0",state:"accepted",
    ownerDecision:{status:"founder-accepted",date:"2026-11-29",
      basis:"The founder confirmed the prerequisite has been met to conclude Stage 1 — pin WLS semantics and conformance — for Stage 2, after reviewing the supported-profile scope and evidence. Originally accepted 28 November 2026. On 29 November 2026 the founder approved re-acceptance after the portable proof reader gained the additive address-only finance proof kind (and, merged alongside it, the additive address-only 'receipt' proof kind for external funding and verified Lightning receipts); the retained 93 positive and 29 rejection vectors, program bytes, results and older proof meanings are unchanged, and the native reference, supplement and language evidence were rerun against the new source fingerprints.",
      previousAcceptance:{date:"2026-11-28",recordSha256:"b2c419fdbd905428641833a49db7463e07df04b6683d06602b41adefc38d84db"},
      implementationOfStage2Authorised:false,publicationAuthorised:false,financialAuthorityChanged:false},
    profiles,grammarAndBoundaryCoverage:"complete",baselineDigest:candidate.baselineDigest,
    compatibility:"Retained reference semantics 1.2, historical vectors, proof meanings and readers are unchanged. Prospective portable/strict contracts remain explicit opt-ins.",
    sources:Object.fromEntries(paths.map(path=>[path,sha(read(path))])),
    evidence:{
      reference:{runId:reference.runId,startedAt:reference.startedAt,finishedAt:reference.finishedAt,engines:reference.results},
      supplementary:{runId:supplement.runId,startedAt:supplement.startedAt,finishedAt:supplement.finishedAt,
        engines:supplement.results.map(({engine,version,status,checks})=>({engine,version,status,checks}))},
      supplementaryAssertionsPerEngine:candidate.supplementaryChecks,
      supplementaryPositiveExactByteCycleVectors:112,
      languageTests:{passed:tests.numPassedTests,failed:tests.numFailedTests,skipped:tests.numPendingTests,
        files:tests.testResults.map(file=>({path:file.name.replace(process.cwd()+"/",""),status:file.status,assertions:file.assertionResults.length})),
        reportSha256:sha(read("generated-artifacts/wls-stage1/final-language-tests.json"))},
      precedingRelease:{command:"npm run build:publish",status:"passed",testsPassed:13280,testsSkipped:67,
        scope:"Release build verified before the original 28 November acceptance. It was not rerun for the 29 November re-acceptance; the full project test run is a separate check. Skipped tests are not claimed as verified.",
        logSha256:sha(read("generated-artifacts/wls-stage1/release-build.log"))},
      additionalChecks:["type checks","disclosure/source consistency","current client production bundle","preloads","Wave Vault route","startup financial safeguards"],
    },
    independence:candidate.independence,
    stage0:"Previously accepted inventory scope and device baseline are unchanged. Maintenance/source provenance is refreshed for this accepted closure, not presented as a new runtime audit.",
  };
  const bytes=JSON.stringify(record,null,2)+"\n";
  for(const path of acceptancePaths)writeFileSync(path,bytes);
  console.log(`Prepared explicitly founder-accepted record. Reviewed record SHA-256: ${sha(bytes)}`);
  console.log("Install that exact digest in the validator before the readiness gate can accept this record.");
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if(process.argv.includes("--prepare-approved-record"))await prepareApprovedRecord();
  else console.log(JSON.stringify(currentStage1Acceptance(),null,2));
}
