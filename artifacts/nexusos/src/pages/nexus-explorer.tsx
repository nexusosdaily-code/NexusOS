import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "wouter";
import { useLocationProperty } from "wouter/use-browser-location";
import {
  Activity, AlertTriangle, ArrowUpRight, Blocks, Check,
  ChevronLeft, ChevronRight, Clock3, Copy, FileSearch, Fingerprint, Layers3,
  LockKeyhole, Search, ShieldCheck, WalletCards,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { publicChainQueryOptions } from "@/lib/queryClient";
import { ExplorerBuildReceipts } from "@/components/explorer-build-receipts";
import { PublicFinanceRecords } from "@/components/internal-finance-panel";
import { PublicChainReceipts } from "@/components/public-chain-receipts";
import { PublicContractSignatures } from "@/components/public-contract-signatures";
import { TransactionReconciliation } from "../../../../shared/TransactionReconciliation";
import { observeExplorerRecord } from "@/lib/explorer-observation";
import { ExportWlsProof } from "@/components/export-wls-proof";
import { OpenBuildInWlsVerifier, OpenFileInWlsVerifier } from "@/components/open-wls-verifier";
import { wlsReceiptPath } from "@/lib/wls-invite-link";
import {
  EXPLORER_TRUST,
  type ExplorerBlock, type ExplorerContract, type ExplorerExecution,
  type ExplorerOverview, type ExplorerPage, type ExplorerSearchResult,
} from "@shared/explorer";
import {
  MONETARY_TRUST_NOTICE, type LightningIntentView, type MonetaryReceiptView,
} from "@shared/monetary-verification";
import {
  ExplorerReadError, explorerUrl, formatIntegerUnits, readValidated, validateBlockEnvelope, validateContractEnvelope,
  validateExplorerBlock, validateExplorerContract, validateExplorerExecution, validateExplorerOverview,
  validateExplorerPage, validateExplorerReceiptBlock, validateExplorerSearch, validateExecutionEnvelope,
  validateOwnedExplorerData, validateReceiptEnvelope,
  type OwnedExplorerData,
} from "@/lib/explorer-read";

type View = "blocks" | "receipts" | "finance" | "bitcoin" | "signatures" | "executions" | "contracts" | "mine";
type DetailType = "block" | "receipt" | "execution" | "contract";
const LIMIT = 25;
const VIEWS: { id: View; label: string; icon: typeof Blocks }[] = [
  { id: "blocks", label: "Blocks", icon: Blocks },
  { id: "receipts", label: "Public receipts", icon: Fingerprint },
  { id: "finance", label: "Financial records", icon: ShieldCheck },
  { id: "bitcoin", label: "Bitcoin receipts", icon: Fingerprint },
  { id: "signatures", label: "Contract signatures", icon: ShieldCheck },
  { id: "executions", label: "Executions", icon: Activity },
  { id: "contracts", label: "Contracts", icon: Layers3 },
  { id: "mine", label: "My receipts", icon: WalletCards },
];

function paramsFrom(search: string): URLSearchParams {
  return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
}
function currentView(params: URLSearchParams): View {
  const view = params.get("view");
  return VIEWS.some((item) => item.id === view) ? view as View : "blocks";
}
function dateLabel(value: string | null | undefined): string {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not recorded" : date.toLocaleString(undefined, {
    dateStyle: "medium", timeStyle: "short",
  });
}
function compact(value: string | null | undefined): string {
  return value ? `${value.slice(0, 12)}…${value.slice(-8)}` : "Not recorded";
}

function useExplorerQuery<T>(key: unknown[], url: string, validate: (value: unknown) => T, enabled = true) {
  const chainObservation = key[1] === "overview" || key[1] === "blocks"
    || (key[1] === "detail" && key[2] === "block");
  return useQuery<T>({
    queryKey: key,
    queryFn: ({ signal }) => readValidated<T>(url, validate, signal),
    enabled,
    retry: false,
    staleTime: 15_000,
    ...(chainObservation ? publicChainQueryOptions : {}),
  });
}

