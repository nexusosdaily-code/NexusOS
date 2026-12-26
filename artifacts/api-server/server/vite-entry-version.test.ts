import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { createPreviewEntryVersion } from "./vite-entry-version";

const html = '<script type="module" src="/src/main.tsx"></script>';
let vite: ViteDevServer | undefined;
let root: string | undefined;
afterEach(async () => {
  await vite?.close();
  vite = undefined;
  if (root) await rm(root, { force: true, recursive: true });
  root = undefined;
});

describe("Preview entry version", () => {
  it("versions repeated documents identically but changes across server lifetimes", () => {
    const first = createPreviewEntryVersion();
    const second = createPreviewEntryVersion();
    expect(first(html)).toEqual(first(html));
    expect(first(html)).not.toEqual(second(html));
    expect(first(html)).toMatch(/main\.tsx\?v=[\w-]+/);
  });

  it("reads new HTML without caching away edits or rewriting unrelated scripts", () => {
    const version = createPreviewEntryVersion("server-version");
    expect(version(html + "<p>new content</p>")).toContain("<p>new content</p>");
    const unrelated = '<script src="/other.js?v=keep"></script>';
    expect(version(unrelated)).toBe(unrelated);
  });

  it("retains one real Vite module after many documents; random queries are a sensitive control", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "vite-entry-version-"));
    await writeFile(path.join(root, "main.js"), "export default 'disposable fixture';");
    vite = await createServer({
      configFile: false, root, logLevel: "silent",
      server: { middlewareMode: true, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true, include: [] },
    });
    const version = createPreviewEntryVersion("one-server");
    for (let i = 0; i < 30; i++) {
      const url = version(html).match(/src="([^"]+)"/)![1].replace("/src/main.tsx", "/main.js");
      await vite.transformRequest(url);
    }
    const graph = vite.environments.client.moduleGraph;
    expect([...graph.idToModuleMap.keys()].filter(id => id.includes("/main.js"))).toHaveLength(1);
    for (let i = 0; i < 5; i++) await vite.transformRequest(`/main.js?v=old-${i}`);
    expect([...graph.idToModuleMap.keys()].filter(id => id.includes("/main.js"))).toHaveLength(6);
  });
});
