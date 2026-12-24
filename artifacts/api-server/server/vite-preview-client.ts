import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import type { Plugin } from "vite";

/** Vite versions optimized URLs from config and the lockfile, not workspace source. */
export function previewApiClientVersion(packageRoot: string): Plugin {
  const hash = createHash("sha256");
  const add = (file: string) => {
    hash.update(relative(packageRoot, file));
    hash.update("\0");
    hash.update(readFileSync(file));
    hash.update("\0");
  };
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && /\.(?:[cm]?[jt]sx?|json)$/.test(entry.name)) add(file);
    }
  };
  add(join(packageRoot, "package.json"));
  visit(join(packageRoot, "src"));
  // Vite includes plugin names in the dependency hash used by disk and HTTP caches.
  return { name: `preview-api-client-${hash.digest("hex")}` };
}
