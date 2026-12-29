// Ties publishing to a passed audit. The no-skip audit writes audit-stamp.json,
// listing every source file it tested; the hosted publish build refuses to
// continue unless those files are unchanged and no new source file has appeared.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

export const STAMP = "audit-stamp.json";
const DIRECTORIES = ["artifacts", "shared", "lib", "scripts", "script", "packages", "tests", "migrations", "docs"];
const SKIPPED = new Set(["node_modules", "dist", "build", "static-build", "coverage", "__pycache__"]);
const SOURCE = /\.(?:[cm]?[jt]sx?|wls|sql|sh|css|html)$/;
const ROOT_FILE = /\.(?:[cm]?[jt]s|json|ya?ml)$/;

const covered = (path: string) => {
  const parts = path.split("/");
  if (parts.some(part => part.startsWith(".")) || path === STAMP) return false;
  return parts.length === 1 ? ROOT_FILE.test(path) : DIRECTORIES.includes(parts[0]);
};

function digest(path: string): string {
  let bytes: string | Buffer = readFileSync(path);
  // The publishing install may rewrite the lock file; only its versions matter.
  if (path === "package-lock.json") {
    const { packages } = JSON.parse(bytes.toString("utf8"));
    bytes = JSON.stringify(Object.keys(packages).sort().map(name => [name, packages[name].version]));
  }
  return createHash("sha256").update(bytes).digest("hex");
}

export function fingerprint(): Record<string, string> {
  const listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8", maxBuffer: 1 << 26 }).split("\0");
  return Object.fromEntries(listed.filter(path => path && covered(path) && existsSync(path) && lstatSync(path).isFile())
    .sort().map(path => [path, digest(path)]));
}

function sourceFiles(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (entry.name.startsWith(".") || entry.isSymbolicLink()) return [];
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return SKIPPED.has(entry.name) ? [] : sourceFiles(path);
    // Declaration files are type-only and some are generated (git-ignored).
    return SOURCE.test(entry.name) && !entry.name.endsWith(".d.ts") ? [path] : [];
  });
}

export function auditStampProblems(files: Record<string, string>): string[] {
  const changed = Object.entries(files)
    .filter(([path, hash]) => !existsSync(path) || digest(path) !== hash).map(([path]) => `changed: ${path}`);
  const added = DIRECTORIES.flatMap(sourceFiles).filter(path => !(path in files)).map(path => `new: ${path}`);
  return [...changed, ...added];
}

export function checkAuditStamp(): void {
  if (!existsSync(STAMP)) throw new Error("No passed audit is recorded. Run npm run test:no-skips before publishing.");
  const { files, passedAt } = JSON.parse(readFileSync(STAMP, "utf8"));
  const problems = auditStampProblems(files);
  if (problems.length) {
    throw new Error(`Code differs from the audit that passed at ${passedAt}. Run npm run test:no-skips again.\n` +
      problems.slice(0, 20).join("\n"));
  }
  console.log(`Audit stamp matches: ${Object.keys(files).length} files, audit passed at ${passedAt}.`);
}

// Command line, used by scripts/test-no-skips.sh: "snapshot <file>" before the
// tests, then "write <file>" after they pass, only if nothing changed meanwhile.
const [command, snapshot] = process.argv[1]?.endsWith("audit-stamp.ts") ? process.argv.slice(2) : [];
if (command === "snapshot") writeFileSync(snapshot, JSON.stringify(fingerprint()));
if (command === "write") {
  const before = readFileSync(snapshot, "utf8");
  if (before !== JSON.stringify(fingerprint())) throw new Error("Code changed during the audit; no stamp written.");
  writeFileSync(STAMP, JSON.stringify({ passedAt: new Date().toISOString(), files: JSON.parse(before) }, null, 1) + "\n");
  console.log("Audit stamp written.");
}
if (command === "check") checkAuditStamp();
