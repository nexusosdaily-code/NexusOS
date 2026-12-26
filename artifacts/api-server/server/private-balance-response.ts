import type { RequestHandler } from "express";

/** Also applied before authentication, so expired-session responses cannot cache. */
export const privateBalanceResponse: RequestHandler = (_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
};
