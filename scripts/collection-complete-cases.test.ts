import { describe, expect, it } from "vitest";
import { MAP_SET_V0_40_PROGRAM_FILES } from "../shared/wls-library-catalogue";
import { executeCollectionPackageProgram } from "../shared/wls-package";
import { verifyCollectionPackageLock } from "../shared/wls-package-lock";
// This is the exact independent oracle consumed by the native runner. These
// Node tests guard fixture construction only; they are not worker evidence.
import { programs, sources, manifest, lockText, completeCases } from "./collection-complete-cases.mjs";

describe("complete native-worker oracle construction (not browser evidence)", () => {
  it("covers the complete retained surface and independently commits every source", async () => {
    expect(programs).toHaveLength(106);
    expect([...programs].sort()).toEqual(Object.keys(MAP_SET_V0_40_PROGRAM_FILES).sort());
    expect(sources.size).toBe(106);
    expect(await verifyCollectionPackageLock(manifest, lockText)).toMatchObject({
      verified: true, programs,
    });
  });
  it.each(programs)("%s has retained, maximum, empty and malformed expectations", (id: string) => {
    const cases = completeCases(id);
    expect(cases.some(c => c.fixture && Object.hasOwn(c.expect, "value"))).toBe(true);
    expect(cases.filter(c => c.boundary === "maximum")).toHaveLength(1);
    expect(cases.filter(c => c.boundary === "empty")).toHaveLength(1);
    expect(cases.some(c => c.expect.error)).toBe(true);
    for (const c of cases) {
      const run = () => executeCollectionPackageProgram(manifest, id, c.inputs);
      if (c.expect.error) {
        expect(run, c.name).toThrow(c.error);
      } else {
        expect(run().value, c.name).toEqual(c.expect.value);
      }
    }
  });
});