function CopyControl({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  return <><button type="button" aria-label="Copy identifier" title="Copy identifier"
    className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-md text-[#9bb2b5] transition hover:bg-[#25383b] hover:text-[#b9f0e8]"
    onClick={async (event) => {
      event.stopPropagation();
      try {
        await navigator.clipboard.writeText(value);
        setUnavailable(false);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      } catch { setCopied(false); setUnavailable(true); }
    }}>{copied ? <Check size={14} /> : <Copy size={14} />}</button>
    {unavailable && <span role="status" className="text-xs text-amber-200">Copy unavailable. Select and copy the identifier manually.</span>}</>;
}

function Integrity({ value }: { value: ExplorerBlock["integrity"] }) {
  const styles = value === "public_linkage_checked"
    ? "border-teal-700/70 bg-teal-950/45 text-teal-200"
    : value === "reconciliation_required"
      ? "border-amber-700/70 bg-amber-950/35 text-amber-200"
      : "border-[#55666a] bg-[#253337] text-[#c3ccca]";
  const text = value === "public_linkage_checked" ? "Public linkage checked"
    : value === "reconciliation_required" ? "Reconciliation required" : "Legacy · unverified";
  return <span className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${styles}`}>
    {value === "public_linkage_checked" ? <ShieldCheck size={13} /> : <AlertTriangle size={13} />}
    {text}
  </span>;
}

function SkeletonRows() {
  return <div aria-label="Loading records" className="space-y-2">
    {[0, 1, 2].map((item) => <div key={item} className="h-[76px] animate-pulse rounded-xl border border-[#293a3d] bg-[#1a292c]" />)}
  </div>;
}

function QueryError({ title, onRetry, error }: { title: string; onRetry: () => void; error?: Error | null }) {
  const status=error instanceof ExplorerReadError ? error.status : undefined;
  const heading=status===400 ? "Invalid explorer request" : status===404 ? "Public record not found"
    : status===401 ? "Sign-in is required" : status===409 ? "Account context changed" : title;
  const reason=status===400 ? "Use a supported block number, UUID, lowercase hash or public slug, and bounded page parameters."
    : status===404 ? "No eligible public record matches this identifier. This does not reveal whether a private record exists."
    : status===401 ? "Your session must be confirmed before private evidence can be displayed."
    : status===409 ? "The requested account no longer matches the signed-in account. Reload to confirm the current account."
    : "The latest read did not complete. Earlier data is hidden so it cannot be mistaken for current evidence.";
  return <div role="alert" className="flex flex-col gap-3 rounded-xl border border-rose-900/70 bg-rose-950/25 p-4 sm:flex-row sm:items-center">
    <AlertTriangle className="mt-0.5 shrink-0 text-rose-300" size={18} />
    <div className="min-w-0 flex-1"><p className="text-sm font-semibold text-rose-100">{heading}</p>
      <p className="mt-1 text-xs leading-5 text-[#c8b8b8]">{reason}</p>
      {status===401&&<Link className="text-sm text-cyan-200 underline" href="/auth">Sign in</Link>}
      {status===409&&<button type="button" onClick={()=>window.location.reload()} className="min-h-11 text-sm text-cyan-200 underline">Reload signed-in account</button>}
    </div>
    <button type="button" onClick={onRetry} className="min-h-10 rounded-md border border-rose-800 px-3 text-sm text-rose-100 transition hover:bg-rose-950/60">Try again</button>
  </div>;
}

function Empty({ title, note }: { title: string; note: string }) {
  return <div className="rounded-xl border border-dashed border-[#3b5154] bg-[#172629]/70 px-5 py-12 text-center">
    <FileSearch className="mx-auto mb-3 text-[#779092]" size={25} />
    <h3 className="text-sm font-semibold text-[#e5ece9]">{title}</h3>
    <p className="mx-auto mt-1 max-w-lg text-xs leading-5 text-[#9aadae]">{note}</p>
  </div>;
}

function RecordId({ value }: { value: string | null }) {
  return <div className="flex min-w-0 items-center gap-1 font-mono text-xs text-[#a8c1c2]">
    <span className="truncate" title={value ?? "Not recorded"}>{compact(value)}</span>
    {value && <CopyControl value={value} />}
  </div>;
}

function blockKind(block: ExplorerBlock) {
  return block.kind === "monetary" ? "Monetary record" : block.kind === "wls_file" ? "WLS file receipt" :
    block.kind === "wls_build" ? "WLS build launch · non-financial" :
    block.kind === "wls_contract" ? "Contract signature · non-financial" : "Legacy record";
}

/** Context from the project-history review of 3 December 2026. Not verification. */
export function LegacyProvenanceNote() {
  return <div role="note" data-testid="note-legacy-provenance" className="rounded-lg border border-[#56686b] bg-[#1d2c2e] p-3 text-xs leading-5 text-[#b8c6c3] sm:col-span-2 lg:col-span-3">
    <p className="font-semibold text-[#dfe8e4]">About legacy blocks</p>
    <p className="mt-1">The block system first appears in our project history on 8 April 2026. Blocks #0–#13 were copied into the server code on 18 June 2026, when the genesis text was replaced and its date set to 8 January 2026. Until 3 December 2026 the server rewrote those blocks every time it started; stored blocks are now left unchanged.</p>
    <p className="mt-1">Our history supports the timing of the automatic audit blocks (#2, #3, #5–#7, #11–#13), the kernel write (#10) and the constitution seal (#14). It does not independently support blocks #0, #1, #8 and #9 as stored, and block #2 has no link to block #1. This note is context only and does not verify any legacy block.</p>
  </div>;
}

function BlockRow({ block, receipt = false }: { block: ExplorerBlock; receipt?: boolean }) {
  const hasReceipt = receipt && !!(block.receiptId || block.commitment);
  const detailType: DetailType = hasReceipt ? "receipt" : "block";
  const detailId = hasReceipt ? block.receiptId ?? block.commitment! : String(block.blockNumber);
  return <article className="group rounded-xl border border-[#2b4144] bg-[#19292c] p-4 transition-colors hover:border-[#4f7776] sm:p-5">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-1 gap-3">
        <div className="flex h-10 w-12 shrink-0 items-center justify-center rounded-lg border border-[#3d6664] bg-[#1b3939] font-mono text-sm font-semibold text-[#a7e3d9]">
          #{block.blockNumber}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-[#e3ece8]">{blockKind(block)}</h3>
            <Integrity value={block.integrity} />
          </div>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-[#9aadae]"><Clock3 size={13} />{dateLabel(block.recordedAt)}</p>
        </div>
      </div>
      <Link href={explorerUrl(receipt ? "receipts" : "blocks", detailType, detailId)}
        className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[#446265] px-3 text-xs font-medium text-[#b9e3dd] transition hover:bg-[#213b3e] sm:min-h-9">
        Inspect record <ArrowUpRight size={14} />
      </Link>
    </div>
    <div className="mt-4 grid gap-x-6 gap-y-3 border-t border-[#2a3c3f] pt-3 sm:grid-cols-2">
      <div><p className="mb-1 text-[10px] font-semibold uppercase tracking-[.14em] text-[#748c8e]">Block hash</p><RecordId value={block.hash} /></div>
      {receipt ? <div><p className="mb-1 text-[10px] font-semibold uppercase tracking-[.14em] text-[#748c8e]">Commitment</p><RecordId value={block.commitment} /></div>
        : <div><p className="mb-1 text-[10px] font-semibold uppercase tracking-[.14em] text-[#748c8e]">Previous hash</p><RecordId value={block.previousHash} /></div>}
      <div className="text-xs text-[#a8b7b5]">{block.transactionCount == null ? "Transaction count unavailable" : `${block.transactionCount} public record${block.transactionCount === 1 ? "" : "s"}`}</div>
    </div>
  </article>;
}

function ExecutionRow({ execution }: { execution: ExplorerExecution }) {
  return <article className="rounded-xl border border-[#2b4144] bg-[#19292c] p-4 sm:p-5">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-[#e3ece8]">{execution.contractName}</p>
        <p className="mt-1 font-mono text-xs text-[#9dc9c2]">/{execution.contractSlug}</p>
      </div>
      <span className="rounded-md border border-[#56686b] px-2.5 py-1 text-xs text-[#c5ceca]">Legacy · unverified</span>
      <Link href={explorerUrl("executions", "execution", execution.id)}
        className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[#446265] px-3 text-xs text-[#b9e3dd] hover:bg-[#213b3e]">Inspect <ArrowUpRight size={14} /></Link>
    </div>
    <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-[#2a3c3f] pt-3 text-xs text-[#a8b7b5]">
      <span>{dateLabel(execution.executedAt)}</span><span>{execution.cycleCount.toLocaleString()} cycles</span>
      <span>{execution.halted ? "Halted" : "Not halted"}</span>{execution.truncated && <span>Output truncated</span>}
    </div>
  </article>;
}

function ContractRow({ contract }: { contract: ExplorerContract }) {
  return <article className="rounded-xl border border-[#2b4144] bg-[#19292c] p-4 sm:p-5">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1"><h3 className="font-semibold text-[#e3ece8]">{contract.name}</h3>
        <p className="mt-1 font-mono text-xs text-[#9dc9c2]">/{contract.slug}</p></div>
      <Link href={explorerUrl("contracts", "contract", contract.id)}
        className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[#446265] px-3 text-xs text-[#b9e3dd] hover:bg-[#213b3e]">Inspect <ArrowUpRight size={14} /></Link>
    </div>
    {contract.description && <p className="mt-3 max-w-3xl text-sm leading-6 text-[#a8b7b5]">{contract.description}</p>}
    <p className="mt-3 border-t border-[#2a3c3f] pt-3 text-xs text-[#899c9d]">Deployed {dateLabel(contract.deployedAt)}</p>
  </article>;
}

function OwnedReceipt({ receipt }: { receipt: MonetaryReceiptView }) {
  const inclusionLabel = receipt.inclusion === "verified" ? "Inclusion verified" : "Reconciliation required";
  return <article className="rounded-xl border border-[#35494b] bg-[#19292c] p-4 sm:p-5">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1"><p className="text-xs text-[#93a9a9]">{receipt.operation} · {receipt.asset} receipt</p>
        <div className="mt-1 flex items-center gap-1"><RecordId value={receipt.receiptId} /></div></div>
      <span className={`w-fit rounded-full border px-2.5 py-1 text-[11px] ${receipt.inclusion === "verified" ? "border-teal-700 bg-teal-950/40 text-teal-200" : "border-amber-700 bg-amber-950/35 text-amber-200"}`}>{inclusionLabel}</span>
    </div>
    <dl className="mt-4 grid gap-x-5 gap-y-3 border-t border-[#2a3c3f] pt-4 sm:grid-cols-2 lg:grid-cols-3">
      <Evidence label="Amount" value={`${formatIntegerUnits(receipt.amountUnits, receipt.decimals)} ${receipt.asset}`} />
      <Evidence label="Recorded fee" value={`${formatIntegerUnits(receipt.feeUnits, receipt.decimals)} ${receipt.asset}`} />
      <Evidence label="Settlement" value={receipt.inclusion==="verified" ? "Internal posted; not externally settled" : "Recorded internal posting; reconciliation required"} />
      <Evidence label="Inclusion" value={inclusionLabel} />
      <Evidence label="Created" value={dateLabel(receipt.createdAt)} />
      <Evidence label="Source receipt" value={receipt.sourceReceiptId} />
      <Evidence label="Block" value={`#${receipt.blockNumber}`} />
      <Evidence label="Commitment" value={receipt.commitment} />
    </dl>
    {receipt.effects?.length ? <div className="mt-4 border-t border-[#2a3c3f] pt-3">
      <p className="mb-2 text-[10px] font-semibold uppercase tracking-[.14em] text-[#748c8e]">Recorded effects</p>
      {receipt.effects.map((effect, index) => <p key={`${effect.account}-${index}`} className="break-all py-1 text-xs text-[#b6c5c2]">
        {effect.account}: {effect.deltaUnits.startsWith("-") ? "−" : ""}{formatIntegerUnits(effect.deltaUnits.replace(/^-/, ""), effect.decimals)} {effect.asset}
      </p>)}
    </div> : null}
    {receipt.issuance && <div className="mt-4 rounded-lg border border-[#456566] bg-[#1b3435] p-3">
      <p className="text-xs font-semibold text-[#b9e3dd]">WNUSD issuance record</p>
      <p className="mt-1 text-xs leading-5 text-[#aebfbd]">Internal recorded issuance only; not proof of dollars, reserves, or external settlement.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-3"><Evidence label="Recorded amount" value={`${formatIntegerUnits(receipt.issuance.amountUnits, 8)} WNUSD`} /><Evidence label="Issuance receipt" value={receipt.issuance.receiptId} /><Evidence label="Position" value={receipt.issuance.positionId} /></div>
    </div>}
    {receipt.inclusion === "verified" && <Link href={explorerUrl("receipts", "receipt", receipt.receiptId)}
      className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#446265] px-3 text-xs text-[#b9e3dd] hover:bg-[#213b3e]">
      View public commitment record <ArrowUpRight size={14} />
    </Link>}
  </article>;
}

function Evidence({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><dt className="text-[10px] font-semibold uppercase tracking-[.12em] text-[#748c8e]">{label}</dt>
    <dd className="mt-1 break-all font-mono text-xs leading-5 text-[#d2ddda]">{value}</dd></div>;
}

function PaymentEvidence({ payment }: { payment: LightningIntentView }) {
  const provider = payment.state === "settled" ? "Provider reports settled" : payment.state === "pending" ? "Provider settlement pending" : "Provider reconciliation required";
  const inclusion = payment.inclusion === "verified" ? "Inclusion verified" : payment.inclusion === "not_included" ? "Not included" : "Reconciliation required";
  return <article className="rounded-xl border border-[#35494b] bg-[#19292c] p-4 sm:p-5">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1"><p className="text-xs text-[#93a9a9]">Lightning payment intent</p><RecordId value={payment.intentId} /></div>
      <span className="w-fit rounded-full border border-[#7b6740] bg-[#352d1b] px-2.5 py-1 text-[11px] text-[#f0d99e]">{provider}</span>
    </div>
    <dl className="mt-4 grid gap-3 border-t border-[#2a3c3f] pt-4 sm:grid-cols-2 lg:grid-cols-3">
      <Evidence label="Amount" value={`${formatIntegerUnits(payment.amountSats, 0)} SATS`} />
      <Evidence label="Fee reserve" value={`${formatIntegerUnits(payment.feeReserveSats, 0)} SATS · reserve, not paid fee`} />
      <Evidence label="Actual fee" value={payment.feeSats === null ? "Not reported" : `${formatIntegerUnits(payment.feeSats, 0)} SATS`} />
      <Evidence label="Provider settlement" value={provider} />
      <Evidence label="Application inclusion" value={inclusion} />
      <Evidence label="Created" value={dateLabel(payment.createdAt)} />
      <Evidence label="Transaction" value={String(payment.transactionId)} />
      <Evidence label="Receipt" value={payment.receiptId} />
      <Evidence label="Payment hash" value={payment.paymentHash} />
    </dl>
    {payment.inclusion === "verified" && <Link href={explorerUrl("receipts", "receipt", payment.receiptId)}
      className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#446265] px-3 text-xs text-[#b9e3dd] hover:bg-[#213b3e]">
      View public commitment record <ArrowUpRight size={14} />
    </Link>}
  </article>;
}

export default function NexusExplorerPage() {
  const [location, setLocation] = useLocation();
  const search = useSearch();
  const pathname = location.split("?")[0];
  const params = useMemo(() => paramsFrom(search), [search]);
  const view = currentView(params);
  const offsetCandidate = Number(params.get("offset") ?? "0");
  const offset = Number.isSafeInteger(offsetCandidate) && offsetCandidate >= 0 ? offsetCandidate : 0;
  const slug = params.get("slug") ?? "";
  const rawDetailType = params.get("type");
  const detailType: DetailType | null = rawDetailType === "block" || rawDetailType === "receipt"
    || rawDetailType === "execution" || rawDetailType === "contract" ? rawDetailType : null;
  const detailId = params.get("id");
  const searchTerm = params.get("q") ?? "";
  const [searchDraft, setSearchDraft] = useState(searchTerm);
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const ownerId = isAuthenticated ? user?.id : undefined;
  const authenticatedSettled = !authLoading && !!isAuthenticated && !!ownerId;
  const queryClient = useQueryClient();
  useEffect(() => setSearchDraft(searchTerm), [searchTerm]);
  useEffect(() => {
    if (!ownerId) return;
    const ownerKey = ["explorer", "owned", ownerId] as const;
    return () => {
      void queryClient.cancelQueries({ queryKey: ownerKey });
      queryClient.removeQueries({ queryKey: ownerKey });
    };
  }, [ownerId, queryClient]);
  const ownedLookupId = params.get("id");
  const buildLookupId = new URLSearchParams(useLocationProperty(() => window.location.hash.slice(1), () => "")).get("build");
  const ownedQueryKey = ["explorer", "owned", ownerId ?? "signed-out", ownedLookupId ?? "latest"] as const;
  useEffect(() => {
    if (view !== "mine" || buildLookupId !== null || !authenticatedSettled || !ownerId) return;
    const refreshOwnedOnFocus = () => {
      void queryClient.invalidateQueries({ queryKey: ownedQueryKey, exact: true });
    };
    window.addEventListener("focus", refreshOwnedOnFocus);
    return () => window.removeEventListener("focus", refreshOwnedOnFocus);
  }, [view, authenticatedSettled, ownerId, ownedLookupId, buildLookupId, queryClient]);

  const updateParams = (updates: Record<string, string | null>, replace = false) => {
    const next = paramsFrom(search);
    Object.entries(updates).forEach(([key, value]) => value === null ? next.delete(key) : next.set(key, value));
    const query = next.toString();
    setLocation(`${pathname}${query ? `?${query}` : ""}`, { replace });
  };
  const changeView = (next: View) => updateParams({ view: next, offset: null, type: null, id: null });
  const pageUrl = (nextOffset: number) => {
    const next = paramsFrom(search);
    next.set("offset", String(nextOffset));
    return `${pathname}?${next.toString()}`;
  };
  const pagingQuery = new URLSearchParams({ limit: String(LIMIT), offset: String(offset) });
  if (slug) pagingQuery.set("slug", slug);

  const overviewQuery = useExplorerQuery<ExplorerOverview>(["explorer", "overview"], "/api/explorer/overview", validateExplorerOverview);
  const blocksQuery = useExplorerQuery<ExplorerPage<ExplorerBlock>>(
    ["explorer", "blocks", offset], `/api/explorer/blocks?${pagingQuery}`,
    (value) => validateExplorerPage(value, validateExplorerBlock), view === "blocks",
  );
  const receiptsQuery = useExplorerQuery<ExplorerPage<ExplorerBlock>>(
    ["explorer", "receipts", offset], `/api/explorer/receipts?${pagingQuery}`,
    (value) => validateExplorerPage(value, validateExplorerReceiptBlock), view === "receipts",
  );
  const executionsQuery = useExplorerQuery<ExplorerPage<ExplorerExecution>>(
    ["explorer", "executions", offset, slug], `/api/explorer/executions?${pagingQuery}`,
    (value) => validateExplorerPage(value, validateExplorerExecution), view === "executions",
  );
  const contractsQuery = useExplorerQuery<ExplorerPage<ExplorerContract>>(
    ["explorer", "contracts", offset], `/api/explorer/contracts?${new URLSearchParams({ limit: String(LIMIT), offset: String(offset) })}`,
    (value) => validateExplorerPage(value, validateExplorerContract), view === "contracts",
  );
  const privateLookup = /[Ψψλ]/u.test(searchTerm) || /,\s*-?\d+(?:\.\d+)?/.test(searchTerm)
    || /(?:^|\s)\d+(?:\.\d+)?\s*nm\b/i.test(searchTerm)
    || /^(?:(?:bc1|tb1|bcrt1|nxt1)[a-z0-9]{20,}|NXT-[a-z0-9-]{12,}|[13][a-km-zA-HJ-NP-Z1-9]{25,34}|[0-9a-f]{40})$/i.test(searchTerm);
  const searchQuery = useExplorerQuery<{ results: ExplorerSearchResult[]; observedAt: string }>(
    ["explorer", "search", searchTerm], `/api/explorer/search?q=${encodeURIComponent(searchTerm)}`,
    validateExplorerSearch, !!searchTerm && !privateLookup,
  );
  const publicDetailUrl = detailType === "block" ? `/api/explorer/blocks/${encodeURIComponent(detailId ?? "")}`
    : detailType === "receipt" ? `/api/explorer/receipts/${encodeURIComponent(detailId ?? "")}`
      : detailType === "execution" ? `/api/explorer/execution/${encodeURIComponent(detailId ?? "")}`
        : detailType === "contract" ? `/api/explorer/contracts/${encodeURIComponent(detailId ?? "")}` : "";
  const detailValidator: (value: unknown) => Record<string, ExplorerBlock | ExplorerExecution | ExplorerContract> =
    detailType === "block" ? validateBlockEnvelope
      : detailType === "receipt" ? validateReceiptEnvelope
      : detailType === "execution" ? validateExecutionEnvelope
        : detailType === "contract" ? validateContractEnvelope : (value: unknown) => value as never;
  const detailQuery = useExplorerQuery<Record<string, ExplorerBlock | ExplorerExecution | ExplorerContract>>(
    ["explorer", "detail", detailType, detailId], publicDetailUrl, detailValidator, !!detailType && !!detailId,
  );
  const ownedQuery = useQuery<OwnedExplorerData>({
    queryKey: ownedQueryKey,
    queryFn: ({ signal }) => readValidated<OwnedExplorerData>(
      `/api/explorer/owned${ownedLookupId ? `?id=${encodeURIComponent(ownedLookupId)}` : ""}`,
      validateOwnedExplorerData, signal, ownerId!,
    ),
    enabled: view === "mine" && buildLookupId === null && authenticatedSettled,
    retry: false,
    staleTime: 10_000,
  });

  const overview = overviewQuery.data;
  const activeQuery = view === "blocks" ? blocksQuery : view === "receipts" ? receiptsQuery
    : view === "executions" ? executionsQuery : view === "contracts" ? contractsQuery : null;
  const records = activeQuery?.data?.items ?? [];
  const total = activeQuery?.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / LIMIT));
  const pageIndex = Math.floor(offset / LIMIT);
  const onSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = searchDraft.trim();
    updateParams({ q: value || null, type: null, id: null });
  };

  return <main className="min-h-[100dvh] bg-[#111d20] pb-16 text-[#e0e9e5]">
    <header className="border-b border-[#2b4144] bg-[#152326]">
      <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <div className="mb-3 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[.2em] text-[#91b9b2]">
              <span className="h-px w-8 bg-[#63b1a4]" /> NexusOS · Public record
            </div>
            <h1 className="font-semibold tracking-[-.04em] text-[clamp(2rem,5vw,3.4rem)] leading-none text-[#f0f3ed]">Explorer<span className="text-[#73c3b3]">.</span></h1>
            <p className="mt-3 max-w-xl text-sm leading-6 text-[#a9b9b7]">Inspect public records, commitments, executions, and contract listings. A label is not proof; a queued payment is not settlement.</p>
          </div>
          <form onSubmit={onSearch} className="flex w-full max-w-xl gap-2" role="search">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search block, identifier, hash, or public contract slug</span>
              <Search aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-[#84999a]" size={17} />
              <input value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)}
                placeholder="Block number, UUID, hash, contract slug"
                className="h-12 w-full rounded-lg border border-[#3a5659] bg-[#101c1f] pl-10 pr-3 text-sm text-[#e6efeb] outline-none placeholder:text-[#758a8c] focus:border-[#78c5b7] focus:ring-2 focus:ring-[#58a99b]/20" />
            </label>
            <button type="submit" aria-label="Find public records" className="inline-flex h-12 shrink-0 items-center gap-2 rounded-lg bg-[#82cbbb] px-4 text-sm font-semibold text-[#102123] transition hover:bg-[#a0ddcf]"><Search size={16} /><span className="hidden sm:inline">Find</span></button>
          </form>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-2 md:grid-cols-4">
          {[
            ["Stored blocks", overview?.blockCount, "includes genesis #0"],
            ["Latest block number", overview?.highestBlockNumber == null ? "—" : `#${overview.highestBlockNumber}`, "identifier, not the total"],
            ["Monetary records", overview?.monetaryBlockCount, "public commitments"],
            ["Numbering gaps", overview?.numberingGaps, "observed in index"],
          ].map(([label, value, note]) => <div key={String(label)} data-testid={label === "Stored blocks" ? "explorer-block-count" : undefined} className="rounded-lg border border-[#2d4447] bg-[#1a2a2d] px-3 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-[.13em] text-[#829a9c]">{label}</p>
            <p className="mt-1 font-mono text-lg text-[#e3ece8]">{overviewQuery.isError ? "Unavailable" : value ?? "—"}</p>
            <p className="text-[10px] text-[#8da1a1]">{note}</p>
          </div>)}
        </div>
        <p className="mt-3 text-xs leading-5 text-[#a9b9b7]">
          Block numbers identify records, not how many are stored. Lists are paginated; a page is not the whole chain.
          {overview && !overviewQuery.isError && <> Count observed: {dateLabel(overview.observedAt)}.
            {overviewQuery.isFetching ? " Refreshing the count." : " Rechecks every 30 seconds while this tab is visible and online, and on return or reconnect."}</>}
        </p>
        {overviewQuery.isError && <div role="alert" className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-900/70 bg-rose-950/20 px-3 py-2">
          <p className="text-xs text-rose-200">Overview snapshot unavailable. Counts are not presented as current.</p>
          <button type="button" onClick={() => { void overviewQuery.refetch(); }} className="min-h-9 rounded-md border border-rose-800 px-3 text-xs text-rose-100 hover:bg-rose-950/50">Retry overview</button>
        </div>}
      </div>
    </header>

    <div className="mx-auto max-w-7xl px-4 pt-5 sm:px-6 lg:px-8">
      <div className="mb-4 flex justify-end">
        <a href="#transaction-reconciliation" className="mr-3 inline-flex min-h-11 items-center rounded-lg border border-[#456265] px-3 text-sm text-[#b9e3dd]">Compare receipt evidence</a>
        <button type="button" onClick={() => { void queryClient.invalidateQueries({queryKey:["explorer"]}); }}
          disabled={overviewQuery.isFetching || !!activeQuery?.isFetching || ownedQuery.isFetching || detailQuery.isFetching}
          className="min-h-11 rounded-lg border border-[#456265] px-4 text-sm text-[#b9e3dd] hover:bg-[#213b3e] disabled:opacity-50">
          Refresh evidence
        </button>
      </div>
      <p className="mb-4 break-all text-xs leading-5 text-[#9eafad]">Read source: {window.location.origin}/api/explorer. Observation times are per request, not a shared global checkpoint.</p>
      {(activeQuery?.isFetching || (view==="mine"&&ownedQuery.isFetching))&&<p role="status" className="mb-4 text-xs text-amber-200">Reading the latest evidence. Any earlier observation has not yet been refreshed.</p>}
      {(view==="mine" ? ownedQuery.data&&!ownedQuery.isError&&ownedQuery.isStale : activeQuery?.data&&!activeQuery.isError&&activeQuery.isStale)&&<p role="status" className="mb-4 text-xs text-amber-200">This observation has aged beyond the refresh interval. Refresh evidence before treating it as current.</p>}
      <section aria-label="Explorer views">
        <nav className="-mx-4 flex gap-1 overflow-x-auto border-b border-[#2d4447] px-4 sm:mx-0 sm:px-0" aria-label="Record categories">
          {VIEWS.map(({ id, label, icon: Icon }) => <button key={id} type="button" onClick={() => changeView(id)}
            aria-current={view === id ? "page" : undefined}
            className={`inline-flex min-h-12 shrink-0 items-center gap-2 border-b-2 px-3 text-xs font-medium transition sm:px-4 ${view === id ? "border-[#82cbbb] text-[#bce7dc]" : "border-transparent text-[#91a5a5] hover:text-[#d3e1dc]"}`}>
            <Icon size={15} />{label}
          </button>)}
        </nav>
      </section>

      {searchTerm && <section className="mt-5 rounded-xl border border-[#38575a] bg-[#18292c] p-4" aria-label="Search results">
        <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-[#91b9b2]">Public search</p>
          <h2 className="mt-1 break-all font-mono text-sm text-[#e4ece8]">{searchTerm}</h2></div>
          <button type="button" onClick={() => { setSearchDraft(""); updateParams({ q: null }); }} className="min-h-9 rounded-md border border-[#40575a] px-3 text-xs text-[#b9c8c5] hover:bg-[#26393c]">Clear</button></div>
        {privateLookup ? <p className="mt-4 text-sm leading-6 text-[#a3b4b2]">Address and spectral-coordinate lookup is not a public wallet-history service. Open My receipts to inspect records associated with your signed-in account.</p>
          : searchQuery.isLoading ? <div className="mt-4 h-12 animate-pulse rounded-lg bg-[#253739]" />
          : searchQuery.isError ? <div className="mt-4"><QueryError title="Search is unavailable" error={searchQuery.error} onRetry={() => { void searchQuery.refetch(); }} /></div>
            : searchQuery.data?.results.length ? <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {searchQuery.data.results.map((result) => <Link key={`${result.type}-${result.id}`}
                href={explorerUrl(result.type === "receipt" ? "receipts" : result.type === "execution" ? "executions" : result.type === "contract" ? "contracts" : "blocks", result.type, result.id)}
                className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-[#30494c] bg-[#1d3033] px-3 text-sm text-[#d8e5e0] transition hover:border-[#6ba99f]">
                <span className="min-w-0 truncate"><span className="mr-2 text-[10px] uppercase tracking-wider text-[#8ebcb3]">{result.type}</span>{result.label}</span><ArrowUpRight size={14} className="shrink-0 text-[#93cfc1]" />
              </Link>)}</div>
              : <p className="mt-4 text-sm text-[#a3b4b2]">No public match. Address or coordinate lookup is not available here; use My receipts for your own records.</p>}
      </section>}

      {detailType && detailId && <section className="mt-5 rounded-xl border border-[#395559] bg-[#192a2d] p-4 sm:p-5" aria-label="Selected record detail">
        <div className="flex flex-wrap items-start justify-between gap-3"><div>
          <p className="text-[10px] font-semibold uppercase tracking-[.15em] text-[#91b9b2]">Selected {detailType}</p>
          <p className="mt-1 break-all font-mono text-sm text-[#e3ece8]">{detailId}</p></div>
          <button type="button" onClick={() => updateParams({ type: null, id: null })} className="min-h-10 rounded-lg border border-[#40585b] px-3 text-xs text-[#b9c8c5] hover:bg-[#25393c]">Close detail</button>
        </div>
        {detailQuery.isLoading ? <div className="mt-4 h-16 animate-pulse rounded-lg bg-[#253739]" />
          : detailQuery.isError ? <div className="mt-4"><QueryError title="Record detail is unavailable" error={detailQuery.error} onRetry={() => { void detailQuery.refetch(); }} /></div>
            : <DetailSummary type={detailType} data={detailQuery.data} />}
      </section>}

      <section className="mt-5" aria-label={`${view} results`}>
        {view === "mine" ? <div className="space-y-4">
          {authenticatedSettled && ownerId && (buildLookupId !== null || !ownedLookupId) &&
            <ExplorerBuildReceipts key={ownerId} owner={ownerId} id={buildLookupId} />}
          {(buildLookupId === null || !authenticatedSettled) &&
            <OwnedView query={ownedQuery} authLoading={authLoading} authenticated={authenticatedSettled} requestedId={ownedLookupId}
              onLookup={(id) => updateParams({ id: id || null, type: null, offset: null })} />}
        </div>
          : view === "finance" ? <PublicFinanceRecords />
          : view === "bitcoin" ? <PublicChainReceipts />
          : view === "signatures" ? <PublicContractSignatures />
          : !activeQuery ? null
            : activeQuery.isLoading ? <SkeletonRows />
              : activeQuery.isError ? <QueryError title={`${VIEWS.find((item) => item.id === view)?.label} could not be loaded`} error={activeQuery.error} onRetry={() => { void activeQuery.refetch(); }} />
                : records.length === 0 ? <Empty title={view === "blocks" ? "No public blocks found" : view === "receipts" ? "No public commitment rows" : view === "executions" ? "No public executions" : "No public contracts"}
                  note="The current public index has no rows to show. This does not establish that no historical activity exists." />
                  : <div className="space-y-3">{view === "blocks" && (records as ExplorerBlock[]).map((block) => <BlockRow key={block.id} block={block} />)}
                    {view === "receipts" && (records as ExplorerBlock[]).map((block) => <BlockRow key={block.id} block={block} receipt />)}
                    {view === "executions" && (records as ExplorerExecution[]).map((execution) => <ExecutionRow key={execution.id} execution={execution} />)}
                    {view === "contracts" && (records as ExplorerContract[]).map((contract) => <ContractRow key={contract.id} contract={contract} />)}
                  </div>}
        {view === "executions" && <form onSubmit={(event) => { event.preventDefault(); updateParams({ slug: (event.currentTarget.elements.namedItem("slug") as HTMLInputElement).value.trim() || null, offset: null }); }}
          className="mb-4 flex gap-2">
          <label className="min-w-0 flex-1"><span className="sr-only">Filter executions by public contract slug</span>
            <input name="slug" defaultValue={slug} placeholder="Filter executions by contract slug" className="h-11 w-full rounded-lg border border-[#344c4f] bg-[#172629] px-3 text-sm text-[#e3ece8] placeholder:text-[#819496] focus:border-[#78c5b7] focus:outline-none" /></label>
          <button className="min-h-11 rounded-lg border border-[#456265] px-4 text-sm text-[#b9e3dd] hover:bg-[#213b3e]" type="submit">Filter</button>
        </form>}
        {view !== "mine" && activeQuery?.data && total > LIMIT && <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-[#2b4144] bg-[#172629] p-3">
          <button type="button" disabled={offset <= 0} onClick={() => setLocation(pageUrl(Math.max(0, offset - LIMIT)))}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#40585b] px-3 text-xs text-[#c6d5d1] hover:bg-[#25393c] disabled:opacity-40"><ChevronLeft size={15} />Previous</button>
          <p className="text-center font-mono text-xs text-[#9eb2b1]">{pageIndex + 1} / {pageCount}<span className="hidden sm:inline"> · {total.toLocaleString()} records</span></p>
          <button type="button" disabled={offset + LIMIT >= total} onClick={() => setLocation(pageUrl(offset + LIMIT))}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#40585b] px-3 text-xs text-[#c6d5d1] hover:bg-[#25393c] disabled:opacity-40">Next<ChevronRight size={15} /></button>
        </div>}
      </section>

      <section className="mt-8 grid gap-3 border-t border-[#2c4144] pt-5 lg:grid-cols-[1fr_auto]">
        <div className="flex gap-3 rounded-xl border border-[#665638]/70 bg-[#302a1d]/45 p-4">
          <AlertTriangle className="mt-0.5 shrink-0 text-[#e4c687]" size={17} />
          <div><h2 className="text-xs font-semibold text-[#f0dfb7]">Read the evidence precisely</h2>
            <p className="mt-1 text-xs leading-5 text-[#c6bfae]">{EXPLORER_TRUST}</p></div>
        </div>
        <div className="flex flex-col gap-2">
          <a href="/wls-verifier/#financial-evidence" target="_blank" rel="noopener noreferrer" data-testid="link-open-wls-verifier"
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#4f8f86] px-4 text-sm text-[#d4f1ec] hover:bg-[#1d3033]">Open WLS Verifier <ArrowUpRight size={15} /></a>
          <a href="/development-record#nexusos-wls-verifier" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#3d595b] px-4 text-xs text-[#b8d7d1] hover:bg-[#1d3033]">About the verifier (disclosure) <ArrowUpRight size={14} /></a>
        </div>
      </section>
    </div>
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8"><TransactionReconciliation surface="explorer" observe={observeExplorerRecord} /></div>
  </main>;
}

function DetailSummary({ type, data }: { type: DetailType; data: Record<string, ExplorerBlock | ExplorerExecution | ExplorerContract> | undefined }) {
  if (!data) return null;
  const record = type === "execution" ? data.execution : type === "contract" ? data.contract : data.block;
  if (!record) return <p className="mt-4 text-sm text-[#a3b4b2]">The selected public record was not returned.</p>;
  if (type === "block" || type === "receipt") {
    const block = record as ExplorerBlock;
    const fileEvidence = block.kind === "wls_file" ? wlsReceiptPath(block.receiptId) : undefined;
    return <div className="mt-4 grid gap-3 border-t border-[#2b4144] pt-4 sm:grid-cols-2 lg:grid-cols-3">
      <Evidence label="Block number" value={`#${block.blockNumber}`} /><Evidence label="Kind" value={blockKind(block)} />
      <Evidence label="Record envelope version" value={block.version ? `V${block.version}` : "Not available or supported; not inferred from a spectral label"} />
      <Evidence label="Recorded" value={dateLabel(block.recordedAt)} /><Evidence label="Integrity label" value={block.integrity === "public_linkage_checked" ? "Public linkage checked" : block.integrity === "reconciliation_required" ? "Reconciliation required" : "Legacy · unverified"} />
      <Evidence label="Block hash" value={block.hash ?? "Not recorded"} /><Evidence label="Previous domain hash" value={block.previousHash ?? "Not recorded"} />
      <Evidence label="Receipt identifier" value={block.receiptId ?? "Not available"} /><Evidence label="Commitment" value={block.commitment ?? "Not available"} />
      {block.proofCommitment && <Evidence label="WLS proof commitment" value={block.proofCommitment} />}
      <Evidence label="Public records in block" value={block.transactionCount == null ? "Unavailable" : String(block.transactionCount)} />
      {block.kind === "legacy" && <LegacyProvenanceNote />}
      <nav aria-label="Neighboring block records" className="flex flex-wrap gap-3 text-xs text-cyan-200 sm:col-span-2 lg:col-span-3">
        {type==="receipt"&&<Link className="min-h-11 rounded-lg border border-[#456265] p-3 underline" href={explorerUrl("blocks","block",String(block.blockNumber))}>Containing block #{block.blockNumber}</Link>}
        {fileEvidence && <Link className="min-h-11 rounded-lg border border-[#456265] p-3 underline" href={fileEvidence}>Open my WLS file evidence</Link>}
        {import.meta.env.DEV && block.kind === "wls_file" && block.integrity === "public_linkage_checked" &&
          <div key={block.id} className="space-y-2">
            {block.hash && block.receiptId && <OpenFileInWlsVerifier blockId={block.id}
              target={{ kind:"file", number:block.blockNumber, hash:block.hash, receiptId:block.receiptId }} />}
            <ExportWlsProof kind="file" blockId={block.id} />
          </div>}
        {import.meta.env.DEV && block.kind === "wls_build" && block.integrity === "public_linkage_checked" &&
          block.hash && block.proofCommitment && <OpenBuildInWlsVerifier
            target={{ kind:"build", number:block.blockNumber, hash:block.hash, commitment:block.proofCommitment }} />}
        {block.kind === "wls_build" && <Link className="min-h-11 rounded-lg border border-[#456265] p-3 underline" href="/nexus-explorer?view=mine">Open My receipts</Link>}
        {block.kind === "monetary" && block.receiptId&&<><Link className="min-h-11 rounded-lg border border-[#456265] p-3 underline" href={explorerUrl("receipts","receipt",block.receiptId)}>Public receipt record</Link>
          <Link className="min-h-11 rounded-lg border border-[#456265] p-3 underline" href={`/nexus-explorer?view=mine&id=${encodeURIComponent(block.receiptId)}`}>Check my source evidence</Link></>}
        {block.previousBlockNumber != null
          ? <Link className="min-h-11 rounded-lg border border-[#456265] p-3 underline" href={explorerUrl("blocks","block",String(block.previousBlockNumber))}>Previous block #{block.previousBlockNumber}</Link>
          : <span>{block.previousBlockNumber === null ? "No previous block in this snapshot" : "Previous block unavailable"}</span>}
        {block.nextBlockNumber != null
          ? <Link className="min-h-11 rounded-lg border border-[#456265] p-3 underline" href={explorerUrl("blocks","block",String(block.nextBlockNumber))}>Next block #{block.nextBlockNumber}</Link>
          : <span>{block.nextBlockNumber === null ? "No next block in this snapshot" : "Next block unavailable"}</span>}
      </nav>
      <p className="sm:col-span-2 lg:col-span-3 text-xs leading-5 text-[#9eafad]">Public linkage checks apply to the envelope and preceding links in its own record domain. WLS file evidence binds saved participant acknowledgements, not remote device attestation. No independent consensus or external settlement is implied.</p>
    </div>;
  }
  if (type === "execution") {
    const execution = record as ExplorerExecution;
    return <div className="mt-4 grid gap-3 border-t border-[#2b4144] pt-4 sm:grid-cols-2 lg:grid-cols-3">
      <Evidence label="Contract" value={execution.contractName} /><Evidence label="Public slug" value={`/${execution.contractSlug}`} /><Evidence label="Executed" value={dateLabel(execution.executedAt)} />
      <Evidence label="Cycles" value={execution.cycleCount.toLocaleString()} /><Evidence label="Halted" value={execution.halted ? "Yes" : "No"} /><Evidence label="Output" value={execution.truncated ? "Truncated" : "Not marked truncated"} />
      <Evidence label="Record status" value="Legacy · unverified" />
      <Link className="min-h-11 p-3 text-xs text-cyan-200 underline" href={explorerUrl("contracts","contract",execution.contractId)}>Public contract details</Link>
    </div>;
  }
  const contract = record as ExplorerContract;
  return <div className="mt-4 grid gap-3 border-t border-[#2b4144] pt-4 sm:grid-cols-2">
    <Evidence label="Name" value={contract.name} /><Evidence label="Public slug" value={`/${contract.slug}`} /><Evidence label="Deployed" value={dateLabel(contract.deployedAt)} />
    <div className="sm:col-span-2"><Evidence label="Description" value={contract.description || "No description provided"} /></div>
    <Link className="min-h-11 p-3 text-xs text-cyan-200 underline" href={`/nexus-explorer?view=executions&slug=${encodeURIComponent(contract.slug)}`}>Browse this contract’s executions</Link>
  </div>;
}

function OwnedView({ query, authLoading, authenticated, requestedId, onLookup }: {
  query: UseQueryResult<OwnedExplorerData, Error>;
  authLoading: boolean;
  authenticated: boolean;
  requestedId: string | null;
  onLookup: (id: string) => void;
}) {
  const [lookupId, setLookupId] = useState(requestedId ?? "");
  useEffect(() => setLookupId(requestedId ?? ""), [requestedId]);
  if (authLoading) return <div aria-label="Checking sign-in status" className="space-y-3"><div className="h-12 animate-pulse rounded-lg bg-[#233538]" /><div className="h-24 animate-pulse rounded-lg bg-[#1d3033]" /></div>;
  if (!authenticated) return <div className="rounded-xl border border-[#3b5154] bg-[#192a2d] p-5">
    <div className="flex gap-3"><LockKeyhole className="mt-0.5 shrink-0 text-[#9accc0]" size={18} /><div>
      <h2 className="text-sm font-semibold text-[#e2ebe7]">Private, account-scoped records</h2>
      <p className="mt-1 text-sm leading-6 text-[#aabbb8]">Sign in to request receipts associated with your account. No owned-record request is made while signed out.</p>
      <Link href="/auth" className="mt-3 inline-flex min-h-10 items-center rounded-lg border border-[#50686a] px-3 text-xs text-[#c6ddd6] hover:bg-[#24383b]">Sign in to view My receipts</Link>
    </div></div>
  </div>;
  const lookupForm = <form onSubmit={(event) => { event.preventDefault(); onLookup(lookupId.trim()); }}
    className="mb-4 flex flex-col gap-2 rounded-xl border border-[#334b4e] bg-[#192a2d] p-3 sm:flex-row">
    <label className="min-w-0 flex-1"><span className="sr-only">Look up your older receipt or payment intent by UUID</span>
      <input value={lookupId} onChange={(event) => setLookupId(event.target.value)} placeholder="Optional exact receipt or payment-intent UUID"
        className="h-11 w-full rounded-lg border border-[#40585b] bg-[#142225] px-3 font-mono text-xs text-[#e3ece8] placeholder:font-sans placeholder:text-[#819496] focus:border-[#78c5b7] focus:outline-none" /></label>
    <button type="submit" className="min-h-11 rounded-lg bg-[#82cbbb] px-4 text-xs font-semibold text-[#102123] transition hover:bg-[#a0ddcf]">Look up exact ID</button>
    {requestedId && <button type="button" onClick={() => onLookup("")} className="min-h-11 rounded-lg border border-[#40585b] px-3 text-xs text-[#c6d5d1] hover:bg-[#25393c]">Latest 50</button>}
  </form>;
  if (query.isLoading || query.isFetching) return <>{lookupForm}<p role="status" className="my-3 text-xs text-amber-200">Checking the current owner and source evidence; previous private results are hidden.</p><SkeletonRows /></>;
  if (query.isError) return <>{lookupForm}<QueryError title="Owned receipt evidence is unavailable" error={query.error} onRetry={() => { void query.refetch(); }} /></>;
  const receipts = query.data?.receipts ?? [];
  const payments = query.data?.payments ?? [];
  if (!receipts.length && !payments.length) return <>{lookupForm}<Empty title={requestedId ? "No matching owned record" : "No recent owned records returned"}
    note={requestedId ? "The requested identifier did not resolve to a receipt or payment intent for this account." : "This account's latest receipt and payment history is empty. Historical records may remain unavailable."} /></>;
  return <div className="space-y-5">
    {lookupForm}
    <div className="flex flex-col gap-1 rounded-xl border border-[#334b4e] bg-[#192a2d] p-4 sm:flex-row sm:items-center sm:justify-between">
      <div><h2 className="text-sm font-semibold text-[#e3ece8]">Private receipt evidence</h2>
        <p className="mt-1 text-xs leading-5 text-[#a8b7b5]">Posted, provider-settled, and included are distinct states. A fee reserve is not a paid fee.</p></div>
      <p className="shrink-0 text-xs text-[#8fa6a6]">Latest 50 · observed {dateLabel(query.data?.observedAt)}</p>
    </div>
    {receipts.length > 0 && <section className="space-y-3"><h3 className="text-[11px] font-semibold uppercase tracking-[.15em] text-[#9bc8bf]">Internal receipts · {receipts.length}</h3>
      {receipts.map((receipt) => <OwnedReceipt key={receipt.receiptId} receipt={receipt} />)}</section>}
    {payments.length > 0 && <section className="space-y-3"><h3 className="text-[11px] font-semibold uppercase tracking-[.15em] text-[#e0c991]">Lightning intents · {payments.length}</h3>
      {payments.map((payment) => <PaymentEvidence key={payment.intentId} payment={payment} />)}</section>}
    <p className="rounded-lg border border-[#574c35] bg-[#302a1d]/40 p-3 text-xs leading-5 text-[#c6bfae]">{MONETARY_TRUST_NOTICE}</p>
  </div>;
}
