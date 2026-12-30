import { useState, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  FileCheck2, ShieldCheck, Search, Upload, Download, ExternalLink,
  Copy, Loader2, RefreshCw, CheckCircle2, Lock, Zap,
} from "lucide-react";

interface PublicDocumentProof {
  id: string;
  stamperWalletAddress: string;
  documentSha256: string;
  label: string;
  category: "contract" | "invoice" | "research" | "media" | "dataset" | "other";
  byteSize: number | null;
  receiptId: string;
  feeSats: string;
  visibility: "public" | "unlisted";
  stampedAt: string;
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

function fmtBytes(n: number | null): string {
  if (n === null || n === undefined) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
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

async function sha256FileLocal(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function WlsDocumentProofsTab() {
  const { user } = useAuth() as any;
  const { toast } = useToast();
  const qc = useQueryClient();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const verifyFileInputRef = useRef<HTMLInputElement>(null);
  const [hashing, setHashing] = useState(false);
  const [isDraggingStamp, setIsDraggingStamp] = useState(false);
  const [isDraggingVerify, setIsDraggingVerify] = useState(false);
  const [documentSha256, setDocumentSha256] = useState("");
  const [byteSize, setByteSize] = useState<number | null>(null);
  const [label, setLabel] = useState("");
  const [category, setCategory] = useState<PublicDocumentProof["category"]>("contract");
  const [visibility, setVisibility] = useState<"public" | "unlisted">("public");
  const [feeSats, setFeeSats] = useState("100");

  // Lookup state
  const [lookupSha, setLookupSha] = useState("");
  const [lookupResult, setLookupResult] = useState<{
    documentSha256: string;
    found: boolean;
    proofs: PublicDocumentProof[];
  } | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);

  // Unified quote -> post -> stamp state
  const [step, setStep] = useState<"input" | "quoted" | "done">("input");
  const [quoteId, setQuoteId] = useState<string | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [quoteSummary, setQuoteSummary] = useState<{ to: string; amountUnits: string; feeUnits: string } | null>(null);
  const [stampedProof, setStampedProof] = useState<{ proof: PublicDocumentProof; blockNumber?: number } | null>(null);
  const [flowError, setFlowError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const publicQuery = useQuery<{
    reserveAddress: string;
    minFeeSats: string;
    proofs: PublicDocumentProof[];
    stats: { totalStamps: number; uniqueDocuments: number; totalFeeSats: string };
  }>({
    queryKey: ["/api/wls-proofs"],
    queryFn: async () => {
      const res = await fetch("/api/wls-proofs", { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) throw new Error("Could not load verifiable proofs");
      return res.json();
    },
    refetchInterval: 20_000,
  });

  const reserveAddress = publicQuery.data?.reserveAddress ?? "";
  const minFeeSats = publicQuery.data?.minFeeSats ?? "100";

  const handleLocalFilePick = async (file: File | undefined) => {
    if (!file) return;
    setHashing(true);
    setFlowError(null);
    try {
      const hex = await sha256FileLocal(file);
      setDocumentSha256(hex);
      setByteSize(file.size);
      if (!label.trim()) setLabel(file.name.slice(0, 80));
      setLookupSha(hex);
      toast({
        title: "Hashed locally in your browser",
        description: `SHA-256 ${shortHex(hex, 12)} (${fmtBytes(file.size)}). Your file never left your device.`,
      });
    } catch (err: any) {
      toast({ title: "Could not hash file", description: err.message, variant: "destructive" });
    } finally {
      setHashing(false);
    }
  };

  const runLookup = async (hexInput?: string) => {
    const target = (hexInput ?? lookupSha).trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(target)) {
      toast({ title: "Enter a 64-character SHA-256 hash", variant: "destructive" });
      return;
    }
    setLookupBusy(true);
    try {
      const res = await fetch(`/api/wls-proofs/lookup/${encodeURIComponent(target)}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Lookup failed");
      setLookupResult(body);
    } catch (err: any) {
      toast({ title: "Lookup failed", description: err.message, variant: "destructive" });
    } finally {
      setLookupBusy(false);
    }
  };

  const requestStampQuote = async () => {
    if (!user?.id) return;
    setFlowError(null);
    const sha = documentSha256.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha)) {
      setFlowError("Drop a file or enter a 64-character lowercase SHA-256 fingerprint first.");
      return;
    }
    if (label.trim().length < 3) {
      setFlowError("Add a short label (at least 3 characters).");
      return;
    }
    const satsTrim = feeSats.trim();
    if (!/^[1-9][0-9]*$/.test(satsTrim) || BigInt(satsTrim) < BigInt(minFeeSats)) {
      setFlowError(`Service fee must be at least ${minFeeSats} sats (100% routed to the Public Reserve).`);
      return;
    }
    if (!reserveAddress) {
      setFlowError("Public Reserve address is still loading — try again in a moment.");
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
            recipient: reserveAddress,
            amountUnits: satsTrim,
          },
          confirmPublic: true,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not quote proof stamp fee");
      setQuoteId(body.quoteId);
      setRequestId(crypto.randomUUID());
      setQuoteSummary({ to: reserveAddress, amountUnits: satsTrim, feeUnits: body.feeUnits ?? "0" });
      setStep("quoted");
    } catch (err: any) {
      setFlowError(err.message || "Quote failed");
    } finally {
      setBusyAction(null);
    }
  };

  const confirmAndStamp = async () => {
    if (!user?.id || !quoteId || !requestId) return;
    setFlowError(null);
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
        body: JSON.stringify({ quoteId, requestId, confirmPublic: true }),
      });
      const postBody = await postRes.json().catch(() => ({}));
      if (!postRes.ok || postBody.outcome !== "posted" || !postBody.receiptId) {
        throw new Error(postBody.error || postBody.reason || "Transfer was not posted");
      }

      const stampRes = await fetch("/api/wls-proofs", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentSha256: documentSha256.trim().toLowerCase(),
          label: label.trim(),
          category,
          byteSize,
          visibility,
          receiptId: postBody.receiptId,
        }),
      });
      const stampBody = await stampRes.json().catch(() => ({}));
      if (!stampRes.ok) {
        throw new Error(stampBody.error || `Fee posted (receipt ${postBody.receiptId}), but stamp record failed — you can retry safely.`);
      }

      setStampedProof({ proof: stampBody.proof, blockNumber: postBody.blockNumber });
      setStep("done");
      toast({
        title: "Document proof stamped",
        description: `Anchored to receipt ${shortHex(postBody.receiptId, 8)} and ready for offline verification.`,
      });
      qc.invalidateQueries({ queryKey: ["/api/wls-proofs"] });
    } catch (err: any) {
      setFlowError(err.message || "Stamping failed");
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
        downloadJsonFile(`wls-document-stamp-${receiptId.slice(0, 8)}.wlsproof`, JSON.stringify(body.proof, null, 2));
      } else {
        downloadJsonFile(`wls-document-stamp-${receiptId.slice(0, 8)}.block-link.json`, body.link);
      }
    } catch (err: any) {
      toast({ title: "Export failed", description: err.message, variant: "destructive" });
    } finally {
      setBusyAction(null);
    }
  };

  const proofs = publicQuery.data?.proofs ?? [];
  const stats = publicQuery.data?.stats ?? { totalStamps: 0, uniqueDocuments: 0, totalFeeSats: "0" };

  return (
    <div className="space-y-5" data-testid="wls-document-proofs-tab">
      {/* Honest summary banner */}
      <Card className="bg-violet-950/25 border-violet-500/30 p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-violet-300 font-semibold text-sm">
              <FileCheck2 className="w-4 h-4" />
              Real-World Verifiable Proof Service
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Hash any contract, invoice, photo, or dataset <span className="text-white font-medium">locally in your browser</span> —
              your file never leaves your device. Anchor its SHA-256 fingerprint with a small sats fee (100% routed to the Public Reserve)
              and download a signed <span className="font-mono text-violet-200">.wlsproof</span> + block link anyone can verify offline on{" "}
              <a href="https://wls-verify.live" target="_blank" rel="noopener noreferrer" className="text-violet-300 underline">
                wls-verify.live
              </a>.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => publicQuery.refetch()}
            className="border-slate-700 text-slate-300 hover:bg-slate-800 shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </Button>
        </div>
      </Card>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3">
        <Card className="bg-slate-900/60 border-slate-700/50 p-3.5">
          <div className="text-lg font-bold font-mono text-violet-300">{stats.totalStamps}</div>
          <div className="text-[11px] text-slate-400">Verified Proof Stamps</div>
        </Card>
        <Card className="bg-slate-900/60 border-slate-700/50 p-3.5">
          <div className="text-lg font-bold font-mono text-cyan-300">{stats.uniqueDocuments}</div>
          <div className="text-[11px] text-slate-400">Unique Document Hashes</div>
        </Card>
        <Card className="bg-slate-900/60 border-slate-700/50 p-3.5">
          <div className="text-lg font-bold font-mono text-amber-300">{fmtSats(stats.totalFeeSats)} sats</div>
          <div className="text-[11px] text-slate-400">Contributed to Public Reserve</div>
        </Card>
      </div>

      {/* Browser-local file hasher + Verify / Stamp workspace */}
      <div className="grid lg:grid-cols-2 gap-4">
        {/* Left: Stamp a Document */}
        <Card className="bg-slate-900/75 border-violet-500/35 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Lock className="w-4 h-4 text-violet-400" />
              Stamp a Real-World File (Local SHA-256)
            </h3>
            <Badge className="bg-violet-500/15 text-violet-300 border-violet-500/30 text-[10px]">
              File Never Uploaded
            </Badge>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={(e) => handleLocalFilePick(e.target.files?.[0])}
          />

          <div
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setIsDraggingStamp(true); }}
            onDragLeave={() => setIsDraggingStamp(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingStamp(false);
              void handleLocalFilePick(e.dataTransfer.files?.[0]);
            }}
            className={`cursor-pointer rounded-lg border border-dashed p-4 text-center space-y-1.5 transition-colors ${
              isDraggingStamp
                ? "border-violet-400 bg-violet-950/40"
                : "border-violet-500/40 bg-slate-950/70 hover:bg-slate-950"
            }`}
            data-testid="dropzone-stamp-file"
          >
            {hashing ? (
              <div className="flex items-center justify-center gap-2 text-xs text-violet-300">
                <Loader2 className="w-4 h-4 animate-spin" /> Hashing file locally…
              </div>
            ) : (
              <>
                <Upload className="w-5 h-5 text-violet-400 mx-auto" />
                <div className="text-xs font-medium text-white">Drop a file here or click to compute SHA-256 locally</div>
                <div className="text-[11px] text-slate-400">PDF, contract, invoice, photo, dataset — only the 64-char hash is sent</div>
              </>
            )}
          </div>

          {step === "input" && (
            <div className="space-y-3">
              <div>
                <Label className="text-xs text-slate-300">Document SHA-256 Fingerprint (64 hex)</Label>
                <Input
                  value={documentSha256}
                  onChange={(e) => setDocumentSha256(e.target.value)}
                  placeholder="Computed locally from your file, or paste 64 hex chars"
                  className="mt-1 bg-slate-950 border-slate-700 text-white text-xs font-mono"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs text-slate-300">Short Label (3–80 chars)</Label>
                  <Input
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="e.g. Research Paper v1.2"
                    className="mt-1 bg-slate-950 border-slate-700 text-white text-xs"
                  />
                </div>
                <div>
                  <Label className="text-xs text-slate-300">Category</Label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as any)}
                    className="mt-1 w-full rounded-md bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white"
                  >
                    <option value="contract">Contract / Agreement</option>
                    <option value="invoice">Invoice / Receipt</option>
                    <option value="research">Research / Prior Art</option>
                    <option value="media">Photo / Audio / Video</option>
                    <option value="dataset">Dataset / Code Release</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs text-slate-300">Public Reserve Fee (min {minFeeSats} sats)</Label>
                  <Input
                    type="number"
                    min={Number(minFeeSats)}
                    value={feeSats}
                    onChange={(e) => setFeeSats(e.target.value)}
                    className="mt-1 bg-slate-950 border-slate-700 text-white text-xs font-mono"
                  />
                </div>
                <div>
                  <Label className="text-xs text-slate-300">Directory Visibility</Label>
                  <select
                    value={visibility}
                    onChange={(e) => setVisibility(e.target.value as any)}
                    className="mt-1 w-full rounded-md bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white"
                  >
                    <option value="public">Public (listed by wallet address)</option>
                    <option value="unlisted">Unlisted (verifiable by SHA-256 lookup only)</option>
                  </select>
                </div>
              </div>

              {flowError && <div className="text-xs text-red-400">{flowError}</div>}

              {user ? (
                <Button
                  size="sm"
                  disabled={busyAction === "quote" || !documentSha256.trim()}
                  onClick={requestStampQuote}
                  className="w-full bg-violet-600 hover:bg-violet-700 text-white gap-1.5"
                >
                  {busyAction === "quote" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                  Preview Exact Stamp Quote ({feeSats} sats → Public Reserve)
                </Button>
              ) : (
                <div className="text-xs text-slate-400 text-center pt-1">
                  <Link href="/auth" className="text-violet-300 underline">Sign in</Link> to stamp a document proof with sats.
                </div>
              )}
            </div>
          )}

          {step === "quoted" && quoteSummary && (
            <div className="space-y-3">
              <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 text-xs font-mono space-y-1.5">
                <div className="flex justify-between"><span className="text-slate-400">Document SHA-256:</span><span className="text-violet-200">{shortHex(documentSha256, 12)}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Public Reserve:</span><span className="text-white">{shortHex(quoteSummary.to, 10)}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Service Fee:</span><span className="text-amber-300">{fmtSats(quoteSummary.amountUnits)} sats</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Visibility:</span><span className="text-slate-200 uppercase">{visibility}</span></div>
              </div>
              {flowError && <div className="text-xs text-red-400">{flowError}</div>}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setStep("input")}>Back</Button>
                <Button
                  size="sm"
                  disabled={busyAction === "post"}
                  onClick={confirmAndStamp}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  {busyAction === "post" ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> : null}
                  Confirm &amp; Stamp Document
                </Button>
              </div>
            </div>
          )}

          {step === "done" && stampedProof && (
            <div className="space-y-3">
              <div className="rounded-lg bg-emerald-950/40 border border-emerald-500/40 p-3 text-xs space-y-1.5">
                <div className="flex items-center gap-1.5 text-emerald-300 font-semibold">
                  <CheckCircle2 className="w-4 h-4" />
                  Document proof stamped (Block #{stampedProof.blockNumber ?? "—"})
                </div>
                <div className="font-mono text-slate-300 break-all">SHA-256: {stampedProof.proof.documentSha256}</div>
                <div className="font-mono text-slate-400 break-all">Receipt: {stampedProof.proof.receiptId}</div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => downloadJsonFile(
                    `wls-proof-certificate-${stampedProof.proof.documentSha256.slice(0, 10)}.json`,
                    JSON.stringify(stampedProof.proof, null, 2),
                  )}
                  className="border-violet-500/40 text-violet-300 hover:bg-violet-500/10 gap-1.5 text-xs"
                >
                  <Download className="w-3.5 h-3.5" /> Certificate JSON
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyAction === `portable-proof:${stampedProof.proof.receiptId}`}
                  onClick={() => downloadReceiptArtifact(stampedProof.proof.receiptId, "portable-proof")}
                  className="border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 gap-1.5 text-xs"
                >
                  <Download className="w-3.5 h-3.5" /> .wlsproof
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyAction === `block-link:${stampedProof.proof.receiptId}`}
                  onClick={() => downloadReceiptArtifact(stampedProof.proof.receiptId, "block-link")}
                  className="border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10 gap-1.5 text-xs"
                >
                  <Download className="w-3.5 h-3.5" /> Block Link
                </Button>
                <Button size="sm" variant="ghost" onClick={() => { setStep("input"); setStampedProof(null); }}>
                  Stamp Another
                </Button>
              </div>
            </div>
          )}
        </Card>

        {/* Right: Instant SHA-256 Verification Lookup */}
        <Card className="bg-slate-900/75 border-cyan-500/35 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Search className="w-4 h-4 text-cyan-400" />
              Verify Any Document Fingerprint
            </h3>
            <a
              href="https://wls-verify.live"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] text-cyan-300 hover:underline inline-flex items-center gap-1"
            >
              Offline Verifier <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <p className="text-xs text-slate-400">
            Drop or pick any file below (or paste its 64-character SHA-256 hash) to check whether it has been stamped in NexusOS —
            works for both public and unlisted proofs without signing in.
          </p>

          <input
            ref={verifyFileInputRef}
            type="file"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                const hex = await sha256FileLocal(file);
                setLookupSha(hex);
                await runLookup(hex);
              } catch (err: any) {
                toast({ title: "Could not hash file", description: err.message, variant: "destructive" });
              }
            }}
          />

          <div
            onClick={() => verifyFileInputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setIsDraggingVerify(true); }}
            onDragLeave={() => setIsDraggingVerify(false)}
            onDrop={async (e) => {
              e.preventDefault();
              setIsDraggingVerify(false);
              const file = e.dataTransfer.files?.[0];
              if (!file) return;
              try {
                const hex = await sha256FileLocal(file);
                setLookupSha(hex);
                await runLookup(hex);
              } catch (err: any) {
                toast({ title: "Could not hash file", description: err.message, variant: "destructive" });
              }
            }}
            className={`cursor-pointer rounded-lg border border-dashed p-3 text-center transition-colors ${
              isDraggingVerify
                ? "border-cyan-400 bg-cyan-950/40"
                : "border-cyan-500/35 bg-slate-950/60 hover:bg-slate-950"
            }`}
            data-testid="dropzone-verify-file"
          >
            <div className="text-xs font-medium text-cyan-200 flex items-center justify-center gap-1.5">
              <Upload className="w-3.5 h-3.5" /> Drop or pick a file to verify locally (no upload)
            </div>
          </div>

          <div className="flex gap-2">
            <Input
              value={lookupSha}
              onChange={(e) => setLookupSha(e.target.value)}
              placeholder="Paste 64-char SHA-256 fingerprint…"
              className="bg-slate-950 border-slate-700 text-white text-xs font-mono"
            />
            <Button
              size="sm"
              disabled={lookupBusy || !lookupSha.trim()}
              onClick={() => runLookup()}
              className="bg-cyan-600 hover:bg-cyan-700 text-white shrink-0"
            >
              {lookupBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Verify"}
            </Button>
          </div>

          {lookupResult && (
            <div className={`rounded-lg border p-3.5 text-xs space-y-2 ${
              lookupResult.found
                ? "bg-emerald-950/35 border-emerald-500/40"
                : "bg-slate-950 border-slate-800"
            }`}>
              <div className="font-semibold flex items-center gap-1.5">
                {lookupResult.found ? (
                  <>
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span className="text-emerald-300">Matched {lookupResult.proofs.length} verified stamp(s)</span>
                  </>
                ) : (
                  <span className="text-slate-300">No proof stamp recorded yet for this SHA-256</span>
                )}
              </div>
              {lookupResult.proofs.map((p) => (
                <div key={p.id} className="rounded bg-slate-900/70 border border-slate-800 p-2.5 font-mono text-[11px] space-y-1">
                  <div className="flex justify-between"><span className="text-slate-400">Label:</span><span className="text-white">{p.label}</span></div>
                  <div className="flex justify-between"><span className="text-slate-400">Stamped At:</span><span className="text-emerald-300">{new Date(p.stampedAt).toLocaleString()}</span></div>
                  <div className="flex justify-between"><span className="text-slate-400">Stamper Wallet:</span><span className="text-cyan-300">{shortHex(p.stamperWalletAddress, 10)}</span></div>
                  <div className="flex justify-between"><span className="text-slate-400">Receipt ID:</span><span className="text-slate-200">{shortHex(p.receiptId, 10)}</span></div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Recent Public Proofs Directory */}
      <div className="space-y-3">
        <div className="text-xs font-semibold text-slate-300 uppercase tracking-wider">Recent Public Document Proofs</div>
        {publicQuery.isLoading ? (
          <div className="flex items-center gap-2 text-xs text-slate-400 py-6 justify-center">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading public proofs…
          </div>
        ) : proofs.length === 0 ? (
          <Card className="bg-slate-900/50 border-slate-800 p-6 text-center space-y-1.5">
            <FileCheck2 className="w-7 h-7 text-violet-400/70 mx-auto" />
            <div className="text-sm font-semibold text-white">No public document proofs stamped yet</div>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Drop any file above to hash it locally in your browser and create the first verifiable real-world document proof.
            </p>
          </Card>
        ) : (
          <div className="grid md:grid-cols-2 gap-3">
            {proofs.map((p) => (
              <Card key={p.id} className="bg-slate-900/70 border-slate-700/60 p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-white">{p.label}</div>
                    <div className="text-[11px] text-slate-400">
                      {p.category.toUpperCase()} · {fmtBytes(p.byteSize)} · {new Date(p.stampedAt).toLocaleString()}
                    </div>
                  </div>
                  <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px]">
                    {fmtSats(p.feeSats)} sats
                  </Badge>
                </div>
                <div className="rounded bg-slate-950/70 border border-slate-800/80 p-2.5 text-[11px] font-mono space-y-1 text-slate-400">
                  <div className="flex justify-between items-center">
                    <span>SHA-256:</span>
                    <button
                      onClick={() => { navigator.clipboard?.writeText(p.documentSha256); toast({ title: "Copied document SHA-256" }); }}
                      className="text-violet-300 hover:text-white inline-flex items-center gap-1"
                    >
                      {shortHex(p.documentSha256, 12)} <Copy className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="flex justify-between">
                    <span>Stamper Wallet:</span>
                    <span className="text-cyan-300">{shortHex(p.stamperWalletAddress, 10)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Receipt ID:</span>
                    <span className="text-slate-200">{shortHex(p.receiptId, 10)}</span>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
