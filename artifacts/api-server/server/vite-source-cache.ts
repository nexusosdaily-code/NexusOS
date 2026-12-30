import { normalizePath, type Plugin } from "vite";

/**
 * Vite and Tailwind key long-lived caches by the complete module ID. A harmless
 * ?v= cache-buster otherwise creates a graph node AND a Tailwind compiler (about
 * 19 MiB for our entry CSS) on every request. HMR's ?t= is already removed by
 * Vite. Preserve all semantic queries and dependency optimizer versions.
 */
export function canonicalPreviewSourceUrl(url: string, root?: string): string {
  const question = url.indexOf("?");
  if (question < 0) return url;
  const pathname = url.slice(0, question);
  const source = pathname.startsWith("/src/") ||
    (root !== undefined && pathname.startsWith(`/@fs${normalizePath(root)}/src/`));
  if (!source || !/\.(?:[cm]?[jt]sx?|css)$/.test(pathname)) return url;
  const parts = url.slice(question + 1).split("&");
  const kept = parts.filter(part => !new URLSearchParams(part).has("v"));
  if (kept.length === parts.length) return url;
  // Do not reserialize flags: Vite distinguishes ?raw from ?raw=.
  const remaining = kept.join("&");
  return pathname + (remaining ? `?${remaining}` : "");
}

/** Runs inside Vite, after the application's original-path security checks. */
export function previewSourceCache(): Plugin {
  let root: string;
  return {
    name: "preview-source-cache",
    apply: "serve",
    enforce: "pre",
    configResolved(config) { root = config.root; },
    async resolveId(source, importer) {
      // HTML pretransforms call transformRequest without passing through HTTP.
      const canonical = canonicalPreviewSourceUrl(source, root);
      if (canonical !== source) return this.resolve(canonical, importer, { skipSelf: true });
      // Import analysis resolves relative/aliased imports before issuing their
      // HTTP requests. Canonicalize the resolved app source as well, otherwise
      // those graph nodes can retain a versioned ID despite the HTTP policy.
      if (source.includes("?") && new URLSearchParams(source.slice(source.indexOf("?") + 1)).has("v")) {
        const resolved = await this.resolve(source, importer, { skipSelf: true });
        if (!resolved) return null;
        const url = `/@fs${resolved.id}`;
        const normalized = canonicalPreviewSourceUrl(url, root);
        if (normalized !== url) return { ...resolved, id: normalized.slice("/@fs".length) };
        return resolved;
      }
      return null;
    },
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        // Keep originalUrl intact: authentication, logs and filesystem guards
        // must continue to inspect the browser's actual request.
        if (req.url && (req.method === "GET" || req.method === "HEAD")) {
          req.url = canonicalPreviewSourceUrl(req.url, root);
        }
        next();
      });
    },
  };
}
