import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const prefix = "\0wnsp-ce-public-example:";
// These examples already ship in the production CE–SE bundle. Never expose
// scripts/** generally or admit a file merely because a browser requests it.
export const CE_PUBLIC_EXAMPLES = [
  "wls-set-package-v0-5.json",
  "wls-set-v0-5-smoke.json",
  ...Array.from({ length: 33 }, (_, i) => `wls-map-set-v0-${i + 8}-smoke.json`),
] as const;
const names = new Set<string>(CE_PUBLIC_EXAMPLES);
const importers = new Set(["client", "artifacts/nexusos"].flatMap(client => [
  path.join(root, client, "src/components/collection-workspace.tsx"),
  path.join(root, client, "src/lib/bundled-set-suite.ts"),
]));
const directory = path.join(root, "scripts/fixtures");

/** Translate approved static example imports, not private filesystem URLs. */
export function cePublicExamplesPlugin(): Plugin {
  return {
    name: "ce-public-examples",
    apply: "serve",
    enforce: "pre",
    resolveId(source, importer) {
      if (!importer || !importers.has(importer.split("?")[0]) || !source.startsWith(".")) return null;
      const candidate = path.resolve(path.dirname(importer.split("?")[0]), source);
      const name = path.basename(candidate);
      if (!names.has(name) || candidate !== path.join(directory, name)) return null;
      return prefix + name + ".js";
    },
    async load(id) {
      if (!id.startsWith(prefix)) return null;
      const name = id.slice(prefix.length, -3);
      if (!id.endsWith(".js")) throw new Error("Unknown public CE example");
      if (!names.has(name)) throw new Error("Unknown public CE example");
      const file = path.join(directory, name);
      if (await realpath(file) !== file) throw new Error("Public CE example must not be a symbolic link");
      const contents = await readFile(file, "utf8");
      JSON.parse(contents);
      // Preserve JSON semantics, including literal __proto__ keys.
      return `export default JSON.parse(${JSON.stringify(contents)});`;
    },
  };
}
