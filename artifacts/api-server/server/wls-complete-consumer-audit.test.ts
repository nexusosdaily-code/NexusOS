import { readFileSync, readdirSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { MAP_SET_V0_40_PROGRAM_FILES } from "@shared/wls-library-catalogue";
import { MAP_PROFILE } from "@shared/wls-map-vm";
import { CollectionVMError } from "@shared/wls-library-compiler";
import { executeCollectionPackageProgram, resolveCollectionPackage } from "@shared/wls-package";
import {
  COLLECTION_LOCK_TEXT_LIMIT, createCollectionPackageLock,
  executeLockedCollectionPackageProgram, verifyCollectionPackageLock,
} from "@shared/wls-package-lock";
import * as maps from "@shared/wls-map-library";
import * as sets from "@shared/wls-set-library";

const root = new URL("../../../scripts/fixtures/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, root), "utf8");
type Case = {
  program: string; inputs: Record<string, unknown>;
  expect: { value?: unknown; error?: boolean };
};
const cases: Case[] = readdirSync(root).filter(name => /^wls-.*-smoke\.json$/.test(name))
  .flatMap(name => JSON.parse(read(name)).cases);
// Fixed literal expectations come from retained fixtures, not the current catalogue.
const additions = [
  "map.takeUntilValue", "map.dropUntilValue", "map.takeLastWhileValue", "map.dropLastWhileValue",
  "map.distinctValuesFirst", "map.distinctValuesLast", "map.filterByValueSet", "map.rejectByValueSet",
  "map.remapValues", "map.remapValuesOrDefault", "map.equalsOrdered", "set.equalsOrdered",
  "map.countChangedEntries", "map.countRemovedKeys", "map.findEntryByValue", "map.findLastEntryByValue",
  "map.takeWhileKeyIn", "map.dropWhileKeyIn", "map.takeLastWhileKeyIn", "map.dropLastWhileKeyIn",
];
const programs: string[] = [...JSON.parse(read("wls-map-set-package-v0-30.json")).programs, ...additions];
const consumer = {
  profile: "WLS-PACKAGE/1", name: "audit.complete-map-set", version: "1.0.0",
  executionProfile: MAP_PROFILE, dependencies: { "wls.collections": "0.40.0" }, programs,
};
const manifest = JSON.stringify(consumer);
const example = (id: string) => {
  const found = cases.find(c => c.program === id && Object.hasOwn(c.expect, "value"));
  if (!found) throw new Error(`Missing independent successful fixture: ${id}`);
  return found;
};
function freeze<T>(value: T): T {
  if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

describe("complete 0.40.0 consumer audit", () => {
  let lockText: string;
  beforeAll(async () => { lockText = JSON.stringify(await createCollectionPackageLock(manifest)); });
  it("resolves and locks all 106 native APIs within the existing manifest and lock limits", async () => {
    expect(programs).toHaveLength(106);
    expect(new Set(programs).size).toBe(106);
    expect(Object.keys(MAP_SET_V0_40_PROGRAM_FILES).sort()).toEqual([...programs].sort());
    expect(resolveCollectionPackage(manifest).programs).toEqual(programs);
    expect(lockText.length).toBeLessThanOrEqual(COLLECTION_LOCK_TEXT_LIMIT);
    expect(await verifyCollectionPackageLock(manifest, lockText)).toMatchObject({
      verified: true, programs,
      dependencies: [{ name: "wls.collections", version: "0.40.0", executionProfile: MAP_PROFILE }],
    });
  });
  it.each(programs)("%s executes from the complete declaration, ordinary and source-locked", async id => {
    const c = example(id), inputs = freeze(structuredClone(c.inputs)), before = JSON.stringify(inputs);
    const ordinary = executeCollectionPackageProgram(manifest, id, inputs);
    const locked = await executeLockedCollectionPackageProgram(manifest, lockText, id, inputs);
    for (const result of [ordinary, locked]) {
      expect(result.value).toEqual(c.expect.value);
      expect(result.trace.at(-1)?.op).toBe("RETURN");
      expect(result.trace.length).toBeGreaterThan(0);
    }
    expect(locked.trace).toEqual(ordinary.trace);
    expect(JSON.stringify(inputs)).toBe(before);
  });
  it.each([0, 53, 105])("tampering with commitment %i prevents even an unrelated declared API", async index => {
    const lock = JSON.parse(lockText);
    lock.programs[index].sha256 = "0".repeat(64);
    const c = example(programs[1]);
    await expect(executeLockedCollectionPackageProgram(manifest, JSON.stringify(lock), c.program, c.inputs))
      .rejects.toThrow(CollectionVMError);
  });
  it("rejects undeclared cross-profile APIs, duplicates, unknown IDs and manifest substitutions", async () => {
    for (const invalid of [
      { ...consumer, programs: [...programs, "recipient.add"] },
      { ...consumer, programs: [...programs, programs[0]] },
      { ...consumer, programs: [...programs.slice(0, -1), "__proto__"] },
      { ...consumer, dependencies: { "wls.collections": "0.39.0" } },
    ]) expect(() => resolveCollectionPackage(JSON.stringify(invalid))).toThrow(CollectionVMError);
    const c = example(programs[0]);
    await expect(executeLockedCollectionPackageProgram(manifest + " ", lockText, c.program, c.inputs))
      .rejects.toThrow(CollectionVMError);
  });
});

it.each(additions)("%s is usable through its public named host export", id => {
  const c = example(id), [kind, operation] = id.split(".");
  const name = kind + operation[0].toUpperCase() + operation.slice(1);
  const module = (kind === "set" ? sets : maps) as unknown as Record<string, (...args: unknown[]) => unknown>;
  expect(typeof module[name]).toBe("function");
  const inputs = freeze(structuredClone(c.inputs)), before = JSON.stringify(inputs);
  let args: unknown[];
  if (operation === "equalsOrdered" || operation.startsWith("count")) args = [inputs.left, inputs.right];
  else if (operation.startsWith("distinct")) args = [inputs.map];
  else if (operation === "remapValuesOrDefault") args = [inputs.map, inputs.right, inputs.fallback];
  else if (Object.hasOwn(inputs, "value")) args = [inputs.map, inputs.value];
  else args = [inputs.map, inputs.right];
  const value = module[name](...args);
  expect(value).toEqual(c.expect.value);
  expect(JSON.stringify(inputs)).toBe(before);
  if (value && typeof value === "object") expect(Object.isFrozen(value)).toBe(true);
});
