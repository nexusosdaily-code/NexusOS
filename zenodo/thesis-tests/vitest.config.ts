import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export default defineConfig({
  resolve: { alias: { "@shared": here("./shared"), "@": here("./artifacts/nexusos/src") } },
  esbuild: { jsx: "automatic" },
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    testTimeout: 60_000,
    projects: [
      { extends: true, test: { name: "node", environment: "node", include: ["artifacts/**/*.test.ts", "scripts/**/*.test.ts"] } },
      { extends: true, test: { name: "screen", environment: "jsdom", include: ["artifacts/**/*.test.tsx"] } },
    ],
  },
});
