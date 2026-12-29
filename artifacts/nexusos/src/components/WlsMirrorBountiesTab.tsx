import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Globe, ShieldCheck, AlertTriangle, Zap, Plus, X, Download,
  ExternalLink, Archive, Copy, Loader2, RefreshCw, CheckCircle2,
} from "lucide-react";
import { detectAccidentalSecretMaterial } from "@shared/wls-self-custodial-tx";
import { WlsDeviceSignerPanel } from "./WlsDeviceSignerPanel";

interface PublicMirrorBountyReceipt {
  receiptId: string;
  sponsorWalletAddress: string;
  amountSats: string;
  note: string;
  recordedAt: string;
}

interface PublicMirrorOperator {
  id: string;
  operatorWalletAddress: string;
  mirrorUrl: string;
  label: string;
  operatorKind: "mirror" | "observer" | "both";
  declaredReleaseSha256: string;
  matchesPinnedRelease: boolean;
  latestCheckpointHeight: number | null;
  latestCheckpointHash: string | null;
  operatorDisclosure: string;
  status: "active" | "retired";
  createdAt: string;
  verifiedBountiesCount: number;
  verifiedBountySats: string;
  recentBounties: PublicMirrorBountyReceipt[];
}

interface PublicReleaseCosign {
  id: string;
  releaseTag: string;
  operatorId: string;
  operatorLabel: string;
  mirrorUrl: string;
  operatorWalletAddress: string;
  rebuiltReleaseSha256: string;
  matchesPinnedRelease: boolean;
  buildEnvironment: string;
  notes: string;
  attestationSha256: string;
  cosignedAt: string;
}

interface ReleaseCosignSummary {
  releaseTag: string;
  totalCosigns: number;
  matchingPinnedCount: number;
  divergentHashCount: number;
  distinctHashes: Array<{ sha256: string; count: number; matchesPinned: boolean }>;
}

interface BountyFlowState {
  operator: PublicMirrorOperator;
  sats: string;
  note: string;
  step: "input" | "quoted" | "done";
  quoteId?: string;
  requestId?: string;
  quoteSummary?: { to: string; amountUnits: string; feeUnits: string };
  receiptId?: string;
  blockNumber?: number;
  error?: string;
}

function shortHex(h: string, len = 12): string {
  if (h.length <= len + 6) return h;
  return `${h.slice(0, len)}…${h.slice(-6)}`;
}

function fmtSats(s: string | number): string {
  const n = Number(s);
  if (!Number.isFinite(n)) return String(s);
  return n.toLocaleString();
}

