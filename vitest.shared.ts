/**
 * Shared Vitest client-project definition.
 *
 * Both vitest.config.ts (projects[client]) and vitest.client.config.ts
 * import this object so the two commands — `npm run test:all` and
 * `npm run test:client` — always run against the same environment,
 * include patterns, and setup files.  Edit here; both configs stay in sync.
 */
import react from "@vitejs/plugin-react";
import fs from "fs";
import { createRequire } from "module";
import path from "path";

export const alias = {
  "@shared": path.resolve(__dirname, "shared"),
  "@": path.resolve(__dirname, "client", "src"),
};

// Pin React and React DOM for client tests to the copy the NexusOS artifact
// itself depends on. The publishing install runs npm at the workspace root,
// which can leave physical root copies of react/react-dom while the artifact
// and its pnpm-linked libraries (wouter, Testing Library, React Query) keep the
// pnpm copy. Files under shared/ would otherwise resolve the root copy and fail
// at their first hook. Vite's dedupe resolves from the root, so it would pick
// the wrong copy; test dependencies are also externalised to Node.
const requireFromArtifact = createRequire(path.join(__dirname, "artifacts", "nexusos", "package.json"));
const reactDomDir = fs.realpathSync(path.dirname(requireFromArtifact.resolve("react-dom/package.json")));
const reactDir = fs.realpathSync(
  path.dirname(createRequire(path.join(reactDomDir, "package.json")).resolve("react/package.json")),
);

export const clientResolve = {
  alias: [
    { find: /^react-dom(\/.*)?$/, replacement: `${reactDomDir}$1` },
    { find: /^react(\/.*)?$/, replacement: `${reactDir}$1` },
    ...Object.entries(alias).map(([find, replacement]) => ({ find, replacement })),
  ],
};

export const clientProjectConfig = {
  plugins: [react()],
  // Client assertions do not generate Tailwind utilities. Parse imported shared
  // CSS without loading the legacy root PostCSS/Tailwind-v3 configuration;
  // actual artifact CSS/CSP behavior is exercised by native browser checks.
  css: { postcss: { plugins: [] } },
  resolve: clientResolve,
  test: {
    name: "client",
    globals: true,
    environment: "happy-dom" as const,
    include: [
      "client/**/*.test.tsx",
      "client/**/*.test.ts",
    ],
    setupFiles: ["client/src/__tests__/setup.ts"],
  },
};
