/**
 * /stake-earn — Internal accounting hub
 * Address-public internal transfers, conversions, eligible claims and optional reversible WNUSD.
 * Legacy stake/unstake/liquidity actions are disabled; they are not presented as working flows.
 */
import { useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { ArrowLeft, Layers, Lock, Minus, Plus } from "lucide-react";
import { InternalFinancePanel } from "@/components/internal-finance-panel";

function Tab({ active, onClick, children, testId }: { active: boolean; onClick: () => void; children: React.ReactNode; testId: string }) {
  return (
    <button type="button" role="tab" aria-selected={active} onClick={onClick} data-testid={testId}
      className={`min-h-10 px-4 rounded-lg text-sm font-semibold transition-colors ${active ? "bg-purple-500 text-white" : "bg-white/5 text-white/50 hover:text-white hover:bg-white/10"}`}>
      {children}
    </button>
  );
}

function LegacyNotice() {
  return (
    <div className="rounded-xl border border-amber-500/25 bg-amber-950/20 p-3 text-xs leading-5 text-amber-100/85" data-testid="notice-legacy-disabled">
      Legacy action disabled. It is not part of the restored internal accounting and will not be submitted.
    </div>
  );
}

// Read-only view of existing liquidity listings; add/remove remain disabled.
function LiquidityTab() {
  const { data: poolsData, isLoading } = useQuery<any>({ queryKey: ["/api/lp/pools"], refetchInterval: 60_000 });
  const { data: posData } = useQuery<any>({ queryKey: ["/api/lp/positions"], refetchInterval: 30_000 });
  const pools = poolsData?.pools ?? [];
  const positions = posData?.positions ?? [];
  return (
    <div className="space-y-4">
      <LegacyNotice />
      <div className="space-y-2">
        <div className="text-xs font-semibold text-white/40 uppercase tracking-wider">Listed pools (read-only)</div>
        {isLoading && <div className="h-16 animate-pulse rounded-xl bg-white/5" />}
        {!isLoading && !pools.length && <div className="text-white/30 text-sm text-center py-6">No pools listed</div>}
        {pools.map((p: any) => (
          <div key={p.poolId} className="rounded-xl border border-white/8 bg-black/20 p-4" data-testid={`pool-${p.poolId}`}>
            <div className="text-sm font-bold text-white">{p.name}</div>
            <div className="text-xs text-white/40 mt-0.5">{p.tokenA}/{p.tokenB}</div>
            <button type="button" disabled className="mt-3 inline-flex min-h-10 items-center gap-1 rounded-lg bg-white/5 px-3 text-xs text-white/40 cursor-not-allowed" data-testid={`button-add-liquidity-${p.poolId}`}>
              <Plus size={12} /> Add liquidity (disabled)
            </button>
          </div>
        ))}
      </div>
      {positions.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-white/40 uppercase tracking-wider">Recorded LP positions</div>
          {positions.map((pos: any) => (
            <div key={pos.id} className="flex items-center justify-between rounded-xl border border-white/8 bg-black/30 p-4" data-testid={`lp-position-${pos.id}`}>
              <div className="text-sm font-bold text-white">{pos.poolId}</div>
              <button type="button" disabled className="inline-flex min-h-10 items-center gap-1 rounded-lg bg-white/5 px-3 text-xs text-white/40 cursor-not-allowed" data-testid={`button-remove-lp-${pos.id}`}>
                <Minus size={11} /> Remove (disabled)
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function LegacyStakesTab() {
  return (
    <div className="space-y-3">
      <LegacyNotice />
      <div className="rounded-xl border border-white/8 bg-black/30 p-4 text-sm text-white/60 space-y-2">
        <p>The previous stake, unstake and auto-mint buttons are retired. Matured, reviewed stakes are claimed from <span className="text-white">Internal accounting → Claims</span>, with an explicit choice about any linked WNUSD.</p>
        <p>New stakes require an existing individually approved intent.</p>
        <Link href="/lightning-wallet?tab=stake" className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 text-xs text-white/75 hover:bg-white/10" data-testid="link-legacy-reviewed-staking">
          <Lock size={12} /> Reviewed staking (approval required)
        </Link>
      </div>
    </div>
  );
}

export default function StakeEarnPage() {
  useAuth();
  const [tab, setTab] = useState<"finance" | "stakes" | "liquidity">("finance");
  return (
    <div className="min-h-[100dvh] bg-[#080808] text-white">
      <div className="max-w-2xl mx-auto px-4 pt-6 pb-2">
        <Link href="/build" className="inline-flex items-center gap-1.5 text-xs text-white/40 hover:text-white transition-colors">
          <ArrowLeft size={12} /> Back to Hub
        </Link>
      </div>
      <div className="max-w-2xl mx-auto px-4 pb-20 space-y-5">
        <div className="rounded-2xl border border-purple-500/20 bg-gradient-to-br from-purple-900/20 to-black p-6">
          <div className="text-[10px] font-mono uppercase tracking-widest text-purple-400/60 mb-1">NexusOS · Stake & Earn</div>
          <h1 className="text-xl font-bold text-white">Internal accounting, in the open</h1>
          <p className="text-sm text-white/45 mt-1.5 leading-relaxed">
            Transfer and convert NXT and internal sats, claim eligible stakes, and optionally mint or redeem WNUSD.
            Every operation is quoted exactly and recorded publicly by wallet address.
          </p>
        </div>
        <div role="tablist" aria-label="Stake and earn sections" className="flex flex-wrap gap-2">
          <Tab testId="tab-finance" active={tab === "finance"} onClick={() => setTab("finance")}>Internal accounting</Tab>
          <Tab testId="tab-legacy-stakes" active={tab === "stakes"} onClick={() => setTab("stakes")}>Legacy stakes</Tab>
          <Tab testId="tab-liquidity" active={tab === "liquidity"} onClick={() => setTab("liquidity")}><span className="inline-flex items-center gap-1"><Layers size={13} />Liquidity</span></Tab>
        </div>
        {tab === "finance" && <InternalFinancePanel />}
        {tab === "stakes" && <LegacyStakesTab />}
        {tab === "liquidity" && <LiquidityTab />}
      </div>
    </div>
  );
}
