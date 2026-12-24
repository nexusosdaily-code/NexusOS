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
  Sparkles, Zap, CheckCircle2, ShieldCheck, Plus, X, Download,
  ExternalLink, Archive, Cpu, Copy, Loader2, RefreshCw,
} from "lucide-react";

interface PublicBuilderAppReceipt {
  receiptId: string;
  payerWalletAddress: string;
  amountSats: string;
  kind: "purchase" | "tip";
  recordedAt: string;
}

interface PublicBuilderApp {
  id: string;
  buildId: string;
  builderWalletAddress: string;
  profile: string;
  programDigest: string;
  resultDigest: string;
  cycles: number;
  publicBlockId: string | null;
  title: string;
  description: string;
  priceSats: string;
  status: "active" | "archived";
  createdAt: string;
  verifiedPaymentsCount: number;
  verifiedSatsEarned: string;
  recentReceipts: PublicBuilderAppReceipt[];
}

interface EligibleBuilderBuild {
  id: string;
  profile: string;
  programDigest: string;
  resultDigest: string;
  cycles: number;
  publicBlockId: string | null;
  recordedAt: string;
}

interface PaymentFlowState {
  app: PublicBuilderApp;
  sats: string;
  kind: "purchase" | "tip";
  step: "input" | "quoted" | "done";
  quoteId?: string;
  requestId?: string;
  quoteSummary?: { from: string; to: string; amountUnits: string; feeUnits: string; notice?: string };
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

export function WlsBuilderAppsTab() {
  const { user } = useAuth() as any;
  const { toast } = useToast();
  const qc = useQueryClient();

  const initialParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const [showPublish, setShowPublish] = useState(() => initialParams?.get("publish") === "1");
  const [selectedBuildId, setSelectedBuildId] = useState(() => initialParams?.get("buildId") ?? "");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priceSats, setPriceSats] = useState("1000");

  const [payFlow, setPayFlow] = useState<PaymentFlowState | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const publicQuery = useQuery<{
    apps: PublicBuilderApp[];
    stats: { activeApps: number; totalPayments: number; totalSatsEarned: string };
  }>({
    queryKey: ["/api/wls-apps"],
    queryFn: async () => {
      const res = await fetch("/api/wls-apps", { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) throw new Error("Could not load WLS Builder Apps");
      return res.json();
    },
    refetchInterval: 20_000,
  });

  const mineQuery = useQuery<{
    walletAddress: string | null;
    myApps: PublicBuilderApp[];
    eligibleBuilds: EligibleBuilderBuild[];
  }>({
    queryKey: ["/api/wls-apps/mine"],
    enabled: !!user?.id,
    queryFn: async () => {
      const res = await fetch("/api/wls-apps/mine", { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) throw new Error("Could not load your builds");
      return res.json();
    },
  });

  const publishMut = useMutation({
    mutationFn: async () => {
      const parsedPrice = Number.parseInt(priceSats.trim() || "0", 10);
      if (!Number.isInteger(parsedPrice) || parsedPrice < 0) {
        throw new Error("Enter a whole number of sats (0 for Free with tips)");
      }
      const res = await fetch("/api/wls-apps", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          buildId: selectedBuildId,
          title: title.trim(),
          description: description.trim(),
          priceSats: parsedPrice,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not publish app");
      return body;
    },
    onSuccess: () => {
      toast({ title: "WLS App published", description: "Your verified WavelengthScript build is now live for sats payments and tips." });
      setShowPublish(false);
      setSelectedBuildId("");
      setTitle("");
      setDescription("");
      setPriceSats("1000");
      qc.invalidateQueries({ queryKey: ["/api/wls-apps"] });
      qc.invalidateQueries({ queryKey: ["/api/wls-apps/mine"] });
    },
    onError: (err: any) => {
      toast({ title: "Publish failed", description: err.message, variant: "destructive" });
    },
  });

  const archiveMut = useMutation({
    mutationFn: async (appId: string) => {
      const res = await fetch(`/api/wls-apps/${encodeURIComponent(appId)}/archive`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not archive app");
      return body;
    },
    onSuccess: () => {
      toast({ title: "App archived", description: "Removed from active listings. Historical verified receipts remain intact." });
      qc.invalidateQueries({ queryKey: ["/api/wls-apps"] });
      qc.invalidateQueries({ queryKey: ["/api/wls-apps/mine"] });
    },
    onError: (err: any) => {
      toast({ title: "Archive failed", description: err.message, variant: "destructive" });
    },
  });

  const startPayFlow = (app: PublicBuilderApp) => {
    const listed = BigInt(app.priceSats || "0");
    setPayFlow({
      app,
      sats: listed > 0n ? app.priceSats : "500",
      kind: listed > 0n ? "purchase" : "tip",
      step: "input",
    });
  };

  const requestQuote = async () => {
    if (!payFlow || !user?.id) return;
    const trimmed = payFlow.sats.trim();
    if (!/^[1-9][0-9]*$/.test(trimmed)) {
      setPayFlow({ ...payFlow, error: "Enter a whole number of sats greater than 0." });
      return;
    }
    const listed = BigInt(payFlow.app.priceSats || "0");
    if (payFlow.kind === "purchase" && BigInt(trimmed) < listed) {
      setPayFlow({ ...payFlow, error: `Amount must be at least ${fmtSats(payFlow.app.priceSats)} sats.` });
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
            recipient: payFlow.app.builderWalletAddress,
            amountUnits: trimmed,
          },
          confirmPublic: true,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not quote sats transfer");
      setPayFlow({
        ...payFlow,
        step: "quoted",
        quoteId: body.quoteId,
        requestId: crypto.randomUUID(),
        quoteSummary: {
          from: body.from || body.plan?.from || "Your wallet",
          to: payFlow.app.builderWalletAddress,
          amountUnits: trimmed,
          feeUnits: body.feeUnits ?? "0",
          notice: body.notice,
        },
        error: undefined,
      });
    } catch (err: any) {
      setPayFlow({ ...payFlow, error: err.message || "Quote failed" });
    } finally {
      setBusyAction(null);
    }
  };

  const confirmAndRecord = async () => {
    if (!payFlow || !user?.id || !payFlow.quoteId || !payFlow.requestId) return;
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
          quoteId: payFlow.quoteId,
          requestId: payFlow.requestId,
          confirmPublic: true,
        }),
      });
      const postBody = await postRes.json().catch(() => ({}));
      if (!postRes.ok || postBody.outcome !== "posted" || !postBody.receiptId) {
        throw new Error(postBody.error || postBody.reason || "Transfer was not posted");
      }

