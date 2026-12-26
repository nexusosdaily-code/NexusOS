import { describe, expect, it } from "vitest";
import { assertBinaryVectorInventory } from "../../../scripts/wls-binary-evidence";

const sizes = {
  streaming: [0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048577, 2097169, 8388673],
  retained: [0, 1, 55, 56, 63, 64, 65, 256, 65535, 65536, 65537, 1048576],
};

describe.each([true, false])("native binary evidence inventory, streaming=%s", streaming => {
  const expected = sizes[streaming ? "streaming" : "retained"];
  const vectors = () => expected.map(size => ({ size }));

  it("accepts the complete ordered fixture inventory", () => {
    expect(() => assertBinaryVectorInventory(vectors(), streaming)).not.toThrow();
  });

  it.each(["missing", "repeated-small", "reordered", "extra", "wrong-type", "other-profile"])(
    "rejects %s size coverage even if reported PASS", kind => {
      let evidence: unknown = vectors();
      if (kind === "missing") evidence = vectors().slice(0, -1);
      if (kind === "repeated-small") evidence = vectors().map(() => ({ size: 0 }));
      if (kind === "reordered") evidence = vectors().reverse();
      if (kind === "extra") evidence = [...vectors(), { size: 1 }];
      if (kind === "wrong-type") evidence = vectors().map(({ size }) => ({ size: String(size) }));
      if (kind === "other-profile") evidence = sizes[streaming ? "retained" : "streaming"].map(size => ({ size }));
      expect(() => assertBinaryVectorInventory(evidence, streaming)).toThrow();
    });

  it.each([null, undefined, {}, [], [null]])("rejects malformed evidence %j", evidence => {
    expect(() => assertBinaryVectorInventory(evidence, streaming)).toThrow();
  });
});
