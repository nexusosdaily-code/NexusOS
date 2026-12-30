import { beforeAll, describe, expect, it } from "vitest";
import { resourceFixtures } from "./fixtures/wls-verifier-resource-fixtures";
import { PORTABLE_PROGRAM_BYTES, PORTABLE_PROOF_BYTES, verifyPortableProof } from "../shared/wls-portable-proof";
import { executePortableBuild } from "../shared/wls-portable-replay";

describe("synthetic verifier resource fixtures", () => {
  let suite: Awaited<ReturnType<typeof resourceFixtures>>;
  beforeAll(async () => { suite = await resourceFixtures(); });
  it("uses only disposable synthetic authority and exercises both file-chain boundaries", async () => {
    expect(Object.values(suite.pins).map(pin => pin.kind)).toEqual(["synthetic"]);
    for (const count of [1, 100, 1000, 1001]) {
      const fixture = suite.cases.find(item => item.name === `file-${count}-blocks`)!;
      expect(fixture.blocks).toBe(count);
      if (count <= 1000) expect((await verifyPortableProof(fixture.text, suite.pins, suite.now)).inclusion).toBe("verified");
      else await expect(verifyPortableProof(fixture.text, suite.pins, suite.now)).rejects.toThrow(/Invalid or altered/);
    }
  });
  it("measures the exact compiled byte and cycle ceilings without changing them", async () => {
    const boundary = suite.cases.find(item => item.name === "program-256KiB")!;
    const view = await verifyPortableProof(boundary.text, suite.pins, suite.now);
    expect(Buffer.byteLength(view.program!)).toBe(PORTABLE_PROGRAM_BYTES);
    const max = suite.cases.find(item => item.name === "replay-2048-cycles")!;
    const maxView = await verifyPortableProof(max.text, suite.pins, suite.now);
    expect(executePortableBuild(maxView.program!, maxView.profile!).cycles).toBe(2048);
    expect(Buffer.byteLength(suite.cases.find(item => item.name === "proof-over-768KiB")!.text)).toBe(PORTABLE_PROOF_BYTES + 1);
  });
  it("does not treat an authentic unsupported program as a successful replay", async () => {
    const fixture = suite.cases.find(item => item.name === "signed-forbidden-instruction")!;
    const view = await verifyPortableProof(fixture.text, suite.pins, suite.now);
    expect(view.authenticity).toBe("verified");
    expect(() => executePortableBuild(view.program!, view.profile!)).toThrow();
  });
});
