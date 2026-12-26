import type { RequestHandler } from "express";

/** A browser opened during boot must not remain on the probe's "ok" response. */
export function startupPreview(isReady: () => boolean): RequestHandler {
  return (req, res, next) => {
    if (isReady()) return next();
    res.set("Cache-Control", "no-store");
    res.set("Retry-After", "2");
    // Keep the platform's plain-text health probe compatible. Browser document
    // requests explicitly accept HTML; refresh the same URL without credentials
    // in scripts, an extra service, or any changes to the authentication gate.
    if (req.get("accept")?.includes("text/html")) {
      return res.status(200).type("html").send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="2">
<title>NexusOS — Starting</title></head>
<body><main><h1>NexusOS is starting</h1>
<p>This page will retry automatically in two seconds.</p>
<p>If this message persists, the application has not finished starting.</p>
<a href="">Retry now</a></main></body></html>`);
    }
    return res.status(200).type("text").send("ok");
  };
}
