import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const releaseProfile = "wls-verifier-release/2";
export const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const fixed = ["favicon.svg", "index.html", "offline-sw.js", "robots.txt"];
const asset = /^assets\/[A-Za-z0-9_-]+\.(js|css)$/;
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const caddyInput = "scripts/wls-verifier-release/Caddyfile";

export function inventory(root) {
  const files = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile() && fixed.includes(entry.name)) files.push(entry.name);
    else if (entry.isDirectory() && entry.name === "assets") {
      for (const variant of readdirSync(join(root, "assets"), { withFileTypes: true })) {
        const file = `assets/${variant.name}`;
        assert(variant.isFile() && asset.test(file), `Unexpected asset: ${file}`);
        files.push(file);
      }
    } else throw new Error(`Unexpected release entry: ${entry.name}`);
  }
  for (const file of fixed) assert(files.includes(file), `Missing ${file}`);
  for (const ext of [".js", ".css"]) assert(files.some(file => asset.test(file) && file.endsWith(ext)), `Missing ${ext} asset`);
  return Object.fromEntries(files.sort().map(file => [file, digest(readFileSync(join(root, file)))]));
}

export function checkPackage(directory) {
  assert.deepEqual(readdirSync(directory).sort(), ["Caddyfile", "release.json", "site"]);
  const manifest = JSON.parse(readFileSync(join(directory, "release.json"), "utf8"));
  assert.equal(manifest.profile, releaseProfile);
  assert.equal(digest(readFileSync(join(directory, "Caddyfile"))), manifest.source[caddyInput]);
  assert.deepEqual(inventory(join(directory, "site")), manifest.files);
  const javascript = Object.keys(manifest.files).filter(file => asset.test(file) && file.endsWith(".js"))
    .map(file => readFileSync(join(directory, "site", file), "utf8")).join("\n");
  const pins = Object.entries(manifest.issuerPins);
  assert(pins.length > 0, "Missing issuer pins");
  for (const [id, pin] of pins) {
    assert.equal(pin.kind, "synthetic");
    assert.equal(id, digest(pin.spki), "Key ID does not match the pinned SPKI");
    assert(javascript.includes(id) && javascript.includes(pin.spki), `Missing bundled trust pin: ${id}`);
  }
  assert(manifest.liveIssuerPins && typeof manifest.liveIssuerPins === "object" && !Array.isArray(manifest.liveIssuerPins),
    "Missing live issuer pin list");
  const live = Object.entries(manifest.liveIssuerPins);
  for (const [id, pin] of live) {
    assert.match(pin.spki, /^3059301306072a8648ce3d020106082a8648ce3d03010703420004[0-9a-f]{128}$/, `Live pin is not P-256: ${id}`);
    assert.equal(id, digest(pin.spki), "Live key ID does not match the pinned SPKI");
    assert(!pins.some(([synthetic]) => synthetic === id), "A live key may not reuse a synthetic pin");
    assert(javascript.includes(id) && javascript.includes(pin.spki), `Missing bundled live pin: ${id}`);
  }
  assert(javascript.includes(live.length
    ? "Release candidate: trusts synthetic test proofs and the NexusOS live contract and financial proof issuer."
    : "Release candidate: trusts synthetic test proofs only."));
  const worker = readFileSync(join(directory, "site/offline-sw.js"), "utf8");
  const workerPaths = JSON.parse(worker.match(/^const FILES = (.+);$/m)?.[1] ?? "null");
  assert.deepEqual(workerPaths, ["/", "/favicon.svg", ...Object.keys(manifest.files).filter(file => asset.test(file)).map(file => `/${file}`)]);
  return manifest;
}

function httpsOrigin(input) {
  const parsed = new URL(input);
  assert(parsed.protocol === "https:" && [parsed.origin, parsed.origin + "/"].includes(input), "Expected a bare HTTPS origin.");
  return parsed;
}

async function checkHost(manifest, verifier, website) {
  const origin = httpsOrigin(verifier);
  const site = httpsOrigin(website);
  assert(origin.hostname !== site.hostname && !origin.hostname.endsWith(`.${site.hostname}`)
    && !site.hostname.endsWith(`.${origin.hostname}`), "Verifier and NexusOS must use separate domains.");
  const request = path => fetch(new URL(path, origin), {
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15_000),
  });
  for (const [file, expected] of Object.entries(manifest.files)) {
    const response = await request(file === "index.html" ? "/" : `/${file}`);
    assert.equal(response.status, 200, file);
    assert.equal(digest(Buffer.from(await response.arrayBuffer())), expected, `Hosted bytes differ: ${file}`);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff", file);
    assert.equal(response.headers.get("referrer-policy"), "no-referrer", file);
    assert(!response.headers.has("set-cookie"), `Unexpected cookie on ${file}`);
    if (file === "index.html") assert.equal(response.headers.get("content-security-policy"), policy);
    if (file === "index.html" || file === "offline-sw.js")
      assert.match(response.headers.get("cache-control") ?? "", /\bno-(cache|store)\b/, file);
    const type = response.headers.get("content-type") ?? "";
    if (file.endsWith(".js")) assert.match(type, /^(application|text)\/javascript\b/i, file);
    if (file.endsWith(".css")) assert.match(type, /^text\/css\b/i, file);
    if (file === "index.html") assert.match(type, /^text\/html\b/i, file);
  }
  for (const path of ["/wls-verifier/", "/api/healthz", "/release.json", "/Caddyfile", "/assets/not-in-this-release.js"]) {
    const response = await request(path);
    assert.equal(response.status, 404, `Unexpected route on the verifier origin: ${path}`);
    await response.body?.cancel();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [directory, origin, website] = process.argv.slice(2);
  if (!directory || Boolean(origin) !== Boolean(website) || process.argv.length > 5)
    throw new Error("Usage: node scripts/wls-verifier-release/check.mjs <unpacked-directory> [<https-verifier-origin> <https-nexusos-origin>]");
  const manifest = checkPackage(directory);
  if (origin) await checkHost(manifest, origin, website);
  console.log(origin ? "Reviewed package matches the hosted bytes and required HTTP policy." : "Package files, worker paths, synthetic and live issuer pins verified.");
}
