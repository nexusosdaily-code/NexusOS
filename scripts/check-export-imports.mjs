import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import semver from "semver";
import ts from "typescript";
import { resolveFileImports } from "./export-file-resolution.mjs";
import { validateExportSubpaths } from "./check-export-subpaths.mjs";

const shaPattern = /^[a-f0-9]{40}$/;
const sourcePattern = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
function requireSha(value) {
  if (typeof value !== "string" || !shaPattern.test(value)) throw new Error("An immutable Git object SHA is required.");
}
function requirePath(path) {
  if (typeof path !== "string" || !path || path.startsWith("/") ||
      path.includes("\\") || /[\x00-\x1f]/.test(path) ||
      path.split("/").some(part => !part || part === "." || part === "..")) {
    throw new Error("Expected a repository-relative file path.");
  }
}
function requireSelection(paths) {
  if (!Array.isArray(paths) || !paths.length || new Set(paths).size !== paths.length) {
    throw new Error("Select a nonempty, unique list of exported source paths.");
  }
  for (const path of paths) {
    requirePath(path);
    if (!sourcePattern.test(path)) throw new Error(`Not a TypeScript/JavaScript source: ${path}`);
  }
}

// AST inspection only. Never resolve imports through node_modules or execute sources.
export function sourceImports(path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length) throw new Error(`Invalid source syntax: ${path}`);
  const imports = new Set();
  const computed = new Set();
  function visit(node) {
    let specifier;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      specifier = node.moduleReference.expression;
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      specifier = node.argument.literal;
    } else if (ts.isCallExpression(node) && (
      node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === "require") ||
      (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "require" && node.expression.name.text === "resolve"))) {
      specifier = node.arguments[0];
      if (!specifier) computed.add(node.getText(file));
    }
    if (specifier) {
      if (ts.isStringLiteralLike(specifier)) imports.add(specifier.text);
      else computed.add(specifier.getText(file));
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return { imports, computed };
}

function parseJSON(source, path) {
  try {
    const value = JSON.parse(source);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new Error(`Invalid proposed ${path}`);
  }
}

function repositoryAliases(source) {
  if (source === null) return [];
  const parsed = ts.parseConfigFileTextToJson("tsconfig.json", source);
  if (parsed.error || !parsed.config || typeof parsed.config !== "object") {
    throw new Error("Invalid proposed tsconfig.json");
  }
  // Do not read inherited configuration from the workspace or from a package.
  if (parsed.config.extends) throw new Error("Inherited alias configuration is unsupported; supply a self-contained proposed tsconfig.json.");
  const options = parsed.config.compilerOptions ?? {};
  const base = options.baseUrl ?? ".";
  if (typeof base !== "string" || posix.isAbsolute(base) || base.includes("\\") ||
      posix.normalize(base).startsWith("..")) throw new Error("Alias baseUrl must stay inside the repository.");
  const aliases = options.paths ?? {};
  if (!aliases || typeof aliases !== "object" || Array.isArray(aliases)) throw new Error("Invalid proposed repository aliases.");
  return Object.entries(aliases).map(([key, targets]) => {
    if (!key || key.split("*").length > 2 || !Array.isArray(targets) || !targets.length ||
        targets.some(target => typeof target !== "string" || !target || posix.isAbsolute(target) ||
          target.includes("\\") || posix.normalize(posix.join(base, target)).startsWith(".."))) {
      throw new Error(`Unsupported repository alias: ${key}`);
    }
    const escaped = key.split("*").map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return { key, base, targets, pattern: new RegExp(`^${escaped.join("(.+)")}$`) };
  });
}

