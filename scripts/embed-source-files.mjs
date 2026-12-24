import { execFileSync } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

const SOURCE_EXTENSIONS = new Set([".c", ".css", ".h", ".html", ".js", ".json", ".md", ".mjs", ".py", ".rs", ".ts", ".tsx", ".txt", ".wls"]);
const SKIP_DIRS = new Set(["archive", "attached_assets", "dist", "generated-artifacts", "node_modules"]);
const LIMIT = 80_000;

export async function prepareEmbedding(paths, { prefixes, cwd, token }) {
  if (paths.length === 0 || paths.length > 25)
    throw new Error("Specify between 1 and 25 individual tracked source files. Recursive import is disabled.");
  if (typeof token !== "string" || token.length > 4096 || !/^[!-~]+$/.test(token))
    throw new Error("An approved local session token is required. Configure SPECTRAL_EMBED_SESSION_TOKEN through workspace Secrets.");
  const root = await realpath(execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" }).trim());
  const files = [];
  for (const label of new Set(paths)) {
    if (typeof label !== "string" || !/^[a-z0-9_-][a-z0-9_./ -]*$/i.test(label) ||
        !SOURCE_EXTENSIONS.has(extname(label).toLowerCase()) ||
        label.split("/").some(part => !part || part.startsWith(".") || SKIP_DIRS.has(part.toLowerCase())) ||
        (prefixes && !prefixes.some(prefix => label.startsWith(prefix + "/")))) {
      throw new Error("Choose repository-relative source files from the allowed directories.");
    }
    const tracked = execFileSync("git", ["--literal-pathspecs", "ls-files", "--", label], { cwd: root, encoding: "utf8" }).trim();
    if (tracked !== label) throw new Error("Every selected file must be tracked and specified exactly.");
    const expected = resolve(root, label), path = await realpath(expected);
    if (path !== expected || !path.startsWith(root + sep)) throw new Error("Symbolic paths are not permitted.");
    const info = await stat(path);
    if (!info.isFile() || info.size < 1 || info.size > LIMIT) throw new Error("Source files must be non-empty and at most 80,000 bytes.");
    const bytes = await readFile(path);
    if (bytes.length !== info.size || bytes.includes(0)) throw new Error("Source changed while reading or is not plain text.");
    files.push({ label, content: new TextDecoder("utf-8", { fatal: true }).decode(bytes) });
  }
  return files;
}

export async function runEmbedding(paths, prefixes) {
  const token = process.env.SPECTRAL_EMBED_SESSION_TOKEN;
  const files = await prepareEmbedding(paths, { prefixes, token });
  for (const file of files) {
    const response = await fetch("http://127.0.0.1/api/spectral-db/store", {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(file),
    });
    if (!response.ok) throw new Error(`Local spectral store rejected the request (HTTP ${response.status}). No automatic retry.`);
    console.log(`Stored ${file.label}`);
  }
}

export function reportEmbeddingError(error) {
  console.error(error instanceof Error ? error.message : "Local source import failed.");
  process.exitCode = 1;
}