      const linkRes = await fetch(`/api/wls-apps/${encodeURIComponent(payFlow.app.id)}/record-payment`, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          receiptId: postBody.receiptId,
          kind: payFlow.kind,
        }),
      });
      const linkBody = await linkRes.json().catch(() => ({}));
      if (!linkRes.ok) {
        throw new Error(linkBody.error || `Sats sent (receipt ${postBody.receiptId}), but linking failed — you can retry safely.`);
      }

      setPayFlow({
        ...payFlow,
        step: "done",
        receiptId: postBody.receiptId,
        blockNumber: postBody.blockNumber,
        error: undefined,
      });
      toast({ title: "Verified sats payment recorded", description: `Receipt ${shortHex(postBody.receiptId, 8)} ready for offline verification.` });
      qc.invalidateQueries({ queryKey: ["/api/wls-apps"] });
      qc.invalidateQueries({ queryKey: ["/api/wls-apps/mine"] });
    } catch (err: any) {
      setPayFlow({ ...payFlow, error: err.message || "Payment failed" });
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
        downloadJsonFile(`wls-app-payment-${receiptId.slice(0, 8)}.wlsproof`, JSON.stringify(body.proof, null, 2));
      } else {
        downloadJsonFile(`wls-app-payment-${receiptId.slice(0, 8)}.block-link.json`, body.link);
      }
    } catch (err: any) {
      toast({ title: "Export failed", description: err.message, variant: "destructive" });
    } finally {
      setBusyAction(null);
    }
  };

  const apps = publicQuery.data?.apps ?? [];
  const stats = publicQuery.data?.stats ?? { activeApps: 0, totalPayments: 0, totalSatsEarned: "0" };
  const myApps = mineQuery.data?.myApps ?? [];
  const eligibleBuilds = mineQuery.data?.eligibleBuilds ?? [];
  const myActiveIds = new Set(myApps.filter((a) => a.status === "active").map((a) => a.id));

  return (
    <div className="space-y-5" data-testid="wls-builder-apps-tab">
      {/* Honest summary banner */}
      <Card className="bg-emerald-950/25 border-emerald-500/30 p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-emerald-300 font-semibold text-sm">
              <Sparkles className="w-4 h-4" />
              Verified WavelengthScript Builder Apps — Earn Sats Directly
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Builders publish verified WavelengthScript builds and earn sats directly from buyers and supporters.
              Every payment runs through our verified internal sats transfer workflow and produces a signed{" "}
              <span className="font-mono text-emerald-200">.wlsproof</span> + block link anyone can check offline on{" "}
              <a
                href="https://wls-verify.live"
                target="_blank"
                rel="noopener noreferrer"
                className="text-emerald-300 underline hover:text-emerald-200"
              >
                wls-verify.live
              </a>.
            </p>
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
                onClick={() => setShowPublish((v) => !v)}
                className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
                data-testid="button-publish-wls-app"
              >
                <Plus className="w-3.5 h-3.5" />
                Publish Verified Build
              </Button>
            ) : (
              <Link href="/auth">
                <Button
                  size="sm"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
                  data-testid="button-signin-publish-wls-app"
                >
                  Sign in to Publish
                </Button>
              </Link>
            )}
          </div>
        </div>
      </Card>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3">
        <Card className="bg-slate-900/60 border-slate-700/50 p-3.5">
          <div className="text-lg font-bold font-mono text-emerald-300">{stats.activeApps}</div>
          <div className="text-[11px] text-slate-400">Verified WLS Apps</div>
        </Card>
        <Card className="bg-slate-900/60 border-slate-700/50 p-3.5">
          <div className="text-lg font-bold font-mono text-cyan-300">{stats.totalPayments}</div>
          <div className="text-[11px] text-slate-400">Verified Payments</div>
        </Card>
        <Card className="bg-slate-900/60 border-slate-700/50 p-3.5">
          <div className="text-lg font-bold font-mono text-amber-300">{fmtSats(stats.totalSatsEarned)} sats</div>
          <div className="text-[11px] text-slate-400">Verified Builder Earnings</div>
        </Card>
      </div>

      {/* Publish verified build form */}
      {user && showPublish && (
        <Card className="bg-slate-900/80 border-emerald-500/40 p-5 space-y-4" data-testid="form-publish-wls-app">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Cpu className="w-4 h-4 text-emerald-400" />
              Publish One of Your Verified WLS Builds
            </h3>
            <button onClick={() => setShowPublish(false)} className="text-slate-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>

          {eligibleBuilds.length === 0 ? (
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-4 text-xs text-slate-300 space-y-2">
              <p>You do not have an unlisted verified WavelengthScript build yet.</p>
              <Link href="/ce-se-pipeline" className="inline-flex items-center gap-1.5 text-emerald-300 underline font-medium">
                Run & record a verified build in the CE-SE Pipeline →
              </Link>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <Label className="text-xs text-slate-300">Select Verified Build</Label>
                <select
                  value={selectedBuildId}
                  onChange={(e) => setSelectedBuildId(e.target.value)}
                  className="mt-1 w-full rounded-md bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white font-mono"
                  data-testid="select-wls-build"
                >
                  <option value="">Choose a verified build receipt…</option>
                  {eligibleBuilds.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.profile} · {b.cycles} cycles · prog {shortHex(b.programDigest, 8)}
                      {b.publicBlockId ? " · Public Block" : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs text-slate-300">App Title (3–80 chars)</Label>
                  <Input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Spectral Checksum Calculator"
                    className="mt-1 bg-slate-950 border-slate-700 text-white text-xs"
                    data-testid="input-wls-app-title"
                  />
                </div>
                <div>
                  <Label className="text-xs text-slate-300">Price in Sats (0 = Free, tips welcome)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={10000000}
                    value={priceSats}
                    onChange={(e) => setPriceSats(e.target.value)}
                    className="mt-1 bg-slate-950 border-slate-700 text-white text-xs font-mono"
                    data-testid="input-wls-app-price"
                  />
                </div>
              </div>

              <div>
                <Label className="text-xs text-slate-300">What does your WLS app do? (10–400 chars)</Label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={3}
                  placeholder="Describe what users get, what inputs it runs on, and why it is useful."
                  className="mt-1 w-full rounded-md bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white"
                  data-testid="input-wls-app-description"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="text-[11px] text-slate-400">
                  Payout wallet (address-only):{" "}
                  <span className="font-mono text-slate-200">{mineQuery.data?.walletAddress ?? "—"}</span>
                </div>
                <Button
                  size="sm"
                  disabled={!selectedBuildId || publishMut.isPending}
                  onClick={() => publishMut.mutate()}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  data-testid="button-submit-wls-app"
                >
                  {publishMut.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> : null}
                  Publish App
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Payment / Tip modal panel */}
      {payFlow && (
        <Card className="bg-slate-900 border-amber-500/40 p-5 space-y-4" data-testid="panel-wls-app-payment">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-amber-300 flex items-center gap-1.5">
                <Zap className="w-4 h-4" />
                {payFlow.kind === "purchase" ? "Buy" : "Tip Builder"}: {payFlow.app.title}
              </div>
              <div className="text-[11px] text-slate-400 font-mono">
                To builder wallet: {payFlow.app.builderWalletAddress}
              </div>
            </div>
            <button onClick={() => setPayFlow(null)} className="text-slate-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>

          {payFlow.step === "input" && (
            <div className="space-y-3">
              <div>
                <Label className="text-xs text-slate-300">
                  {payFlow.kind === "purchase" ? "Amount (sats)" : "Tip Amount (sats)"}
                </Label>
                <Input
                  type="number"
                  min={payFlow.kind === "purchase" ? Number(payFlow.app.priceSats) : 1}
                  value={payFlow.sats}
                  onChange={(e) => setPayFlow({ ...payFlow, sats: e.target.value, error: undefined })}
                  className="mt-1 bg-slate-950 border-slate-700 text-white font-mono text-sm"
                />
              </div>
              <p className="text-[11px] text-slate-400">
                Uses our verified internal sats transfer workflow. A public address-only record is written to the monetary chain;
                both you and the builder can export a signed <span className="font-mono">.wlsproof</span> to verify offline on{" "}
                <span className="font-mono">wls-verify.live</span>.
              </p>
              {payFlow.error && <div className="text-xs text-red-400">{payFlow.error}</div>}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setPayFlow(null)}>Cancel</Button>
                <Button
                  size="sm"
                  disabled={busyAction === "quote"}
                  onClick={requestQuote}
                  className="bg-amber-600 hover:bg-amber-700 text-white"
                >
                  {busyAction === "quote" ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> : null}
                  Preview Exact Quote
                </Button>
              </div>
            </div>
          )}

          {payFlow.step === "quoted" && payFlow.quoteSummary && (
            <div className="space-y-3">
              <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 text-xs space-y-1.5 font-mono">
                <div className="flex justify-between"><span className="text-slate-400">Recipient:</span><span className="text-white">{payFlow.quoteSummary.to}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Amount:</span><span className="text-amber-300">{fmtSats(payFlow.quoteSummary.amountUnits)} sats</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Fee:</span><span className="text-slate-200">{payFlow.quoteSummary.feeUnits} sats</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Settlement:</span><span className="text-emerald-300">Internal sats ledger + .wlsproof</span></div>
              </div>
              {payFlow.error && <div className="text-xs text-red-400">{payFlow.error}</div>}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setPayFlow({ ...payFlow, step: "input" })}>Back</Button>
                <Button
                  size="sm"
                  disabled={busyAction === "post"}
                  onClick={confirmAndRecord}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  {busyAction === "post" ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> : null}
                  Confirm & Send {fmtSats(payFlow.quoteSummary.amountUnits)} sats
                </Button>
              </div>
            </div>
          )}

          {payFlow.step === "done" && payFlow.receiptId && (
            <div className="space-y-3">
              <div className="rounded-lg bg-emerald-950/40 border border-emerald-500/40 p-3 text-xs space-y-1.5">
                <div className="flex items-center gap-1.5 text-emerald-300 font-semibold">
                  <CheckCircle2 className="w-4 h-4" />
                  Verified sats payment recorded (Block #{payFlow.blockNumber ?? "—"})
                </div>
                <div className="font-mono text-slate-300 break-all">Receipt ID: {payFlow.receiptId}</div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyAction === `portable-proof:${payFlow.receiptId}`}
                  onClick={() => downloadReceiptArtifact(payFlow.receiptId!, "portable-proof")}
                  className="border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 gap-1.5 text-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download .wlsproof
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyAction === `block-link:${payFlow.receiptId}`}
                  onClick={() => downloadReceiptArtifact(payFlow.receiptId!, "block-link")}
                  className="border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10 gap-1.5 text-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Block Link
                </Button>
                <a
                  href="https://wls-verify.live"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs text-white"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Verify on wls-verify.live
                </a>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Active WLS Apps list */}
      {publicQuery.isLoading ? (
        <div className="flex items-center gap-2 text-xs text-slate-400 py-8 justify-center">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading verified WLS Builder Apps…
        </div>
      ) : apps.length === 0 ? (
        <Card className="bg-slate-900/50 border-slate-800 p-6 sm:p-8 text-center space-y-4">
          <Cpu className="w-8 h-8 text-emerald-400/80 mx-auto" />
          <div className="space-y-1">
            <div className="text-sm font-semibold text-white">No WLS Builder Apps listed yet</div>
            <p className="text-xs text-slate-400 max-w-lg mx-auto">
              Follow these 3 quick steps to publish your first verified WavelengthScript build and earn sats directly:
            </p>
          </div>
          <div className="grid sm:grid-cols-3 gap-2.5 text-left max-w-2xl mx-auto">
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3 space-y-1">
              <div className="text-[11px] font-semibold text-emerald-300">1. Build in CE-SE Pipeline</div>
              <p className="text-[11px] text-slate-400">Open the CE-SE Pipeline or WavelengthScript Lab and compile your program.</p>
            </div>
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3 space-y-1">
              <div className="text-[11px] font-semibold text-cyan-300">2. Launch &amp; Record Build</div>
              <p className="text-[11px] text-slate-400">Click Launch Build to save a verified build receipt, then click List on Marketplace.</p>
            </div>
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3 space-y-1">
              <div className="text-[11px] font-semibold text-amber-300">3. Set Price &amp; Earn Sats</div>
              <p className="text-[11px] text-slate-400">Pick your build, set a sats price (or Free with tips), and publish live.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <Link href="/ce-se-pipeline">
              <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5" data-testid="button-open-ce-se-pipeline">
                <Cpu className="w-3.5 h-3.5" /> Open CE-SE Pipeline →
              </Button>
            </Link>
            <Link href="/wavelength-lang">
              <Button size="sm" variant="outline" className="border-slate-700 text-slate-200 hover:bg-slate-800 gap-1.5">
                WavelengthScript Lab
              </Button>
            </Link>
            {user ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setShowPublish(true)}
                className="border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Publish Verified Build
              </Button>
            ) : (
              <Link href="/auth">
                <Button size="sm" variant="outline" className="border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10">
                  Sign in to Publish
                </Button>
              </Link>
            )}
          </div>
        </Card>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {apps.map((app) => {
            const isFree = BigInt(app.priceSats || "0") === 0n;
            const isMine = myActiveIds.has(app.id);
            return (
              <Card key={app.id} className="bg-slate-900/70 border-slate-700/60 p-4 flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-white">{app.title}</h4>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px]">
                          <ShieldCheck className="w-2.5 h-2.5 mr-1" />{app.profile} · {app.cycles} cycles
                        </Badge>
                        {app.publicBlockId && (
                          <Badge className="bg-cyan-500/15 text-cyan-300 border-cyan-500/30 text-[10px]">
                            Public Block
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-bold font-mono text-amber-300">
                        {isFree ? "Free" : `${fmtSats(app.priceSats)} sats`}
                      </div>
                      <div className="text-[10px] text-slate-500">{isFree ? "Tips welcome" : "Verified sats"}</div>
                    </div>
                  </div>

                  <p className="text-xs text-slate-300 leading-relaxed">{app.description}</p>

                  <div className="rounded bg-slate-950/70 border border-slate-800/80 p-2.5 text-[11px] font-mono space-y-1 text-slate-400">
                    <div className="flex items-center justify-between gap-2">
                      <span>Program SHA-256:</span>
                      <button
                        onClick={() => {
                          navigator.clipboard?.writeText(app.programDigest);
                          toast({ title: "Copied program digest" });
                        }}
                        className="text-slate-200 hover:text-emerald-300 inline-flex items-center gap-1"
                      >
                        {shortHex(app.programDigest, 10)} <Copy className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>Result SHA-256:</span>
                      <span className="text-slate-200">{shortHex(app.resultDigest, 10)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>Builder Wallet:</span>
                      <span className="text-cyan-300">{shortHex(app.builderWalletAddress, 10)}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
                  <div className="text-[11px] text-slate-400">
                    <span className="text-emerald-300 font-mono font-semibold">{fmtSats(app.verifiedSatsEarned)} sats</span>{" "}
                    earned ({app.verifiedPaymentsCount} verified)
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isMine && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={archiveMut.isPending}
                        onClick={() => archiveMut.mutate(app.id)}
                        className="text-slate-400 hover:text-red-300 h-8 px-2 text-xs"
                      >
                        <Archive className="w-3.5 h-3.5 mr-1" /> Archive
                      </Button>
                    )}
                    {user && !isMine && (
                      <Button
                        size="sm"
                        onClick={() => startPayFlow(app)}
                        className="bg-amber-600 hover:bg-amber-700 text-white h-8 text-xs gap-1"
                        data-testid={`button-pay-wls-app-${app.id}`}
                      >
                        <Zap className="w-3.5 h-3.5" />
                        {isFree ? "Tip Sats" : `Pay ${fmtSats(app.priceSats)} sats`}
                      </Button>
                    )}
                    {!user && (
                      <Link href="/auth" className="text-xs text-cyan-300 underline">
                        Sign in to pay/tip
                      </Link>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
