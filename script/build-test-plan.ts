// These suites exercise developer tooling in disposable processes, not the
// published app. Run them in the full build and in the workspace preflight.
export const preflightToolingTests = [
  "scripts/wls-package-isolation.test.ts",
  "scripts/wls-streaming-report-lifecycle.test.ts",
  "scripts/generate-wls-library.test.ts",
] as const;

export type BuildProfile = "full" | "publish";

export function buildProfile(args: readonly string[]): BuildProfile {
  if (args.length === 0) return "full";
  if (args.length === 1 && args[0] === "--publish") return "publish";
  throw new Error("Expected no arguments for the full build, or --publish for the hosted build.");
}

export function buildTestArgs(profile: BuildProfile): string[] {
  return [
    "node_modules/vitest/vitest.mjs", "run",
    "--project", "server", "--project", "client", "--project", "process-controls",
    "--project", "source-audits", "--maxWorkers=4",
    ...(profile === "publish" ? ["--config", "vitest.publish.config.ts"] : []),
  ];
}

export function buildTestEnvironment(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NODE_ENV: "test",
    WNSP_PUBLISH_BUILD: "1",
    // No production database connection, even for a test that forgets a mock.
    DATABASE_URL: "postgresql://build_test:build_test@127.0.0.1:1/build_tests",
  };
}
