import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { rm, readFile } from "fs/promises";
import { execFileSync, execSync } from "child_process";
import { checkPreloads } from "../scripts/check-preloads.js";
import { checkProductionStartupArtifact } from "../scripts/check-startup-corrections.js";
import { checkWaveVaultArtifact } from "../scripts/check-wave-vault-artifact.js";
import { checkAuditStamp } from "./audit-stamp.js";
import { buildProfile, buildTestArgs, buildTestEnvironment } from "./build-test-plan.js";

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
const allowlist = [
  "@google/generative-ai",
  "axios",
  "connect-pg-simple",
  "cors",
  "date-fns",
  "drizzle-orm",
  "drizzle-zod",
  "express",
  "express-rate-limit",
  "express-session",
  "jsonwebtoken",
  "memorystore",
  "multer",
  "nanoid",
  "nodemailer",
  "openai",
  "passport",
  "passport-local",
  "pg",
  "stripe",
  "uuid",
  "ws",
  "xlsx",
  "zod",
  "zod-validation-error",
];

async function buildAll() {
  const profile = buildProfile(process.argv.slice(2));
  // Replit stops a publish build at 10 minutes, so the tests run in the audit,
  // and publishing only proceeds for exactly the code that audit passed.
  if (profile === "publish") checkAuditStamp();
  // Publishing can reuse cached packages without running install hooks again.
  // Apply and verify the reviewed SDK patches before testing or packaging.
  execSync("npm run postinstall", { stdio: "inherit" });
  execSync("npm run check:wls-library", { stdio: "inherit" });
  if (profile === "full") {
    console.log("running database-free server, client and process-control tests...");
    // Bound worker contention rather than weakening process deadlines.
    // Use the installed runner and the same Node executable as this build.
    execFileSync(process.execPath, buildTestArgs(profile), {
      stdio: "inherit",
      env: buildTestEnvironment(),
    });
    console.log("release tests exited successfully");
  }

  await rm("dist", { recursive: true, force: true });

  console.log("building client...");
  await viteBuild({ build: { manifest: true } }); // bundle-size check fires inside Vite's closeBundle plugin hook

  console.log("checking Wave Vault production navigation...");
  await checkWaveVaultArtifact();

  console.log("checking critical modulepreloads...");
  await checkPreloads();

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));

  await esbuild({
    entryPoints: ["artifacts/api-server/server/index.ts"],
    tsconfig: "tsconfig.json",
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });
  checkProductionStartupArtifact();
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
