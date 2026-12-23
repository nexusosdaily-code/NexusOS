import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useOptionalAuth } from "@/hooks/use-auth";
import { BuildActionError, launchReviewedBuild, reserveBuildAssets, uploadBuildAsset } from "@/lib/build-receipt-api";
import { BUILD_ASSET_BYTES, BUILD_ASSET_COUNT, buildReceiptUrl, sourceBytesForBuild,
  type BuildAssetBinding, type BuildProfile, type BuildReceipt } from "@shared/wls-build-contract";
import { hashBlobHost } from "@shared/wls-binary-hash-host";
import { ExportWlsProof } from "./export-wls-proof";
import { PORTABLE_CORE_SOURCE_COMPATIBILITY } from "@shared/wls-build-launch";
import { prepareReviewedBuild, type BuildSourceCompatibility } from "@shared/wls-build-preparation";

type Snapshot = { profile: BuildProfile; source: string; program: string; sourceCompatibility?: BuildSourceCompatibility };
export function LaunchReviewedBuild(props: { snapshot: Snapshot | null; unavailable: string }) {
  const auth = useOptionalAuth();
  if (!props.snapshot) return <p className="text-xs text-gray-400">{props.unavailable}</p>;
  if (auth?.isLoading) return <p role="status" className="text-xs text-gray-400">Checking sign-in for build launch…</p>;
  if (!auth?.isAuthenticated || !auth.user?.id) return <Link href="/auth" className="text-xs text-cyan-200 underline">Sign in to launch this build</Link>;
  const { user } = auth;
  const sourceLimit = sourceBytesForBuild(props.snapshot.profile);
  if (new TextEncoder().encode(props.snapshot.source).length > sourceLimit)
    return <p className="text-xs text-amber-200">This launch profile supports at most {sourceLimit / 1024} KiB of UTF-8 source.</p>;
  return <PreparationChoice key={JSON.stringify([user.id, props.snapshot.profile, props.snapshot.source, props.snapshot.program])}
    owner={user.id} snapshot={props.snapshot} />;
}

function PreparationChoice({ owner, snapshot }: { owner: string; snapshot: Snapshot }) {
  const [portable, setPortable] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const reviewed = useMemo(() => {
    if (!portable) return { snapshot };
    try {
      const prepared = prepareReviewedBuild(snapshot.profile, snapshot.source, PORTABLE_CORE_SOURCE_COMPATIBILITY);
      return { snapshot: { ...snapshot, program: prepared.program, sourceCompatibility: PORTABLE_CORE_SOURCE_COMPATIBILITY } };
    } catch {
      return { error: "This source could not be prepared under the portable-compatible effect-free limits. Edit and compile again, or explicitly choose legacy preparation." };
    }
  }, [portable, snapshot]);
  return <div className="space-y-2">
    {/* Source-preparation choice applies to the two core launch profiles only. */}
    {(snapshot.profile === "WLS-CORE/1" || snapshot.profile === "WLS-CORE-LAUNCH/2") && <fieldset className="space-y-2 text-xs text-slate-200">
      <legend className="font-semibold">Source preparation for this launch</legend>
      <label className="flex min-h-10 items-center gap-2"><input data-testid="input-portable-source" type="checkbox" checked={portable} disabled={attempted}
        onChange={event => setPortable(event.target.checked)} />
        Use portable-compatible WLS preparation (explicit opt-in)
      </label>
      <p>{portable ? PORTABLE_CORE_SOURCE_COMPATIBILITY : "Legacy preparation (default)"}.
        This is a source preparation choice, not a new execution profile or permission.</p>
      <p>New compilation and launch create new evidence; they do not migrate or re-sign old receipts.
        Source-version metadata is not a signed claim in the proof. Portable preparation checks instruction compatibility,
        not successful execution or issuer trust.</p>
      {attempted && <p>The choice is fixed for this launch and its retries. Edit and compile a new build to start a different review.</p>}
    </fieldset>}
    {reviewed.snapshot ? <LaunchForm key={portable ? PORTABLE_CORE_SOURCE_COMPATIBILITY : "legacy"}
      owner={owner} snapshot={reviewed.snapshot} onAttempt={() => setAttempted(true)} /> :
      <p role="alert" className="text-xs text-amber-200">{reviewed.error}</p>}
  </div>;
}

