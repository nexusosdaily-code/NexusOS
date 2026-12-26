import { createHash } from "node:crypto";

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);

// Deliberately bounded exports-map inspection, not Node/npm resolution. Inputs
// are caller-supplied JSON data; never consult installed packages or the registry.
function targetFor(value, conditions, depth = 0) {
  if (depth > 32) throw new Error("unsupported exports nesting depth");
  if (value === null) throw new Error("blocked by exports map");
  if (typeof value === "string") {
    if (!value.startsWith("./") || value.includes("\\") || /[%?#*\x00-\x20]/.test(value) ||
        value.slice(2).split("/").some(part => !part || part === "." || part === ".." || part === "node_modules")) {
      throw new Error("unsupported exports target; only plain package-local file targets are supported");
    }
    return value;
  }
  if (!record(value)) throw new Error("unsupported exports target (including fallback arrays)");
  const keys = Object.keys(value);
  if (keys.some(key => key.startsWith(".") || /^\d+$/.test(key))) {
    throw new Error("unsupported conditional exports keys");
  }
  // JSON insertion order matters. An inactive branch is not a fallback. A
  // matching nested branch with no matching condition permits the next branch;
  // explicit null, on the other hand, blocks and must never fall through.
  for (const key of keys) {
    if (key !== "default" && !conditions.has(key)) continue;
    const target = targetFor(value[key], conditions, depth + 1);
    if (target !== undefined) return target;
  }
  return undefined;
}

function exportedTarget(metadata, subpath, conditions) {
  if (!own(metadata, "exports")) {
    throw new Error("unsupported package without exports; legacy main/types/file probing is not performed");
  }
  let value = metadata.exports;
  if (record(value)) {
    const keys = Object.keys(value);
    const subpathKeys = keys.filter(key => key.startsWith("."));
    if (subpathKeys.length && subpathKeys.length !== keys.length) {
      throw new Error("unsupported mixed subpath and condition exports map");
    }
    if (subpathKeys.length) {
      if (own(value, subpath)) value = value[subpath];
      else {
        if (keys.some(key => key.includes("*") || key.endsWith("/"))) {
          throw new Error("unsupported wildcard/folder exports matching; exact key not found");
        }
        throw new Error("not exported by exports map");
      }
    } else if (subpath !== ".") throw new Error("not exported by root-only exports map");
  } else if (subpath !== ".") throw new Error("not exported by root-only exports map");
  const target = targetFor(value, conditions);
  if (target === undefined) throw new Error("not exported under the supplied conditions");
  return target;
}

export function validateExportSubpaths({ checked, lockfile, review }) {
  if (!record(review) || review.ownerApproved !== true) {
    throw new Error("Subpath check requires explicit ownerApproved: true for the supplied metadata and conditions.");
  }
  const { conditions, packages } = review;
  if (!Array.isArray(conditions) || !conditions.length ||
      conditions.some(key => typeof key !== "string" || !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(key) || key === "default") ||
      new Set(conditions).size !== conditions.length ||
      (conditions.includes("import") && conditions.includes("require"))) {
    throw new Error("Supply a nonempty unique condition set; default is implicit and import/require are mutually exclusive.");
  }
  if (!Array.isArray(packages) || packages.some(pkg => !record(pkg) ||
      typeof pkg.name !== "string" || typeof pkg.version !== "string") ||
      new Set(packages.map(pkg => pkg.name)).size !== packages.length) {
    throw new Error("Supply unique package.json metadata records with name and exact version.");
  }
  const lock = JSON.parse(lockfile);
  const results = [];
  const problems = [];
  for (const item of checked) {
    try {
      const metadata = packages.find(pkg => pkg.name === item.package);
      if (!metadata) throw new Error("missing explicitly supplied package metadata");
      // Exact identity, not semver equivalence; do not echo arbitrary version
      // fields, target values or unrelated package metadata in diagnostics.
      if (metadata.version !== lock.packages[`node_modules/${item.package}`].version) {
        throw new Error("supplied metadata version does not equal the proposed locked version");
      }
      const subpath = item.specifier === item.package ? "." : `.${item.specifier.slice(item.package.length)}`;
      if (subpath !== "." && (!subpath.startsWith("./") || /[%?#*\s\\]/.test(subpath) ||
          subpath.slice(2).split("/").some(part => !part || part === "." || part === ".." || part === "node_modules"))) {
        throw new Error("unsupported package subpath spelling");
      }
      results.push({ ...item, target: exportedTarget(metadata, subpath, new Set(conditions)) });
    } catch (error) {
      problems.push(`${item.path}: ${item.specifier}: ${error.message}`);
    }
  }
  if (problems.length) throw new Error(`Subpath availability rejected:\n${problems.join("\n")}`);
  return {
    scope: "exports-map access only; target existence and complete npm resolution not verified",
    conditions: [...conditions],
    metadataSha256: createHash("sha256").update(JSON.stringify(review)).digest("hex"),
    checked: results,
  };
}
