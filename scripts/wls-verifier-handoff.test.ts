import { describe, expect, it } from "vitest";
import { fileReferenceText, readFileReference, readVerifierTarget, requireExplorerMatch, verifierHandoffPath, type ExplorerProofTarget } from "../shared/wls-verifier-handoff";

const build = {kind:"build", number:25, hash:"a".repeat(64), commitment:"b".repeat(64)} as const;
const file = {kind:"file", number:26, hash:"c".repeat(64), receiptId:"00000000-0000-4000-8000-000000000026"} as const;
const ticket = "00000000-0000-4000-8000-000000000027";
const fragment = (target: ExplorerProofTarget, id?: string) => verifierHandoffPath(target, id).split("#")[1];

describe("Explorer handoff selectors", () => {
  it("round trips only the public record fields and a file-only ticket", () => {
    expect(readVerifierTarget("#" + fragment(build))).toEqual({target:build});
    expect(readVerifierTarget("#" + fragment(file,ticket))).toEqual({target:file,ticket});
    expect(readVerifierTarget("#" + fragment(build,ticket))).toBeNull();
    expect(readVerifierTarget("#" + fragment(file,"https://example.com"))).toBeNull();
    expect(readVerifierTarget("#" + fragment({...file,number:2147483648}))).toBeNull();
  });

  it("requires exact kind, number, hash and receipt or commitment", () => {
    expect(() => requireExplorerMatch(build,build)).not.toThrow();
    expect(() => requireExplorerMatch(file,file)).not.toThrow();
    for (const wrong of [file, {...build, number:26}, {...build, hash:file.hash}, {...build, commitment:file.hash}])
      expect(() => requireExplorerMatch(build,wrong)).toThrow("different record");
    expect(() => requireExplorerMatch(file,{...file,receiptId:ticket})).toThrow("different record");
  });

  it("saves only the exact public reference, never a proof, handoff ticket or alternate URL", () => {
    expect(readFileReference(fileReferenceText(file))).toEqual(file);
    for (const invalid of ["#" + fragment(file, ticket), "#" + fragment(build), "{}",
      "https://example.invalid/" + fileReferenceText(file), fileReferenceText(file) + "\n"])
      expect(() => readFileReference(invalid)).toThrow("public WLS block reference");
  });
});
