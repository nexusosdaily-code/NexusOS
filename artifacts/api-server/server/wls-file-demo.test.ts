import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { compileWlsCore } from "@shared/wls-core-runtime";
import { execute, EXAMPLE, PROFILE, validatePublicBlocks } from "../../../tests/demo/wls-file/contract";

const selection = { id: "00000000-0000-4000-8000-000000000001", recipient: "bob", name: "synthetic.txt", size: 5, digest: "a".repeat(64) };
describe("isolated WLS file capability", () => {
  it("compiles real supported instructions and executes an exact typed intent", () => {
    const compiled = compileWlsCore(EXAMPLE);
    const run = execute(EXAMPLE, selection);
    expect(run.profile).toBe(PROFILE);
    expect(run.code).toEqual(compiled.code);
    expect(run.cycles).toBeGreaterThan(0);
    expect(run.intent).toEqual({ operation: selection.id, recipient: "bob", fileDigest: selection.digest, fileSize: 5 });
  });
  it.each(["emit 1", EXAMPLE + "\nunknown()", EXAMPLE + "\nsend()", "EXEC arbitrary()",
    'demo.request_file(operation, "mallory", fileDigest, fileSize)'])("does not admit unsupported or failed execution: %s", source => {
    expect(() => execute(source, selection)).toThrow();
  });
  it("has no fixture imports in application entry points", () => {
    for (const file of ["server/index.ts", "client/src/App.tsx"])
      expect(readFileSync(file, "utf8")).not.toMatch(/tests\/demo|wls-file\/(?:server|App|use-demo)/);
    const wrapper = readFileSync("scripts/run-wls-file-demo.sh", "utf8");
    expect(wrapper).toContain("env -i");
    expect(wrapper).toContain("unshare -Urn");
    expect(wrapper).toContain("-h ''");
    expect(wrapper).toContain("forbidden in production/publishing");
  });
  it("validates the distinct public explorer shape and rejects extra private fields", () => {
    const block = { id: selection.id, number: 0, hash: "a".repeat(64), previousHash: "0".repeat(64),
      commitment: "b".repeat(64), kind: "synthetic_file_receipt", version: 1, integrity: "checked_test_inclusion" };
    expect(validatePublicBlocks([block])).toEqual([block]);
    expect(() => validatePublicBlocks([{ ...block, filename: "private.bin" }])).toThrow();
    expect(() => validatePublicBlocks([{ ...block, hash: "invalid" }])).toThrow();
    expect(() => validatePublicBlocks([{ ...block, kind: "monetary" }])).toThrow();
    expect(() => validatePublicBlocks(Array(51).fill(block))).toThrow();
  });
});
