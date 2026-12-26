import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler, RequestHandler } from "express";

// Deliberately low-cardinality: URL segments can contain wallet addresses,
// private workspace IDs or credentials. Never log raw URLs or query strings.
function diagnosticPath(url: string): string {
  const pathname = url.split("?")[0];
  if (pathname === "/") return "/";
  if (pathname === "/health" || pathname === "/__ready") return "/health";
  if (pathname === "/api" || pathname.startsWith("/api/")) return "/api/*";
  if (pathname.startsWith("/assets/")) return "/assets/*";
  return "/other";
}

// Only known public sites can become log values. Host headers are caller claims,
// not identity evidence; never retain arbitrary hosts or forwarded-host headers.
const publicHosts = new Set([
  "wnsp.io", "spectralmirror.io", "file-haven.replit.app", "wnspfounders.org",
  "wascii.io", "phr1.io", "zerogstate.io", "555thz.io", "snic.io",
  "orbitaltreasury.io", "lambdagate.io", "ide-vm.io", "psivm.io", "k1os.io",
  "spectralrouter.io", "spectralcontracts.io", "octivetone.io", "wnspnostr.io", "nexussdk.io",
]);
function diagnosticHost(host: string | undefined): string {
  if (host === undefined) return "missing";
  if (typeof host !== "string" || host.length > 260) return "other";
  const match = /^([a-z0-9.-]+)(?::[0-9]{1,5})?$/.exec(host.toLowerCase());
  if (!match) return "other";
  const normalized = match[1].replace(/^www\./, "").replace(/\.$/, "");
  return publicHosts.has(normalized) ? normalized : "other";
}
function diagnosticMethod(method: string): string {
  return /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(method) ? method : "OTHER";
}

function diagnosticStage(value: unknown): string {
  return typeof value === "string" && [
    "static_delivery", "spa_routing", "spa_template_read", "spa_metadata", "spa_send",
  ].includes(value) ? value : "request";
}

function transportCategory(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "ECONNRESET" || code === "EPIPE") return "connection_reset";
  if (code === "ETIMEDOUT" || code === "ERR_SOCKET_TIMEOUT") return "timeout";
  if (code === "ERR_STREAM_PREMATURE_CLOSE" || code === "ERR_STREAM_DESTROYED") return "stream_closed";
  return "unclassified";
}

export const requestDiagnostics: RequestHandler = (req, res, next) => {
  const requestId = randomUUID();
  const started = performance.now();
  const path = diagnosticPath(req.originalUrl);
  const method = diagnosticMethod(req.method);
  const host = diagnosticHost(req.headers.host);
  res.locals.requestId = requestId;
  res.setHeader("X-Request-ID", requestId);
  let recorded = false;
  let requestAborted = false;
  let responseErrorCategory: string | undefined;
  const onRequestAborted = () => { requestAborted = true; };
  const onResponseError = (error: Error) => {
    responseErrorCategory = transportCategory(error);
    record("aborted");
  };
  const onFinish = () => record("finished");
  const onClose = () => record(res.writableFinished ? "finished" : "aborted");
  function record(outcome: "finished" | "aborted") {
    if (recorded) return;
    recorded = true;
    req.removeListener("aborted", onRequestAborted);
    res.removeListener("error", onResponseError);
    res.removeListener("finish", onFinish);
    res.removeListener("close", onClose);
    console.info(JSON.stringify({
      event: "http_response",
      requestId,
      method,
      path,
      host,
      status: outcome === "finished" ? res.statusCode : null,
      // Keep aborted status null: a partial 200/500 is not a completed response.
      // These separate fields show what Express actually began sending.
      responseStarted: res.headersSent,
      startedStatus: res.headersSent ? res.statusCode : null,
      durationMs: Math.round(performance.now() - started),
      outcome,
      ...(outcome === "aborted" ? {
        stage: diagnosticStage(res.locals.errorStage),
        // These describe observed events, not who caused the disconnect.
        interruption: responseErrorCategory !== undefined ? "response_error"
          : requestAborted || req.aborted ? "request_aborted" : "connection_closed",
        errorCategory: responseErrorCategory ?? "not_reported",
      } : {}),
    }));
  }
  req.once("aborted", onRequestAborted);
  res.once("error", onResponseError);
  res.once("finish", onFinish);
  res.once("close", onClose);
  next();
};

// Express 4 does not forward rejected async-handler promises automatically.
export function forwardAsyncErrors(handler: RequestHandler): RequestHandler {
  return (req, res, next) => {
    try {
      Promise.resolve(handler(req, res, next)).catch(next);
    } catch (error) {
      next(error);
    }
  };
}

// Register after BOTH API routes and the static/SPA fallback.
export const requestErrorHandler: ErrorRequestHandler = (err, req, res, next) => {
  const privateWorkspace = req.originalUrl.startsWith("/api/private-trusts");
  const candidate = Number(err?.status || err?.statusCode || 500);
  const status = privateWorkspace ? 503
    : Number.isInteger(candidate) && candidate >= 400 && candidate <= 599
      ? candidate : 500;
  if (status >= 500) {
    // Error messages/stacks can contain credentials or private request content.
    // Only fixed categories are permitted; never log arbitrary error names/codes.
    const stage = diagnosticStage(res.locals.errorStage);
    const errorCategory = ["ENOENT", "EACCES", "EIO", "EMFILE", "ENFILE"]
      .includes(err?.code) ? "filesystem"
      : err instanceof TypeError ? "type_error"
      : err instanceof RangeError ? "range_error" : "unclassified";
    console.error(JSON.stringify({
      event: "http_error",
      requestId: res.locals.requestId,
      method: diagnosticMethod(req.method),
      path: diagnosticPath(req.originalUrl),
      host: diagnosticHost(req.headers.host),
      status,
      stage,
      errorCategory,
    }));
  }
  if (res.headersSent) return next(err);
  const message = privateWorkspace ? "Private workspace request unavailable"
    : req.originalUrl.startsWith("/api/") ? err?.message || "Internal Server Error"
      : status >= 500 ? "Internal Server Error" : err?.message || "Request failed";
  res.status(status).json({ message });
};
