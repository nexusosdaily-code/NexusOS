/**
 * Runs the Agreement Agent and the Delivery Agent on the Coordinator job
 * system. Both only conduct work: they prompt people and act on deadlines and
 * limits, and never sign, accept, decline, move money or publish.
 */
import { createCoordinatorRunner, createCoordinatorStore, type CoordinatorRunner, type Queryable } from "./coordinator-jobs";
import { AGREEMENT_AGENT, agreementAgentHandler } from "./agreement-agent";
import { DELIVERY_AGENT, deliveryAgentHandler, type DeliveryChannel } from "./delivery-agent";

const TICK_MS = 5_000;
let runner: CoordinatorRunner | undefined;
let channel: DeliveryChannel | undefined;

/** The live P2P signaling channel the Delivery Agent acts on. */
export function bindDeliveryChannel(live: DeliveryChannel | undefined) { channel = live; }

/** Runs an agent's ready jobs soon after new work was queued (the tick also picks it up). */
export function wakeAgent(agentId: "agreement_agent" | "delivery_agent") {
  const current = runner;
  if (!current) return;
  setImmediate(() => { current.drain(agentId).catch(() => console.error(`[COORDINATOR] ${agentId} drain skipped: job store unavailable`)); });
}

export async function startAgreementDeliveryAgents(): Promise<void> {
  const { pool } = await import("./db");
  const db = pool as unknown as Queryable;
  const store = createCoordinatorStore(db);
  const next = createCoordinatorRunner(store, event => console.log(`[COORDINATOR] ${JSON.stringify(event)}`));
  await store.registerAgent(AGREEMENT_AGENT);
  await store.registerAgent(DELIVERY_AGENT);
  next.addWorker({ agentId: AGREEMENT_AGENT.agentId, leaseMs: 60_000, retryDelayMs: 60_000, handler: agreementAgentHandler(db) });
  next.addWorker({ agentId: DELIVERY_AGENT.agentId, leaseMs: 30_000, retryDelayMs: 5_000, handler: deliveryAgentHandler(() => channel) });
  runner = next;
  const tick = () => next.tick().catch(() => console.error("[COORDINATOR] agreement/delivery tick skipped: job store unavailable"));
  setInterval(tick, TICK_MS).unref?.();
  void tick();
}
