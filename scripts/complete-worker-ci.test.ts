import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { parse, stringify } from "yaml";

const workflowPath = ".github/workflows/p2p-wave-vault.yml";
const workerCommand = "npm run test:browser-complete-collections";
const installCommand = "node node_modules/playwright-core/cli.js install --with-deps chromium firefox webkit";

// The checked-in workflow and every disposable mutation use the same guard.
// Only the fixture root changes; no workflow commands are ever executed.
function assertCompleteWorkerCi(root: string) {
  const workflow = parse(readFileSync(join(root, workflowPath), "utf8"));
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const job = workflow.jobs.safeguards;
  expect(workflow.on).toHaveProperty("pull_request");
  expect(job["runs-on"]).toBe("ubuntu-24.04");
  expect(job["timeout-minutes"]).toBe(20);
  const steps = job.steps;
  const install = steps.findIndex((step: any) =>
    step.run === installCommand);
  const dependencies = steps.findIndex((step: any) =>
    step.run === "corepack enable && pnpm install --frozen-lockfile");
  const workers = steps.filter((step: any) =>
    step.run === workerCommand);
  expect(dependencies).toBeGreaterThanOrEqual(0);
  expect(install).toBeGreaterThan(dependencies);
  expect(workers, "exactly one full-matrix worker step is required").toHaveLength(1);
  expect(steps.indexOf(workers[0]), "workers must follow locked engine installation").toBeGreaterThan(install);
  expect(workers[0].if, "workers must run unless cancelled").toBe("${{ !cancelled() }}");
  // No engine argument means Chromium, Firefox AND WebKit. Partial modes,
  // failure suppression and host-validation overrides must not weaken this.
  expect(manifest.scripts["test:browser-complete-collections"], "manifest must require the full worker matrix").toBe(
    "node_modules/.bin/node scripts/test-browser-collection-renaming.mjs --complete-apis-only",
  );
  for (const scope of [workflow, job, steps[install], workers[0]]) {
    expect(scope["continue-on-error"], "worker failures must remain fatal").toBeUndefined();
    expect(scope.env ?? {}, "host validation cannot be overridden").not.toHaveProperty("PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS");
    expect(scope.env ?? {}, "browser download cannot be overridden").not.toHaveProperty("PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD");
  }
  expect(workers[0].env.WNSP_COMPLETE_WORKER_REPORT).toBe("generated-artifacts/ci/dependency-workers.json");
  const summary = steps.findIndex((step: any) =>
    step.run === 'WNSP_CHECKED_HEAD="$(git rev-parse HEAD)" node scripts/summarize-safeguards.mjs');
  expect(summary).toBeGreaterThan(steps.indexOf(workers[0]));
  expect(steps[summary].if).toBe("${{ always() }}");
  expect(steps[summary]["continue-on-error"]).toBeUndefined();
  const artifact = steps.findIndex((step: any) =>
    step.with?.name === "isolated-safeguard-results");
  expect(artifact).toBeGreaterThan(summary);
  expect(steps[artifact].if).toBe("${{ always() }}");
  expect(steps[artifact].with.path).toBe("generated-artifacts/ci/*.json");
}

it("requires the full dependency-worker matrix after the locked engines and host libraries", () => {
  assertCompleteWorkerCi(".");
});

type Fixture = {
  workflow: ReturnType<typeof parse>;
  manifest: { scripts: Record<string, string> };
};
type Mutation = {
  name: string;
  mutate: (fixture: Fixture) => void;
  rejection: string;
};

const workerStep = ({ workflow }: Fixture) =>
  workflow.jobs.safeguards.steps.find((step: any) => step.run === workerCommand);

const mutations: Mutation[] = [
  {
    name: "removed complete-worker step",
    mutate: ({ workflow }) => {
      const steps = workflow.jobs.safeguards.steps;
      steps.splice(steps.findIndex((step: any) => step.run === workerCommand), 1);
    },
    rejection: "exactly one full-matrix worker step is required",
  },
  {
    name: "single-engine workflow command",
    mutate: fixture => { workerStep(fixture).run += " -- chromium"; },
    rejection: "exactly one full-matrix worker step is required",
  },
  {
    name: "single-engine manifest command",
    mutate: ({ manifest }) => {
      manifest.scripts["test:browser-complete-collections"] += " chromium";
    },
    rejection: "manifest must require the full worker matrix",
  },
  {
    name: "optional worker condition",
    mutate: fixture => { workerStep(fixture).if = "${{ false }}"; },
    rejection: "workers must run unless cancelled",
  },
  {
    name: "worker step before locked engine installation",
    mutate: ({ workflow }) => {
      const steps = workflow.jobs.safeguards.steps;
      const [worker] = steps.splice(steps.findIndex((step: any) => step.run === workerCommand), 1);
      steps.splice(steps.findIndex((step: any) => step.run === installCommand), 0, worker);
    },
    rejection: "workers must follow locked engine installation",
  },
];

// Exercise each inheritance scope checked by the real guard, not only step env.
for (const scope of ["workflow", "job", "install", "worker"] as const) {
  const selectScope = (fixture: Fixture) => {
    const job = fixture.workflow.jobs.safeguards;
    if (scope === "workflow") return fixture.workflow;
    if (scope === "job") return job;
    if (scope === "worker") return workerStep(fixture);
    return job.steps.find((step: any) => step.run === installCommand);
  };
  mutations.push({
    name: `optional failures at ${scope} scope`,
    mutate: fixture => { selectScope(fixture)["continue-on-error"] = true; },
    rejection: "worker failures must remain fatal",
  });
  for (const [variable, rejection] of [
    ["PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS", "host validation cannot be overridden"],
    ["PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD", "browser download cannot be overridden"],
  ]) {
    mutations.push({
      name: `${variable} at ${scope} scope`,
      mutate: fixture => {
        const target = selectScope(fixture);
        target.env = { ...target.env, [variable]: "1" };
      },
      rejection,
    });
  }
}

it.each(mutations)("rejects weakened workflow wiring: $name", ({ mutate, rejection }) => {
  const root = mkdtempSync(join(tmpdir(), "complete-worker-ci-"));
  try {
    const fixture: Fixture = {
      workflow: parse(readFileSync(workflowPath, "utf8")),
      manifest: JSON.parse(readFileSync("package.json", "utf8")),
    };
    mkdirSync(join(root, ".github/workflows"), { recursive: true });
    const save = () => {
      writeFileSync(join(root, workflowPath), stringify(fixture.workflow));
      writeFileSync(join(root, "package.json"), JSON.stringify(fixture.manifest));
    };
    save();
    // A passing control rules out invalid YAML/paths or missing fixture inputs.
    assertCompleteWorkerCi(root);
    mutate(fixture);
    save();
    // Require the intended assertion, not an unrelated read/parse/type error.
    expect(() => assertCompleteWorkerCi(root)).toThrow(rejection);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