function downloadJsonFile(filename: string, content: string) {
  const blob = new Blob([content], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function WlsMirrorBountiesTab() {
  const { user } = useAuth() as any;
  const { toast } = useToast();
  const qc = useQueryClient();

  const [showRegister, setShowRegister] = useState(false);
  const [mirrorUrl, setMirrorUrl] = useState("");
  const [label, setLabel] = useState("");
  const [operatorKind, setOperatorKind] = useState<"mirror" | "observer" | "both">("mirror");
  const [declaredReleaseSha256, setDeclaredReleaseSha256] = useState("");
  const [checkpointHeight, setCheckpointHeight] = useState("");
  const [checkpointHash, setCheckpointHash] = useState("");
  const [operatorDisclosure, setOperatorDisclosure] = useState("Independent community static mirror");

  const [bountyFlow, setBountyFlow] = useState<BountyFlowState | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Multi-operator release co-signing state
  const [showCosignForm, setShowCosignForm] = useState(false);
  const [cosignReleaseTag, setCosignReleaseTag] = useState("wls-verifier-2026-12");
  const [cosignOperatorId, setCosignOperatorId] = useState("");
  const [cosignRebuiltSha, setCosignRebuiltSha] = useState("");
  const [cosignBuildEnv, setCosignBuildEnv] = useState("");
  const [cosignNotes, setCosignNotes] = useState("");

  const publicQuery = useQuery<{
    pinnedReleaseSha256: string | null;
    operators: PublicMirrorOperator[];
    stats: { activeOperators: number; matchingPinnedCount: number; totalBounties: number; totalBountySats: string };
  }>({
    queryKey: ["/api/wls-mirrors"],
    queryFn: async () => {
      const res = await fetch("/api/wls-mirrors", { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) throw new Error("Could not load mirror directory");
      return res.json();
    },
    refetchInterval: 20_000,
  });

  const mineQuery = useQuery<{
    walletAddress: string | null;
    pinnedReleaseSha256: string | null;
    myOperators: PublicMirrorOperator[];
  }>({
    queryKey: ["/api/wls-mirrors/mine"],
    enabled: !!user?.id,
    queryFn: async () => {
      const res = await fetch("/api/wls-mirrors/mine", { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) throw new Error("Could not load your mirror entries");
      return res.json();
    },
  });

  const cosignsQuery = useQuery<{
    pinnedReleaseSha256: string | null;
    releases: ReleaseCosignSummary[];
    cosigns: PublicReleaseCosign[];
    disclosure: string;
  }>({
    queryKey: ["/api/wls-mirrors/release-cosigns"],
    queryFn: async () => {
      const res = await fetch("/api/wls-mirrors/release-cosigns", { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) throw new Error("Could not load release co-signatures");
      return res.json();
    },
    refetchInterval: 20_000,
  });

  const cosignMut = useMutation({
    mutationFn: async () => {
      for (const value of [cosignReleaseTag, cosignRebuiltSha, cosignBuildEnv, cosignNotes]) {
        const warning = detectAccidentalSecretMaterial(value);
        if (warning) throw new Error(warning);
      }
      const res = await fetch("/api/wls-mirrors/release-cosigns", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          releaseTag: cosignReleaseTag.trim(),
          operatorId: cosignOperatorId,
          rebuiltReleaseSha256: cosignRebuiltSha.trim().toLowerCase(),
          buildEnvironment: cosignBuildEnv.trim(),
          notes: cosignNotes.trim(),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not submit release co-signature");
      return body;
    },
    onSuccess: () => {
      toast({
        title: "Release co-signature recorded",
        description: "Your independent rebuild SHA-256 is now listed in the public stewardship tally.",
      });
      setShowCosignForm(false);
      setCosignRebuiltSha("");
      setCosignBuildEnv("");
      setCosignNotes("");
      qc.invalidateQueries({ queryKey: ["/api/wls-mirrors/release-cosigns"] });
    },
    onError: (err: any) => {
      toast({ title: "Co-sign failed", description: err.message, variant: "destructive" });
    },
  });

  const pinnedSha = publicQuery.data?.pinnedReleaseSha256 ?? mineQuery.data?.pinnedReleaseSha256 ?? null;

  const openRegisterForm = () => {
    if (!declaredReleaseSha256 && pinnedSha) setDeclaredReleaseSha256(pinnedSha);
    setShowRegister((v) => !v);
  };

  const registerMut = useMutation({
    mutationFn: async () => {
      for (const value of [mirrorUrl, label, declaredReleaseSha256, checkpointHash, operatorDisclosure]) {
        const warning = detectAccidentalSecretMaterial(value);
        if (warning) throw new Error(warning);
      }
      const hTrim = checkpointHeight.trim();
      const hashTrim = checkpointHash.trim().toLowerCase();
      const parsedHeight = hTrim ? Number.parseInt(hTrim, 10) : null;
      if (hTrim && (!Number.isInteger(parsedHeight) || (parsedHeight as number) < 0)) {
        throw new Error("Checkpoint height must be a whole number >= 0");
      }
      const res = await fetch("/api/wls-mirrors", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mirrorUrl: mirrorUrl.trim(),
          label: label.trim(),
          operatorKind,
          declaredReleaseSha256: declaredReleaseSha256.trim().toLowerCase(),
          latestCheckpointHeight: parsedHeight,
          latestCheckpointHash: hashTrim || null,
          operatorDisclosure: operatorDisclosure.trim(),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not register mirror");
      return body;
    },
    onSuccess: () => {
      toast({ title: "Mirror operator registered", description: "Your mirror/observer entry is live in the community directory." });
      setShowRegister(false);
      setMirrorUrl("");
      setLabel("");
      setCheckpointHeight("");
      setCheckpointHash("");
      qc.invalidateQueries({ queryKey: ["/api/wls-mirrors"] });
      qc.invalidateQueries({ queryKey: ["/api/wls-mirrors/mine"] });
    },
    onError: (err: any) => {
      toast({ title: "Registration failed", description: err.message, variant: "destructive" });
    },
  });

  const retireMut = useMutation({
    mutationFn: async (operatorId: string) => {
      const res = await fetch(`/api/wls-mirrors/${encodeURIComponent(operatorId)}/retire`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not retire operator entry");
      return body;
    },
    onSuccess: () => {
      toast({ title: "Mirror retired", description: "Removed from active directory. Historical bounty receipts remain intact." });
      qc.invalidateQueries({ queryKey: ["/api/wls-mirrors"] });
      qc.invalidateQueries({ queryKey: ["/api/wls-mirrors/mine"] });
    },
    onError: (err: any) => {
      toast({ title: "Retire failed", description: err.message, variant: "destructive" });
    },
  });

  const startBountyFlow = (operator: PublicMirrorOperator) => {
    setBountyFlow({
      operator,
      sats: "1000",
      note: `Verified ${operator.operatorKind} uptime bounty`,
      step: "input",
    });
  };

  const requestBountyQuote = async () => {
    if (!bountyFlow || !user?.id) return;
    const trimmed = bountyFlow.sats.trim();
    if (!/^[1-9][0-9]*$/.test(trimmed)) {
      setBountyFlow({ ...bountyFlow, error: "Enter a whole number of sats greater than 0." });
      return;
    }
    if (bountyFlow.note.trim().length < 3) {
      setBountyFlow({ ...bountyFlow, error: "Add a short public note (at least 3 characters)." });
      return;
    }
    setBusyAction("quote");
    try {
      const res = await fetch("/api/internal-finance/quote", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          "X-Monetary-Owner": String(user.id),
        },
        body: JSON.stringify({
          intent: {
            operation: "transfer",
            asset: "SATS",
            recipient: bountyFlow.operator.operatorWalletAddress,
            amountUnits: trimmed,
          },
          confirmPublic: true,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not quote sats bounty");
      setBountyFlow({
        ...bountyFlow,
        step: "quoted",
        quoteId: body.quoteId,
        requestId: crypto.randomUUID(),
        quoteSummary: {
          to: bountyFlow.operator.operatorWalletAddress,
          amountUnits: trimmed,
          feeUnits: body.feeUnits ?? "0",
        },
        error: undefined,
      });
    } catch (err: any) {
      setBountyFlow({ ...bountyFlow, error: err.message || "Quote failed" });
    } finally {
      setBusyAction(null);
    }
  };

  const confirmAndRecordBounty = async () => {
    if (!bountyFlow || !user?.id || !bountyFlow.quoteId || !bountyFlow.requestId) return;
    setBusyAction("post");
    try {
      const postRes = await fetch("/api/internal-finance/post", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          "X-Monetary-Owner": String(user.id),
        },
        body: JSON.stringify({
          quoteId: bountyFlow.quoteId,
          requestId: bountyFlow.requestId,
          confirmPublic: true,
        }),
      });
      const postBody = await postRes.json().catch(() => ({}));
      if (!postRes.ok || postBody.outcome !== "posted" || !postBody.receiptId) {
        throw new Error(postBody.error || postBody.reason || "Transfer was not posted");
      }

      const linkRes = await fetch(`/api/wls-mirrors/${encodeURIComponent(bountyFlow.operator.id)}/record-bounty`, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          receiptId: postBody.receiptId,
          note: bountyFlow.note.trim(),
        }),
      });
      const linkBody = await linkRes.json().catch(() => ({}));
      if (!linkRes.ok) {
        throw new Error(linkBody.error || `Sats sent (receipt ${postBody.receiptId}), but bounty linking failed — you can retry safely.`);
      }

      setBountyFlow({
        ...bountyFlow,
        step: "done",
        receiptId: postBody.receiptId,
        blockNumber: postBody.blockNumber,
        error: undefined,
      });
      toast({ title: "Verified mirror bounty recorded", description: `Receipt ${shortHex(postBody.receiptId, 8)} ready for offline check.` });
      qc.invalidateQueries({ queryKey: ["/api/wls-mirrors"] });
      qc.invalidateQueries({ queryKey: ["/api/wls-mirrors/mine"] });
    } catch (err: any) {
      setBountyFlow({ ...bountyFlow, error: err.message || "Bounty transfer failed" });
    } finally {
      setBusyAction(null);
    }
  };

  const downloadReceiptArtifact = async (receiptId: string, artifact: "portable-proof" | "block-link") => {
    if (!user?.id) return;
    setBusyAction(`${artifact}:${receiptId}`);
    try {
      const res = await fetch(`/api/internal-finance/receipts/${encodeURIComponent(receiptId)}/${artifact}`, {
        credentials: "same-origin",
        cache: "no-store",
        headers: { "X-Monetary-Owner": String(user.id) },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not export receipt file");
      if (artifact === "portable-proof") {
        downloadJsonFile(`wls-mirror-bounty-${receiptId.slice(0, 8)}.wlsproof`, JSON.stringify(body.proof, null, 2));
      } else {
        downloadJsonFile(`wls-mirror-bounty-${receiptId.slice(0, 8)}.block-link.json`, body.link);
      }
    } catch (err: any) {
      toast({ title: "Export failed", description: err.message, variant: "destructive" });
    } finally {
      setBusyAction(null);
    }
  };

  const operators = publicQuery.data?.operators ?? [];
  const stats = publicQuery.data?.stats ?? { activeOperators: 0, matchingPinnedCount: 0, totalBounties: 0, totalBountySats: "0" };
  const myActiveIds = new Set((mineQuery.data?.myOperators ?? []).filter((o) => o.status === "active").map((o) => o.id));

  return (
    <div className="space-y-5" data-testid="wls-mirror-bounties-tab">
      {/* Honest summary banner */}
      <Card className="bg-cyan-950/25 border-cyan-500/30 p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-cyan-300 font-semibold text-sm">
              <Globe className="w-4 h-4" />
              Community Mirror &amp; Observer Bounties
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Independent operators who host static <span className="font-mono text-cyan-200">wls-verify.live</span> mirrors
              or publish signed ledger checkpoints can register here and receive transparent sats bounties funded by real
              verified transfers (never unbacked printing). Always verify any mirror&apos;s files against our pinned release SHA-256
              using Section 08 on{" "}
              <a href="https://wls-verify.live" target="_blank" rel="noopener noreferrer" className="text-cyan-300 underline">
                wls-verify.live
              </a>.
            </p>
            {pinnedSha && (
              <div className="text-[11px] font-mono text-slate-400 pt-1 flex items-center gap-2">
                <span>Current pinned release SHA-256:</span>
                <button
                  onClick={() => { navigator.clipboard?.writeText(pinnedSha); toast({ title: "Copied pinned RELEASE_SHA256" }); }}
                  className="text-cyan-200 hover:text-white inline-flex items-center gap-1"
                >
                  {shortHex(pinnedSha, 14)} <Copy className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              size="sm"
              variant="outline"
              onClick={() => publicQuery.refetch()}
              className="border-slate-700 text-slate-300 hover:bg-slate-800"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </Button>
            {user ? (
              <Button
                size="sm"
                onClick={openRegisterForm}
                className="bg-cyan-600 hover:bg-cyan-700 text-white gap-1.5"
                data-testid="button-register-wls-mirror"
              >
                <Plus className="w-3.5 h-3.5" />
                Register Mirror / Observer
              </Button>
            ) : (
              <Link href="/auth">
                <Button
                  size="sm"
                  className="bg-cyan-600 hover:bg-cyan-700 text-white gap-1.5"
                  data-testid="button-signin-register-mirror"
                >
                  Sign in to Register
                </Button>
              </Link>
            )}
          </div>
        </div>
      </Card>

      {/* Community Stewardship & Governance Path */}
      <Card className="bg-slate-900/70 border-indigo-500/30 p-4" data-testid="card-wls-mirror-stewardship">
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-indigo-300 font-semibold text-xs sm:text-sm">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              Community Governance &amp; Code Stewardship of wls-verify.live
            </div>
            <Badge className="bg-indigo-500/15 text-indigo-200 border-indigo-500/30 text-[10px]">
              Governance Pool — Handover Not Yet Enacted
            </Badge>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            Active mirror and observer operators registered here form the community pool intended to govern{" "}
            <span className="font-mono text-indigo-200">wls-verify.live</span> — reviewing verifier code, rebuilding
            releases independently, and co-signing official pinned SHA-256 hashes so no single operator controls verification.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] text-slate-400">
            <div className="rounded-md bg-slate-950/60 border border-slate-800 px-3 py-2">
              <div className="text-slate-200 font-medium mb-0.5">One Person, One Vote</div>
              Governance follows verified human participation and sustained uptime — never raw mirror count.
            </div>
            <div className="rounded-md bg-slate-950/60 border border-slate-800 px-3 py-2">
              <div className="text-slate-200 font-medium mb-0.5">Reproducible Co-Signing</div>
              Stewards rebuild from source and independently confirm the exact SHA-256 before a release is pinned.
            </div>
            <div className="rounded-md bg-slate-950/60 border border-slate-800 px-3 py-2">
              <div className="text-slate-200 font-medium mb-0.5">Current Boundary</div>
              Registering builds a public track record today; it does not yet transfer domain, repo, or signing control.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]">
            <a
              href="https://github.com/nexusosdaily-code/wls-verifier"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-indigo-300 hover:text-indigo-200 underline underline-offset-2"
              data-testid="link-wls-verifier-github"
            >
              Standalone Verifier Repo (GitHub) <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href="https://github.com/nexusosdaily-code/wls-verifier/blob/main/GOVERNANCE.md"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-indigo-300 hover:text-indigo-200 underline underline-offset-2"
              data-testid="link-wls-verifier-governance"
            >
              Handover &amp; Eligibility Rules (GOVERNANCE.md) <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href="https://github.com/nexusosdaily-code/wls-verifier/blob/main/KEYS.md"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-indigo-300 hover:text-indigo-200 underline underline-offset-2"
              data-testid="link-wls-verifier-keys"
            >
              Steward Key Registry (KEYS.md) <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </Card>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3">
        <Card className="bg-slate-900/60 border-slate-700/50 p-3.5">
          <div className="text-lg font-bold font-mono text-cyan-300">{stats.activeOperators}</div>
          <div className="text-[11px] text-slate-400">Active Mirrors &amp; Observers</div>
        </Card>
        <Card className="bg-slate-900/60 border-slate-700/50 p-3.5">
          <div className="text-lg font-bold font-mono text-emerald-300">{stats.matchingPinnedCount}</div>
          <div className="text-[11px] text-slate-400">Matching Pinned Release</div>
        </Card>
        <Card className="bg-slate-900/60 border-slate-700/50 p-3.5">
          <div className="text-lg font-bold font-mono text-amber-300">{fmtSats(stats.totalBountySats)} sats</div>
          <div className="text-[11px] text-slate-400">Verified Bounties ({stats.totalBounties})</div>
        </Card>
      </div>

      {/* Register form */}
      {user && showRegister && (
        <Card className="bg-slate-900/80 border-cyan-500/40 p-5 space-y-4" data-testid="form-register-wls-mirror">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Globe className="w-4 h-4 text-cyan-400" />
              Register Community Mirror or Checkpoint Observer
            </h3>
            <button onClick={() => setShowRegister(false)} className="text-slate-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs text-slate-300">Public HTTPS Mirror URL</Label>
              <Input
                value={mirrorUrl}
                onChange={(e) => setMirrorUrl(e.target.value)}
                placeholder="https://mirror.example.org"
                className="mt-1 bg-slate-950 border-slate-700 text-white text-xs font-mono"
              />
            </div>
            <div>
              <Label className="text-xs text-slate-300">Operator Label (3–60 chars)</Label>
              <Input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Perth Static Mirror"
                className="mt-1 bg-slate-950 border-slate-700 text-white text-xs"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs text-slate-300">Operator Role</Label>
              <select
                value={operatorKind}
                onChange={(e) => setOperatorKind(e.target.value as any)}
                className="mt-1 w-full rounded-md bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white"
              >
                <option value="mirror">Static Verifier Mirror</option>
                <option value="observer">Signed Checkpoint Observer</option>
                <option value="both">Both Mirror &amp; Observer</option>
              </select>
            </div>
            <div>
              <Label className="text-xs text-slate-300">Declared Release Archive SHA-256</Label>
              <Input
                value={declaredReleaseSha256}
                onChange={(e) => setDeclaredReleaseSha256(e.target.value)}
                placeholder="64 lowercase hex characters"
                className="mt-1 bg-slate-950 border-slate-700 text-white text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs text-slate-300">Latest Observed Checkpoint Height (optional)</Label>
              <Input
                type="number"
                min={0}
                value={checkpointHeight}
                onChange={(e) => setCheckpointHeight(e.target.value)}
                placeholder="e.g. 42"
                className="mt-1 bg-slate-950 border-slate-700 text-white text-xs font-mono"
              />
            </div>
            <div>
              <Label className="text-xs text-slate-300">Latest Checkpoint Hash (optional, 64 hex)</Label>
              <Input
                value={checkpointHash}
                onChange={(e) => setCheckpointHash(e.target.value)}
                placeholder="64 lowercase hex characters"
                className="mt-1 bg-slate-950 border-slate-700 text-white text-xs font-mono"
              />
            </div>
          </div>

          <div>
            <Label className="text-xs text-slate-300">Honest Operator Disclosure (e.g. independent vs same-account mirror)</Label>
            <Input
              value={operatorDisclosure}
              onChange={(e) => setOperatorDisclosure(e.target.value)}
              className="mt-1 bg-slate-950 border-slate-700 text-white text-xs"
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="text-[11px] text-slate-400">
              Bounty wallet (address-only): <span className="font-mono text-slate-200">{mineQuery.data?.walletAddress ?? "—"}</span>
            </div>
            <Button
              size="sm"
              disabled={!mirrorUrl.trim() || !label.trim() || registerMut.isPending}
              onClick={() => registerMut.mutate()}
              className="bg-cyan-600 hover:bg-cyan-700 text-white"
            >
              {registerMut.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> : null}
              Register Operator
            </Button>
          </div>
        </Card>
      )}

      {/* Sponsor bounty flow */}
      {bountyFlow && (
        <Card className="bg-slate-900 border-amber-500/40 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-amber-300 flex items-center gap-1.5">
                <Zap className="w-4 h-4" />
                Sponsor Sats Bounty: {bountyFlow.operator.label}
              </div>
              <div className="text-[11px] text-slate-400 font-mono">
                To operator wallet: {bountyFlow.operator.operatorWalletAddress}
              </div>
            </div>
            <button onClick={() => setBountyFlow(null)} className="text-slate-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>

          {bountyFlow.step === "input" && (
            <div className="space-y-3">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs text-slate-300">Bounty Amount (sats)</Label>
                  <Input
                    type="number"
                    min={1}
                    value={bountyFlow.sats}
                    onChange={(e) => setBountyFlow({ ...bountyFlow, sats: e.target.value, error: undefined })}
                    className="mt-1 bg-slate-950 border-slate-700 text-white font-mono text-sm"
                  />
                </div>
                <div>
                  <Label className="text-xs text-slate-300">Public Bounty Note</Label>
                  <Input
                    value={bountyFlow.note}
                    onChange={(e) => setBountyFlow({ ...bountyFlow, note: e.target.value, error: undefined })}
                    className="mt-1 bg-slate-950 border-slate-700 text-white text-xs"
                  />
                </div>
              </div>
              {bountyFlow.error && <div className="text-xs text-red-400">{bountyFlow.error}</div>}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setBountyFlow(null)}>Cancel</Button>
                <Button
                  size="sm"
                  disabled={busyAction === "quote"}
                  onClick={requestBountyQuote}
                  className="bg-amber-600 hover:bg-amber-700 text-white"
                >
                  {busyAction === "quote" ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> : null}
                  Preview Exact Quote
                </Button>
              </div>
            </div>
          )}

          {bountyFlow.step === "quoted" && bountyFlow.quoteSummary && (
            <div className="space-y-3">
              <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 text-xs space-y-1.5 font-mono">
                <div className="flex justify-between"><span className="text-slate-400">Operator Wallet:</span><span className="text-white">{bountyFlow.quoteSummary.to}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Bounty:</span><span className="text-amber-300">{fmtSats(bountyFlow.quoteSummary.amountUnits)} sats</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Fee:</span><span className="text-slate-200">{bountyFlow.quoteSummary.feeUnits} sats</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Note:</span><span className="text-slate-200">{bountyFlow.note}</span></div>
              </div>
              {bountyFlow.error && <div className="text-xs text-red-400">{bountyFlow.error}</div>}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setBountyFlow({ ...bountyFlow, step: "input" })}>Back</Button>
                <Button
                  size="sm"
                  disabled={busyAction === "post"}
                  onClick={confirmAndRecordBounty}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  {busyAction === "post" ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> : null}
                  Confirm &amp; Send {fmtSats(bountyFlow.quoteSummary.amountUnits)} sats
                </Button>
              </div>
            </div>
          )}

          {bountyFlow.step === "done" && bountyFlow.receiptId && (
            <div className="space-y-3">
              <div className="rounded-lg bg-emerald-950/40 border border-emerald-500/40 p-3 text-xs space-y-1.5">
                <div className="flex items-center gap-1.5 text-emerald-300 font-semibold">
                  <CheckCircle2 className="w-4 h-4" />
                  Verified mirror bounty recorded (Block #{bountyFlow.blockNumber ?? "—"})
                </div>
                <div className="font-mono text-slate-300 break-all">Receipt ID: {bountyFlow.receiptId}</div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyAction === `portable-proof:${bountyFlow.receiptId}`}
                  onClick={() => downloadReceiptArtifact(bountyFlow.receiptId!, "portable-proof")}
                  className="border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 gap-1.5 text-xs"
                >
                  <Download className="w-3.5 h-3.5" /> Download .wlsproof
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyAction === `block-link:${bountyFlow.receiptId}`}
                  onClick={() => downloadReceiptArtifact(bountyFlow.receiptId!, "block-link")}
                  className="border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10 gap-1.5 text-xs"
                >
                  <Download className="w-3.5 h-3.5" /> Download Block Link
                </Button>
                <a
                  href="https://wls-verify.live"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs text-white"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Verify on wls-verify.live
                </a>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Operators list */}
      {publicQuery.isLoading ? (
        <div className="flex items-center gap-2 text-xs text-slate-400 py-8 justify-center">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading community mirrors…
        </div>
      ) : operators.length === 0 ? (
        <Card className="bg-slate-900/50 border-slate-800 p-6 sm:p-8 text-center space-y-4">
          <Globe className="w-8 h-8 text-cyan-400/80 mx-auto" />
          <div className="space-y-1">
            <div className="text-sm font-semibold text-white">No community mirrors registered yet</div>
            <p className="text-xs text-slate-400 max-w-lg mx-auto">
              Anyone can host a static verifier mirror or checkpoint observer and earn community sats bounties in 3 steps:
            </p>
          </div>
          <div className="grid sm:grid-cols-3 gap-2.5 text-left max-w-2xl mx-auto">
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3 space-y-1">
              <div className="text-[11px] font-semibold text-cyan-300">1. Follow Section 08</div>
              <p className="text-[11px] text-slate-400">Open wls-verify.live and download the static verifier files for your host.</p>
            </div>
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3 space-y-1">
              <div className="text-[11px] font-semibold text-emerald-300">2. Match Pinned SHA-256</div>
              <p className="text-[11px] text-slate-400">Confirm your mirror serves the exact pinned release archive SHA-256.</p>
            </div>
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3 space-y-1">
              <div className="text-[11px] font-semibold text-amber-300">3. Register &amp; Receive Sats</div>
              <p className="text-[11px] text-slate-400">Register your HTTPS mirror URL here so sponsors can send verified bounties.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <a href="https://wls-verify.live" target="_blank" rel="noopener noreferrer">
              <Button size="sm" className="bg-cyan-600 hover:bg-cyan-700 text-white gap-1.5" data-testid="button-open-mirror-guide">
                <ExternalLink className="w-3.5 h-3.5" /> Open Mirror Guide (wls-verify.live)
              </Button>
            </a>
            {pinnedSha && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => { navigator.clipboard?.writeText(pinnedSha); toast({ title: "Copied pinned RELEASE_SHA256" }); }}
                className="border-slate-700 text-slate-200 hover:bg-slate-800 gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" /> Copy Pinned SHA-256
              </Button>
            )}
            {user ? (
              <Button
                size="sm"
                variant="outline"
                onClick={openRegisterForm}
                className="border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10 gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Register Mirror / Observer
              </Button>
            ) : (
              <Link href="/auth">
                <Button size="sm" variant="outline" className="border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10">
                  Sign in to Register
                </Button>
              </Link>
            )}
          </div>
        </Card>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {operators.map((op) => {
            const isMine = myActiveIds.has(op.id);
            return (
              <Card key={op.id} className="bg-slate-900/70 border-slate-700/60 p-4 flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-white">{op.label}</h4>
                      <a
                        href={op.mirrorUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-mono text-cyan-300 hover:underline inline-flex items-center gap-1"
                      >
                        {op.mirrorUrl} <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    {op.matchesPinnedRelease ? (
                      <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px] shrink-0">
                        <ShieldCheck className="w-2.5 h-2.5 mr-1" /> Pinned Match
                      </Badge>
                    ) : (
                      <Badge className="bg-amber-500/15 text-amber-300 border-amber-500/30 text-[10px] shrink-0">
                        <AlertTriangle className="w-2.5 h-2.5 mr-1" /> Older Release
                      </Badge>
                    )}
                  </div>

                  <p className="text-xs text-slate-300">{op.operatorDisclosure}</p>

                  <div className="rounded bg-slate-950/70 border border-slate-800/80 p-2.5 text-[11px] font-mono space-y-1 text-slate-400">
                    <div className="flex justify-between">
                      <span>Role:</span>
                      <span className="text-slate-200 uppercase">{op.operatorKind}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Declared Release:</span>
                      <span className="text-slate-200">{shortHex(op.declaredReleaseSha256, 10)}</span>
                    </div>
                    {op.latestCheckpointHeight !== null && op.latestCheckpointHash && (
                      <div className="flex justify-between">
                        <span>Checkpoint #{op.latestCheckpointHeight}:</span>
                        <span className="text-slate-200">{shortHex(op.latestCheckpointHash, 10)}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span>Operator Wallet:</span>
                      <span className="text-cyan-300">{shortHex(op.operatorWalletAddress, 10)}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
                  <div className="text-[11px] text-slate-400">
                    <span className="text-amber-300 font-mono font-semibold">{fmtSats(op.verifiedBountySats)} sats</span>{" "}
                    ({op.verifiedBountiesCount} bounties)
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isMine && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={retireMut.isPending}
                        onClick={() => retireMut.mutate(op.id)}
                        className="text-slate-400 hover:text-red-300 h-8 px-2 text-xs"
                      >
                        <Archive className="w-3.5 h-3.5 mr-1" /> Retire
                      </Button>
                    )}
                    {user && !isMine && (
                      <Button
                        size="sm"
                        onClick={() => startBountyFlow(op)}
                        className="bg-amber-600 hover:bg-amber-700 text-white h-8 text-xs gap-1"
                      >
                        <Zap className="w-3.5 h-3.5" /> Sponsor Bounty
                      </Button>
                    )}
                    {!user && (
                      <Link href="/auth" className="text-xs text-cyan-300 underline">
                        Sign in to sponsor
                      </Link>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Multi-Operator Release Co-Signing (Governance Step 1) */}
      {(() => {
        const myActiveOps = (mineQuery.data?.myOperators ?? []).filter((o) => o.status === "active");
        const cosignData = cosignsQuery.data;
        const cosigns = cosignData?.cosigns ?? [];
        const releases = cosignData?.releases ?? [];
        const openCosignForm = () => {
          if (!cosignOperatorId && myActiveOps.length > 0) setCosignOperatorId(myActiveOps[0].id);
          setShowCosignForm((v) => !v);
        };
        const downloadBundle = () => {
          const bundle = {
            schema: "WLS-VERIFIER-COSIGN-BUNDLE/1",
            exportedAt: new Date().toISOString(),
            pinnedReleaseSha256: cosignData?.pinnedReleaseSha256 ?? pinnedSha,
            disclosure: cosignData?.disclosure ?? "",
            releases,
            cosigns,
          };
          downloadJsonFile("wls-verifier-release-cosigns.json", JSON.stringify(bundle, null, 2));
        };

        return (
          <Card className="bg-slate-900/75 border-indigo-500/35 p-4 space-y-4" data-testid="card-wls-release-cosigns">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-indigo-300 font-semibold text-sm">
                  <CheckCircle2 className="w-4 h-4" />
                  Multi-Operator Release Co-Signing
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Registered mirror and observer operators can independently rebuild{" "}
                  <span className="font-mono text-indigo-200">wls-verify.live</span> from source and submit their rebuilt
                  SHA-256 below. Strictly limited to <strong className="text-white">one co-signature per person per release</strong>{" "}
                  — matching and divergent hashes are both shown publicly.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={downloadBundle}
                  className="border-slate-700 text-slate-200 hover:bg-slate-800 gap-1.5 text-xs"
                  data-testid="button-download-cosign-bundle"
                >
                  <Download className="w-3.5 h-3.5" />
                  Attestation Bundle (.json)
                </Button>
                {user && myActiveOps.length > 0 ? (
                  <Button
                    size="sm"
                    onClick={openCosignForm}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white gap-1.5 text-xs"
                    data-testid="button-open-cosign-form"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Co-Sign Release Build
                  </Button>
                ) : user ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={openRegisterForm}
                    className="border-indigo-500/40 text-indigo-200 hover:bg-indigo-950/40 text-xs"
                    data-testid="button-register-before-cosign"
                  >
                    Register Mirror First
                  </Button>
                ) : (
                  <Link href="/auth">
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-indigo-500/40 text-indigo-200 hover:bg-indigo-950/40 text-xs"
                    >
                      Sign in to Co-Sign
                    </Button>
                  </Link>
                )}
              </div>
            </div>

            {/* Co-sign submission form */}
            {showCosignForm && user && myActiveOps.length > 0 && (
              <div className="rounded-lg bg-slate-950/80 border border-indigo-500/40 p-4 space-y-3" data-testid="form-wls-release-cosign">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-indigo-200">
                    Submit Independent Rebuild Attestation (1 per account per release)
                  </div>
                  <button onClick={() => setShowCosignForm(false)} className="text-slate-400 hover:text-white">
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs text-slate-300">Release Tag</Label>
                    <Input
                      value={cosignReleaseTag}
                      onChange={(e) => setCosignReleaseTag(e.target.value)}
                      placeholder="wls-verifier-2026-12"
                      className="bg-slate-900 border-slate-700 text-white font-mono text-xs"
                      data-testid="input-cosign-release-tag"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-slate-300">Your Active Mirror / Observer</Label>
                    <select
                      value={cosignOperatorId || myActiveOps[0]?.id || ""}
                      onChange={(e) => setCosignOperatorId(e.target.value)}
                      className="w-full h-9 rounded-md bg-slate-900 border border-slate-700 text-white text-xs px-2.5"
                      data-testid="select-cosign-operator"
                    >
                      {myActiveOps.map((op) => (
                        <option key={op.id} value={op.id}>
                          {op.label} ({op.mirrorUrl})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs text-slate-300">Your Independently Rebuilt SHA-256 (64 hex)</Label>
                    {pinnedSha && (
                      <button
                        type="button"
                        onClick={() => setCosignRebuiltSha(pinnedSha)}
                        className="text-[11px] text-indigo-300 hover:underline"
                      >
                        Matches pinned? Copy pinned SHA-256
                      </button>
                    )}
                  </div>
                  <Input
                    value={cosignRebuiltSha}
                    onChange={(e) => setCosignRebuiltSha(e.target.value)}
                    placeholder="Paste the 64-character SHA-256 output from your local rebuild..."
                    className="bg-slate-900 border-slate-700 text-white font-mono text-xs"
                    data-testid="input-cosign-sha256"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs text-slate-300">Build Environment</Label>
                    <Input
                      value={cosignBuildEnv}
                      onChange={(e) => setCosignBuildEnv(e.target.value)}
                      placeholder="e.g. Ubuntu 24.04 · Node 22.23.4 · clean clone"
                      className="bg-slate-900 border-slate-700 text-white text-xs"
                      data-testid="input-cosign-build-env"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-slate-300">Verification Notes (optional)</Label>
                    <Input
                      value={cosignNotes}
                      onChange={(e) => setCosignNotes(e.target.value)}
                      placeholder="e.g. Verified offline archive & Section 08 self-check"
                      className="bg-slate-900 border-slate-700 text-white text-xs"
                      data-testid="input-cosign-notes"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setShowCosignForm(false)}
                    className="text-slate-400 hover:text-white text-xs"
                  >
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    disabled={cosignMut.isPending}
                    onClick={() => cosignMut.mutate()}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs gap-1.5"
                    data-testid="button-submit-cosign"
                  >
                    {cosignMut.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                    Record Co-Signature
                  </Button>
                </div>
              </div>
            )}

            {/* Release quorum summary pills */}
            {releases.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {releases.map((rel) => (
                  <div
                    key={rel.releaseTag}
                    className="rounded-lg bg-slate-950/70 border border-slate-800 p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-white">{rel.releaseTag}</span>
                      <div className="flex items-center gap-1.5">
                        <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px]">
                          {rel.matchingPinnedCount} matching pinned
                        </Badge>
                        {rel.divergentHashCount > 0 && (
                          <Badge className="bg-amber-500/15 text-amber-300 border-amber-500/30 text-[10px]">
                            {rel.divergentHashCount} divergent
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {rel.totalCosigns} distinct operator {rel.totalCosigns === 1 ? "account" : "accounts"} co-signed
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Public co-signature log */}
            {cosigns.length === 0 ? (
              <div className="rounded-lg bg-slate-950/50 border border-slate-800/80 p-4 text-center text-xs text-slate-400">
                No release co-signatures recorded yet. Register an active mirror or observer above, rebuild{" "}
                <span className="font-mono text-slate-200">wls-verify.live</span> locally, and submit the first independent
                SHA-256 attestation.
              </div>
            ) : (
              <div className="space-y-2">
                {cosigns.map((cs) => (
                  <div
                    key={cs.id}
                    className="rounded-lg bg-slate-950/60 border border-slate-800 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    data-testid={`cosign-row-${cs.id}`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-indigo-200">{cs.releaseTag}</span>
                        <span className="text-xs text-white font-medium">{cs.operatorLabel}</span>
                        {cs.matchesPinnedRelease ? (
                          <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px]">
                            MATCHES PINNED
                          </Badge>
                        ) : (
                          <Badge className="bg-amber-500/15 text-amber-300 border-amber-500/30 text-[10px]">
                            DIVERGENT HASH
                          </Badge>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5">
                        <span>Rebuilt: <span className="text-slate-200">{shortHex(cs.rebuiltReleaseSha256, 10)}</span></span>
                        <span>Wallet: <span className="text-cyan-300">{shortHex(cs.operatorWalletAddress, 8)}</span></span>
                        <span>Attestation: <span className="text-slate-300">{shortHex(cs.attestationSha256, 8)}</span></span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Env: {cs.buildEnvironment}{cs.notes ? ` · ${cs.notes}` : ""}
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-500 shrink-0">
                      {new Date(cs.cosignedAt).toLocaleDateString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        );
      })()}

      <WlsDeviceSignerPanel />
    </div>
  );
}
