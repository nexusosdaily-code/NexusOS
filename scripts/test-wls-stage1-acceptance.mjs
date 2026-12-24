// Test/evidence assessment only. Does not amend historical manifests, grant
// owner acceptance, write a Stage 2 gate, publish, or change application state.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { checkManifest,sha256 } from "./wls-stage1-manifest.mjs";
import { ruleSourceFiles,expectedRuleIds } from "./test-browser-wls-stage1-rules.mjs";
import { boundaryRules } from "./wls-stage1-boundary-specimens.mjs";

const engines=["chromium","firefox","webkit"];
const read=path=>readFileSync(path,"utf8");
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const languageSuites=[
  "scripts/wls-stage1-conformance.test.ts","scripts/wls-stage1-rules.test.ts",
  "scripts/wls-stage1-boundaries.test.ts","scripts/wls-stage1-coverage.test.ts",
  "scripts/wls-stage1-proof-boundaries.test.ts","scripts/wls-stage1-acceptance.test.ts",
  "scripts/wls-strict-core-import.test.ts","scripts/wls-portable-source-compatibility.test.ts",
  "scripts/wls-core-runtime.test.ts","scripts/wls-portable-proof.test.ts",
  "server/wavelength-python.test.ts","server/wavelength-python-malformed.test.ts",
  "scripts/wls-stage01-readiness.test.ts","scripts/wls-stage1-browser-harness.test.ts",
  "scripts/wls-stage1-report-lifecycle.test.ts","scripts/wls-inventory.test.ts",
  "scripts/development-record.test.ts",
];
function complete(report) {
  return report?.status==="passed" && typeof report.runId==="string" &&
    Number.isFinite(Date.parse(report.startedAt)) && Number.isFinite(Date.parse(report.finishedAt)) &&
    Date.parse(report.finishedAt)>=Date.parse(report.startedAt) &&
    Array.isArray(report.results) && same(report.results.map(r=>r.engine),engines) &&
    report.results.every(r=>r.status==="passed" && typeof r.version==="string" && r.version.length>0);
}
export function assessStage1Candidate({reference,supplement,tests},readSource=read) {
  const blockers=[];
  try {checkManifest(readSource);} catch {blockers.push("retained-reference-source-or-vector-drift");}
  const manifestText=readSource("shared/wls-stage1-conformance.json");
  const manifest=JSON.parse(manifestText);
  const digest=sha256(manifestText);
  if(!complete(reference) || reference.phase!=="complete" || reference.manifestDigest!==digest ||
    reference.results.some(r=>r.positive!==manifest.positive.length || r.negative!==manifest.negative.length))
    blockers.push("reference-native-evidence");
  const ids=[...expectedRuleIds(),...boundaryRules().map(r=>r.id)];
  if(!complete(supplement) || supplement.baselineDigest!==digest ||
    supplement.results.some(r=>r.checks!==ids.length || !same(r.ruleIds,ids)))
    blockers.push("supplement-native-evidence");
  if(!supplement?.sources || !same(Object.keys(supplement.sources),ruleSourceFiles) ||
    ruleSourceFiles.some(path=>supplement.sources[path]!==sha256(readSource(path))))
    blockers.push("supplement-source-drift");
  if(tests?.success!==true || tests.numFailedTests!==0 || tests.numFailedTestSuites!==0 ||
    tests.numPendingTests!==0 || !Array.isArray(tests.testResults) || !tests.testResults.length ||
    languageSuites.some(path=>tests.testResults.filter(file=>typeof file.name==="string" &&
      file.name.endsWith("/"+path)).length!==1) ||
    tests.testResults.some(file=>file.status!=="passed" || !file.assertionResults?.length ||
      file.assertionResults.some(test=>test.status!=="passed")))
    blockers.push("language-regression-evidence");
  return {schema:"WLS_STAGE1_CANDIDATE/1",status:blockers.length?"blocked":"reference-checks-passed",
    scope:"Effect-free WLS-CORE/1, WLS-CORE-LAUNCH/2, WLS-PY/1 and explicit portable/strict admission contracts.",
    baselineDigest:digest,supplementaryChecks:ids.length,blockers,
    acceptance:"This candidate requires the separate release/type/disclosure checks and explicit recorded acceptance. It never changes Stage 2 readiness.",
    independence:"Independent hand-authored assertions against a shared implementation; not an independently maintained interpreter, physical-device certification or authenticated software distribution."};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const result=assessStage1Candidate({
      reference:JSON.parse(read("generated-artifacts/wls-stage1/browser-results.json")),
      supplement:JSON.parse(read("generated-artifacts/wls-stage1/rule-results.json")),
      tests:JSON.parse(read("generated-artifacts/wls-stage1/final-language-tests.json")),
    });
    console.log(JSON.stringify(result,null,2));
    if(result.blockers.length)process.exitCode=1;
  } catch(error) {console.error(`Stage 1 candidate blocked: ${error.message}`);process.exitCode=1;}
}
