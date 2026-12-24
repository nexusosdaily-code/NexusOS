import { describe, expect, it, vi } from "vitest";
import express from "express";
import { createServer } from "node:http";
import { registerPublicLaneInviteRoutes } from "./public-lane-invites";
import { resolveMeta } from "./seo-meta";

async function withServer(getUserByUsername: (u: string) => Promise<any>, run: (base: string) => Promise<void>) {
  const app = express();
  registerPublicLaneInviteRoutes(app, { getUserByUsername });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as { port: number };
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
}

describe("public lane invites and backlinks", () => {
  it("returns minimal public invite metadata with wnsp.io canonical URL and zero private fields", async () => {
    const lookup = vi.fn(async (u: string) =>
      u === "alice_1"
        ? {
            id: "secret-uuid",
            username: "alice_1",
            email: "alice@example.com",
            phoneNumber: "+61400000000",
            password: "hashed-password",
            waveAddress: "wnsp://Ψ(52,1,H)/alice",
            balance: "9999",
          }
        : undefined,
    );
    await withServer(lookup, async (base) => {
      const res = await fetch(`${base}/api/public/connect/alice_1`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(Object.keys(body).sort()).toEqual(["canonicalUrl", "lanes", "username"]);
      expect(body.username).toBe("alice_1");
      expect(body.canonicalUrl).toBe("https://wnsp.io/connect/alice_1");
      expect(body.lanes.map((l: any) => l.id)).toEqual(["message", "video_call", "p2p_file"]);
      expect(JSON.stringify(body)).not.toContain("secret-uuid");
      expect(JSON.stringify(body)).not.toContain("alice@example.com");
      expect(JSON.stringify(body)).not.toContain("61400000000");
      expect(JSON.stringify(body)).not.toContain("wnsp://");
    });
  });

  it("rejects invalid usernames with 400 and unknown usernames with 404", async () => {
    const lookup = vi.fn(async () => undefined);
    await withServer(lookup, async (base) => {
      expect((await fetch(`${base}/api/public/connect/a`)).status).toBe(400);
      expect((await fetch(`${base}/api/public/connect/bad%3Cscript%3E`)).status).toBe(400);
      expect(lookup).not.toHaveBeenCalled();

      expect((await fetch(`${base}/api/public/connect/nobody_here`)).status).toBe(404);
      expect(lookup).toHaveBeenCalledTimes(1);
    });
  });

  it("generates wnsp.io canonical and OG metadata for /connect/:username and /live/:streamId", () => {
    const connectMeta = resolveMeta("wnsp.io", "/connect/alice_1");
    expect(connectMeta?.canonical).toBe("https://wnsp.io/connect/alice_1");
    expect(connectMeta?.title).toContain("@alice_1");

    const liveMeta = resolveMeta("wnsp.io", "/live/stream_abc-123");
    expect(liveMeta?.canonical).toBe("https://wnsp.io/live/stream_abc-123");
    expect(liveMeta?.ogTitle).toContain("NexusOS");

    expect(resolveMeta("wnsp.io", "/connect/<script>")).toBeNull();
    expect(resolveMeta("wnsp.io", "/live/bad/extra")).toBeNull();
  });
});
