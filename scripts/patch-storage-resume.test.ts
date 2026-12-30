import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { patchStorageResume } from "./patch-storage-resume.mjs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { patchStorageMultipart } = require("./patch-storage-multipart.cjs");

const original = "        let partNumber = 1;\n        let promises = [];";
const replacement = "        let partNumber = mpuHelper.partsMap.size + 1;\n        let promises = [];";
const guard = [
  "        // Validate before try/catch: invalid saved progress must not abort the upload.",
  "        for (const savedPartNumber of mpuHelper.partsMap.keys()) {",
  "            if (!Number.isSafeInteger(savedPartNumber) ||",
  "                savedPartNumber < 1 || savedPartNumber > mpuHelper.partsMap.size) {",
  "                throw new Error('Invalid multipart resume partsMap: expected a contiguous prefix starting at part 1');",
  "            }",
  "        }",
].join("\n") + "\n";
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

function fixture(run: (root: string) => void) {
  const root = mkdtempSync(join(tmpdir(), "storage-resume-patch-"));
  try {
    writeFileSync(join(root, "package.json"), JSON.stringify({
      name: "@google-cloud/storage", version: "7.19.0",
    }));
    for (const format of ["esm", "cjs"]) {
      mkdirSync(join(root, "build", format, "src"), { recursive: true });
      const source = readFileSync(new URL(
        `../node_modules/@google-cloud/storage/build/${format}/src/transfer-manager.js`,
        import.meta.url,
      ), "utf8");
      writeFileSync(join(root, "build", format, "src", "transfer-manager.js"),
        source.replace("        let invalidResumeSourceSize = false;\n", "")
          .replace("if (!invalidResumeSourceSize && (options.autoAbortFailure", "if ((options.autoAbortFailure")
          .replace(guard + replacement, original).replace(replacement, original)
          .replace(sourceSizeGuard, "")
          .replace(sourceSizeGuard.replace("fsp.stat", "fs_1.promises.stat"), ""));
    }
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("reproducible storage resume patch", () => {
  it("is registered for dependency installs", () => {
    const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
    expect(manifest.scripts.postinstall).toBe("node scripts/patch-storage-resume.mjs && node scripts/patch-storage-multipart.cjs");
    expect(lock.packages[""].hasInstallScript).toBe(true);
  });

  it("patches both pristine builds and is safe to apply twice", () => fixture(root => {
    patchStorageResume(root);
    const paths = ["esm", "cjs"].map(format =>
      join(root, "build", format, "src", "transfer-manager.js"));
    const patched = paths.map(path => readFileSync(path, "utf8"));
    for (const source of patched) {
      expect(source).toContain(replacement);
      expect(source).toContain(guard + replacement);
      expect(source).toContain(sourceSizeGuard.replace("fsp.stat",
        source.includes("await fsp.readdir(") ? "fsp.stat" : "fs_1.promises.stat"));
      expect(source).toContain("let invalidResumeSourceSize = false;");
      expect(source).toContain("if (!invalidResumeSourceSize && (options.autoAbortFailure");
      expect(source).not.toContain(original);
    }
    patchStorageResume(root);
    expect(paths.map(path => readFileSync(path, "utf8"))).toEqual(patched);
  }));

  it("upgrades the previous numbering-only patch on both builds", () => fixture(root => {
    const paths = ["esm", "cjs"].map(format =>
      join(root, "build", format, "src", "transfer-manager.js"));
    for (const path of paths) {
      writeFileSync(path, readFileSync(path, "utf8").replace(original, replacement));
    }
    patchStorageResume(root);
    for (const path of paths) {
      expect(readFileSync(path, "utf8")).toContain(guard + replacement);
    }
  }));

  it("preserves initiation validation and queued failure handling when both install guards are repeated", () => fixture(root => {
    patchStorageResume(root);
    patchStorageMultipart(root);
    const paths = ["esm", "cjs"].map(format =>
      join(root, "build", format, "src", "transfer-manager.js"));
    const patched = paths.map(path => readFileSync(path, "utf8"));
    patchStorageResume(root);
    patchStorageMultipart(root);
    expect(paths.map(path => readFileSync(path, "utf8"))).toEqual(patched);
    for (const source of patched) {
      expect(source).toContain(replacement);
      expect(source).toContain(guard + replacement);
      expect(source).toContain("typeof uploadId !== 'string' || uploadId.trim().length === 0");
      expect(source).toContain("void part.catch(() => {});\n                promises.push(part);");
    }
  }));

  it("upgrades the previous contiguous-prefix guard without losing it", () => fixture(root => {
    const paths = ["esm", "cjs"].map(format =>
      join(root, "build", format, "src", "transfer-manager.js"));
    for (const path of paths) {
      writeFileSync(path, readFileSync(path, "utf8").replace(original, guard + replacement));
    }
    patchStorageResume(root);
    for (const path of paths) {
      const source = readFileSync(path, "utf8");
      expect(source).toContain(guard + replacement);
      expect(source).toContain(sourceSizeGuard.replace("fsp.stat",
        source.includes("await fsp.readdir(") ? "fsp.stat" : "fs_1.promises.stat"));
    }
  }));

  it("rejects a modified source-size guard before changing either build", () => fixture(root => {
    patchStorageResume(root);
    const paths = ["esm", "cjs"].map(format =>
      join(root, "build", format, "src", "transfer-manager.js"));
    writeFileSync(paths[1], readFileSync(paths[1], "utf8")
      .replace("sourceStats.size <=", "sourceStats.size <"));
    const before = paths.map(path => readFileSync(path, "utf8"));
    expect(() => patchStorageResume(root)).toThrow("Unrecognized storage cjs source");
    expect(paths.map(path => readFileSync(path, "utf8"))).toEqual(before);
  }));

  it("rejects a modified gap guard before changing either build", () => fixture(root => {
    patchStorageResume(root);
    const paths = ["esm", "cjs"].map(format =>
      join(root, "build", format, "src", "transfer-manager.js"));
    writeFileSync(paths[1], readFileSync(paths[1], "utf8")
      .replace("savedPartNumber < 1", "savedPartNumber < 0"));
    const before = paths.map(path => readFileSync(path, "utf8"));
    expect(() => patchStorageResume(root)).toThrow("Unrecognized storage cjs source");
    expect(paths.map(path => readFileSync(path, "utf8"))).toEqual(before);
  }));

  it("rejects unknown versions without modifying either build", () => fixture(root => {
    writeFileSync(join(root, "package.json"), JSON.stringify({
      name: "@google-cloud/storage", version: "7.20.0",
    }));
    expect(() => patchStorageResume(root)).toThrow("requires @google-cloud/storage 7.19.0");
    for (const format of ["esm", "cjs"]) {
      expect(readFileSync(join(root, "build", format, "src", "transfer-manager.js"), "utf8"))
        .toContain(original);
    }
  }));

  it("rejects changed source before modifying the other build", () => fixture(root => {
    const cjs = join(root, "build", "cjs", "src", "transfer-manager.js");
    const changed = readFileSync(cjs, "utf8") + "\n// unexpected upstream change\n";
    writeFileSync(cjs, changed);
    expect(() => patchStorageResume(root)).toThrow("Unrecognized storage cjs source");
    expect(readFileSync(cjs, "utf8")).toBe(changed);
    expect(readFileSync(join(root, "build", "esm", "src", "transfer-manager.js"), "utf8"))
      .toContain(original);
  }));
});
