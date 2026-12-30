/**
 * Agreement Agent — keeps Wave Agreements moving through the Coordinator.
 *
 * It conducts work only: it tells participants a new version exists, reminds
 * them (a limited number of times) that a signature is pending, and clears
 * signatures bound to earlier text when the text changes. It never signs,
 * approves, finalises or edits an agreement on anyone's behalf; each step that
 * needs a person ends in a person-facing prompt, and the agreement moves on
 * only when that person acts.
 *
 * Jobs and prompts carry references only (agreement id, version, counts and
 * fixed codes). Agreement text, titles, comments, usernames and wave
 * addresses never enter a job or a prompt.
 */
import {
  CoordinatorRefusal, createCoordinatorStore, type CoordinatorAgentSpec, type CoordinatorJob, type JobResult, type Queryable,
} from "./coordinator-jobs";

export const AGREEMENT_AGENT: CoordinatorAgentSpec = {
  agentId: "agreement_agent", displayName: "Agreement Agent", band: "USER",
  psiChannel: "Ψ(141,22,V)", channelNm: 548.5, cadenceMs: null,
};

/** At most two reminders per person per version, at least a day apart. */
export const AGREEMENT_MAX_REMINDERS = 2;
export const AGREEMENT_REMINDER_GAP_MS = 24 * 60 * 60_000;

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

/**
 * Registers the agent row if it is missing, without reactivating an agent an
 * operator has released. Used inside agreement transactions so the job's
 * channel exists before the job is queued.
 */
async function ensureAgent(db: Queryable) {
  await db.query(
    `INSERT INTO coordinator_agents(agent_id, display_name, band, psi_channel, channel_nm, cadence_ms, active)
     VALUES($1,$2,$3,$4,$5,$6,true) ON CONFLICT DO NOTHING`,
    [AGREEMENT_AGENT.agentId, AGREEMENT_AGENT.displayName, AGREEMENT_AGENT.band, AGREEMENT_AGENT.psiChannel,
      AGREEMENT_AGENT.channelNm, AGREEMENT_AGENT.cadenceMs ?? null],
  );
}

function refsOf(job: CoordinatorJob) {
  const agreementRef = job.refs.agreementRef, version = job.refs.version;
  if (typeof agreementRef !== "string" || !UUID.test(agreementRef) || typeof version !== "number" || !Number.isInteger(version) || version < 1)
    throw new CoordinatorRefusal("invalid_agreement_reference");
  return { agreementRef, version };
}

/**
 * Queues the agent's work for one agreement event, inside the caller's
 * transaction: the event and its follow-up work commit (or roll back) together.
 */
export async function queueAgreementEvent(db: Queryable, event: { agreementId: string; version: number; textChanged: boolean }) {
  await ensureAgent(db);
  const store = createCoordinatorStore(db);
  const refs = { agreementRef: event.agreementId, version: event.version };
  if (event.textChanged) {
    // Clearing runs first (higher priority) and is retried; until it runs,
    // earlier-version signatures already cannot count toward this version.
    await store.enqueue({ jobKey: `agreement:clear:${event.agreementId}:v${event.version}`, kind: "agreement_clear_signatures",
      targetChannel: AGREEMENT_AGENT.psiChannel, priority: 2, maxAttempts: 5, refs });
  }
  await store.enqueue({ jobKey: `agreement:notice:${event.agreementId}:v${event.version}`, kind: "agreement_version_notice",
    targetChannel: AGREEMENT_AGENT.psiChannel, priority: 4, maxAttempts: 3, refs });
}

type Live = { status: string; current_version: number };

async function liveAgreement(db: Queryable, agreementRef: string): Promise<Live | null> {
  return (await db.query("SELECT status,current_version FROM wave_agreements WHERE id=$1", [agreementRef])).rows[0] ?? null;
}

/** Participants who have not signed `version` (an uncleared, completed signature). */
async function pendingSigners(db: Queryable, agreementRef: string, version: number): Promise<string[]> {
  const r = await db.query(
    `SELECT p.user_id FROM wave_agreement_participants p
     WHERE p.agreement_id=$1 AND NOT EXISTS (SELECT 1 FROM wave_agreement_signatures s
       WHERE s.agreement_id=p.agreement_id AND s.user_id=p.user_id AND s.version=$2 AND s.signed_at IS NOT NULL AND s.cleared_at IS NULL)
     ORDER BY p.position`, [agreementRef, version]);
  return r.rows.map(row => String(row.user_id));
}

/**
 * Merges a prompt into the person's single row for this agreement. A newer
 * version resets the reminder count; a "signatures cleared" prompt for the
 * same version is kept rather than downgraded to a plain review prompt.
 */
async function upsertPrompt(db: Queryable, userId: string, agreementRef: string, version: number,
  code: "review_new_version" | "sign_pending" | "signatures_cleared") {
  await db.query(
    `INSERT INTO agent_prompts(user_id, subject_kind, subject_ref, prompt_code, version)
     VALUES($1,'wave_agreement',$2,$3,$4)
     ON CONFLICT (user_id, subject_kind, subject_ref) DO UPDATE SET
       prompt_code = CASE WHEN agent_prompts.version = EXCLUDED.version AND agent_prompts.prompt_code = 'signatures_cleared'
                            AND agent_prompts.resolved_at IS NULL THEN 'signatures_cleared' ELSE EXCLUDED.prompt_code END,
       reminders = CASE WHEN agent_prompts.version = EXCLUDED.version THEN agent_prompts.reminders ELSE 0 END,
       dismissed_at = CASE WHEN agent_prompts.version = EXCLUDED.version THEN agent_prompts.dismissed_at ELSE NULL END,
       version = GREATEST(agent_prompts.version, EXCLUDED.version),
       merged_events = agent_prompts.merged_events + 1,
       resolved_at = NULL, updated_at = now()
     WHERE agent_prompts.version <= EXCLUDED.version`,
    [userId, agreementRef, code, version]);
}

