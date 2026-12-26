import type { RequestHandler } from "express";

/** Status diagnostics only. Response bodies and dynamic paths are not log data. */
export function createApiResponseLogger(log: (message: string) => void): RequestHandler {
  return (req, res, next) => {
    const start = Date.now();
    const path = req.path;
    // Express routing is case-insensitive by default. Cover mounted roots,
    // trailing slashes and future subroutes without capturing any private body
    // or logging dynamic path segments (file IDs, recipients, filenames).
    const privateFilePath = /^\/api\/(?:wave-vault|directory\/recipients|streams|p2p\/live|wls\/files)(?:\/|$)/i.test(path);
    if (privateFilePath) return next();

    res.on("finish", () => {
      const duration = Date.now() - start;
      if (/^\/api(?:\/|$)/i.test(path)) {
        log(`${req.method} /api/* ${res.statusCode} in ${duration}ms`);
      }
    });
    next();
  };
}
