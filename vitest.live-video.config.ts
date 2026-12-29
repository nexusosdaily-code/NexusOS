import { defineConfig } from "vitest/config";
import { alias } from "./vitest.shared";

export default defineConfig({
  resolve: { alias },
  test: {
    environment: "node",
    include: ["server/p2p-live-video.browser.test.ts"],
    fileParallelism: false,
    hookTimeout: 30_000,
  },
});
