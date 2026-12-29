/**
 * Delivery Agent — keeps P2P file offers moving through the Coordinator.
 *
 * It conducts work only: it expires offers nobody accepted in time, ends
 * handovers that outlived their window, and after a handover breaks it sends
 * the recipient a new offer (at most P2P_MAX_HANDOVER_RETRIES times). It never
 * accepts, declines or cancels for a person; every retry is a fresh offer the
 * recipient must accept, and file bytes never pass through the server.
 *
 * Jobs carry server-generated transfer/batch ids, attempt numbers and counts
 * only; never wave addresses, accounts, filenames or file content.
 */
import { CoordinatorRefusal, createCoordinatorStore, type CoordinatorAgentSpec, type CoordinatorJob, type EnqueueInput, type JobResult, type Queryable } from "./coordinator-jobs";
import type { DeliveryJob, DeliveryScheduler } from "./p2p-file-channel";
import { P2P_MAX_HANDOVER_RETRIES } from "./p2p-file-channel";

export const DELIVERY_AGENT: CoordinatorAgentSpec = {
  agentId: "delivery_agent", displayName: "Delivery Agent", band: "USER",
  psiChannel: "Ψ(151,27,H)", channelNm: 552.5, cadenceMs: null,
};

/** The live P2P signaling channel's agent-facing controls. */
export type DeliveryChannel = {
  expireOffers(batchRef: string): { expired: number; open: number };
  expireHandover(transferRef: string): { [count: string]: number | undefined };
  retryHandover(transferRef: string, attempt: number): Promise<{ [count: string]: number | undefined }>;
};

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

/** Job key and refs for one piece of delivery work. Deadlines keep stale work from running late. */
export function deliveryJobFor(job: DeliveryJob): EnqueueInput {
  const base = { targetChannel: DELIVERY_AGENT.psiChannel, runAfter: job.at, maxAttempts: 1 };
  if (job.kind === "offer_expiry") return { ...base, jobKey: `p2p:expire:${job.batchRef}`, kind: "p2p_offer_expiry", priority: 3,
    refs: { batchRef: job.batchRef } };
  if (job.kind === "handover_expiry") return { ...base, jobKey: `p2p:handover:${job.transferRef}`, kind: "p2p_handover_expiry", priority: 4,
    refs: { transferRef: job.transferRef } };
  return { ...base, jobKey: `p2p:retry:${job.transferRef}:a${job.attempt}`, kind: "p2p_handover_retry", priority: 2,
    deadlineAt: new Date(job.at.getTime() + 60_000), refs: { transferRef: job.transferRef, attempt: job.attempt } };
}

export function deliveryScheduler(db: Queryable, wake: () => void = () => {}): DeliveryScheduler {
  const store = createCoordinatorStore(db);
  return {
    async schedule(job) {
      if (!await store.enqueue(deliveryJobFor(job))) throw new Error("Delivery job already queued");
      wake();
    },
  };
}

const counts = (o: { [count: string]: number | undefined }): Record<string, number> =>
  Object.fromEntries(Object.entries(o).filter((e): e is [string, number] => typeof e[1] === "number"));

export function deliveryAgentHandler(channel: () => DeliveryChannel | undefined) {
  const ref = (job: CoordinatorJob, key: "batchRef" | "transferRef") => {
    const value = job.refs[key];
    if (typeof value !== "string" || !UUID.test(value)) throw new CoordinatorRefusal("invalid_delivery_reference");
    return value;
  };
  return async (job: CoordinatorJob): Promise<JobResult> => {
    const live = channel();
    // Transfers live in the signaling process; without it there is nothing to act on.
    if (!live) throw new CoordinatorRefusal("p2p_channel_unavailable");
    switch (job.kind) {
      case "p2p_offer_expiry": return { kind: "finished", outcome: live.expireOffers(ref(job, "batchRef")) };
      case "p2p_handover_expiry": return { kind: "finished", outcome: counts(live.expireHandover(ref(job, "transferRef"))) };
      case "p2p_handover_retry": {
        const attempt = job.refs.attempt;
        if (typeof attempt !== "number" || !Number.isInteger(attempt) || attempt < 1 || attempt > P2P_MAX_HANDOVER_RETRIES)
          throw new CoordinatorRefusal("invalid_delivery_reference");
        return { kind: "finished", outcome: counts(await live.retryHandover(ref(job, "transferRef"), attempt)) };
      }
      default: throw new CoordinatorRefusal("unknown_job_kind");
    }
  };
}
