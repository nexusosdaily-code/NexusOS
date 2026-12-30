import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import {
  MAX_BYTES,
  verifyLocalFile,
  isLiveIssuer,
  replayVerified,
  openSample,
  prepareOffline,
  offlinePrepared,
  downloadAudit,
  downloadAlteredTestCopy,
  takeExplorerFileProof,
  type ProofView,
} from './verifier-client';
import { importTrustFile, hasLiveIssuer, hasTrustChannel, onTrustChanged, readTrustCheckpoint } from './verifier-trust-client';
import { trustFreshness, type TrustSnapshot } from '../../../shared/wls-verifier-trust';
import { BuildBlockLinkCheck } from './BuildBlockLinkCheck';
import { FinanceBlockLinkCheck } from './FinanceBlockLinkCheck';
import { ReceiptBlockLinkCheck } from './ReceiptBlockLinkCheck';
import { ContractBlockLinkCheck } from './ContractBlockLinkCheck';
import { CHAIN_RECEIPT_LABEL } from '../../../shared/wls-chain-receipt';
import { FinancialEvidenceCheck } from './FinancialEvidenceCheck';
import { HistoryCheck } from './HistoryCheck';
import { ForkReportInspector } from './ForkReportInspector';
import { MirrorSelfVerify, downloadRelayStarterScript } from './MirrorSelfVerify';
import { SplitViewCheck } from './SplitViewCheck';
import { RelayProofCheck } from './RelayProofCheck';
import { KeyTransparencyCheck } from './KeyTransparencyCheck';
import {
  FILE_REFERENCE_BYTES, fileReferenceText, readFileReference, readVerifierTarget, requireExplorerMatch,
  verifierHandoffPath, type FileExplorerTarget,
} from '../../../shared/wls-verifier-handoff';

declare const __WLS_RELEASE_CANDIDATE__: boolean;
declare const __WLS_PREVIEW_TEST_TOOLS__: boolean;

type Replay = 'not-run' | 'running' | 'match' | 'mismatch' | 'rejected';
type Offline = 'checking' | 'not-ready' | 'preparing' | 'ready' | 'unavailable';
type Tone = 'ok' | 'warn' | 'bad' | 'idle';
type TrustDisplay = TrustSnapshot | 'checking' | 'unavailable' | undefined;

const toneCls: Record<Tone, string> = {
  ok: 'bg-primary text-primary-foreground border-primary',
  warn: 'bg-accent/15 text-foreground border-accent',
  bad: 'bg-destructive text-destructive-foreground border-destructive',
  idle: 'bg-transparent text-muted-foreground border-input border-dashed',
};

function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center border px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider ${toneCls[tone]}`}>
      {children}
    </span>
  );
}

function Row({ label, hint, tone, value, testid }: { label: string; hint: string; tone: Tone; value: string; testid: string }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-start gap-3 border-t border-border py-3 first:border-t-0">
      <div>
        <div className="font-serif text-base">{label}</div>
        <div className="text-xs text-muted-foreground leading-snug">{hint}</div>
      </div>
      <div data-testid={testid}><Pill tone={tone}>{value}</Pill></div>
    </div>
  );
}

function Btn({ children, onClick, disabled, testid, variant = 'ghost' }: { children: ReactNode; onClick: () => void; disabled?: boolean; testid: string; variant?: 'solid' | 'accent' | 'ghost' }) {
  const v = {
    solid: 'bg-primary text-primary-foreground border-primary hover:bg-primary/90',
    accent: 'bg-accent text-accent-foreground border-accent hover:bg-accent/90',
    ghost: 'bg-card text-foreground border-input hover:border-foreground',
  }[variant];
  return (
    <button type="button" data-testid={testid} onClick={onClick} disabled={disabled}
      className={`min-h-11 border px-4 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${v}`}>
      {children}
    </button>
  );
}

const fmtBytes = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MiB` : `${Math.round(n / 1024)} KiB`);

