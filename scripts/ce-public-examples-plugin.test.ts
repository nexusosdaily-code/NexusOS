import { describe, expect, it } from "vitest";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { CE_PUBLIC_EXAMPLES, cePublicExamplesPlugin } from "./ce-public-examples-plugin";

const root = process.cwd();
const approvedImporter = path.join(root, "client/src/components/collection-workspace.tsx");
const resolve = (source: string, importer: string | undefined = approvedImporter) =>
  (cePublicExamplesPlugin().resolveId as Function)(source, importer);

describe("public CE examples without opening the private scripts directory", () => {
  it("admits only the fixed examples from the two reviewed browser importers", () => {
    for (const name of CE_PUBLIC_EXAMPLES) {
      expect(resolve(`../../../scripts/fixtures/${name}`)).toBe(`\0wnsp-ce-public-example:${name}.js`);
    }
    expect(resolve("../../../scripts/fixtures/wls-set-package-v0-5.json",
      path.join(root, "client/src/lib/bundled-set-suite.ts"))).toBeTruthy();
    expect(resolve("../../../scripts/fixtures/wls-set-package-v0-5.json",
      path.join(root, "client/src/other.ts"))).toBeNull();
    expect((cePublicExamplesPlugin().resolveId as Function)(
      "../../../scripts/fixtures/wls-set-package-v0-5.json", undefined)).toBeNull();
  });

  it.each([
    "../../../scripts/fixtures/private.json",
    "../../../scripts/fixtures/wls-map-set-v0-41-smoke.json",
    "../../../server/index.ts",
    "../../../.env",
    "../../../scripts/fixtures/wls-set-package-v0-5.json?raw",
    "/@fs/home/runner/workspace/scripts/fixtures/wls-set-package-v0-5.json",
    "../../../server/wls-set-package-v0-5.json",
  ])("does not grant filesystem access for %s", source => expect(resolve(source)).toBeNull());

  it("loads exactly the public JSON data and rejects arbitrary virtual module names", async () => {
    const load = cePublicExamplesPlugin().load as Function;
    for (const name of CE_PUBLIC_EXAMPLES) {
      const code = await load(`\0wnsp-ce-public-example:${name}.js`);
      const serialized = code.slice("export default JSON.parse(".length, -2);
      expect(JSON.parse(JSON.parse(serialized))).toEqual(
        JSON.parse(await readFile(path.join(root, "scripts/fixtures", name), "utf8")));
    }
    await expect(load("\0wnsp-ce-public-example:../../.env")).rejects.toThrow("Unknown public CE example");
    expect(await load("/private/file")).toBeNull();
  });

  it("requires every current browser example import to be explicitly admitted", async () => {
    for (const source of ["artifacts/nexusos/src/components/collection-workspace.tsx", "artifacts/nexusos/src/lib/bundled-set-suite.ts"]) {
      const text = await readFile(path.join(root, source), "utf8");
      const examples = [...text.matchAll(/from "((?:\.\.\/)+scripts\/fixtures\/[^"]+)"/g)];
      expect(examples.length).toBeGreaterThan(0);
      for (const [, example] of examples) expect(resolve(example, path.join(root, source))).toBeTruthy();
    }
  });
});
