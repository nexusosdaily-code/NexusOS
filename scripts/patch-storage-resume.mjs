import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Storage 7.19.0 seeks past saved chunks but starts numbering again at 1.
// Its byte offset also assumes a contiguous prefix; reject gaps without
// entering the automatic-abort path, which would discard the saved upload.
// Keep this narrow workaround until an upstream fix passes the real SDK tests.
const original = "        let partNumber = 1;\n        let promises = [];";
const previousReplacement = "        let partNumber = mpuHelper.partsMap.size + 1;\n        let promises = [];";
const replacement = [
  "        // Validate before try/catch: invalid saved progress must not abort the upload.",
  "        for (const savedPartNumber of mpuHelper.partsMap.keys()) {",
  "            if (!Number.isSafeInteger(savedPartNumber) ||",
  "                savedPartNumber < 1 || savedPartNumber > mpuHelper.partsMap.size) {",
  "                throw new Error('Invalid multipart resume partsMap: expected a contiguous prefix starting at part 1');",
  "            }",
  "        }",
  previousReplacement,
].join("\n");
const offsetAnchor = "            const startOrResumptionByte = mpuHelper.partsMap.size * chunkSize;\n";
const tryAnchor = "        let promises = [];\n        try {";
const guardedTry = "        let promises = [];\n        let invalidResumeSourceSize = false;\n        try {";
const abortAnchor = "if ((options.autoAbortFailure === undefined || options.autoAbortFailure) &&";
const guardedAbort = "if (!invalidResumeSourceSize && (options.autoAbortFailure === undefined || options.autoAbortFailure) &&";
const sourceSizeGuard = [
  "            if (mpuHelper.partsMap.size > 0) {",
  "                const sourceStats = await fsp.stat(filePath);",
  "                // The last saved part may be short, but must contain at least one byte.",
  "                if (sourceStats.size <= (mpuHelper.partsMap.size - 1) * chunkSize) {",
  "                    invalidResumeSourceSize = true;",
  "                    throw new Error('Invalid multipart resume source size: local file is too short for saved parts');",
  "                }",
  "            }",
  "",
].join("\n");
const hashes = {
  // Accept pristine upstream and the exact multipart patch variants (ID
  // validation only, or with queue handling), so both guards are idempotent.
  esm: [
    "b069d4e4a525a867cb7fbda0b8efd3794052bb4d2ac9039f30ed67da2add4bd9",
    "fe718d697ed60c430f2562efd6cd4300cdb56c87945c5ea89f5c296b3ce0466a",
    "32e51dacaa6c74e3a3f25eb5cc25a29b39c234578ce5ae92aefd49ad93584e96",
  ],
  cjs: [
    "ecfabc6f79f0ff5b5f2f4f2b1cb25f944b4d1731cbaac57c19c2fa581f488a43",
    "bc1d7df2cf197ef48bd0d53800aa0770ceb2f4a39abdb010840febe3915880ef",
    "fad84c0c05bbbd0d19c09e4c8505fa36cb13fe6f1e44e06192cb7247be22833e",
  ],
};

export function patchStorageResume(root = fileURLToPath(
  new URL("../node_modules/@google-cloud/storage/", import.meta.url),
)) {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (manifest.name !== "@google-cloud/storage" || manifest.version !== "7.19.0") {
    throw new Error("Storage resume patch requires @google-cloud/storage 7.19.0; review the workaround before upgrading");
  }
  // Validate both builds before writing either. Accept only pristine upstream
  // bytes or exactly our patched bytes, not a fuzzy match after a future update.
  const updates = Object.entries(hashes).map(([format, expectedHashes]) => {
    const path = join(root, "build", format, "src", "transfer-manager.js");
    const source = readFileSync(path, "utf8");
    const sizeGuard = format === "esm" ? sourceSizeGuard
      : sourceSizeGuard.replace("fsp.stat", "fs_1.promises.stat");
    const withoutSizeGuard = source.replace(offsetAnchor + sizeGuard, offsetAnchor)
      .replace(guardedTry, tryAnchor).replace(guardedAbort, abortAnchor);
    const pristine = withoutSizeGuard.includes(replacement)
      ? withoutSizeGuard.replace(replacement, original)
      : withoutSizeGuard.includes(previousReplacement)
        ? withoutSizeGuard.replace(previousReplacement, original)
        : withoutSizeGuard;
    if (!expectedHashes.includes(createHash("sha256").update(pristine).digest("hex")) ||
        pristine.split(original).length !== 2) {
      throw new Error(`Unrecognized storage ${format} source; review the resume patch`);
    }
    return {
      path, source,
      patched: pristine.replace(original, replacement)
        .replace(offsetAnchor, offsetAnchor + sizeGuard)
        .replace(tryAnchor, guardedTry).replace(abortAnchor, guardedAbort),
    };
  });
  for (const { path, source, patched } of updates) {
    if (source !== patched) writeFileSync(path, patched);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  patchStorageResume();
  console.log("Storage multipart resume patch verified (ESM and CommonJS)");
}
