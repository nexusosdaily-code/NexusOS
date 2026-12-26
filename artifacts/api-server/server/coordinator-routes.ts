/**
 * Coordinator job-system routes and access rules.
 *
 * Anonymous visitors see at most a read-only summary (counts, timings and the
 * system agents' backlog) with no job content. Reading the bus or job list,
 * registering/releasing agents and controlling jobs require a signed-in,
 * active account with the admin role. People resume or cancel jobs; agents
 * never approve anything.
 */
import type { Express, Request, Response, NextFunction, RequestHandler } from "express";
import type { CoordinatorStore } from "./coordinator-jobs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS_FILTERS = new Set(["waiting", "running", "finished", "failed", "awaiting_person", "cancelled"]);
const AGENT_ID = /^[a-z][a-z0-9_]{0,63}$/;

export function isCoordinatorOperator(user: { role?: string | null; isActive?: boolean | null } | null | undefined): boolean {
  return !!user && user.isActive !== false && user.role === "admin";
}

/** Use after `authenticate`. */
export function requireCoordinatorOperator(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return void res.status(401).json({ error: "Sign in required" });
  if (!isCoordinatorOperator(req.user)) return void res.status(403).json({ error: "Coordinator access requires an authorised account" });
  next();
}

/** Read-only channel summary for visitors: counts only, no agent names or payloads. */
export function publicAgentStatus(data: any) {
  const d = data && typeof data === "object" ? data : {};
  return {
    summaryOnly: true,
    agents: typeof d.agents === "number" ? d.agents : (d.agents && typeof d.agents === "object" ? Object.keys(d.agents).length : 0),
    total_channels: d.total_channels,
    occupied_channels: d.occupied_channels,
    available_channels: d.available_channels,
    queue_depth: d.queue_depth,
    capacity: d.capacity,
    utilisation_pct: d.utilisation_pct,
    hilbert_dim: d.hilbert_dim,
    orthogonality: d.orthogonality,
    system_density: d.system_density,
  };
}

/** Read-only bus summary for visitors: counts only, no queue, inboxes or route log. */
export function publicBusStatus(data: any) {
  const d = data && typeof data === "object" ? data : {};
  const pick = (k: string) => (typeof d[k] === "number" ? d[k] : 0);
  return {
    summaryOnly: true,
    queued: pick("queued"),
    agents: pick("agents"),
    routes: pick("routes"),
    total_sent: pick("total_sent"),
    delivered: pick("delivered"),
  };
}

export interface CoordinatorRouteDeps {
  getStore: () => Promise<CoordinatorStore>;
  authenticate: RequestHandler;
  optionalAuth: RequestHandler;
  audit?: (req: Request, action: string, jobId: string) => Promise<void>;
}

export function registerCoordinatorRoutes(app: Express, deps: CoordinatorRouteDeps): void {
  const operator = [deps.authenticate, requireCoordinatorOperator] as const;
  const unavailable = (res: Response) => res.status(503).json({ error: "Coordinator job store unavailable" });

  app.get("/api/coordinator/summary", deps.optionalAuth, async (_req: Request, res: Response) => {
    try {
      res.json(await (await deps.getStore()).summary());
    } catch {
      unavailable(res);
    }
  });

  app.get("/api/coordinator/jobs", ...operator, async (req: Request, res: Response) => {
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const agentId = typeof req.query.agent === "string" ? req.query.agent : undefined;
    if (status && !STATUS_FILTERS.has(status)) return void res.status(400).json({ error: "Unknown status" });
    if (agentId && !AGENT_ID.test(agentId)) return void res.status(400).json({ error: "Unknown agent" });
    const limit = Number.parseInt(String(req.query.limit ?? "50"), 10) || 50;
    try {
      const jobs = await (await deps.getStore()).listJobs({ status, agentId, limit });
      res.json({ jobs, count: jobs.length });
    } catch {
      unavailable(res);
    }
  });

  for (const action of ["resume", "cancel"] as const) {
    app.post(`/api/coordinator/jobs/:id/${action}`, ...operator, async (req: Request, res: Response) => {
      const id = String(req.params.id);
      if (!UUID.test(id)) return void res.status(400).json({ error: "Invalid job id" });
      try {
        const store = await deps.getStore();
        const job = action === "resume" ? await store.resume(id) : await store.cancel(id);
        if (!job) {
          const existing = await store.getJob(id);
          if (!existing) return void res.status(404).json({ error: "Job not found" });
          return void res.status(409).json({
            error: action === "resume" ? "Only a job waiting for a person can be resumed" : "Only waiting jobs can be cancelled",
            status: existing.status,
          });
        }
        // The person's identity goes to the audit log only, never into the job record.
        await deps.audit?.(req, action === "resume" ? "coordinator_job_resumed" : "coordinator_job_cancelled", id);
        res.json({ job });
      } catch {
        unavailable(res);
      }
    });
  }
}
