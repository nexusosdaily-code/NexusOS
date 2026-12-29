import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import type { Plugin } from "vite";

/** Package only the approved report, without opening the reports directory to dev URLs. */
export function sharedWorkspaceAuditPlugin(root = process.cwd()): Plugin {
  const file = path.resolve(root, "reports/shared-workspace-audit.html");
  const pages = new Set(["client", "artifacts/nexusos"].map(client =>
    path.resolve(root, client, "src/pages/shared-workspace-audit.tsx")));
  const virtualId = "\0wnsp-shared-workspace-audit.js";
  return {
    name: "shared-workspace-audit-report",
    enforce: "pre",
    resolveId(source, importer) {
      if (!importer || !source.endsWith("?raw")) return null;
      const page = importer.split("?")[0];
      if (pages.has(page) && source.startsWith(".") &&
          path.resolve(path.dirname(page), source.slice(0, -4)) === file) return virtualId;
      return null;
    },
    async load(id) {
      if (id !== virtualId) return null;
      if (await realpath(file) !== file) throw new Error("Audit report must not be a symbolic link.");
      this.addWatchFile(file);
      return `export default ${JSON.stringify(await readFile(file, "utf8"))};`;
    },
  };
}