function LaunchForm({ owner, snapshot, onAttempt }: { owner: string; snapshot: Snapshot; onAttempt: () => void }) {
  const attachmentInput = useId();
  const [approved, setApproved] = useState(false);
  const [status, setStatus] = useState<"idle" | "pending" | "error" | "saved">("idle");
  const [message, setMessage] = useState("");
  const [receipt, setReceipt] = useState<BuildReceipt | null>(null);
  const [files, setFiles] = useState<{ file: File; binding: BuildAssetBinding }[]>([]);
  const [checkingFiles, setCheckingFiles] = useState(false);
  const [fileError, setFileError] = useState("");
  const [activity, setActivity] = useState("");
  const [confirmedUploads, setConfirmedUploads] = useState<string[]>([]);
  const checking = useRef<AbortController | null>(null);
  const retryId = useRef<string>(undefined);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => {
    const request = current.current, local = checking.current;
    current.current = null; checking.current = null;
    request?.abort(); local?.abort();
  }, []);

  async function choose(selection: File[]) {
    checking.current?.abort();
    checking.current = null;
    setFiles([]); setApproved(false); setFileError(""); setConfirmedUploads([]);
    setStatus("idle"); retryId.current = undefined;
    if (!selection.length) { setCheckingFiles(false); return; }
    if (selection.length > BUILD_ASSET_COUNT || selection.some(f => f.size === 0) ||
        selection.reduce((total,f) => total+f.size,0) > BUILD_ASSET_BYTES) {
      setCheckingFiles(false); setFileError("Choose up to four non-empty files, no more than 16 MiB total."); return;
    }
    const controller = new AbortController(); checking.current = controller;
    setCheckingFiles(true);
    try {
      const reviewed = [];
      for (const file of selection) {
        const digest = await hashBlobHost(file,controller.signal);
        reviewed.push({ file, binding:{ id:crypto.randomUUID(), size:file.size, digest } });
      }
      if (checking.current === controller) setFiles(reviewed);
    } catch {
      if (checking.current === controller) setFileError("Could not verify the selected file bytes. Choose the files again.");
    } finally {
      if (checking.current === controller) { checking.current = null; setCheckingFiles(false); }
    }
  }

  async function launch() {
    if (!approved || current.current || receipt || checkingFiles || fileError) return;
    onAttempt();
    const controller = new AbortController();
    current.current = controller;
    let deadline: number | undefined;
    setStatus("pending");
    try {
      retryId.current ??= crypto.randomUUID();
      const requestId = retryId.current, assets = files.map(item => item.binding);
      if (assets.length) {
        setActivity("Checking saved private attachments…");
        deadline = window.setTimeout(() => controller.abort(), 15_000);
        const ready = await reserveBuildAssets(owner,requestId,assets,controller.signal);
        window.clearTimeout(deadline); deadline = undefined;
        if (current.current !== controller) return;
        setConfirmedUploads([...ready]);
        for (const {file,binding} of files) {
          if (ready.has(binding.id)) continue;
          setActivity(`Uploading ${file.name} · 0%`);
          await uploadBuildAsset(owner,requestId,binding.id,file,controller.signal,bytes => {
            if (current.current === controller) setActivity(bytes >= file.size ?
              `Checking stored bytes for ${file.name}…` : `Uploading ${file.name} · ${Math.floor(bytes/file.size*100)}%`);
          });
          if (current.current !== controller) return;
          ready.add(binding.id); setConfirmedUploads([...ready]);
        }
      }
      setActivity("Waiting for a verified VM result and a saved receipt…");
      deadline = window.setTimeout(() => controller.abort(), assets.length ? 45_000 : 15_000);
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(snapshot.program));
      if (current.current !== controller) return;
      if (controller.signal.aborted) throw new Error("Launch preparation timed out");
      const programDigest = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
      const saved = await launchReviewedBuild(owner, controller.signal, { profile: snapshot.profile, source: snapshot.source,
        requestId, programDigest, ...(snapshot.sourceCompatibility ? { sourceCompatibility: snapshot.sourceCompatibility } : {}),
        ...(assets.length ? { assets } : {}) });
      if (current.current !== controller) return;
      setReceipt(saved); setStatus("saved");
    } catch (error) {
      if (current.current !== controller) return;
      setMessage(controller.signal.aborted ? "Stopped waiting. Retry this same build to recover any saved attachments or receipt." :
        error instanceof BuildActionError ? error.message : "Launch could not be confirmed. Retry this same build to check for saved evidence.");
      setStatus("error");
    } finally {
      if (deadline !== undefined) window.clearTimeout(deadline);
      if (current.current === controller) current.current = null;
    }
  }

  return <section aria-label="Launch build" className="space-y-2 rounded-lg border border-cyan-700/60 bg-cyan-950/30 p-3 text-xs text-slate-200">
    <p><strong>Launch build · {snapshot.profile}</strong></p>
    <p>Shared CE→SE and VM workflow: launch a private receipt → explicitly export its proof →
      optionally include that same receipt in Explorer → verify and replay in WLS Verifier.
      Save the proof and, if included, its separate block-link file before going offline.</p>
    <p>Executable source: {new TextEncoder().encode(snapshot.source).length.toLocaleString()} bytes of {sourceBytesForBuild(snapshot.profile) / 1024} KiB (UTF-8).
      Optional files: up to 4, 16 MiB total per build. These are separate limits.</p>
    <p>Portable proofs support up to 256 KiB of compiled instructions. The extended source budget does not increase that replay export limit.</p>
    <p>Run the reviewed program on the server and save a private Explorer receipt. Launching does not send files, make payments, or create a public record.</p>
    <details>
      <summary className="cursor-pointer text-cyan-200">Inspect the exact compiled program</summary>
      <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-black/40 p-2">{snapshot.program}</pre>
    </details>
    {receipt ? <div role="status" className="space-y-1">
      <p>VM run completed · Receipt recorded · {receipt.inclusion === "included" ? "Included" : "Private at launch"}</p>
      <div className="flex flex-wrap items-center gap-4">
        <Link href={buildReceiptUrl(receipt.id)} className="inline-flex min-h-10 items-center text-cyan-200 underline">Open in My receipts</Link>
        <Link href={`/marketplace?tab=wls-apps&publish=1&buildId=${encodeURIComponent(receipt.id)}`} className="inline-flex min-h-10 items-center font-medium text-emerald-300 underline">List on Marketplace to earn sats →</Link>
      </div>
    </div> : <>
      <div className="space-y-1 border-t border-cyan-900 pt-2">
        <label className="block font-semibold" htmlFor={attachmentInput}>Private build attachments</label>
        <input id={attachmentInput} type="file" multiple disabled={status === "pending"}
          onChange={event => { void choose(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ""; }}
          className="max-w-full text-xs file:mr-2 file:rounded file:border-0 file:bg-cyan-950 file:p-2 file:text-cyan-100" />
        <p>Files are off-chain and not read by the VM. Saved attachments expire after seven days; the receipt keeps the checked size and digest.</p>
        {checkingFiles && <p role="status">Reading selected files in 64 KiB pieces. Nothing uploaded yet.</p>}
        {fileError && <p role="alert">{fileError}</p>}
        {files.length > 0 && <ul className="space-y-1">{files.map(({file,binding}) =>
          <li key={binding.id} className="break-all"><strong>{file.name}</strong> · {binding.size.toLocaleString()} bytes ·
            {confirmedUploads.includes(binding.id) ? " Previously verified; receipt not yet confirmed" : " Selected locally; not uploaded"}
            <details><summary>Reviewed SHA-256</summary><code>{binding.digest}</code></details></li>)}</ul>}
        {(files.length > 0 || checkingFiles || fileError) && status !== "pending" &&
          <button type="button" className="min-h-9 underline" onClick={() => void choose([])}>Clear attachments</button>}
      </div>
      <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={approved}
        disabled={status === "pending" || checkingFiles || !!fileError} onChange={event => setApproved(event.target.checked)} />
        I reviewed the compiled instructions and authorise this exact build.
      </label>
      <button type="button" disabled={!approved || status === "pending" || checkingFiles || !!fileError} onClick={() => void launch()}
        className="min-h-10 rounded-md border border-cyan-600 px-3 font-semibold text-cyan-100 disabled:opacity-45">
        {status === "pending" ? "Launching…" : status === "error" ? "Retry same build" : "Launch build"}
      </button>
      {status === "pending" && <div><p role="status" className="break-all">{activity}</p><button type="button"
        onClick={() => current.current?.abort()} className="min-h-10 underline">Cancel launch</button></div>}
      {status === "error" && <p role="alert">{message}</p>}
    </>}
    {import.meta.env.DEV && <ExportWlsProof key={receipt?.id ?? "waiting"} kind="build"
      receipt={receipt} owner={owner} program={snapshot.program} />}
  </section>;
}
