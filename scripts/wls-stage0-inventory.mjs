// Stage 0 source inventory only. Never load application modules or execute effects.
import { readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
export const stage0ReviewPath="shared/wls-stage0-registration-reviews.json";
export const stage0CatalogPath="shared/wls-stage0-source-catalog.json";
export const sha=text=>createHash("sha256").update(text).digest("hex");
export const registrationId=row=>sha(JSON.stringify([row.source,row.method,row.path,row.occurrence]));
export function stage0ScopeAccepted(data){
  const review=data.stage0Review,a=review?.acceptance;
  return review?.ownerAcceptance==="founder-approved" && a?.date==="28 November 2026" &&
    typeof a.basis==="string" && a.basis.length>20 &&
    ["registrationReviewSha256","assessmentsSha256","sourceCatalogSha256"].every(k=>a[k]===review[k]&&/^[0-9a-f]{64}$/.test(a[k]));
}
const read=path=>readFileSync(path,"utf8");
const roots=["artifacts","shared","scripts","lib"];
function walk(path){
  if(!existsSync(path))return [];
  return readdirSync(path,{withFileTypes:true}).flatMap(e=>{
    if(e.isSymbolicLink()||e.name.startsWith(".")||e.isDirectory()&&
      ["node_modules","dist","build","generated-artifacts","attached_assets","files","coverage","__tests__"].includes(e.name))return [];
    return e.isDirectory()?walk(`${path}/${e.name}`):[`${path}/${e.name}`];
  });
}
export function stage0SourcePaths(){
  return [...roots.flatMap(walk),...readdirSync(".").filter(p=>/\.(?:py|sql)$/.test(p))]
    .filter(p=>/\.(?:tsx?|[cm]?js|py|sql|wls|kt|java|swift|m|mm|c|cpp|h|rs|html|css|nix)$/.test(p)&&
      !/\.(?:test|spec|integration)\.|(?:^|\/)test[-_/]|specimens|fixtures/.test(p)).sort();
}
function language(path){
  const ext=path.split(".").at(-1);
  return ({ts:"TypeScript",tsx:"TypeScript/React",js:"JavaScript",mjs:"JavaScript",cjs:"JavaScript",
    wls:"WLS source",py:"Python",sql:"SQL",css:"CSS",html:"HTML",nix:"Nix",
    kt:"Kotlin",java:"Java",swift:"Swift",m:"Objective-C",mm:"Objective-C++",c:"C",cpp:"C++",h:"C-family header",rs:"Rust"})[ext];
}
export function buildStage0SourceCatalog(readSource=read,paths=stage0SourcePaths()){
  return {schema:"WLS_STAGE0_SOURCE_CATALOG/1",
    scope:"Workspace source, styles, native/build adapters and retained public code artifacts. Retained distribution is not inferred authored source. Test specimens, installed vendor/build output, non-code assets, binary dependencies, uploaded/private runtime data and platform secrets are excluded. This is source provenance, not a per-function security audit.",
    authority:"Source descriptions grant no runtime, financial, publication or transport authority.",
    files:paths.map(path=>({path,sha256:sha(readSource(path)),authoredLanguage:path.includes("/public/")?
      `Retained distribution artifact (${language(path)}); authored source not inferred`:language(path),
      executionDomain:path.startsWith("artifacts/nexusos-offline/")?"Native mobile host":
        path.startsWith("artifacts/wls-verifier/")?"Browser-local verifier host":
        path.startsWith("artifacts/mockup-sandbox/")?"Development-only component host":
        path.startsWith("artifacts/api-server/")?"API/server host":
        path.startsWith("artifacts/nexusos/")?"Website/browser or ingress host":
        path.startsWith("shared/")?"Shared library/runtime": "Maintenance/build/database host",
      evidence:"Workspace source fingerprint; not a deployed release, independent review or physical-device observation."}))};
}
const reviewFields=["action","authority","effects","privacy","workflow","evidenceGap","effectiveEntryPoint","entryPointKind"];
export function validateStage0Reviews(register,census,readSource=read){
  if(register.schema!=="WLS_STAGE0_REGISTRATION_REVIEWS/1" ||
    register.reviewMethod!=="AI-assisted source review; not independent or runtime validation")
    throw Error("Unknown Stage 0 review contract");
  const occurrences=new Map();
  const expected=census.registrations.map(row=>{
    const key=JSON.stringify([row.source,row.method,row.path]);
    const occurrence=occurrences.get(key)??0;occurrences.set(key,occurrence+1);
    return {...row,occurrence};
  });
  const identities=new Map(expected.map(row=>[registrationId(row),row]));
  if(register.rows.length!==expected.length || new Set(register.rows.map(row=>row.id)).size!==expected.length)
    throw Error("Incomplete or duplicate Stage 0 registration reviews");
  const texts=new Map();
  for(const row of register.rows){
    const declared=identities.get(row.id);
    if(!declared || registrationId(row)!==row.id)throw Error("Unrecognised Stage 0 registration review");
    for(const field of reviewFields)if(typeof row[field]!=="string"||!row[field].trim())
      throw Error(`Missing Stage 0 review ${field}`);
    if(!texts.has(row.source)){
      const text=readSource(row.source);
      texts.set(row.source,{digest:sha(text),lines:text.split("\n")});
    }
    const source=texts.get(row.source);
    if(row.sourceSha256!==source.digest)throw Error(`Stage 0 review source drift: ${row.source}`);
    if(!row.citations?.length)throw Error("Missing Stage 0 source evidence");
    for(const citation of row.citations){
      if(citation.source!==row.source || !Number.isInteger(citation.line) ||
        !source.lines[citation.line-1]?.includes(citation.symbol)||!citation.symbol?.trim())
        throw Error(`Invalid Stage 0 source citation: ${row.source}`);
    }
  }
  const text=JSON.stringify(register);
  const unsafe=/attached_assets\/|generated-artifacts\/|replit\.dev|-----BEGIN|[?&](?:token|secret)=|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
  if(unsafe.test(text)){
    const row=register.rows.find(r=>unsafe.test(JSON.stringify(r)));
    const field=row&&Object.keys(row).find(k=>unsafe.test(JSON.stringify(row[k])));
    throw Error(`Private or unsafe Stage 0 review export: ${row?.id??"metadata"}:${field??"metadata"}`);
  }
  return {reviewedRegistrations:expected.length,sourceFiles:texts.size};
}
export function validateStage0Capabilities(data,readSource=read){
  const reviews=data.capabilityReviews??[];
  if(reviews.length!==data.capabilities.length || new Set(reviews.map(r=>r.id)).size!==reviews.length ||
    reviews.some(r=>!data.capabilities.some(c=>c.id===r.id)))throw Error("Incomplete Stage 0 capability assessment");
  for(const row of reviews){
    for(const field of ["scope","authority","effects","privacy","workflow","evidenceLimit"])
      if(typeof row[field]!=="string"||!row[field].trim())throw Error(`Missing capability review ${row.id}.${field}`);
    if(!row.sources?.length||!row.residuals?.length)throw Error(`Missing capability evidence or residuals: ${row.id}`);
    for(const path of row.sources){
      if(!/^(?:client\/src|server|shared|artifacts|scripts|lib)\/[\w./-]+$/.test(path)||
        path.split("/").some(part=>part.startsWith(".")))throw Error("Unsafe capability source reference");
      readSource(path);
    }
    for(const gap of row.residuals)if(!gap.description?.trim()||![1,2,3,4,5].includes(gap.stage)||!gap.releaseGate?.trim())
      throw Error(`Missing explicit future-stage evidence disposition: ${row.id}`);
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const catalog=JSON.stringify(buildStage0SourceCatalog(),null,2)+"\n";
  for(const path of [stage0CatalogPath,"client/public/wls-stage0-source-catalog.json"]){
    if(process.argv.includes("--capture"))writeFileSync(path,catalog);
    else if(read(path)!==catalog)throw Error(`Stage 0 source catalog drift: ${path}`);
  }
  console.log("PASS Stage 0 source provenance catalog; no runtime behavior or stage approval inferred.");
}
