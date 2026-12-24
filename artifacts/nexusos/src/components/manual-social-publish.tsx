import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  checkManualSocial, disconnectManualSocial, getGetManualSocialQueryKey, getManualSocial, startManualSocialConnect, submitManualSocial,
  type ManualSocialAccount, type ManualSocialJob, type ManualSocialOverview,
} from "@workspace/api-client-react";
import type { VaultFile } from "@shared/wave-vault";

type Provider = "instagram" | "youtube";
type Visibility = "public" | "unlisted" | "private" | "account";
const field = "min-h-11 rounded-xl border border-[#adbfba] bg-white px-3 py-2 text-sm";
const action = `${field} font-semibold text-[#24453f] hover:bg-[#eef4ef] disabled:cursor-not-allowed disabled:opacity-50`;
const primary = "min-h-11 rounded-xl bg-[#294e44] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1f4038] disabled:cursor-not-allowed disabled:opacity-50";
const providerName: Record<Provider, string> = { instagram: "Instagram Reels", youtube: "YouTube Shorts" };
const stateLabel: Record<ManualSocialJob["state"], string> = {
  preparing: "Preparing upload", processing: "Provider processing", publishing: "Publishing at provider",
  confirmed: "Confirmed by provider", failed: "Failed", unknown: "Status unknown - recheck with provider",
};
const visibilityLabel: Record<Visibility, string> = {
  public: "Public", unlisted: "Unlisted (anyone with the link)", private: "Private (only you)", account: "Account audience (per Instagram account settings)",
};
const feedback: Record<string, string> = {
  connected: "Account connected. Review the destination before publishing.",
  declined: "Connection declined. Nothing was connected.",
  scope: "Required permissions were not granted. Nothing was connected.",
  unsupported: "This account type is not supported for publishing.",
  unavailable: "The provider connection is unavailable right now.",
  expired: "The connection request expired. Start Connect again.",
};
const sizeText = (s: number) => s < 1024 ? `${s} bytes` : s < 1024 ** 2 ? `${(s / 1024).toFixed(1)} KiB` : `${(s / 1024 ** 2).toFixed(1)} MiB`;
const draftStatus: Record<VaultFile["status"], string> = {
  ready: "Saved privately", pending: "Upload not confirmed", uploading: "Upload in progress", failed: "Upload failed", deleting: "Cleanup pending",
};

function safeConsent(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
    return u.hostname === "accounts.google.com" || u.hostname === "www.facebook.com" ? u.href : null;
  } catch { return null; }
}
function safeResult(raw: string | null): string | null {
  if (!raw) return null;
  if (/^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/.test(raw) ||
      /^https:\/\/www\.instagram\.com\/(?:reel|p)\/[A-Za-z0-9_-]+\/?$/.test(raw)) return raw;
  return null;
}