function packageName(specifier, aliases) {
  if (isBuiltin(specifier)) return null;
  if (specifier.startsWith("./") || specifier.startsWith("../")) return null;
  if (aliases.some(alias => alias.pattern.test(specifier))) return null;
  if (/^(?:[a-z][a-z0-9+.-]*:|[/#])/.test(specifier) || specifier.includes("\\")) {
    throw new Error(`Unsupported import specifier: ${specifier}`);
  }
  const match = specifier.match(/^(@[a-z0-9_.-]+\/[a-z0-9_.-]+|[a-z0-9_][a-z0-9_.-]*)(?:\/[^\\\s]+)?$/i);
  if (!match) throw new Error(`Unsupported import specifier: ${specifier}`);
  return match[1];
}

// Compatibility only: no npm resolver, registry, credentials, or installed-package
// lookup. Unsupported declarations fail closed, never fall back to installation.
function versionProblem(spec, entry) {
  const range = spec.trim();
  if (range.startsWith("npm:")) return "npm aliases require explicit review; alias resolution is unsupported";
  if (/^(?:workspace:|file:|link:|portal:|\.{0,2}\/|~\/|[a-z]:[\\/])/i.test(range)) {
    return "workspace/file references require explicit review; local resolution is unsupported";
  }
  if (/^(?:git(?:\+[^:]+)?:|github:|gitlab:|bitbucket:|ssh:|git@)/i.test(range) ||
      /^[^@\s/]+\/[^/\s]+/.test(range)) {
    return "git references require explicit review; git resolution is unsupported";
  }
  // Default strict semver rules include prerelease exclusion unless the range
  // explicitly opts into that major/minor/patch prerelease tuple.
  if (!range || semver.validRange(range) === null) {
    return "unsupported semver range (including tags/URLs); explicit review required";
  }
  if (entry.link) return "linked lock entries require explicit review; link resolution is unsupported";
  if (semver.valid(entry.version) === null) return "invalid resolved semver version in proposed lockfile";
  if (!semver.satisfies(entry.version, range)) return "resolved version does not satisfy declared semver range";
  return null;
}

export function validateExportImports({ files, manifest, lockfile, tsconfig = null, treeEntries = null, subpathReview }) {
  const pkg = parseJSON(manifest, "package.json");
  const lock = parseJSON(lockfile, "package-lock.json");
  if (![2, 3].includes(lock.lockfileVersion) || !lock.packages?.[""]) {
    throw new Error("Expected a proposed npm v2/v3 lockfile with root declarations.");
  }
  const aliases = repositoryAliases(tsconfig);
  requireSelection(files.map(file => file.path));
  const checked = [];
  const problems = [];
  for (const { path, before, after } of files) {
    if (typeof after !== "string" || (before !== null && typeof before !== "string")) {
      throw new Error(`Missing selected source data: ${path}`);
    }
    const previous = sourceImports(path, before ?? "");
    const proposed = sourceImports(path, after);
    for (const computed of proposed.computed) {
      if (!previous.computed.has(computed)) problems.push(`${path}: new computed import cannot be checked statically`);
    }
    for (const specifier of proposed.imports) {
      if (previous.imports.has(specifier)) continue;
      let name;
      try { name = packageName(specifier, aliases); }
      catch (error) { problems.push(`${path}: ${error.message}`); continue; }
      if (!name) continue;
      const sections = ["dependencies", "devDependencies"].filter(section => own(pkg[section] ?? {}, name));
      if (!sections.length) {
        problems.push(`${path}: ${specifier} requires undeclared package ${name} in proposed package.json`);
        continue;
      }
      const entry = lock.packages[`node_modules/${name}`];
      if (sections.some(section => typeof pkg[section][name] !== "string" || !pkg[section][name] ||
          !own(lock.packages[""][section] ?? {}, name) ||
          lock.packages[""][section][name] !== pkg[section][name]) ||
          !entry || typeof entry.version !== "string" || !entry.version) {
        problems.push(`${path}: ${specifier} has missing or inconsistent proposed lockfile declarations for ${name}`);
        continue;
      }
      const versionProblems = sections.map(section => {
        const problem = versionProblem(pkg[section][name], entry);
        // Do not echo raw declarations/lock values: URLs can contain credentials.
        return problem && `${path}: ${specifier} (${section} ${name}): ${problem}`;
      }).filter(Boolean);
      if (versionProblems.length) {
        problems.push(...versionProblems);
        continue;
      }
      checked.push({ path, specifier, package: name });
    }
  }
  if (problems.length) throw new Error(`Import export rejected:\n${problems.join("\n")}`);
  const result = { selectedPaths: files.map(file => file.path), checked };
  if (treeEntries !== null) {
    result.resolvedFiles = resolveFileImports(files.map(file => ({
      path: file.path, imports: sourceImports(file.path, file.after).imports,
    })), aliases, treeEntries);
  }
  if (subpathReview !== undefined) {
    result.subpaths = validateExportSubpaths({ checked, lockfile, review: subpathReview });
  }
  return result;
}

// Adapter is GET-only and supplied by the caller; no credentials or remote writes here.
async function githubReader(tree, request) {
  requireSha(tree);
  const listing = await request(`git/trees/${tree}?recursive=1`);
  if (listing?.sha !== tree || listing.truncated !== false || !Array.isArray(listing.tree)) {
    throw new Error("Git tree readback is incomplete or has the wrong SHA.");
  }
  const blobs = {};
  return {
    blobs,
    entries: () => listing.tree,
    async read(path, optional = false) {
      const entries = listing.tree.filter(entry => entry.path === path);
      if (!entries.length && optional) return null;
      const entry = entries[0];
      if (entries.length !== 1 || entry.type !== "blob" || entry.mode !== "100644") {
        throw new Error(`Missing regular file in proposed/base tree: ${path}`);
      }
      requireSha(entry.sha);
      const blob = await request(`git/blobs/${entry.sha}`);
      if (blob?.sha !== entry.sha || blob.encoding !== "base64" || typeof blob.content !== "string") {
        throw new Error(`Invalid blob readback: ${path}`);
      }
      const bytes = Buffer.from(blob.content, "base64");
      // Git object IDs are SHA-1 by protocol; this is not a password or signature.
      // nosemgrep: javascript.node-stdlib.cryptography.crypto-weak-algorithm.crypto-weak-algorithm
      const hash = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
      if (hash !== entry.sha || bytes.length !== blob.size) throw new Error(`Blob hash/size mismatch: ${path}`);
      blobs[path] = hash;
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    },
  };
}

async function validateReaders(proposed, base, paths, resolveFiles, subpathReview) {
  if (typeof resolveFiles !== "boolean") throw new Error("resolveFiles must be a boolean.");
  const files = [];
  for (const path of paths) files.push({
    path, before: await base.read(path, true), after: await proposed.read(path),
  });
  return validateExportImports({
    files, manifest: await proposed.read("package.json"), lockfile: await proposed.read("package-lock.json"),
    tsconfig: await proposed.read("tsconfig.json", true),
    treeEntries: resolveFiles ? proposed.entries() : null,
    subpathReview,
  });
}

export async function checkGitHubExportImports(tree, request, { baseTree, paths, resolveFiles = false, subpathReview } = {}) {
  requireSelection(paths);
  requireSha(baseTree);
  const proposed = await githubReader(tree, request);
  const base = await githubReader(baseTree, request);
  const result = await validateReaders(proposed, base, paths, resolveFiles, subpathReview);
  return { tree, baseTree, ...result, blobs: proposed.blobs, baseBlobs: base.blobs };
}

export async function checkLocalExportImports(treeish, baseTreeish, paths, cwd = process.cwd(), { resolveFiles = false, subpathReview } = {}) {
  requireSelection(paths);
  const git = args => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  const reader = treeish => {
    if (typeof treeish !== "string" || !treeish) throw new Error("An explicit proposed and base tree are required.");
    const tree = git(["rev-parse", "--verify", "--end-of-options", `${treeish}^{tree}`]).trim();
    requireSha(tree);
    return { tree, entries() {
      return git(["ls-tree", "-rz", "--full-tree", tree]).split("\0").filter(Boolean).map(line => {
        const match = line.match(/^([0-7]{6}) (\w+) ([a-f0-9]{40})\t([\s\S]+)$/);
        if (!match) throw new Error("Invalid Git tree entry.");
        return { mode: match[1], type: match[2], sha: match[3], path: match[4] };
      });
    }, read(path, optional = false) {
      const entry = git(["ls-tree", tree, "--", path]);
      if (!entry && optional) return null;
      if (!/^100644 blob [a-f0-9]{40}\t/.test(entry)) throw new Error(`Missing regular file: ${path}`);
      return git(["show", `${tree}:${path}`]);
    } };
  };
  const proposed = reader(treeish);
  const base = reader(baseTreeish);
  return { tree: proposed.tree, baseTree: base.tree, ...await validateReaders(proposed, base, paths, resolveFiles, subpathReview) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const options = { paths: [] };
    for (let i = 0; i < args.length;) {
      if (args[i] === "--resolve-files") {
        if (options.resolveFiles) throw new Error("Duplicate --resolve-files");
        options.resolveFiles = true;
        i++;
        continue;
      }
      if (!["--tree", "--base-tree", "--file", "--subpath-review"].includes(args[i]) || !args[i + 1] ||
          args[i + 1].startsWith("--")) throw new Error("Usage: --tree <proposed> --base-tree <base> --file <source> [--file <source> ...] [--resolve-files] [--subpath-review <owner-approved-json>]");
      const key = args[i].slice(2);
      if (key === "file") options.paths.push(args[i + 1]);
      else if (own(options, key)) throw new Error(`Duplicate --${key}`);
      else options[key] = args[i + 1];
      i += 2;
    }
    const subpathReview = options["subpath-review"] === undefined ? undefined :
      parseJSON(readFileSync(options["subpath-review"], "utf8"), "subpath review JSON");
    console.log(JSON.stringify(await checkLocalExportImports(options.tree, options["base-tree"], options.paths,
      process.cwd(), { resolveFiles: options.resolveFiles ?? false, subpathReview }), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
