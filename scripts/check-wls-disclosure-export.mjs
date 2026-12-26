import { execFileSync } from "node:child_process";
import { resolve, posix } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { checkLocalDisclosureTree } from "./check-disclosure-export.mjs";
import { checkLocalExportImports } from "./check-export-imports.mjs";

export const wlsDisclosureSources = [
  "shared/research-positioning.ts", "shared/research-page-meta.ts",
  "shared/wls-protocol-disclosure.ts",
  "server/seo-meta.ts", "client/src/components/wls-protocol-disclosure.tsx",
  "client/src/pages/research-transparency.tsx", "client/src/pages/wavelength-lang.tsx",
  "server/wls-protocol-disclosure.test.ts", "server/wls-dependency-guide.test.ts",
  "scripts/generate-wls-dependency-guide.mjs",
  "scripts/test-browser-wls-disclosures.mjs", "scripts/check-wls-disclosure-export.mjs",
  "scripts/check-wls-disclosure-export.test.ts",
];
export const wlsDisclosureDocs = [
  "README.md", "docs/wavelengthscript-dependencies.md",
  "reports/wls-protocol-execution.md", "reports/wls-protocol-dependency-coverage.md",
];

// An editorial tripwire for these known capability overclaims, not a general
// natural-language fact checker. Inspect current shared copy, not numbered
// disclosures or the historical register. Agreement between consumers is not
// evidence that a capability exists.
export function validateWlsCapabilityBoundaries(disclosure) {
  const capabilities = [
    ["unrestricted Python", /\b(?:unrestricted Python|(?:full|complete|unlimited) Python (?:support|compatibility))\b/gi],
    ["self-hosting", /\b(?:self[- ]host(?:ing|ed)?|compil(?:es|er) (?:itself|written in WLS))\b/gi],
    ["native WLS authorship", /\b(?:authored|written|implemented) (?:wholly |entirely |fully )?in native WLS\b/gi],
    ["physical photonic execution", /\b(?:(?:physical|native) photonic execution|(?:runs?|executes?) (?:directly )?on photonic hardware)\b/gi],
  ];
  for (const [field, value] of Object.entries(disclosure)) {
    if (typeof value !== "string") throw new Error(`Non-text WLS disclosure: ${field}`);
    // Only explicitly labelled, delimited historical quotations are exempt.
    // Ordinary quotation marks must not launder a current capability claim.
    const current = value.replace(
      /\b(?:Historical (?:quotation|claim)(?: \(not a current capability claim\))?|Earlier (?:wording|claim|quotation)):\s*(?:“[^”]*”|"[^"]*")/g, "");
    for (const [label, pattern] of capabilities) {
      for (const match of current.matchAll(pattern)) {
        const before = current.slice(0, match.index).split(/[.!?;]|\b(?:but|however|yet)\b/i).at(-1);
        const after = current.slice(match.index + match[0].length);
        // Negation may govern a comma/or list, but never cross a new assertion.
        const negated = /\b(?:not|no|never|without|neither|nor|no evidence of|does not (?:establish|demonstrate|prove|support|provide))\s+(?:(?:unrestricted Python|a protocol authored wholly in native WLS|WLS self-hosting|human-language semantic translation|physical photonic execution)[,\s]*(?:or\s+)?)*(?:a protocol |WLS )?$/i.test(before) ||
          /^\s+(?:is|are|has|have)\s+not\s+(?:established|demonstrated|verified|supported|proven|been demonstrated)\b/i.test(after);
        if (!negated) throw new Error(`WLS capability overclaim in ${field}: ${label}`);
      }
    }
  }
}

// Parse literal data only. Never import/evaluate candidate application code.
function exportedInitializer(source, name) {
  const file = ts.createSourceFile("disclosure.ts", source, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length) throw new Error("Invalid WLS disclosure syntax");
  const declarations = file.statements.filter(ts.isVariableStatement)
    .filter(statement => statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword))
    .flatMap(statement => [...statement.declarationList.declarations])
    .filter(declaration => ts.isIdentifier(declaration.name) && declaration.name.text === name);
  if (declarations.length !== 1) throw new Error(`Expected one exported ${name}`);
  let value = declarations[0].initializer;
  if (value && ts.isAsExpression(value)) value = value.expression;
  return value;
}

