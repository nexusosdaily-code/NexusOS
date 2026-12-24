import type { NextFunction, Request, Response } from "express";

/** Largest request body we read and discard on a redirect-only domain. */
export const DOMAIN_REDIRECT_MAX_DISCARD_BYTES = 64 * 1024;

/**
 * Drain any unread request body (up to maxDiscardBytes) before replying.
 *
 * Replying before consuming an unread upload causes the hosting edge proxy to
 * abort the upstream connection and record scanner `POST /` probes as 5xx.
 *
 * When the body drains completely, keep the HTTP/1.1 connection open so the
 * reverse proxy's keep-alive pool is not torn down under concurrent bursts.
 * Only send `Connection: close` when an oversized body is cut short mid-stream.
 */
export function drainAndReject(
  req: Request,
  res: Response,
  status: number,
  options?: { allow?: string; maxDiscardBytes?: number },
): void {
  const maxDiscardBytes = options?.maxDiscardBytes ?? DOMAIN_REDIRECT_MAX_DISCARD_BYTES;
  const reply = (closeConnection: boolean) => {
    if (res.headersSent) return;
    if (options?.allow) res.set("Allow", options.allow);
    if (closeConnection) res.set("Connection", "close");
    res.status(status).end();
  };
  if (req.readableEnded || req.complete) {
    reply(false);
    return;
  }

  let received = 0;
  let settled = false;
  const onData = (chunk: Buffer) => {
    if (settled) return;
    received += chunk.length;
    if (received > maxDiscardBytes) {
      settled = true;
      req.pause();
      req.off("data", onData);
      req.off("end", onEnd);
      // Answer first with Connection: close, then drop the socket because
      // unread bytes remain on the wire.
      res.once("finish", () => req.destroy());
      reply(true);
    }
  };
  const onEnd = () => {
    if (settled) return;
    settled = true;
    req.off("data", onData);
    reply(false);
  };
  req.on("data", onData);
  req.once("end", onEnd);
  req.once("error", () => {
    if (settled) return;
    settled = true;
    if (!res.headersSent) res.destroy();
  });
  req.resume();
}

export function drainAndRejectMethod(
  req: Request,
  res: Response,
  maxDiscardBytes = DOMAIN_REDIRECT_MAX_DISCARD_BYTES,
): void {
  drainAndReject(req, res, 405, { allow: "GET, HEAD", maxDiscardBytes });
}

/**
 * Forward branded redirect-only hostnames to wnsp.io.
 *
 * Page visits (GET/HEAD) receive a 301. Any other method is answered with 405
 * only after its request body has been read and discarded (bounded), because
 * replying before the body is consumed made the hosting proxy record scanner
 * `POST /` requests as server errors.
 */
export function createDomainRedirect(routes: Readonly<Record<string, string>>) {
  return (req: Request, res: Response, next: NextFunction) => {
    const host = req.hostname ?? "";
    const target = Object.prototype.hasOwnProperty.call(routes, host) ? routes[host] : undefined;
    if (!target) return next();

    if (req.method === "GET" || req.method === "HEAD") {
      // Root requests go to the product page; other paths keep their path so
      // crawlers never index duplicate content under a branded hostname.
      const destination = req.path === "/" ? `https://wnsp.io${target}` : `https://wnsp.io${req.path}`;
      return res.redirect(301, destination);
    }

    drainAndRejectMethod(req, res);
  };
}
