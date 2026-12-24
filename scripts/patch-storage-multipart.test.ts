import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { patchStorageMultipart } = require("./patch-storage-multipart.cjs") as {
  patchStorageMultipart: (directory: string) => void;
};

function withFixture(run: (directory: string, files: string[]) => void) {
  const directory = mkdtempSync(join(tmpdir(), "storage-patch-fixture-"));
  try {
    writeFileSync(join(directory, "package.json"), JSON.stringify({
      name: "@google-cloud/storage", version: "7.19.0",
    }));
    const files = ["esm", "cjs"].map((mode) => {
      const path = join(directory, "build", mode, "src");
      mkdirSync(path, { recursive: true });
      const file = join(path, "transfer-manager.js");
      writeFileSync(file,
        `this.xmlParser = new ${mode === "esm" ? "" : "fast_xml_parser_1."}XMLParser();\n` +
        "const parsedXML = this.xmlParser.parse(res.data);\n" +
        "                this.uploadId = parsedXML.InitiateMultipartUploadResult.UploadId;\n" +
        "                promises.push(limit(() => mpuHelper.uploadPart(partNumber++, curChunk, options.validation)));");
      return file;
    });
    run(directory, files);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe("persistent storage multipart validation patch", () => {
  it("applies to both fresh entry points and is idempotent", () => {
    withFixture((directory, files) => {
      patchStorageMultipart(directory);
      const patched = files.map((file) => readFileSync(file, "utf8"));
      for (const source of patched) {
        expect(source).toContain("({ parseTagValue: false })");
        expect(source).toContain("this.xmlParser.parse(res.data, true)");
        expect(source).toContain("typeof uploadId !== 'string' || uploadId.trim().length === 0");
        expect(source).toContain("throw new Error('Invalid multipart initiation response");
        expect(source).toContain("this.uploadId = uploadId;");
        expect(source).toContain("void part.catch(() => {});\n                promises.push(part);");
      }
      patchStorageMultipart(directory);
      expect(files.map((file) => readFileSync(file, "utf8"))).toEqual(patched);
    });
  });

  it("refuses a dependency upgrade without touching either entry point", () => {
    withFixture((directory, files) => {
      const before = files.map((file) => readFileSync(file, "utf8"));
      writeFileSync(join(directory, "package.json"), JSON.stringify({
        name: "@google-cloud/storage", version: "7.20.0",
      }));
      expect(() => patchStorageMultipart(directory)).toThrow(/Review multipart validation/);
      expect(files.map((file) => readFileSync(file, "utf8"))).toEqual(before);
    });
  });

  it("refuses source drift before partially patching the other entry point", () => {
    withFixture((directory, files) => {
      writeFileSync(files[1], "// unexpected upstream source");
      const before = files.map((file) => readFileSync(file, "utf8"));
      expect(() => patchStorageMultipart(directory)).toThrow(/Cannot safely patch/);
      expect(files.map((file) => readFileSync(file, "utf8"))).toEqual(before);
    });
  });

  it("refuses changed queue logic before partially patching the other entry point", () => {
    withFixture((directory, files) => {
      const source = readFileSync(files[1], "utf8");
      writeFileSync(files[1], source.replace("promises.push(limit(", "promises.unshift(limit("));
      const before = files.map((file) => readFileSync(file, "utf8"));
      expect(() => patchStorageMultipart(directory)).toThrow(/Cannot safely patch/);
      expect(files.map((file) => readFileSync(file, "utf8"))).toEqual(before);
    });
  });

  it("keeps the install hook and dependency pin in the manifest and lockfile", () => {
    const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
    expect(manifest.scripts.postinstall).toBe("node scripts/patch-storage-resume.mjs && node scripts/patch-storage-multipart.cjs");
    expect(manifest.dependencies["@google-cloud/storage"]).toBe("7.19.0");
    expect(lock.packages[""].dependencies["@google-cloud/storage"]).toBe("7.19.0");
    expect(lock.packages[""].hasInstallScript).toBe(true);
    expect(lock.packages["node_modules/@google-cloud/storage"].version).toBe("7.19.0");
  });
});
