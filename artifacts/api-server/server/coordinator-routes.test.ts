import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { registerCoordinatorRoutes, publicBusStatus, publicAgentStatus, isCoordinatorOperator } from "./coordinator-routes";
import type { CoordinatorStore } from "./coordinator-jobs";

const JOB_ID = "11111111-2222-4333-8444-555555555555";
const job = { id: JOB_ID, status: "waiting", refs: { slot: 1 } };
const store = {
  summary: vi.fn(async () => ({ totals: { waiting: 1 }, agents: [], behindAgents: [] })),
  listJobs: vi.fn(async () => [job]),
  resume: vi.fn(async (id: string) => (id === JOB_ID ? job : null)),
  cancel: vi.fn(async () => null),
  getJob: vi.fn(async (id: string) => (id === JOB_ID ? { ...job, status: "finished" } : null)),
} as unknown as CoordinatorStore;
const audit = vi.fn(async () => {});

const users: Record<string, any> = {
  admin: { id: "a", role: "admin", isActive: true },
  member: { id: "m", role: "user", isActive: true },
  suspended: { id: "s", role: "admin", isActive: false },
};
let server: Server, base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  registerCoordinatorRoutes(app, {
    getStore: async () => store,
    authenticate: (req, res, next) => {
      const u = users[req.get("Test-User") ?? ""];
      if (!u) return void res.status(401).json({ error: "Unauthorised" });
      (req as any).user = u; next();
    },
    optionalAuth: (req, _res, next) => { (req as any).user = users[req.get("Test-User") ?? ""]; next(); },
    audit,
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(r => server.on("listening", r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));

const call = (path: string, user?: string, method = "GET") =>
  fetch(base + path, { method, headers: user ? { "Test-User": user } : {} });

describe("Coordinator access control", () => {
  it("shows anonymous visitors the read-only summary", async () => {
    const r = await call("/api/coordinator/summary");
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ totals: { waiting: 1 } });
  });

  it.each([
    ["/api/coordinator/jobs", "GET"],
    [`/api/coordinator/jobs/${JOB_ID}/resume`, "POST"],
    [`/api/coordinator/jobs/${JOB_ID}/cancel`, "POST"],
  ])("requires sign-in for %s", async (path, method) => {
    expect((await call(path, undefined, method)).status).toBe(401);
    expect((await call(path, "member", method)).status).toBe(403);
    expect((await call(path, "suspended", method)).status).toBe(403);
  });

  it("lets an authorised account read jobs and resume one, recording the action outside the job", async () => {
    const list = await call("/api/coordinator/jobs?status=waiting", "admin");
    expect(list.status).toBe(200);
    expect((await list.json()).count).toBe(1);
    const r = await call(`/api/coordinator/jobs/${JOB_ID}/resume`, "admin", "POST");
    expect(r.status).toBe(200);
    expect(audit).toHaveBeenCalledWith(expect.anything(), "coordinator_job_resumed", JOB_ID);
  });

  it("explains why a job cannot be cancelled and rejects bad input", async () => {
    const r = await call(`/api/coordinator/jobs/${JOB_ID}/cancel`, "admin", "POST");
    expect(r.status).toBe(409);
    expect((await call("/api/coordinator/jobs/not-a-uuid/cancel", "admin", "POST")).status).toBe(400);
    expect((await call("/api/coordinator/jobs?status=everything", "admin")).status).toBe(400);
  });
});

describe("Visitor summaries", () => {
  it("strip the bus queue, inboxes and route log", () => {
    const full = {
      queued: 2, agents: 3, routes: 4, total_sent: 5, delivered: 1,
      queue: [{ payload: "private message", src: "alice" }],
      inboxes: { planner_ai: ["private"] },
      route_log: [{ src: "alice", dst: "bob", payload: "private" }],
    };
    const out = publicBusStatus(full);
    expect(out).toEqual({ summaryOnly: true, queued: 2, agents: 3, routes: 4, total_sent: 5, delivered: 1 });
    expect(JSON.stringify(out)).not.toMatch(/private|alice/);
  });

  it("reduce the agent registry to counts", () => {
    const out = publicAgentStatus({ agents: { vision_ai: { intent: "private intent" } }, occupied_channels: 1, total_channels: 51200 });
    expect(out).toMatchObject({ summaryOnly: true, agents: 1, occupied_channels: 1, total_channels: 51200 });
    expect(JSON.stringify(out)).not.toContain("vision_ai");
  });

  it("only treat active admins as operators", () => {
    expect(isCoordinatorOperator(users.admin)).toBe(true);
    expect(isCoordinatorOperator(users.member)).toBe(false);
    expect(isCoordinatorOperator(users.suspended)).toBe(false);
    expect(isCoordinatorOperator(undefined)).toBe(false);
  });
});
