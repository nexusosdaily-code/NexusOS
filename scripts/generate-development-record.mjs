import { readFileSync, writeFileSync, existsSync } from "node:fs";
const record = JSON.parse(readFileSync("shared/development-record.json", "utf8"));
const verifier = JSON.parse(readFileSync("shared/nexusos-verifier-disclosure.json", "utf8"));
const transaction = JSON.parse(readFileSync("shared/transaction-coverage.json", "utf8"));
const workspaceOnlySources = new Set(record.workspaceOnlySources);
const seenSources = new Set();
for (const entry of record.records) for (const source of entry.sources) {
  if (!/^(?:README\.md|CHANGELOG\.md|PRIOR_ART\.md|(?:docs|reports|server|shared|client\/public)\/[a-zA-Z0-9_./-]+)$/.test(source) ||
    source.split("/").some(part => part.startsWith(".")) || !existsSync(source)) throw new Error(`Invalid public source: ${source}`);
  seenSources.add(source);
}
for (const source of workspaceOnlySources)
  if (!seenSources.has(source)) throw new Error(`Unused workspace reference: ${source}`);
const lines = [`# ${record.title}`, "", `Evidence review: ${record.reviewDate}.`, "",
  record.position, "", record.release, "", record.publication, "", "## Current financial boundary", "",
  record.financialBoundary, "", "## Development index", "",
  "This consolidated index covers the major development areas and links their detailed histories; it is not a claim that every old statement remains valid today.", ""];
for (const entry of record.records) {
  lines.push(`### ${entry.title}`, "", `**Period:** ${entry.period}. **Status:** ${entry.status}.`, "",
    `**Improvement:** ${entry.improvements}`, "", `**Limits:** ${entry.limits}`, "",
    "**Evidence:** " + entry.sources.map(p => workspaceOnlySources.has(p)
      ? `\`${p}\` (workspace reference)` : `[${p}](../${p})`).join(" · "), "");
}
lines.push("## Release audit", "", "See the [release coverage review](release-coverage-20261119.md) for the public scope, evidence and limits. Historical counts in linked reports are not fresh clearance for this combined build.", "",
  "For the later pilot, see [NexusOS enhancements and the WLS Verifier](nexusos-wls-verifier-disclosure.md).", "");
lines.push("## Unified transaction foundation", "", transaction.summary, "",
  "See [source-pinned coverage](transaction-coverage-register.md) and [the versioned integration contract](transaction-integration-contract.md). No whole-project WLS execution or independent financial authentication is claimed.", "");
const output = lines.join("\n");
const disclosure = [`# ${verifier.title}`, "", `Disclosure revision: ${verifier.revision}.`, "", `Evidence reviewed: ${verifier.date}.`, "", verifier.summary, ""];
const roadmap = ["# WLS source and incremental trust roadmap", "", `Disclosure revision: ${verifier.revision}.`, "",
  "Generated from the same disclosure source as the website. See [demonstrated achievements and evidence boundaries](nexusos-wls-verifier-disclosure.md).", ""];
for (const section of verifier.sections) {
  disclosure.push(`## ${section.title}`, "");
  if (section.steps) disclosure.push(...section.steps.map((step, index) => `${index + 1}. ${step}`), "");
  for (const paragraph of section.paragraphs) disclosure.push(paragraph, "");
  if (section.id.startsWith("roadmap-")) {
    roadmap.push(`## ${section.title}`, "");
    for (const paragraph of section.paragraphs) roadmap.push(paragraph, "");
  }
  if (section.id === "roadmap-inventory") {
    const link = "See the [initial capability and trust inventory](wls-capability-trust-inventory.md), including source fingerprints, registration coverage and explicit review gaps.";
    disclosure.push(link, "");
    roadmap.push(link, "");
    const unified = ["### Unified financial transaction foundation", "", transaction.summary, "",
      "The [transaction register](transaction-coverage-register.md) and [integration contract](transaction-integration-contract.md) join mandatory prospective financial disclosure, bounded WLS migration and side-effect-free mirror comparisons. Candidate-level unknowns remain unreviewed. Optional downloads do not replace execution-time verification. Shared checker code is not independent verification; release gates retain all separate approvals.", "",
      "The [practical reconciliation workflow](transaction-reconciliation.md) connects Explorer, Verifier and the inert Mirror boundary with strict public evidence comparison, precise diagnosis and append-only evidence resolutions. Every family has an explicit mandatory migration/release gate. Host receipt checking is supported; universal financial WLS execution, independent history and external settlement are not claimed.", ""];
    disclosure.push(...unified);
    roadmap.push(...unified);
  }
  if (section.id === "roadmap-semantics") {
    const link = "See the [Stage 1 reference semantics](wls-stage1-semantics.md) and [pinned conformance assertions and source fingerprints](../shared/wls-stage1-conformance.json). This is a scoped baseline, not a completed independent implementation.";
    disclosure.push(link, "");
    roadmap.push(link, "");
  }
}
for (const [file, content] of [
  ["docs/development-record.md", output],
  ["docs/nexusos-wls-verifier-disclosure.md", disclosure.join("\n")],
  ["docs/wls-source-trust-roadmap.md", roadmap.join("\n")],
  ["client/public/wls-strict-core-import.md", readFileSync("docs/wls-strict-core-import.md", "utf8")],
  ["client/public/wls-stage01-acceptance.md", readFileSync("docs/wls-stage01-acceptance.md", "utf8")],
  ["client/public/wls-semantic-review-process.md", readFileSync("docs/wls-semantic-review-process.md", "utf8")],
  ["client/public/wls-stage1-verification.md", readFileSync("docs/wls-stage1-verification.md", "utf8")],
  ["client/public/wls-device-resource-baseline.md", readFileSync("docs/wls-device-resource-baseline.md", "utf8")],
  ["client/public/wls-device-resource-baseline.json", readFileSync("shared/wls-device-resource-baseline.json", "utf8")],
]) {
  if (process.argv.includes("--check")) {
    if (!existsSync(file) || readFileSync(file, "utf8") !== content) throw new Error(`${file} is out of sync`);
  } else { writeFileSync(file, content); console.log(`Generated ${file}`); }
}
if (process.argv.includes("--check")) console.log("Development disclosures and source references agree.");
