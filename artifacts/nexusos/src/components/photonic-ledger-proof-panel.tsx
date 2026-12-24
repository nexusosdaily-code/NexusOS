import { useMemo } from "react";
import type { LedgerBlock } from "@/utils/lambda-state";
import { LEDGER_PROOF_DOES_NOT_PROVE, LEDGER_PROOF_PROFILE, LEDGER_PROOF_PROVES, planLedgerBlockProof } from "@/lib/photonic-ledger-proof";
import { LaunchReviewedBuild } from "./launch-reviewed-build";

/**
 * Per-block entry into the shared workflow: the block becomes a WLS build that
 * goes through Launch build → private receipt → consented proof export → WLS
 * Verifier. Nothing is sent until the visitor approves and selects Launch build.
 */
export default function PhotonicLedgerProofPanel({ chain, blockIndex }: { chain: readonly LedgerBlock[]; blockIndex: number }) {
  const plan = useMemo(() => planLedgerBlockProof(chain, blockIndex), [chain, blockIndex]);
  return <div className="space-y-2 rounded-md border border-cyan-900 bg-slate-950/70 p-3 text-[11px] leading-5 text-slate-300"
    data-testid={`proof-panel-${blockIndex}`}>
    <p className="font-semibold text-cyan-100">Export proof for block #{blockIndex} · Preview</p>
    <p><strong className="text-slate-100">What the proof shows.</strong> {LEDGER_PROOF_PROVES}</p>
    <p><strong className="text-slate-100">What it does not show.</strong> {LEDGER_PROOF_DOES_NOT_PROVE}</p>
    <p>WLS reads the payload itself, 256 characters at a time, so entries up to the full 4,096-character ledger limit can be
      proven within the 2,048-cycle limit. A block holding several long entries can still exceed it and is then refused.</p>
    <p>Nothing has left this device yet. Exporting uses the same workflow as other WLS builds: <strong>Launch build</strong> sends this
      block's payload, as a WLS program, to NexusOS, which runs it again and records a private receipt. You can then download the
      <code> .wlsproof</code> file and check it in WLS Verifier with <strong>Verify proof</strong> and <strong>Run and compare</strong>.
      No public block is created.</p>
    <p>Preview pilot: these proofs are signed by the Preview pilot key, so they verify in the Preview copy of WLS Verifier.
      The independent verifier at wls-verify.live does not accept them yet.</p>
    {plan.ok
      ? <LaunchReviewedBuild snapshot={{ profile: LEDGER_PROOF_PROFILE, source: plan.source, program: plan.program }} unavailable="" />
      : <p role="status" className="text-amber-300" data-testid={`proof-unavailable-${blockIndex}`}>{plan.reason}</p>}
  </div>;
}
