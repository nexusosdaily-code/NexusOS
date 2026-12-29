import { afterEach, expect, it } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createServer as createHttpServer, type Server } from "node:http";
import { once } from "node:events";
import { createServer, type ViteDevServer } from "vite";
import { canonicalPreviewSourceUrl, previewSourceCache } from "./vite-source-cache";

it("installs the cache policy in Preview without importing storage or starting the API", async () => {
  const source = await readFile(new URL("./vite.ts", import.meta.url), "utf8");
  expect(source).toMatch(/import \{ previewSourceCache \} from "\.\/vite-source-cache"/);
  expect(source).toContain("previewSourceCache(),");
});

it("only removes source version keys, preserving semantic queries and protected paths", () => {
  expect(canonicalPreviewSourceUrl("/src/index.css?v=one&v=two&direct&t=123"))
    .toBe("/src/index.css?direct&t=123");
  expect(canonicalPreviewSourceUrl("/src/main.tsx?%76=one")).toBe("/src/main.tsx");
  expect(canonicalPreviewSourceUrl("/src/main.tsx?raw&v=one")).toBe("/src/main.tsx?raw");
  expect(canonicalPreviewSourceUrl("/src/main.tsx?custom=a%20b+%26&v=one&inline"))
    .toBe("/src/main.tsx?custom=a%20b+%26&inline");
  expect(canonicalPreviewSourceUrl("/@fs/work/app/src/style.css?v=one", "/work/app"))
    .toBe("/@fs/work/app/src/style.css");
  for (const url of [
    "/node_modules/.vite/preview/deps/react.js?v=one", "/api/auth/me?v=one",
    "/@fs/work/private/src/index.css?v=one", "/src/private.env?v=one",
    "/scripts/tool.ts?v=one", "/src/index.css?inline", "/src/index.css?t=123",
    "/src/index.css?url", "/src/main.tsx?custom=keep",
  ]) expect(canonicalPreviewSourceUrl(url, "/work/app")).toBe(url);
});

let vite: ViteDevServer | undefined;
let http: Server | undefined;
let root: string | undefined;
afterEach(async () => {
  await vite?.close();
  http?.closeAllConnections();
  if (http?.listening) await new Promise<void>(resolve => http!.close(() => resolve()));
  if (root) await rm(root, { recursive: true, force: true });
  vite = undefined; http = undefined; root = undefined;
});

it("shares real Vite transform entries across cache-busted source requests", async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "preview-source-cache-"));
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "src/main.js"), "export const revision = 1;");
  await writeFile(path.join(root, "src/style.css"), "body { color: red; }");
  vite = await createServer({
    root, configFile: false, envFile: false, logLevel: "silent",
    plugins: [previewSourceCache()], css: { postcss: { plugins: [] } },
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, watch: null },
  });
  http = createHttpServer((req, res) => vite!.middlewares(req, res, () => res.writeHead(404).end()));
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  expect(address && typeof address !== "string").toBeTruthy();
  const origin = `http://127.0.0.1:${(address as { port: number }).port}`;
  for (let i = 0; i < 12; i++) {
    for (const file of ["main.js", "style.css"]) {
      const response = await fetch(`${origin}/src/${file}?v=reload-${i}`);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain(file === "main.js" ? "revision" : "color: red");
    }
  }
  // Relative imports are resolved during import analysis, before middleware.
  for (let i = 0; i < 5; i++) {
    await writeFile(path.join(root, "src/main.js"),
      `import "./style.css?v=source-edit-${i}"; export const revision = ${i};`);
    vite.environments.client.moduleGraph.invalidateAll();
    expect((await vite.transformRequest("/src/main.js"))?.code).toContain("revision");
  }
  // Index HTML's speculative pretransforms bypass HTTP middleware.
  for (let i = 0; i < 5; i++) {
    await vite.transformRequest(`/src/main.js?v=pretransform-${i}`);
    await vite.transformRequest(`/src/style.css?v=pretransform-${i}`);
  }
  const ids = [...vite.environments.client.moduleGraph.idToModuleMap.keys()];
  expect(ids.filter(id => id.includes("/src/main.js"))).toHaveLength(1);
  expect(ids.filter(id => id.includes("/src/style.css"))).toHaveLength(1);
  const direct = await fetch(`${origin}/src/style.css?direct&v=direct-version`);
  expect(direct.headers.get("content-type")).toContain("text/css");
  expect(await direct.text()).toBe("body { color: red; }");
  for (const flag of ["raw", "inline"]) {
    const response = await fetch(`${origin}/src/style.css?${flag}&v=semantic-version`);
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(body).toContain('export default "body { color: red; }"');
    expect(body).not.toContain("__vite__updateStyle");
  }
}, 20_000);