export default function ManualSocialPublish({ ownerId, draft, disabled }: { ownerId: string; draft: VaultFile | null; disabled: boolean }) {
  const client = useQueryClient();
  const queryKey = [...getGetManualSocialQueryKey(), ownerId] as const;
  // Use the same QueryClientProvider instance as the rest of the site.
  const overview = useQuery({queryKey, queryFn:({signal})=>getManualSocial({signal}), enabled:!!ownerId,
    refetchInterval:query=>query.state.data?.jobs.some(j=>j.state==="preparing"||j.state==="publishing")?5000:false});
  const [accountId, setAccountId] = useState("");
  const [caption, setCaption] = useState("");
  const [title, setTitle] = useState("");
  const [visibility, setVisibility] = useState<Visibility | null>(null);
  const [kids, setKids] = useState<boolean | null>(null);
  const [approval, setApproval] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [banner, setBanner] = useState("");
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);

  // Identity change: abort in-flight work and reset the whole form.
  useLayoutEffect(() => {
    generation.current += 1;
    controller.current?.abort();
    controller.current = null;
    setAccountId(""); setCaption(""); setTitle(""); setVisibility(null); setKids(null);
    setApproval(""); setBusy(null); setNotice(""); setError("");
    return () => { generation.current += 1; controller.current?.abort(); controller.current = null; };
  }, [ownerId]);

  // Read fixed feedback code once, then scrub it from the URL.
  useEffect(() => {
    const url = new URL(window.location.href);
    const code = url.searchParams.get("social");
    if (code === null) return;
    setBanner(feedback[code] ?? "");
    url.searchParams.delete("social");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, []);

  const data: ManualSocialOverview | undefined = overview.data;
  const accounts = data?.accounts ?? [];
  const account: ManualSocialAccount | undefined = accounts.find(a => a.id === accountId);
  const provider = account?.provider as Provider | undefined;
  const ready = draft && draft.status === "ready" && draft.sha256 ? draft : null;

  useEffect(() => { if (accountId && data && !account) { setAccountId(""); setApproval(""); } }, [accountId, data, account]);

  const clear = () => { setApproval(""); setNotice(""); setError(""); };
  const effectiveVisibility: Visibility | null = provider === "instagram" ? "account" : visibility;
  const titleOk = provider !== "youtube" || (title.trim().length > 0 && title.length <= 100);
  const kidsOk = provider !== "youtube" || kids !== null;
  const complete = !!(ready && account && effectiveVisibility && titleOk && kidsOk && caption.length <= 2200);
  const reviewKey = complete ? JSON.stringify([ready!.id, ready!.sha256, ready!.name, ready!.size, account!.id, account!.revision, caption,
    provider === "youtube" ? title : "", effectiveVisibility, provider === "youtube" ? kids : null]) : "";
  const approved = !!reviewKey && approval === reviewKey;

  async function run(kind: string, op: (signal: AbortSignal, gen: number) => Promise<void>) {
    if (controller.current) return;
    const gen = generation.current;
    const c = new AbortController();
    controller.current = c;
    setBusy(kind); setError(""); setNotice("");
    const timer = window.setTimeout(() => c.abort(new Error("The request timed out.")), 60_000);
    try { await op(c.signal, gen); }
    catch (cause) {
      if (gen === generation.current && controller.current === c) {
        const r = c.signal.aborted ? c.signal.reason : cause;
        setError(c.signal.aborted && (kind === "submit" || kind.startsWith("check-"))
          ? "The request timed out. Refresh publication status before trying again. The provider may still be processing it."
          : r instanceof Error ? r.message : "The request could not be completed.");
      }
    } finally {
      window.clearTimeout(timer);
      if (controller.current === c) { controller.current = null; setBusy(null); }
    }
  }
  const putJob = (job: ManualSocialJob) => client.setQueryData<ManualSocialOverview>(queryKey, prev => prev && ({
    ...prev, jobs: [job, ...prev.jobs.filter(j => j.id !== job.id)],
  }));

  const connect = (p: Provider) => run(`connect-${p}`, async (signal, gen) => {
    const consent = await startManualSocialConnect(p, { signal });
    if (gen !== generation.current) return;
    const href = safeConsent(consent.url);
    if (!href) throw new Error("The consent address was not an approved provider page. Nothing was opened.");
    window.location.assign(href);
  });
  const disconnect = (a: ManualSocialAccount) => run(`disconnect-${a.id}`, async (signal, gen) => {
    await disconnectManualSocial(a.id, { signal });
    if (gen !== generation.current) return;
    if (accountId === a.id) { setAccountId(""); setApproval(""); }
    await client.invalidateQueries({ queryKey });
    setNotice(`${a.label} disconnected from NexusOS. Provider permissions may need to be revoked separately in your ${a.provider === "youtube" ? "Google" : "Facebook"} settings.`);
  });
  const publish = () => {
    if (!approved || !ready || !account || !effectiveVisibility) return;
    const body = {
      accountId: account.id, accountRevision: account.revision, draftId: ready.id, sha256: ready.sha256!,
      caption, title: provider === "youtube" ? title.trim() : "", visibility: effectiveVisibility,
      madeForKids: provider === "youtube" ? kids : null, approved: true as const,
    };
    setApproval("");
    void run("submit", async (signal, gen) => {
      const job = await submitManualSocial(body, { signal });
      if (gen !== generation.current) return;
      putJob(job);
      setNotice(`Submitted to ${providerName[job.provider]}. Current status: ${stateLabel[job.state]}.`);
    });
  };
  const recheck = (j: ManualSocialJob) => run(`check-${j.id}`, async (signal, gen) => {
    const job = await checkManualSocial(j.id, { signal });
    if (gen !== generation.current) return;
    putJob(job);
  });

  const off = disabled || !!busy;
  const jobs = data?.jobs ?? [];

  return <section aria-labelledby="manual-social-title" className="min-w-0 space-y-4 border-t border-[#d1dbd2] pt-5 text-[#263e35]" data-testid="section-manual-social">
    <h2 id="manual-social-title" className="text-lg font-semibold">External social publication</h2>
    <p className="text-sm text-[#475e56]">P2P approval does not authorise an external post. Media only goes to the provider after you approve it here and press Publish. Discarding a draft does not remove an upload already sent to a provider.</p>
    <p className="text-sm text-[#475e56]">Choose a 3–180 second square or portrait MP4 (H.264, up to 32 MiB). YouTube decides whether it appears as a Short. To prevent duplicates, the same bytes cannot be submitted twice to the same connected account.</p>
    {banner && <p role="status" data-testid="status-social-feedback" className="rounded-lg bg-[#e0ede2] px-3 py-2 text-sm font-medium">{banner}</p>}

    {overview.isPending && <div aria-busy="true" className="space-y-2" data-testid="status-social-loading">
      <div className="h-11 animate-pulse rounded-xl bg-[#e3ebe4]" /><div className="h-11 w-2/3 animate-pulse rounded-xl bg-[#e3ebe4]" />
    </div>}
    {overview.isError && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">
      Could not load social destinations.
      <button type="button" className={action} data-testid="button-social-retry" onClick={() => void overview.refetch()}>Retry</button>
    </div>}

    {data && <>
      <div className="rounded-xl border border-[#d1dbd2] bg-white/80 p-3 sm:p-4 space-y-3">
        <h3 className="font-semibold">Connected accounts</h3>
        <div className="grid gap-2 sm:grid-cols-2">
          {data.destinations.map(d => <div key={d.provider} className="rounded-xl border border-[#ccd8ce] p-3 text-sm" data-testid={`card-destination-${d.provider}`}>
            <p className="font-semibold">{providerName[d.provider]}</p>
            <p className="mt-1 text-[#475e56]" data-testid={`text-destination-message-${d.provider}`}>{d.message}</p>
            {!d.configured && <p className="mt-1 font-medium text-[#8a5040]">App setup is incomplete.</p>}
            <button type="button" className={`${action} mt-2 w-full`} disabled={off || !d.configured} data-testid={`button-connect-${d.provider}`}
              onClick={() => void connect(d.provider)}>{busy === `connect-${d.provider}` ? "Opening consent..." : `Connect ${d.provider === "youtube" ? "YouTube" : "Instagram"}`}</button>
          </div>)}
        </div>
        {accounts.length === 0 ? <p className="text-sm text-[#475e56]" data-testid="text-no-accounts">No connected accounts.</p> :
          <ul className="space-y-2">{accounts.map(a => <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#ccd8ce] px-3 py-2 text-sm" data-testid={`row-account-${a.id}`}>
            <span className="min-w-0 break-words"><strong>{a.label}</strong> · {providerName[a.provider]}
              <span className="block text-xs text-[#475e56]">Authorised {new Date(a.connectedAt).toLocaleDateString()}. The provider checks access before posting.</span>
            </span>
            <button type="button" className={action} disabled={off} data-testid={`button-disconnect-${a.id}`} onClick={() => void disconnect(a)}>
              {busy === `disconnect-${a.id}` ? "Disconnecting..." : "Disconnect"}</button>
          </li>)}</ul>}
      </div>

      <fieldset disabled={off} className="min-w-0 space-y-3">
        <legend className="sr-only">External publication details</legend>
        <div className="rounded-xl border border-[#ccd8ce] bg-[#f4f7f2] p-3 text-sm" data-testid="text-social-draft">
          {draft ? <p className="break-words"><strong>{draft.name}</strong> · {sizeText(draft.size)} · {draft.mediaType} · {draftStatus[draft.status]}</p>
            : <p className="text-[#475e56]">Select a saved draft above to publish externally.</p>}
          {draft && !ready && <p className="mt-1 text-red-800">This draft is not verified and cannot be published.</p>}
        </div>
        <label className="block text-sm font-semibold">Destination account
          <select className={`${field} mt-1 w-full`} value={accountId} data-testid="select-social-account"
            onChange={e => { setAccountId(e.target.value); setVisibility(null); setKids(null); clear(); }}>
            <option value="">Choose a destination</option>
            {accounts.map(a => <option key={a.id} value={a.id}>{a.label} ({providerName[a.provider]})</option>)}
          </select>
        </label>
        {provider === "youtube" && <label className="block text-sm font-semibold">Title (required)
          <input className={`${field} mt-1 w-full`} value={title} maxLength={100} data-testid="input-social-title" onChange={e => { setTitle(e.target.value); clear(); }} />
        </label>}
        {provider && <label className="block text-sm font-semibold">{provider === "youtube" ? "Description" : "Caption"}
          <textarea className={`${field} mt-1 w-full`} rows={3} value={caption} maxLength={2200} data-testid="input-social-caption" onChange={e => { setCaption(e.target.value); clear(); }} />
          <span className="block text-xs font-normal text-[#475e56]">{caption.length} / 2200</span>
        </label>}
        {provider === "youtube" && <>
          <div role="radiogroup" aria-label="Visibility" className="grid gap-2 sm:grid-cols-3">
            {(["public", "unlisted", "private"] as const).map(v => <label key={v} className={`${field} flex items-start gap-2`}>
              <input type="radio" className="mt-1 accent-[#294e44]" name="social-visibility" checked={visibility === v} data-testid={`radio-visibility-${v}`}
                onChange={() => { setVisibility(v); clear(); }} /><span>{visibilityLabel[v]}</span></label>)}
          </div>
          <div role="radiogroup" aria-label="Made for kids (required)" className="grid gap-2 sm:grid-cols-2">
            {([true, false] as const).map(v => <label key={String(v)} className={`${field} flex items-start gap-2`}>
              <input type="radio" className="mt-1 accent-[#294e44]" name="social-kids" checked={kids === v} data-testid={`radio-kids-${v ? "yes" : "no"}`}
                onChange={() => { setKids(v); clear(); }} /><span>{v ? "Yes, made for kids" : "No, not made for kids"}</span></label>)}
          </div>
        </>}
        {provider === "instagram" && <p className="text-sm text-[#475e56]" data-testid="text-instagram-visibility">Visibility: {visibilityLabel.account}. Instagram does not offer a per-post private or unlisted option here.</p>}
        {reviewKey && ready && account && <div className="space-y-2 rounded-xl border border-[#c2d1c5] bg-[#eef4ef] p-3 text-sm" data-testid="panel-social-review">
          <h3 className="font-semibold">Review this publication</h3>
          <p className="break-words"><strong>{ready.name}</strong> · {sizeText(ready.size)} <span className="block">To {account.label} on {providerName[account.provider]} · {visibilityLabel[effectiveVisibility!]}</span>
            {provider === "youtube" && <span className="block">Title: {title.trim()} · {kids ? "Made for kids" : "Not made for kids"}</span>}</p>
          <p className="whitespace-pre-wrap break-words">{provider === "youtube" ? "Description: " : "Caption: "}{caption || "(none)"}</p>
          <details className="text-xs"><summary>Saved file SHA-256</summary><code className="break-all">{ready.sha256}</code></details>
          <label className="flex items-start gap-2 font-medium">
            <input type="checkbox" className="mt-1 accent-[#294e44]" checked={approved} data-testid="checkbox-social-approve"
              onChange={e => setApproval(e.target.checked ? reviewKey : "")} />
            I approve publishing this exact file, account, and settings{provider === "instagram" ? " to my Instagram account audience" : ""}.
          </label>
        </div>}
      </fieldset>
      <button type="button" className={primary} disabled={off || !approved} onClick={publish} data-testid="button-social-publish">
        {busy === "submit" ? "Submitting..." : provider ? `Publish to ${providerName[provider]}` : "Publish externally"}</button>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Publication status</h3>
          <button type="button" className={action} disabled={overview.isFetching} onClick={() => void overview.refetch()}>Refresh status</button>
        </div>
        {jobs.length === 0 && <p className="text-sm text-[#475e56]" data-testid="text-no-jobs">No external publications for this account.</p>}
        <ul className="space-y-2">{jobs.map(j => {
          const link = j.state === "confirmed" ? safeResult(j.resultUrl) : null;
          return <li key={j.id} className="rounded-xl border border-[#ccd8ce] bg-white/80 p-3 text-sm" data-testid={`row-job-${j.id}`}>
            <p className="break-words"><strong>{j.fileName}</strong> · {j.accountLabel} · {providerName[j.provider]}</p>
            <p data-testid={`status-job-${j.id}`} className={j.state === "failed" ? "text-red-800 font-medium" : "font-medium"}>{stateLabel[j.state]} · {visibilityLabel[j.visibility]}</p>
            {j.message && <p className="text-[#475e56]">{j.message}</p>}
            <div className="mt-2 flex flex-wrap gap-2">
              {j.canCheck && <button type="button" className={action} disabled={off} data-testid={`button-recheck-${j.id}`} onClick={() => void recheck(j)}>
                {busy === `check-${j.id}` ? "Checking..." : j.provider === "instagram" ? "Check Reel readiness" : "Recheck status"}</button>}
              {link && <a href={link} target="_blank" rel="noopener noreferrer" className={`${action} inline-flex items-center`} data-testid={`link-job-result-${j.id}`}>
                {j.visibility === "public" ? "Open published post" : "Open on provider"}</a>}
            </div>
            {j.provider === "instagram" && j.canCheck && <p className="mt-1 text-xs text-[#475e56]">Checking readiness may finish publishing this previously approved Reel.</p>}
          </li>;
        })}</ul>
      </div>
    </>}
    {busy && <p role="status" className="text-sm" data-testid="status-social-busy">Working with the provider...</p>}
    {notice && <p role="status" className="rounded-lg bg-[#e0ede2] px-3 py-2 text-sm font-medium" data-testid="status-social-notice">{notice}</p>}
    {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900" data-testid="status-social-error">{error}</p>}
  </section>;
}
