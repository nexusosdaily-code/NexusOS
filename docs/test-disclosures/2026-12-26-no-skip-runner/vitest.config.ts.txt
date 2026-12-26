import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { alias, clientProjectConfig } from "./vitest.shared";
import { databaseTestFiles } from "./vitest.database";
import { preflightToolingTests } from "./script/build-test-plan";

// These suites measure real child-process deadlines. Run them after the
// general CLI suites, not alongside competing compilation/parsing workloads.
export const processControlTestFiles = [
  "scripts/private-revocation-browser-version-process.test.ts",
  "scripts/fast-xml-parser.security.test.ts",
];

// Repository-wide source scans run serially and must not compete with other projects.
export const sourceAuditTestFiles = [
  "scripts/publish-test-isolation.test.ts",
  "server/browser-session-policy.test.ts",
  "server/monetary-policy.test.ts",
];

export const makeVitestConfig = ({ hostedPublish = false } = {}) => defineConfig({
  plugins: [react()],
  resolve: { alias },
  test: {
    globals: true,
    // Keep parallel workers bounded while staying well within the hosted publish
    // build timeout; deadline-sensitive suites remain isolated at maxWorkers: 1.
    maxWorkers: 4,
    // @vitest-environment directives in individual files always take precedence
    // over the project-level environment below, so legacy tests that carry
    // `// @vitest-environment jsdom` continue to work unchanged.
    projects: [
      // ── server & scripts ─────────────────────────────────────────────────
      {
        plugins: [react()],
        resolve: { alias },
        test: {
          name: "server",
          globals: true,
          environment: "node",
          testTimeout: hostedPublish ? 20_000 : 15_000,
          include: [
            "server/**/*.test.ts",
            "scripts/**/*.test.ts",
          ],
          exclude: [
            ...databaseTestFiles,
            ...processControlTestFiles,
            ...sourceAuditTestFiles,
            ...(hostedPublish ? preflightToolingTests : []),
            // The no-skip audit runs these afterwards, one file at a time.
            ...(process.env.WNSP_BROWSER_FILES_SEPARATE === "1" ? ["server/**/*.browser.test.ts"] : []),
          ],
          setupFiles: ["client/src/__tests__/setup.ts"],
        },
      },
      {
        resolve: { alias },
        test: {
          name: "process-controls",
          globals: true,
          environment: "node",
          include: processControlTestFiles,
          maxWorkers: 1,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
          setupFiles: ["client/src/__tests__/setup.ts"],
        },
      },
      {
        resolve: { alias },
        test: {
          name: "source-audits",
          globals: true,
          environment: "node",
          include: sourceAuditTestFiles,
          maxWorkers: 1,
          fileParallelism: false,
          sequence: { groupOrder: 2 },
          setupFiles: ["client/src/__tests__/setup.ts"],
        },
      },
      {
        resolve: { alias },
        test: {
          name: "database",
          globals: true,
          environment: "node",
          include: databaseTestFiles,
          // These suites share the service's database-wide advisory lock.
          // Run files serially, while retaining concurrent requests inside tests.
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
          setupFiles: ["scripts/database-test-setup.ts"],
        },
      },
      // ── client (browser-like) ────────────────────────────────────────────
      // Any new *.test.ts / *.test.tsx file added under client/ automatically
      // runs in happy-dom; no inline `@vitest-environment` directive needed.
      // Definition lives in vitest.shared.ts — shared with vitest.client.config.ts.
      {
        ...clientProjectConfig,
        test: {
          ...clientProjectConfig.test,
          testTimeout: hostedPublish ? 20_000 : 15_000,
        },
      },
    ],
  },
});

export default makeVitestConfig();
