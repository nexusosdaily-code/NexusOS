import type { Express, RequestHandler } from "express";
import type { Pool } from "pg";
import { AGREEMENT_MAX_REMINDERS } from "./agreement-agent";

/**
 * A signed-in person's own prompts from Coordinator agents. Each prompt is a
 * reference (agreement id, version, fixed code); the page shows the title from
 * the person's own participant-only agreement list. Prompts are only shown
 * while they still need that person: the agreement is still being drafted,
 * the prompt's version is current and the person has not signed it.
 */
export const AGENT_PROMPT_ROOT = "/api/agent-prompts";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export async function openAgentPrompts(pool: Pick<Pool, "query">, userId: string) {
  const { rows } = await pool.query(
    `SELECT p.id, p.subject_ref, p.prompt_code, p.version, p.reminders, p.merged_events, p.updated_at
     FROM agent_prompts p
     JOIN wave_agreements a ON a.id=p.subject_ref AND a.status='drafting' AND a.current_version=p.version
     JOIN wave_agreement_participants me ON me.agreement_id=a.id AND me.user_id=p.user_id
     WHERE p.user_id=$1 AND p.subject_kind='wave_agreement' AND p.resolved_at IS NULL AND p.dismissed_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM wave_agreement_signatures s WHERE s.agreement_id=a.id AND s.user_id=p.user_id
         AND s.version=p.version AND s.signed_at IS NOT NULL AND s.cleared_at IS NULL)
     ORDER BY p.updated_at DESC, p.id LIMIT 50`, [userId]);
  return {
    prompts: rows.map(r => ({
      id: String(r.id), subject: "wave_agreement" as const, agreementId: String(r.subject_ref), version: Number(r.version),
      code: r.prompt_code as "review_new_version" | "sign_pending" | "signatures_cleared",
      reminders: Number(r.reminders), maxReminders: AGREEMENT_MAX_REMINDERS, mergedEvents: Number(r.merged_events),
      updatedAt: (r.updated_at instanceof Date ? r.updated_at : new Date(r.updated_at)).toISOString(),
    })),
  };
}

export function registerAgentPromptRoutes(app: Express, getPool: () => Promise<Pool>, authenticate: RequestHandler) {
  const noStore: RequestHandler = (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); };
  app.get(AGENT_PROMPT_ROOT, noStore, authenticate, async (req, res) => {
    try { res.json(await openAgentPrompts(await getPool(), req.user!.id)); }
    catch { res.status(503).json({ error: "Your prompts are unavailable right now." }); }
  });
  const sameOrigin: RequestHandler = (req, res, next) => {
    try {
      const origin = new URL(req.get("origin") ?? "");
      const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
      if (origin.origin !== req.get("origin") || origin.host !== req.get("host") ||
          (origin.protocol !== "https:" && !(loopback && origin.protocol === "http:"))) throw new Error();
    } catch { res.status(403).json({ error: "A same-origin request is required" }); return; }
    next();
  };
  // Dismissing stops reminders for this version only; a new version prompts again.
  app.post(`${AGENT_PROMPT_ROOT}/:id/dismiss`, noStore, sameOrigin, authenticate, async (req, res) => {
    const id = String(req.params.id);
    if (!UUID.test(id)) { res.status(400).json({ error: "Invalid prompt" }); return; }
    try {
      const r = await (await getPool()).query(
        "UPDATE agent_prompts SET dismissed_at=now(), updated_at=now() WHERE id=$1 AND user_id=$2 AND dismissed_at IS NULL RETURNING id",
        [id, req.user!.id]);
      // Same answer for missing and someone else's prompt.
      if (!r.rowCount) { res.status(404).json({ error: "No matching prompt for this account" }); return; }
      res.json({ dismissed: true });
    } catch { res.status(503).json({ error: "The prompt could not be dismissed. Try again." }); }
  });
}
