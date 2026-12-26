/**
 * Guards the founder-frozen wire-format vector checks in `npm run test:all`.
 *
 * `check:pq-envelope-vectors` (v1), `check:pq-envelope-v2-vectors` (v2) and
 * `check:p2p-content-channel-vectors` regenerate committed known-answer
 * vectors and fail on drift. If a later edit drops one from the `test:all`
 * chain, points it at `--write`, or removes the script's `--check` branch,
 * drift detection stops silently. This test fails instead.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../", import.meta.url);

const REQUIRED_VECTOR_CHECKS = [
  { name: "check:p2p-content-channel-vectors", file: "scripts/p2p-content-channels-vectors.ts" },
  { name: "check:pq-envelope-vectors", file: "scripts/wls-pq-envelope-vectors.ts" },
  { name: "check:pq-envelope-v2-vectors", file: "scripts/wls-pq-envelope-v2-vectors.ts" },
] as const;

type Scripts = Record<string, string | undefined>;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Returns one message per missing or weakened vector check; empty when all are wired. */
export function findVectorCheckProblems(
  scripts: Scripts,
  readSource: (file: string) => string | null,
): string[] {
  const problems: string[] = [];
  const testAll = scripts["test:all"];
  if (typeof testAll !== "string") return ["package.json has no test:all script."];
  // Each step must be an unconditional `npm run <name>`; `|| true`, `;` or
  // extra arguments would let a failing check pass the chain.
  const steps = testAll.split("&&").map((step) => step.trim());

  for (const { name, file } of REQUIRED_VECTOR_CHECKS) {
    if (!steps.includes(`npm run ${name}`)) {
      problems.push(`test:all does not run "npm run ${name}" as its own && step.`);
    }
    const command = scripts[name];
    const runner = "(?:tsx|node_modules/\\.bin/node node_modules/tsx/dist/cli\\.mjs)";
    const expected = new RegExp(`^${runner} ${escapeRegExp(file)} --check$`);
    if (typeof command !== "string" || !expected.test(command.trim())) {
      problems.push(`${name} must run "${file} --check" (found ${JSON.stringify(command ?? null)}).`);
    }
    const source = readSource(file);
    if (source === null) {
      problems.push(`${file} is missing.`);
      continue;
    }
    if (!source.includes('mode !== "--write" && mode !== "--check"')) {
      problems.push(`${file} no longer accepts the --check mode.`);
    }
    // The non-write branch must compare against the committed file and exit non-zero.
    if (!/readFileSync\([^)]*\)\s*!==\s*text\)\s*\{[^}]*process\.exit\(1\)/s.test(source)) {
      problems.push(`${file} --check no longer fails when committed vectors differ.`);
    }
  }
  return problems;
}

function readRepoFile(file: string): string | null {
  try {
    return readFileSync(new URL(file, ROOT), "utf8");
  } catch {
    return null;
  }
}

const realScripts: Scripts = JSON.parse(readRepoFile("package.json") ?? "{}").scripts ?? {};

describe("test:all keeps the envelope and content-channel vector checks", () => {
  it("runs all three vector checks with their --check branch intact", () => {
    expect(findVectorCheckProblems(realScripts, readRepoFile)).toEqual([]);
  });

  for (const { name, file } of REQUIRED_VECTOR_CHECKS) {
    it(`fails when ${name} is dropped from test:all`, () => {
      const scripts = {
        ...realScripts,
        "test:all": realScripts["test:all"]!.split(" && ").filter((s) => s !== `npm run ${name}`).join(" && "),
      };
      expect(findVectorCheckProblems(scripts, readRepoFile)).toEqual([
        `test:all does not run "npm run ${name}" as its own && step.`,
      ]);
    });

    it(`fails when ${name} is made non-fatal in test:all`, () => {
      const scripts = {
        ...realScripts,
        "test:all": realScripts["test:all"]!.replace(`npm run ${name}`, `npm run ${name} || true`),
      };
      expect(findVectorCheckProblems(scripts, readRepoFile)).toHaveLength(1);
    });

    it(`fails when ${name} is deleted or switched to --write`, () => {
      const { [name]: _removed, ...withoutScript } = realScripts;
      expect(findVectorCheckProblems(withoutScript, readRepoFile)).toHaveLength(1);
      const writing = { ...realScripts, [name]: realScripts[name]!.replace("--check", "--write") };
      expect(findVectorCheckProblems(writing, readRepoFile)).toHaveLength(1);
    });

    it(`fails when ${file} loses its --check branch`, () => {
      const original = readRepoFile(file)!;
      const noMode = (f: string) => (f === file ? original.replace('mode !== "--check"', 'mode !== "--verify"') : readRepoFile(f));
      expect(findVectorCheckProblems(realScripts, noMode)).toEqual([`${file} no longer accepts the --check mode.`]);
      const noExit = (f: string) => (f === file ? original.replace(/process\.exit\(1\)/g, "void 0") : readRepoFile(f));
      expect(findVectorCheckProblems(realScripts, noExit)).toEqual([
        `${file} --check no longer fails when committed vectors differ.`,
      ]);
      expect(findVectorCheckProblems(realScripts, (f) => (f === file ? null : readRepoFile(f)))).toEqual([
        `${file} is missing.`,
      ]);
    });
  }

  it("does not accept a similarly named check as a substitute", () => {
    const scripts = {
      ...realScripts,
      "test:all": realScripts["test:all"]!.replace(
        "npm run check:pq-envelope-vectors &&",
        "npm run check:pq-envelope-vectors-legacy &&",
      ),
    };
    expect(findVectorCheckProblems(scripts, readRepoFile)).toHaveLength(1);
  });
});