function candidateDisclosure(sources) {
  const description = exportedInitializer(sources["shared/research-positioning.ts"], "WLS_PROTOCOL_DESCRIPTION");
  const data = exportedInitializer(sources["shared/wls-protocol-disclosure.ts"], "WLS_PROTOCOL_DISCLOSURE");
  if (!description || !ts.isStringLiteralLike(description) || !data || !ts.isObjectLiteralExpression(data)) {
    throw new Error("WLS disclosure must remain inspectable literal data");
  }
  const result = {};
  for (const property of data.properties) {
    if (!ts.isPropertyAssignment(property) ||
        !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) {
      throw new Error("WLS disclosure must use explicit text properties");
    }
    const key = property.name.text;
    const value = property.initializer;
    if (Object.hasOwn(result, key)) throw new Error(`Duplicate WLS disclosure field: ${key}`);
    if (ts.isStringLiteralLike(value)) result[key] = value.text;
    else if (key === "description" && ts.isIdentifier(value) && value.text === "WLS_PROTOCOL_DESCRIPTION") {
      result[key] = description.text;
    } else throw new Error(`Non-literal WLS disclosure field: ${key}`);
  }
  // Inspect the summary independently even if an edit disconnects the alias.
  validateWlsCapabilityBoundaries({ WLS_PROTOCOL_DESCRIPTION: description.text, ...result });
}

// Data inspection only: never run exported app code or read installed packages.
export function validateWlsDisclosureExport(read) {
  const sources = Object.fromEntries([...wlsDisclosureDocs, ...wlsDisclosureSources].map(path => [path, read(path)]));
  candidateDisclosure(sources);
  const webpage = read("public/wavelengthscript-dependencies.html");
  for (const phrase of ["WLS-PY/2", "12,726", "Historical pre-implementation audit",
    "one-off sanitized test command"]) {
    if (!webpage.includes(phrase)) throw new Error(`Generated public guide omitted: ${phrase}`);
  }
  for (const path of wlsDisclosureDocs.slice(0, 3)) {
    for (const phrase of ["WLS-PY/2", "Chromium", "Firefox", "WebKit", "12,726", "54", "Nix"]) {
      if (!sources[path].includes(phrase)) throw new Error(`${path}: missing WLS evidence: ${phrase}`);
    }
    // Check relative markdown targets in the actual candidate, not the workspace.
    for (const [, target] of sources[path].matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
      if (/^[a-z]+:\/\//i.test(target)) continue;
      read(posix.normalize(posix.join(posix.dirname(path), target)));
    }
  }
  if (!sources[wlsDisclosureDocs[3]].includes("Historical pre-implementation audit")) {
    throw new Error("Dependency audit must retain its historical boundary.");
  }
  for (const path of ["client/src/pages/research-transparency.tsx", "client/src/pages/wavelength-lang.tsx"]) {
    if (!sources[path].includes("<WlsProtocolDisclosure />")) throw new Error(`${path}: shared disclosure not rendered`);
  }
  const component = sources["client/src/components/wls-protocol-disclosure.tsx"];
  for (const key of ["workflow", "dependencies", "limits", "evidence", "release", "scans", "correction", "publication"]) {
    if (!component.includes(`{disclosure.${key}}`)) throw new Error(`Missing rendered evidence: ${key}`);
  }
  if (!sources["server/seo-meta.ts"].includes("Object.entries(WLS_PROTOCOL_DISCLOSURE)") ||
      !sources["shared/research-page-meta.ts"].includes("description: WLS_PROTOCOL_DESCRIPTION")) {
    throw new Error("Crawler metadata must reuse the shared disclosure.");
  }
  return { documents: wlsDisclosureDocs, sources: wlsDisclosureSources };
}

export async function checkWlsDisclosureTree(treeish, baseTreeish, cwd = process.cwd()) {
  const git = args => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  const historical = checkLocalDisclosureTree(treeish, cwd);
  const read = path => {
    if (!/^100644 blob [a-f0-9]{40}\t/.test(git(["ls-tree", historical.tree, "--", path]))) {
      throw new Error(`Missing regular candidate file: ${path}`);
    }
    return git(["show", `${historical.tree}:${path}`]);
  };
  const disclosures = validateWlsDisclosureExport(read);
  const imports = await checkLocalExportImports(historical.tree, baseTreeish, wlsDisclosureSources, cwd, { resolveFiles: true });
  return { scope: "Local candidate only; no remote readback, push or publication", historical, disclosures, imports };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 6 || process.argv[2] !== "--tree" || process.argv[4] !== "--base-tree") {
      throw new Error("Usage: --tree <actual-candidate-tree> --base-tree <explicit-baseline>");
    }
    console.log(JSON.stringify(await checkWlsDisclosureTree(process.argv[3], process.argv[5]), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
