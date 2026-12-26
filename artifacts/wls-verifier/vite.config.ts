import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { authenticateTrust, type TrustAnchor } from "../../shared/wls-verifier-trust";

export default defineConfig(async ({ mode }) => {
  const root = import.meta.dirname;
  const release = mode === "verifier-release";
  const port = release ? undefined : Number(process.env.PORT);
  const base = release ? "/" : process.env.BASE_PATH;
  if (!base?.startsWith("/") || !base.endsWith("/") || (!release && (!Number.isInteger(port) || port! < 1)))
    throw new Error("A managed BASE_PATH and PORT are required for Preview.");

  const defaultOutDir = path.join(root, release ? "dist/release" : "dist/preview");
  const previewTestTools = !release && mode !== "trust-rehearsal" && process.env.WLS_VERIFIER_PREVIEW_BUILD === "1" &&
    process.env.REPLIT_DEPLOYMENT !== "1" && process.env.WNSP_PUBLISH_BUILD !== "1";
  const pinPath = path.resolve(root, "../../generated-artifacts/wls-portable-pilot/public.json");
  const pin = !release && process.env.WLS_VERIFIER_PREVIEW_BUILD === "1" && existsSync(pinPath)
    ? JSON.parse(readFileSync(pinPath, "utf8")) : undefined;

  let rehearsal: {anchor: TrustAnchor; baseline: string} | null = null;
  if (mode === "trust-rehearsal") {
    if (process.env.REPLIT_DEPLOYMENT === "1" || process.env.WNSP_PUBLISH_BUILD === "1" ||
        process.env.WLS_VERIFIER_PREVIEW_BUILD === "1" || !process.env.WLS_TRUST_REHEARSAL_FILE)
      throw new Error("Trust rehearsal requires an isolated build and a public fixture.");
    const input = JSON.parse(readFileSync(process.env.WLS_TRUST_REHEARSAL_FILE, "utf8"));
    if (input.anchor?.channel !== "rehearsal" || typeof input.baseline !== "string")
      throw new Error("Only a synthetic rehearsal trust checkpoint can be built.");
    const anchor = {channel: "rehearsal", roots: input.anchor.roots};
    const bundled = JSON.parse(readFileSync(path.join(root, "src/samples/pins.json"), "utf8"));
    await authenticateTrust(input.baseline, anchor, new Set(Object.keys(bundled)));
    rehearsal = {anchor, baseline: input.baseline};
  }
  let outDir = defaultOutDir;
  return {
    base, root,
    plugins: [react(), tailwind(), {
      name: "precache-verifier-shell",
      apply: "build",
      configResolved(config) {outDir = path.resolve(config.root, config.build.outDir);},
      closeBundle() {
        const files = ["index.html", "favicon.svg", ...readdirSync(path.join(outDir, "assets")).sort().map(name => `assets/${name}`)];
        const hash = createHash("sha256");
        for (const file of files) hash.update(file).update(readFileSync(path.join(outDir, file)));
        const worker = readFileSync(path.join(root, "src/offline-sw.js"), "utf8");
        hash.update(worker);
        const cachePrefix = "wls-verifier:" + base + ":";
        writeFileSync(path.join(outDir, "offline-sw.js"),
          `const FILES = ${JSON.stringify(files.map(file => file === "index.html" ? base : base + file))};\n` +
          `const CACHE_PREFIX = ${JSON.stringify(cachePrefix)};\nconst CACHE = CACHE_PREFIX + ${JSON.stringify(hash.digest("hex"))};\n` +
          worker);
      },
    }],
    define: {
      __WLS_PREVIEW_PIN__: JSON.stringify(pin ? {[pin.keyId]: pin.pin} : {}),
      __WLS_RELEASE_CANDIDATE__: JSON.stringify(release),
      __WLS_PREVIEW_TEST_TOOLS__: JSON.stringify(previewTestTools),
      __WLS_TRUST_REHEARSAL__: JSON.stringify(rehearsal),
    },
    css: {postcss: {plugins: []}},
    // Shared React panels live outside this artifact's package boundary.
    // They must use the same React instance as the artifact renderer.
    resolve: {dedupe:["react","react-dom"],alias: {"@": path.join(root, "src")}},
    build: {outDir: defaultOutDir, emptyOutDir: true, target: "es2022", sourcemap: false},
    preview: {port, strictPort: true, host: "0.0.0.0", allowedHosts: true,
      headers: {"Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff"}},
  };
});