export function agreementAgentHandler(db: Queryable, options: { now?: () => number } = {}) {
  const now = options.now ?? Date.now;
  const store = createCoordinatorStore(db);

  async function clearSignatures(job: CoordinatorJob): Promise<JobResult> {
    const { agreementRef, version } = refsOf(job);
    const live = await liveAgreement(db, agreementRef);
    if (!live) throw new CoordinatorRefusal("agreement_unavailable");
    // The rule: any change clears every signature bound to earlier text.
    const cleared = await db.query(
      `UPDATE wave_agreement_signatures SET cleared_at=now()
       WHERE agreement_id=$1 AND version<$2 AND cleared_at IS NULL RETURNING user_id, signed_at`, [agreementRef, version]);
    const signedBefore = [...new Set(cleared.rows.filter(r => r.signed_at).map(r => String(r.user_id)))];
    if (live.status === "drafting" && live.current_version === version)
      for (const userId of signedBefore) await upsertPrompt(db, userId, agreementRef, version, "signatures_cleared");
    return { kind: "finished", outcome: { cleared: cleared.rowCount ?? 0, prompted: live.status === "drafting" ? signedBefore.length : 0 } };
  }

  async function versionNotice(job: CoordinatorJob): Promise<JobResult> {
    const { agreementRef, version } = refsOf(job);
    const live = await liveAgreement(db, agreementRef);
    if (!live) throw new CoordinatorRefusal("agreement_unavailable");
    // A newer version has its own notice; a final agreement needs nothing more.
    if (live.status !== "drafting" || live.current_version !== version) return { kind: "finished", outcome: { stale: true, prompted: 0 } };
    const author = (await db.query("SELECT author_id FROM wave_agreement_versions WHERE agreement_id=$1 AND version=$2",
      [agreementRef, version])).rows[0]?.author_id;
    const pending = await pendingSigners(db, agreementRef, version);
    for (const userId of pending)
      await upsertPrompt(db, userId, agreementRef, version, userId === String(author) ? "sign_pending" : "review_new_version");
    if (pending.length) await queueReminder(agreementRef, version, 1);
    return { kind: "finished", outcome: { prompted: pending.length } };
  }

  async function queueReminder(agreementRef: string, version: number, round: number) {
    if (round > AGREEMENT_MAX_REMINDERS) return;
    await store.enqueue({ jobKey: `agreement:remind:${agreementRef}:v${version}:r${round}`, kind: "agreement_signature_reminder",
      targetChannel: AGREEMENT_AGENT.psiChannel, priority: 6, maxAttempts: 3,
      runAfter: new Date(now() + AGREEMENT_REMINDER_GAP_MS), refs: { agreementRef, version, round } });
  }

  async function reminder(job: CoordinatorJob): Promise<JobResult> {
    const { agreementRef, version } = refsOf(job);
    const round = job.refs.round;
    if (typeof round !== "number" || !Number.isInteger(round) || round < 1 || round > AGREEMENT_MAX_REMINDERS)
      throw new CoordinatorRefusal("invalid_agreement_reference");
    const live = await liveAgreement(db, agreementRef);
    if (!live) throw new CoordinatorRefusal("agreement_unavailable");
    if (live.status !== "drafting" || live.current_version !== version) return { kind: "finished", outcome: { stale: true, reminded: 0 } };
    const pending = await pendingSigners(db, agreementRef, version);
    if (!pending.length) return { kind: "finished", outcome: { reminded: 0, pending: 0 } };
    // Merged and limited: the reminder updates the person's existing prompt,
    // at most AGREEMENT_MAX_REMINDERS times per version and never sooner than
    // the gap; a prompt the person dismissed for this version stays dismissed.
    const reminded = await db.query(
      `UPDATE agent_prompts SET reminders=reminders+1, last_reminded_at=now(), updated_at=now(),
         prompt_code=CASE WHEN prompt_code='review_new_version' THEN 'sign_pending' ELSE prompt_code END
       WHERE subject_kind='wave_agreement' AND subject_ref=$1 AND version=$2 AND user_id = ANY($3::varchar[])
         AND resolved_at IS NULL AND dismissed_at IS NULL AND reminders < $4
         AND (last_reminded_at IS NULL OR last_reminded_at <= now() - ($5::bigint * interval '1 millisecond'))`,
      [agreementRef, version, pending, AGREEMENT_MAX_REMINDERS, AGREEMENT_REMINDER_GAP_MS - 60_000]);
    await queueReminder(agreementRef, version, round + 1);
    return { kind: "finished", outcome: { reminded: reminded.rowCount ?? 0, pending: pending.length } };
  }

  return async (job: CoordinatorJob): Promise<JobResult> => {
    switch (job.kind) {
      case "agreement_clear_signatures": return clearSignatures(job);
      case "agreement_version_notice": return versionNotice(job);
      case "agreement_signature_reminder": return reminder(job);
      default: throw new CoordinatorRefusal("unknown_job_kind");
    }
  };
}
