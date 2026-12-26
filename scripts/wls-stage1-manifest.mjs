import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { positive, negative } from "./wls-stage1-specimens.mjs";
export const sha256 = text => createHash("sha256").update(text,"utf8").digest("hex");
export const sourceFiles = [
  "shared/wavelength-python.ts","shared/wavelength-python-expression.ts","shared/wavelength-python-vm.ts",
  "shared/wls-core-parser.ts","shared/wls-core-runtime.ts","shared/wls-build-contract.ts",
  "shared/wls-build-launch.ts","shared/wls-portable-proof.ts","shared/wls-portable-replay.ts",
  "shared/vm-security.ts","shared/wnsp-model.ts","shared/wls-build-link.ts",
  "artifacts/wls-verifier/src/replay.worker.ts","server/wls-build-records.ts",
  "scripts/wls-stage1-specimens.mjs","scripts/wls-stage1-conformance.test.ts",
  "scripts/test-browser-wls-stage1.mjs","docs/wls-stage1-semantics.md",
  "scripts/wls-portable-source-compatibility.test.ts","docs/wls-portable-source-compatibility.md",
  "shared/wls-strict-core-import.ts","scripts/wls-strict-core-import.test.ts",
  "docs/wls-strict-core-import.md","scripts/wls-stage1-manifest.mjs"
];
export function makeManifest(read = path => readFileSync(path,"utf8")) {
  return {
    schema:"wls-stage1-reference/1",revision:"1.2",date:"2026-11-28",
    sourceBaseCommit:"eb423473ee2a8b0bbd190acf31085fcf5ce30bb0",
    status:"Pinned reference baseline; independent conformance and full Stage 1 acceptance remain open",
    sources:Object.fromEntries(sourceFiles.map(path => [path,sha256(read(path))])),
    positive:positive.map(({instructions,...v}) => {
      // Encode only the hand-authored assertions, never compiler/VM output.
      const program=JSON.stringify({profile:v.profile,instructions});
      return {...v,sourceDigest:sha256(v.source),program,programDigest:sha256(program),resultDigest:sha256(JSON.stringify(v.result))};
    }),
    negative:negative.map(({instructions,...v}) => {
      if (!instructions) return v;
      const program=JSON.stringify({profile:v.profile,instructions});
      return {...v,program,programDigest:sha256(program)};
    })
  };
}
export function checkManifest(read = path => readFileSync(path,"utf8")) {
  const expected=JSON.stringify(makeManifest(read),null,2)+"\n";
  for (const file of ["shared/wls-stage1-conformance.json","client/public/wls-stage1-conformance.json"])
    if (read(file)!==expected) throw new Error(`Stage 1 source/vector drift: ${file}; review explicitly, never silently rebaseline historical proofs`);
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--capture")) {
    const bytes=JSON.stringify(makeManifest(),null,2)+"\n";
    for (const file of ["shared/wls-stage1-conformance.json","client/public/wls-stage1-conformance.json"]) writeFileSync(file,bytes);
    writeFileSync("client/public/wls-stage1-semantics.md",readFileSync("docs/wls-stage1-semantics.md"));
    writeFileSync("client/public/wls-portable-source-compatibility.md",readFileSync("docs/wls-portable-source-compatibility.md"));
    console.log("Captured explicit Stage 1 reference assertions and source fingerprints (no VM used).");
  } else {
    checkManifest();
    if (readFileSync("client/public/wls-stage1-semantics.md","utf8")!==readFileSync("docs/wls-stage1-semantics.md","utf8"))
      throw new Error("Stage 1 public semantics copy drift");
    if (readFileSync("client/public/wls-portable-source-compatibility.md","utf8")!==readFileSync("docs/wls-portable-source-compatibility.md","utf8"))
      throw new Error("Portable source compatibility public copy drift");
    console.log("PASS Stage 1 source fingerprints and independent assertion bytes.");
  }
}
