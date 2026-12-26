import { type Express } from "express";
import { createServer as createViteServer, createLogger } from "vite";
import { type Server } from "http";
import viteConfig from "../../../vite.config";
import fs from "fs";
import path from "path";
import { injectMeta, buildVideosPageMeta, buildVideoDetailPageMeta, injectCustomMeta } from "./seo-meta";
import { storage } from "./storage";
import { developmentHmr } from "./vite-hmr";
import { PREVIEW_VITE_CACHE_DIR } from "./request-path-security";
import { previewApiClientVersion } from "./vite-preview-client";
import { createPreviewEntryVersion } from "./vite-entry-version";
import { previewSourceCache } from "./vite-source-cache";

const viteLogger = createLogger();

// Esbuild registers the workspace-root tsconfig.json, which makes the watcher
// observe the workspace root. Without this guard it then crawls every
// top-level tree there (.cache, .pythonlibs, backups, tool caches: hundreds of
// thousands of entries) until the development server runs out of memory.
// Only source trees the browser client imports are watched below the root.
const WATCHED_TOP_LEVEL = new Set(["artifacts", "shared", "lib", "client", "node_modules"]);
export function outsidePreviewSources(file: string, workspaceRoot = process.cwd()): boolean {
  const rel = path.relative(workspaceRoot, path.resolve(file));
  if (rel === "") return false;
  // Outside the workspace (including "/" and other ancestors), never crawl a
  // directory: watching "/" registered 400k+ system entries (/nix/store, /proc)
  // and stalled the preview on 1 Dec 2026. Individual outside files stay watchable.
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    try { return fs.statSync(path.resolve(file)).isDirectory(); }
    catch { return false; }
  }
  const [top, ...rest] = rel.split(path.sep);
  // Root-level files (tsconfig.json, package.json) remain watchable.
  if (rest.length === 0) {
    try { return fs.statSync(path.resolve(file)).isDirectory() && !WATCHED_TOP_LEVEL.has(top); }
    catch { return false; }
  }
  return !WATCHED_TOP_LEVEL.has(top);
}

export async function setupVite(server: Server, app: Express) {
  const serverOptions = {
    middlewareMode: true,
    hmr: developmentHmr(server),
    allowedHosts: true as const,
    // Workspace tools and generated evidence are not application sources.
    // Watching them causes unrelated config changes to invalidate the client.
    watch: {
      ignored: [
        "**/.local/**", "**/.agents/**", "**/.git/**",
        "**/attached_assets/**", "**/generated-artifacts/**",
        "**/.migration-backup/**", "**/dist/**",
        (file: string) => outsidePreviewSources(file),
      ],
    },
    fs: {
      // Preserve Vite's standard secret-file denies and exclude backend/private
      // project files from the browser-facing development file server.
      deny: [
        ".env", ".env.*", "*.{crt,pem}", "**/.git/**",
        "**/server/**", "**/script/**", "**/scripts/**", "**/artifacts/api-server/**",
        "**/.agents/**", "**/.local/**", "**/.migration-backup/**", "**/.replit",
      ],
    },
  };

  const vite = await createViteServer({
    ...viteConfig,
    configFile: false,
    // Other Vite instances may clear/rebuild the default cache while the
    // Preview still has its optimized dependency URLs in memory.
    cacheDir: path.resolve(process.cwd(), PREVIEW_VITE_CACHE_DIR),
    plugins: [...(viteConfig.plugins ?? []), previewSourceCache(), previewApiClientVersion(path.resolve(process.cwd(), "lib/api-client-react"))],
    customLogger: {
      ...viteLogger,
      error: (msg, options) => {
        viteLogger.error(msg, options);
      },
    },
    server: serverOptions,
    appType: "custom",
  });

  app.use(vite.middlewares);

  const versionEntry = createPreviewEntryVersion();
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;

    try {
      const clientTemplate = path.resolve(process.cwd(), "artifacts/nexusos/index.html");

      // always reload the index.html file from disk incase it changes
      const template = versionEntry(await fs.promises.readFile(clientTemplate, "utf-8"));
      const host     = req.hostname || (req.headers.host as string) || "";
      const pathname = req.originalUrl.split("?")[0] || "/";
      const transformed = await vite.transformIndexHtml(url, template);

      let page: string;
      const videoDetailMatch = pathname.match(/^\/videos\/(\d+)$/);
      if (pathname === "/videos") {
        try {
          const videos = await storage.getTelegramVideos(20);
          const meta   = buildVideosPageMeta(videos);
          page = injectCustomMeta(transformed, meta);
        } catch {
          page = injectMeta(transformed, host, pathname);
        }
      } else if (videoDetailMatch) {
        try {
          const video = await storage.getPublishedTelegramVideo(Number(videoDetailMatch[1]));
          if (video) {
            page = injectCustomMeta(transformed, buildVideoDetailPageMeta(video));
          } else {
            res.status(404).set({ "Content-Type": "text/html" }).end(injectMeta(transformed, host, pathname));
            return;
          }
        } catch {
          res.status(503)
            .set("Retry-After", "30")
            .set("Content-Type", "text/html")
            .end("<!doctype html><html><head><title>Service Unavailable</title></head><body><p>Temporarily unavailable. Please try again shortly.</p></body></html>");
          return;
        }
      } else {
        page = injectMeta(transformed, host, pathname);
      }

      res.status(200).set({ "Content-Type": "text/html", "Cache-Control": "no-store" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}