function App() {
  const [handoff] = useState(() => __WLS_PREVIEW_TEST_TOOLS__ ? readVerifierTarget(location.hash) : null);
  const [reference, setReference] = useState<FileExplorerTarget | null>(null);
  const [referenceBusy, setReferenceBusy] = useState(false);
  const [referenceError, setReferenceError] = useState<string | null>(null);
  const target = handoff?.target ?? reference;
  const [file, setFile] = useState<File | null>(null);
  const [view, setView] = useState<ProofView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replay, setReplay] = useState<Replay>('not-run');
  const [offline, setOffline] = useState<Offline>('checking');
  const [connected, setConnected] = useState(() => navigator.onLine);
  const [trust, setTrust] = useState<TrustDisplay>(hasTrustChannel ? 'checking' : undefined);
  const [trustError, setTrustError] = useState<string | null>(null);
  const [trustBusy, setTrustBusy] = useState(false);
  const [showRelayPrompt, setShowRelayPrompt] = useState(true);
  const [, tickClock] = useState(0);
  const gen = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const trustInput = useRef<HTMLInputElement>(null);
  const referenceInput = useRef<HTMLInputElement>(null);
  const trustState = useRef('');

  useEffect(() => {
    const update = () => setConnected(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  useEffect(() => {
    let live = true;
    offlinePrepared().then((ok) => live && setOffline(ok ? 'ready' : 'not-ready')).catch(() => live && setOffline('unavailable'));
    return () => { live = false; };
  }, []);

  const invalidate = useCallback(() => {
    gen.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setView(null); setError(null); setReplay('not-run'); setBusy(false);
    return gen.current;
  }, []);

  useEffect(() => () => { gen.current += 1; abortRef.current?.abort(); }, []);

  const showTrust = useCallback((next: TrustDisplay) => {
    const key = typeof next === 'object' ? `${next.sequence}:${trustFreshness(next)}` : String(next);
    if (trustState.current && trustState.current !== key) invalidate();
    trustState.current = key;
    setTrust(next);
    tickClock(n => n + 1);
  }, [invalidate]);

  useEffect(() => {
    if (!hasTrustChannel) return;
    let live = true;
    const refresh = () => {
      readTrustCheckpoint().then(next => { if (live) showTrust(next); },
        () => { if (live) showTrust('unavailable'); });
    };
    refresh();
    const unsubscribe = onTrustChanged(refresh);
    const timer = window.setInterval(refresh, 10_000);
    window.addEventListener('focus', refresh);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      unsubscribe();
    };
  }, [showTrust]);

  useEffect(() => {
    if (typeof trust !== 'object' || trustFreshness(trust) !== 'current') return;
    const timer = window.setTimeout(() => showTrust(trust),
      Math.min(2_147_483_647, Date.parse(trust.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [trust, showTrust]);

  const updateTrust = async (e: ChangeEvent<HTMLInputElement>) => {
    const update = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!update) return;
    setTrustBusy(true);
    setTrustError(null);
    try {
      const next = await importTrustFile(update);
      showTrust(next);
    } catch (e) {
      setTrustError(e instanceof Error ? e.message : 'This trust update could not be installed.');
    } finally {
      setTrustBusy(false);
    }
  };

  const select = (f: File | null) => {
    invalidate();
    if (f?.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i.test(f?.name ?? '')) {
      setFile(null);
      setError('This is an image, not a signed proof. Choose the .wlsproof file saved from NexusOS, not a screenshot or photo.');
      return;
    }
    if (/^wls-verifier-local-audit(?:\s*\(\d+\))?\.json$/i.test(f?.name ?? '')) {
      setFile(null);
      setError('This is an audit summary, not a signed proof. Go back to NexusOS and download the .wlsproof file.');
      return;
    }
    if (f && f.size > MAX_BYTES) { setFile(null); setError(`File exceeds the ${fmtBytes(MAX_BYTES)} limit.`); return; }
    setFile(f);
  };

  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    const chosen = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (chosen) select(chosen);
  };

  const loadSample = async (kind: 'build' | 'file') => {
    const g = invalidate();
    setFile(null);
    if (inputRef.current) inputRef.current.value = '';
    setBusy(true);
    try {
      const f = await openSample(kind);
      if (g !== gen.current) return;
      setFile(f);
    } catch (e) {
      if (g === gen.current) setError(e instanceof Error ? e.message : 'Sample could not be opened.');
    } finally { if (g === gen.current) setBusy(false); }
  };

  const verifySelected = useCallback(async (selected: File) => {
    const g = invalidate();
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true);
    try {
      const v = await verifyLocalFile(selected, ac.signal);
      if (target?.kind === 'file') {
        if (!v.fileBlock) throw new Error('Choose the file acknowledgement proof for this Explorer block, not a build proof.');
        requireExplorerMatch(target, {kind:'file', ...v.fileBlock});
      } else if (target?.kind === 'build' && v.kind !== 'build') {
        throw new Error('Choose the private WLS build proof for this Explorer block, not a file acknowledgement.');
      }
      if (g === gen.current) setView(v);
    } catch (e) {
      if (g === gen.current) setError(e instanceof Error ? e.message : 'This proof could not be verified.');
    } finally { if (g === gen.current) setBusy(false); }
  }, [invalidate, target]);

  useEffect(() => {
    if (handoff?.target && (handoff.ticket || location.search === '?from=explorer')) {
      const savedTarget = new URL(verifierHandoffPath(handoff.target), location.origin).hash;
      window.history.replaceState(window.history.state, '', location.pathname + savedTarget);
    }
    if (handoff?.target.kind !== 'file' || !handoff.ticket) return;
    const selected = takeExplorerFileProof(handoff.ticket);
    if (!selected) {
      setError('The automatic handoff is no longer available. Choose the downloaded acknowledgement proof below, or reopen Verifier from the same Explorer block.');
      return;
    }
    setFile(selected);
    void verifySelected(selected);
  }, [handoff, verifySelected]);

  const verify = () => { if (file) void verifySelected(file); };

  const pickReference = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!chosen || handoff?.target) return;
    invalidate(); setReference(null); setReferenceError(null); setReferenceBusy(true);
    try {
      if (chosen.size > FILE_REFERENCE_BYTES) throw new Error('The public block reference is too large.');
      setReference(readFileReference(await chosen.text()));
    } catch (e) {
      setReferenceError(e instanceof Error ? e.message : 'This block reference could not be opened.');
    } finally { setReferenceBusy(false); }
  };
  const saveLocal = (content: Blob, name: string) => {
    const url = URL.createObjectURL(content);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  const runReplay = async () => {
    if (!view || view.kind !== 'build') return;
    const g = gen.current;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setReplay('running');
    try {
      const r = await replayVerified(view, ac.signal);
      if (g === gen.current && !ac.signal.aborted) setReplay(r);
    } catch {
      if (g === gen.current && !ac.signal.aborted) setReplay('rejected');
    }
  };

  const clear = () => { invalidate(); setFile(null); if (inputRef.current) inputRef.current.value = ''; };

  const exportAudit = async () => {
    if (!view) return;
    const g = gen.current;
    try { await downloadAudit(view, auditReplay, () => g === gen.current); }
    catch (e) {
      if (g === gen.current) {
        invalidate();
        setError(e instanceof Error ? e.message : 'The local audit could not be exported.');
      }
    }
  };

  const prep = async () => {
    setOffline('preparing');
    try {
      await prepareOffline();
      setOffline((await offlinePrepared()) ? 'ready' : 'unavailable');
    } catch { setOffline('unavailable'); }
  };

  const offLabel: Record<Offline, [Tone, string]> = {
    checking: ['idle', 'checking'], 'not-ready': ['idle', 'not prepared'], preparing: ['warn', 'preparing'],
    ready: ['ok', 'ready offline'], unavailable: ['bad', 'unavailable'],
  };
  const replayLabel: Record<Replay, [Tone, string]> = {
    'not-run': ['idle', 'not run'], running: ['warn', 'running'], match: ['ok', 'match'], mismatch: ['bad', 'mismatch'], rejected: ['bad', 'rejected'],
  };
  const canReplay = !!view && view.kind === 'build' && replay !== 'running';
  const fileFlow = target?.kind === 'file' || view?.kind === 'file';
  const financeFlow = !fileFlow && view?.kind === 'finance';
  const receiptFlow = !fileFlow && view?.kind === 'receipt';
  const contractFlow = !fileFlow && view?.kind === 'contract';
  const auditReplay = replay === 'running' ? 'not-run' : replay;
  const trustLabel = typeof trust === 'object' ? trustFreshness(trust) : trust;

  return (
    <div className="min-h-[100dvh] paper-grid">
      <div className="mx-auto max-w-3xl px-4 pb-16 pt-6 sm:px-6">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b-2 border-foreground pb-3">
          <div>
            <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-accent">Offline instrument</div>
            <h1 className="font-serif text-3xl sm:text-4xl">WLS Verifier</h1>
          </div>
          <div className="flex items-center gap-2">
            <span data-testid="status-offline"><Pill tone={offLabel[offline][0]}>{offLabel[offline][1]}</Pill></span>
            <Btn testid="button-offline" onClick={prep} disabled={offline === 'preparing' || offline === 'ready' || offline === 'checking'}>
              {offline === 'ready' ? 'Prepared' : 'Prepare offline'}
            </Btn>
          </div>
        </header>

        {showRelayPrompt && (
          <aside
            role="region"
            aria-label="Run a community mirror or relay"
            data-testid="banner-community-relay-prompt"
            className="mt-4 border-2 border-primary/50 bg-card p-3.5 sm:p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="font-mono text-[11px] uppercase tracking-widest text-primary">
                  Community Mirror &amp; Relay Kit · Zero Cookies
                </div>
                <p className="text-sm text-foreground leading-snug">
                  <strong>Help decentralize verification:</strong> download our starter kit to run your own
                  zero-cookie verifier mirror or tiny ML-DSA-65 community relay on a $5 VPS, Raspberry Pi, or laptop.
                </p>
              </div>
              <button
                type="button"
                aria-label="Dismiss community relay prompt"
                data-testid="button-dismiss-relay-prompt"
                onClick={() => setShowRelayPrompt(false)}
                className="min-h-9 min-w-9 shrink-0 border border-border px-2 text-xs text-muted-foreground hover:text-foreground"
              >
                ×
              </button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Btn testid="button-prompt-download-relay" variant="solid" onClick={downloadRelayStarterScript}>
                Download Relay Starter (.sh)
              </Btn>
              <Btn
                testid="button-prompt-jump-guide"
                onClick={() => document.getElementById('community-mirror-relay')?.scrollIntoView({ behavior: 'smooth' })}
              >
                Mirror &amp; Relay Guide
              </Btn>
            </div>
          </aside>
        )}

        <p className="mt-3 text-sm text-muted-foreground">
          Runs in this browser. No upload, no login. Saved proofs can be checked without starting a new transfer.
          {offline === 'unavailable' && ' Offline preparation is unavailable in this environment.'}
          {offline === 'not-ready' && ' Prepare this browser while connected before relying on an offline launch.'}
        </p>
        <p role="status" data-testid="status-connection" className="mt-2 text-xs text-muted-foreground">
          {connected ? 'Browser reports a network connection; this does not confirm Internet access.'
            : 'Browser reports offline. Both proof verification and build block-link checking work with saved local files.'}
          {' '}Disconnecting does not require a reload. After a reload, choose the same saved proof in Evidence and the same saved block-link file in step 04.
          {' '}Ready offline confirms the app cache, not your connection or saved files.
        </p>
        <p className="mt-2 text-xs text-muted-foreground">
          {__WLS_RELEASE_CANDIDATE__
            ? hasLiveIssuer ? 'Release candidate: trusts synthetic test proofs and the NexusOS live contract and financial proof issuer.'
              : 'Release candidate: trusts synthetic test proofs only.'
            : hasTrustChannel ? 'Isolated rehearsal: trusts synthetic test proofs only.'
              : 'Workspace Preview: shares an origin with NexusOS. Do not use it as an independent verifier.'}
        </p>

        <section className="mt-5 border border-card-border bg-card p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">Issuer trust</h2>
            <span data-testid="status-trust"><Pill tone={trustLabel === 'current' || !trustLabel ? 'idle' : 'warn'}>
              {typeof trust === 'object' ? `Rehearsal ${trust.sequence} · ${trustLabel}` :
                trust === 'checking' ? 'Checking' : trust === 'unavailable' ? 'Unavailable' :
                  __WLS_RELEASE_CANDIDATE__ ? (hasLiveIssuer ? 'Synthetic + live contracts, finance, and receipts' : 'Synthetic only') : 'Preview only'}
            </Pill></span>
          </div>
          {hasTrustChannel ? <>
            <p className="mt-2 text-xs text-muted-foreground">
              Import a separately obtained, signed trust file. This rehearsal has no live revocation check.
              {typeof trust === 'object' && <> Checkpoint expires {trust.expiresAt} (UTC, device clock).</>}
            </p>
            <input ref={trustInput} data-testid="input-trust" type="file" accept=".wlstrust" hidden onChange={updateTrust} />
            <div className="mt-3"><Btn testid="button-import-trust" disabled={trustBusy || trust === 'checking'}
              onClick={() => trustInput.current?.click()}>{trustBusy ? 'Checking file' : 'Import signed trust file'}</Btn></div>
            {trustError && <p role="alert" data-testid="text-trust-error" className="mt-3 text-sm text-destructive">{trustError}</p>}
          </> : <p className="mt-2 text-xs text-muted-foreground">
            {__WLS_RELEASE_CANDIDATE__ ? 'This release trusts bundled synthetic samples' :
              'This release trusts bundled synthetic samples and any configured disposable Preview issuer'}
            {hasLiveIssuer ? <>{' '}and the NexusOS live issuer for contract signatures and financial transfer proofs only. That key is held by NexusOS, so its
              proofs show what NexusOS signed, not an independent attestation. A new key needs a new verifier release.</> : ' only.'}{' '}
            Independently managed trust is not enabled.
          </p>}
        </section>

        <section id="wls-proof-evidence" tabIndex={-1} className="mt-6 border border-card-border bg-card p-4 sm:p-5 rise">
          <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">01 / Evidence</h2>
          <label className="mt-3 block cursor-pointer border-2 border-dashed border-input p-5 text-center hover:border-accent">
            <input ref={inputRef} data-testid="input-proof" type="file" className="sr-only" onChange={onPick}
              aria-label="Choose a WLS proof file" aria-describedby="wls-proof-help" />
            <span className="block font-serif text-lg">{file ? file.name : 'Choose a WLS proof (.wlsproof)'}</span>
            <span className="font-mono text-xs text-muted-foreground">{file ? fmtBytes(file.size) : `max ${fmtBytes(MAX_BYTES)}`}</span>
          </label>
          <p id="wls-proof-help" data-testid="text-proof-help" className="mt-2 text-xs text-muted-foreground">
            {target?.kind === 'file'
              ? 'For manual or offline verification, choose the signed acknowledgement proof from Explorer, not the received file itself.'
              : __WLS_RELEASE_CANDIDATE__ || hasTrustChannel
              ? 'Choose a signed .wlsproof file, not a screenshot, original attachment or audit summary.'
              : <>For an existing build, choose its original saved <strong>wls-private-build.wlsproof</strong> from Files or Downloads.
                Do not launch another build to check an existing block. If you have not created a build yet, start in
                <strong> CE→SE Pipeline in NexusOS Preview</strong> while online and use <strong>Download private WLS proof</strong>.
                For a financial transaction, choose its <strong>wls-finance-….wlsproof</strong> from the receipt in NexusOS; for an external Bitcoin funding or verified Lightning receipt, choose its <strong>wls-receipt-….wlsproof</strong>.
                Screenshots, original attachments and audit summaries are not proofs.</>}
          </p>
          {!handoff?.target && <div className="mt-3 space-y-2">
            <input ref={referenceInput} data-testid="input-file-reference" type="file" accept=".wlsblock,text/plain" hidden onChange={pickReference} />
            <Btn testid="button-open-file-reference" disabled={referenceBusy} onClick={() => referenceInput.current?.click()}>
              Open saved public block reference
            </Btn>
            {(reference || referenceError) && <Btn testid="button-clear-file-reference" onClick={() => { invalidate(); setReference(null); setReferenceError(null); }}>
              Clear reference
            </Btn>}
            <p className="text-xs text-muted-foreground">Use the reference from the selected Explorer block, then verify its separate signed acknowledgement proof. No live history or revocation check is performed.</p>
            {referenceError && <p role="alert" className="text-sm text-destructive">{referenceError}</p>}
          </div>}
          {target && <div className="mt-3 border-l-4 border-primary p-3 text-sm">
            <p className="font-semibold" data-testid="explorer-target">Selected Explorer block #{target.number}</p>
            <p className="mt-1 break-all font-mono text-xs">{target.hash}</p>
            <p className="mt-1 text-xs text-muted-foreground">{target.kind === 'file'
              ? 'This comparison uses the saved public hash and receipt ID, not a live history or revocation check. A reference alone is not a proof.'
              : 'Choose the owner’s private build proof from the same receipt. Run and compare the build, then check the separate block-link file against this exact block.'}</p>
            {target.kind === 'file' && view?.fileBlock && <div className="mt-3 space-y-2">
              <p role="status" data-testid="file-explorer-match" className="font-semibold">Matches selected Explorer block #{target.number}</p>
              <Btn testid="button-save-file-proof" onClick={() => file && saveLocal(file, 'wls-file-acknowledgement.wlsproof')}>Save acknowledgement proof for offline use</Btn>
              <Btn testid="button-save-file-reference" onClick={() => saveLocal(new Blob([fileReferenceText(target)], { type: 'text/plain' }),
                `wls-block-${target.number}.wlsblock`)}>Save public block reference</Btn>
            </div>}
          </div>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Btn testid="button-sample-build" onClick={() => loadSample('build')}>Synthetic sample: build</Btn>
            <Btn testid="button-sample-file" onClick={() => loadSample('file')}>Synthetic sample: file</Btn>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Samples are synthetic test proofs, not issued by the preview pilot.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Btn testid="button-verify" variant="solid" onClick={verify} disabled={!file || busy || referenceBusy || !!referenceError}>{busy ? 'Working' : 'Verify proof'}</Btn>
            {busy && <Btn testid="button-cancel-verification" onClick={() => { invalidate(); setError('Local verification was cancelled.'); }}>Cancel verification</Btn>}
            <Btn testid="button-clear" onClick={clear}>Clear</Btn>
          </div>
          {busy && <div className="mt-3 h-0.5 overflow-hidden bg-muted"><div className="sweep h-full w-1/3 bg-accent" /></div>}
          {error && <div role="alert" data-testid="text-error" className="mt-3 border-l-4 border-destructive bg-destructive/10 p-3 text-sm">{error}</div>}
        </section>

        <section className="mt-5 border border-card-border bg-card p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">02 / Claims checked</h2>
            {view && (
              <span data-testid="text-issuer">
                <Pill tone={view.issuer === 'pilot' ? 'warn' : 'idle'}>{isLiveIssuer(view) ? 'NexusOS live issuer (not independently operated)' :
                  view.issuer === 'pilot' ? 'Preview pilot issuer' : 'Synthetic issuer'}</Pill>
              </span>
            )}
          </div>
          <div className="mt-2">
            <Row testid="status-authenticity" label="Authenticity" hint="Signature matches an issuer key already trusted by this app." tone={view ? 'ok' : 'idle'} value={view ? 'verified' : error ? 'not verified' : 'pending'} />
            <Row testid="status-integrity" label="Integrity" hint="Program or block hashes match the authenticated evidence." tone={view ? 'ok' : 'idle'} value={view ? 'verified' : error ? 'not verified' : 'pending'} />
            <Row testid="status-inclusion" label={view?.buildLinkClaim ? "Inclusion in this proof alone" : "Inclusion"}
              hint={view?.buildLinkClaim ? "Check a separate NexusOS block link below." : "Block links reach an authenticated, saved checkpoint. Not independent consensus."}
              tone={view ? (view.inclusion === 'verified' ? 'ok' : 'idle') : 'idle'} value={view ? (view.inclusion === 'verified' ? 'verified' : 'not claimed') : 'pending'} />
          </div>
          {view && (
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t-2 border-foreground pt-3 font-mono text-xs rise" data-testid="details-proof">
              <dt className="text-muted-foreground">Kind</dt><dd>{view.kind === 'build' ? 'WLS build' : view.kind === 'finance' ? 'Financial record' : view.kind === 'contract' ? 'Contract signature' : view.receiptClaim ? CHAIN_RECEIPT_LABEL[view.receiptClaim.receiptKind] : 'File attestation'}</dd>
              <dt className="text-muted-foreground">Issued</dt><dd>{view.issuedAt}</dd>
              <dt className="text-muted-foreground">Freshness</dt><dd>{view.freshness} (no live check)</dd>
              {view.blockNumber !== undefined && <><dt className="text-muted-foreground">Block</dt><dd>{view.blockNumber}</dd></>}
              {view.fileBlock && <>
                <dt className="text-muted-foreground">Block hash</dt><dd className="break-all" data-testid="file-block-hash">{view.fileBlock.hash}</dd>
                <dt className="text-muted-foreground">Receipt identifier</dt><dd className="break-all">{view.fileBlock.receiptId}</dd>
              </>}
              {view.financeClaim && <>
                <dt className="text-muted-foreground">Receipt identifier</dt><dd className="break-all" data-testid="finance-receipt-id">{view.financeClaim.receiptId}</dd>
                <dt className="text-muted-foreground">Operation</dt><dd>{String(view.financeRecord?.operation ?? '')} · {String(view.financeRecord?.asset ?? '')} {String(view.financeRecord?.amountUnits ?? '')} units</dd>
              </>}
              {view.receiptClaim && <>
                <dt className="text-muted-foreground">Receipt identifier</dt><dd className="break-all" data-testid="receipt-receipt-id">{view.receiptClaim.receiptId}</dd>
                <dt className="text-muted-foreground">Wallet address</dt><dd className="break-all">{String(view.receiptRecord?.address ?? '')}</dd>
                <dt className="text-muted-foreground">Amount</dt><dd>{String(view.receiptRecord?.amountSats ?? '')} sats · fee {String(view.receiptRecord?.feeSats ?? '0')} sats</dd>
              </>}
              {view.kind === 'contract' && <>
                <dt className="text-muted-foreground">Receipt identifier</dt><dd className="break-all" data-testid="contract-receipt-id">{view.contractClaim.receiptId}</dd>
                <dt className="text-muted-foreground">Signer key fingerprint</dt><dd className="break-all" data-testid="contract-signer-key">{view.contractSigned.signerKeyId}</dd>
                <dt className="text-muted-foreground">Content SHA-256</dt><dd className="break-all" data-testid="contract-content-hash">{view.contractRecord.contentHash}</dd>
                <dt className="text-muted-foreground">Signed</dt><dd>{view.contractRecord.signedAt}</dd>
                <dt className="text-muted-foreground">Signature</dt><dd data-testid="contract-signature-verdict">ML-DSA-65 verified · operator-custodial key</dd>
              </>}
              {view.profile && <><dt className="text-muted-foreground">Execution profile</dt><dd>{view.profile}</dd></>}
              {view.cycles !== undefined && <><dt className="text-muted-foreground">Cycles</dt><dd>{view.cycles}</dd></>}
              {view.resultDigest && <><dt className="text-muted-foreground">Result digest</dt><dd className="break-all">{view.resultDigest}</dd></>}
            </dl>
          )}
          {view?.program && <details className="mt-3">
            <summary className="cursor-pointer text-sm">Inspect the compiled program</summary>
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all text-xs">{view.program}</pre>
          </details>}
          {view?.kind === 'file' && (
            <p className="mt-3 text-xs text-muted-foreground">This verifies a blinded record of acknowledgement, not a participant signature or proof that anyone read the file.</p>
          )}
          {view?.kind === 'contract' && (
            <p className="mt-3 text-xs text-muted-foreground" data-testid="text-contract-scope">The ML-DSA-65 signature was made by NexusOS on behalf of the signed-in account that holds this key fingerprint (operator-custodial key). It shows the text is unchanged and which account key signed it. It is not legal enforceability, and the text itself is not in this proof.</p>
          )}
          {fileFlow && <div className="mt-3">
            <Btn testid="button-audit" onClick={exportAudit} disabled={!view}>Download audit summary (not a proof)</Btn>
          </div>}
        </section>

        {!fileFlow && !financeFlow && !receiptFlow && !contractFlow && <section className="mt-5 border border-card-border bg-card p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">03 / Run and compare</h2>
            <span data-testid="status-replay"><Pill tone={replayLabel[replay][0]}>{replayLabel[replay][1]}</Pill></span>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            Available only after a WLS build proof verifies. Re-executes the program locally and compares its digest. File proofs cannot be replayed.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Btn testid="button-replay" variant="accent" onClick={runReplay} disabled={!canReplay}>Run and compare</Btn>
              <Btn testid="button-audit" onClick={exportAudit} disabled={!view || replay === 'running'}>Download audit summary (not a proof)</Btn>
          </div>
        </section>}

        {financeFlow && <FinanceBlockLinkCheck view={view} />}
        {receiptFlow && <ReceiptBlockLinkCheck view={view} />}
        {contractFlow && <ContractBlockLinkCheck view={view} />}
        {!fileFlow && !financeFlow && !receiptFlow && !contractFlow && <BuildBlockLinkCheck view={view} target={target?.kind === 'build' ? target : undefined} />}
        <FinancialEvidenceCheck />
        <HistoryCheck />
        <ForkReportInspector />
        <MirrorSelfVerify />
        <SplitViewCheck />
        <RelayProofCheck />
        <KeyTransparencyCheck />

        {__WLS_PREVIEW_TEST_TOOLS__ && view?.kind === 'build' && (
          <section className="mt-5 border border-card-border bg-card p-4 sm:p-5">
            <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">05 / Signature test · Preview only</h2>
            <p className="mb-3 mt-2 text-sm text-muted-foreground">
              Make a separate copy with one signed value changed. Nothing is uploaded, and your original stays unchanged.
              Open the downloaded <strong>wls-altered-test-copy.wlsproof</strong> in Evidence and tap Verify proof.
              It should say “The issuer signature does not match this proof.”
            </p>
            <Btn testid="button-altered-test-copy" onClick={() => downloadAlteredTestCopy(view)}>Make altered test copy</Btn>
          </section>
        )}

        <footer className="mt-8 border-t border-border pt-3 text-xs text-muted-foreground">
          These results describe cryptographic checks only. Whether to rely on the evidence remains your decision.
        </footer>
      </div>
    </div>
  );
}

export default App;
