import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { founderPostingOnly } from "./founder-posting";

const routes = fs.readFileSync(path.join(import.meta.dirname, "routes.ts"), "utf8");

describe("posting as NexusOS", () => {
  it.each([undefined, { role: "user" }, { role: "ai_agent" }])("refuses %o", (user) => {
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const next = vi.fn();
    founderPostingOnly({ user } as any, res as any, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it("allows the founder account", () => {
    const next = vi.fn();
    founderPostingOnly({ user: { role: "admin" } } as any, {} as any, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it.each(["/api/nostr/publish", "/api/nostr/broadcast", "/api/admin/nostr/sign-note", "/api/admin/nostr/sign-whitepaper", "/api/admin/nostr/broadcast-whitepaper", "/api/crowdfund/zap-goal", "/api/campaign/fire", "/api/campaign/start", "/api/campaign/stop", "/api/campaign/broadcast", "/api/crowdfund/fire-promo", "/api/scheduled-posts", "/api/scheduled-posts/:id/fire-now"])("gates %s", (route) => {
    expect(routes).toContain(`app.post("${route}", authenticate, founderPostingOnly, `);
  });
});
