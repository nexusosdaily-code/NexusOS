import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { postgresKernelStore } from "./spectral-kernel";
import { createSpectralService } from "./spectral-service";

let pool: pg.Pool, dir: string, started = false;
beforeAll(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  // A socket-only disposable cluster: the application database is never read.
  dir = mkdtempSync(join(tmpdir(), "spectral-kernel-"));
  execFileSync("initdb", ["-D", join(dir, "data"), "-A", "trust", "--no-locale", "-U", userInfo().username], { stdio: "pipe" });
  execFileSync("pg_ctl", ["-D", join(dir, "data"), "-l", join(dir, "postgres.log"),
    "-o", `-h '' -k ${dir} -p 55451 -c max_connections=12`, "-w", "start"], { stdio: "pipe" });
  started = true;
  pool = new pg.Pool({ host: dir, port: 55451, database: "postgres", user: userInfo().username, password: "", max: 4 });
}, 30_000);
afterAll(async () => {
  await pool?.end();
  if (started) execFileSync("pg_ctl", ["-D", join(dir, "data"), "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const service = () => createSpectralService(
  postgresKernelStore((sql, values) => pool.query(sql, values as any[])), undefined, false);
const get = async (s: ReturnType<typeof service>, path: string) => (await s.handle("GET", path)).data as any;

describe("spectral kernel records in PostgreSQL", () => {
  it("saves channels, routes and events, restores them after a restart and forgets released ones", async () => {
    const first = service();
    const sent = await first.handle("POST", "/api/wnsp/bus/send", { src: "os_kernel", dst: "fixture-agent", payload: "Saved message" });
    expect(sent.status).toBe(200);
    const allocated = await first.handle("POST", "/api/wnsp/agent/allocate", { agent_id: "kept-agent", intent: "test" });
    const psi = (allocated.data as any).notation;
    await first.handle("POST", "/api/kernel/events/emit", { event_type: "FIXTURE", agent_id: "kept-agent", detail: { a: 1 } });
    first.stop();

    const state = await get(first, "/api/kernel/state");
    expect(state.bus_log[0]).toMatchObject({ src: "os_kernel", dst: "fixture-agent", payload: "Saved message" });
    expect(state.kernel_events.find((e: any) => e.event_type === "FIXTURE")).toMatchObject({ agent_id: "kept-agent", detail: { a: 1 } });

    const second = service();
    await second.start();
    expect(second.kernel.agents.get("kept-agent")?.channel.notation()).toBe(psi);
    expect((await second.handle("POST", "/api/wnsp/agent/release", { agent_id: "kept-agent" })).status).toBe(200);
    second.stop();

    const third = service();
    await third.start();
    expect(third.kernel.agents.has("kept-agent")).toBe(false);
    expect(third.kernel.agents.has("os_kernel")).toBe(true);
    third.stop();
  }, 30_000);
});
