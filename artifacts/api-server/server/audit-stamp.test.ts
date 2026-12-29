import { describe, expect, it } from "vitest";
import { auditStampProblems, fingerprint } from "../../../script/audit-stamp";

describe("publish audit stamp", () => {
  const files = fingerprint();

  it("accepts the code it was made from", () => {
    expect(auditStampProblems(files)).toEqual([]);
  }, 60_000);

  it("reports a changed, a removed and a new source file", () => {
    const { "script/build.ts": _new, ...rest } = files;
    expect(auditStampProblems({ ...rest, "script/audit-stamp.ts": "0", "script/gone.ts": "0" }).sort())
      .toEqual(["changed: script/audit-stamp.ts", "changed: script/gone.ts", "new: script/build.ts"]);
  }, 60_000);
});
