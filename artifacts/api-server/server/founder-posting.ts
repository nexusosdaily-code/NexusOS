import type { NextFunction, Request, Response } from "express";

/** Only the founder (admin) account may post under the NexusOS name. Use after authenticate. */
export function founderPostingOnly(req: Request, res: Response, next: NextFunction): void {
  if ((req as any).user?.role !== "admin") {
    res.status(403).json({ error: "Only the founder account can post as NexusOS." });
    return;
  }
  next();
}
