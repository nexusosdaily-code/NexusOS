import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { previewApiClientVersion } from "./vite-preview-client";

it("keeps Preview's client version stable but changes it when codegen adds an export", () => {
  const root = mkdtempSync(join(tmpdir(), "preview-api-client-"));
  try {
    mkdirSync(join(root, "src", "generated"), { recursive: true });
    writeFileSync(join(root, "package.json"), "{}");
    writeFileSync(join(root, "src", "index.ts"), 'export * from "./generated/api";');
    const api = join(root, "src", "generated", "api.ts");
    writeFileSync(api, "export const getReceipt = () => undefined;\n");
    const first = previewApiClientVersion(root).name;
    expect(previewApiClientVersion(root).name).toBe(first);
    writeFileSync(join(root, "src", "generated", "README.md"), "Not a browser input");
    expect(previewApiClientVersion(root).name).toBe(first);
    writeFileSync(api, "export const getReceipt = () => undefined;\nexport const exportBlockLink = () => undefined;\n");
    expect(previewApiClientVersion(root).name).not.toBe(first);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
