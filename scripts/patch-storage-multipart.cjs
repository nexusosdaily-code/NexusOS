// Temporary, fail-closed fix for @google-cloud/storage 7.19.0. Keep both
// published entry points protected until upstream validates initiation IDs
// and observes queued part failures before awaiting the entire batch.
const { readFileSync, writeFileSync } = require("node:fs");
const { dirname, join, resolve } = require("node:path");

function replaceOnce(source, before, after, file) {
  if (source.includes(after) && !source.includes(before)) return source;
  if (source.split(before).length !== 2 || source.includes(after)) {
    throw new Error(`Cannot safely patch storage multipart validation: ${file}`);
  }
  return source.replace(before, after);
}

function patchStorageMultipart(packageDirectory = resolve(
  dirname(require.resolve("@google-cloud/storage")), "../../..",
)) {
  const manifest = JSON.parse(readFileSync(join(packageDirectory, "package.json"), "utf8"));
  if (manifest.name !== "@google-cloud/storage" || manifest.version !== "7.19.0") {
    throw new Error("Review multipart validation and queue handling before changing @google-cloud/storage 7.19.0");
  }
  // Validate all anchors before writing either entry point, so an upstream
  // source change fails installation rather than silently dropping the guard.
  const updates = ["esm", "cjs"].map((mode) => {
    const file = join(packageDirectory, "build", mode, "src", "transfer-manager.js");
    let source = readFileSync(file, "utf8");
    const parser = mode === "esm" ? "XMLParser" : "fast_xml_parser_1.XMLParser";
    source = replaceOnce(source,
      `this.xmlParser = new ${parser}();`,
      `this.xmlParser = new ${parser}({ parseTagValue: false });`,
      file);
    source = replaceOnce(source,
      "const parsedXML = this.xmlParser.parse(res.data);\n" +
      "                this.uploadId = parsedXML.InitiateMultipartUploadResult.UploadId;",
      "const parsedXML = this.xmlParser.parse(res.data, true);\n" +
      "                const uploadId = parsedXML?.InitiateMultipartUploadResult?.UploadId;\n" +
      "                if (typeof uploadId !== 'string' || uploadId.trim().length === 0) {\n" +
      "                    throw new Error('Invalid multipart initiation response: missing or invalid UploadId');\n" +
      "                }\n" +
      "                this.uploadId = uploadId;",
      file);
    source = replaceOnce(source,
      "promises.push(limit(() => mpuHelper.uploadPart(partNumber++, curChunk, options.validation)));",
      "const part = limit(() => mpuHelper.uploadPart(partNumber++, curChunk, options.validation));\n" +
      "                // A part can fail while the iterator is still reading the next chunk.\n" +
      "                // Observe it immediately, but keep the original rejection for Promise.all.\n" +
      "                void part.catch(() => {});\n" +
      "                promises.push(part);",
      file);
    return { file, source };
  });
  for (const { file, source } of updates) {
    if (readFileSync(file, "utf8") !== source) writeFileSync(file, source);
  }
}

module.exports = { patchStorageMultipart };
if (require.main === module) patchStorageMultipart();
