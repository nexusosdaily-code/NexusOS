import type { Express, Request, Response } from "express";

export const PUBLIC_CONNECT_BASE = "https://wnsp.io";
export const PUBLIC_USERNAME_RE = /^[A-Za-z0-9_.-]{2,48}$/;

export interface PublicLaneAction {
  id: "message" | "video_call" | "p2p_file";
  label: string;
  path: string;
}

export interface PublicConnectInvite {
  username: string;
  canonicalUrl: string;
  lanes: PublicLaneAction[];
}

export function isValidPublicUsername(raw: unknown): raw is string {
  return typeof raw === "string" && PUBLIC_USERNAME_RE.test(raw);
}

/** Build the minimal public invite payload — never includes email, phone, user ID, balance, or wave address. */
export function buildPublicConnectInvite(username: string): PublicConnectInvite {
  const encoded = encodeURIComponent(username);
  return {
    username,
    canonicalUrl: `${PUBLIC_CONNECT_BASE}/connect/${encoded}`,
    lanes: [
      { id: "message", label: "Message on NexusOS", path: `/inbox?connect=${encoded}` },
      { id: "video_call", label: "Start Video Call", path: `/streaming?create=call&lane=video&recipient=${encoded}` },
      { id: "p2p_file", label: "Share File (P2P)", path: `/p2p?recipient=${encoded}` },
    ],
  };
}

export interface PublicLaneInviteDeps {
  getUserByUsername: (username: string) => Promise<{ username: string } | undefined>;
  checkRateLimit?: (req: Request, res: Response, key: string, maxPerMin: number) => Promise<boolean>;
}

export function registerPublicLaneInviteRoutes(app: Express, deps: PublicLaneInviteDeps): void {
  app.get("/api/public/connect/:username", async (req: Request, res: Response) => {
    try {
      if (deps.checkRateLimit && !(await deps.checkRateLimit(req, res, "/api/public/connect", 60))) return;
      const raw = req.params.username;
      if (!isValidPublicUsername(raw)) {
        return res.status(400).json({ error: "Invalid username format" });
      }
      const user = await deps.getUserByUsername(raw);
      if (!user) {
        return res.status(404).json({ error: "Member not found" });
      }
      res.setHeader("Cache-Control", "public, max-age=60");
      return res.json(buildPublicConnectInvite(user.username));
    } catch (error: any) {
      console.error("[public-connect] lookup error:", error?.message ?? error);
      return res.status(500).json({ error: "Failed to load public invite" });
    }
  });
}
