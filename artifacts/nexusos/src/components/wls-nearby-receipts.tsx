import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { includeWlsNearbyReceipt, listWlsNearbyReceipts } from "@workspace/api-client-react";
import { WLS_OFFLINE_RECEIPTS_LINK, wlsReceiptPath } from "@shared/wls-offline-links";
import type { NearbyReceipt } from "@shared/wls-nearby-receipt";
import { explorerUrl } from "@/lib/explorer-read";
import { readNearbyReceipt, useWlsOnline } from "@/lib/wls-nearby-read";

const action = "inline-flex min-h-10 items-center rounded-lg border border-[#b9d1bd] px-3 text-sm font-semibold text-[#356c4c] hover:bg-[#edf5eb] focus-visible:outline focus-visible:outline-2 disabled:opacity-50";
const options = (owner: string, signal: AbortSignal): RequestInit => ({
  signal, credentials: "include", cache: "no-store", headers: { "X-WLS-Owner": owner },
});
const date = (value: string | number) => new Date(value).toLocaleString();

type Recent = { rows: NearbyReceipt[] } | { message: string };

export function WlsNearbyReceipts({ owner, open, revision }: { owner: string; open?: boolean; revision: number }) {
  const online = useWlsOnline();
  const [expanded, setExpanded] = useState(!!open);
  const [attempt, setAttempt] = useState(0);
  const [recent, setRecent] = useState<{ owner: string; attempt: number; revision: number; data: Recent }>();
  const refresh = () => setAttempt(value => value + 1);
  useEffect(() => { if (open) setExpanded(true); }, [open]);
  useEffect(() => {
    if (!expanded || !online) { setRecent(undefined); return; }
    const request = new AbortController();
    const update = () => setAttempt(value => value + 1);
    window.addEventListener("focus", update);
    const store = (data: Recent) => {
      if (!request.signal.aborted) setRecent({ owner, attempt, revision, data });
    };
    void listWlsNearbyReceipts(options(owner, request.signal)).then(value => {
      if (!Array.isArray(value) || value.length > 32) throw new Error("Invalid nearby receipts");
      const rows = value.map(row => readNearbyReceipt(row, owner));
      if (new Set(rows.map(row => row.offline.receiptId)).size !== rows.length) throw new Error("Invalid nearby receipts");
      store({ rows });
    }).catch(error => store({ message: error?.status === 404
      ? "Nearby receipts are unavailable on this service. Use the approved disposable pilot service."
      : error?.status === 409 ? "Nearby receipts could not be confirmed. Check your account or review the saved evidence."
        : "Could not check nearby receipts. Confirm your NexusOS sign-in and try again." }));
    return () => { request.abort(); window.removeEventListener("focus", update); };
  }, [expanded, online, owner, attempt, revision]);
  const result = recent?.owner === owner && recent.attempt === attempt && recent.revision === revision ? recent.data : undefined;
  return <details id="nearby-receipts" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}
    className="mb-5 scroll-mt-24 rounded-2xl border border-[#d3dfd5] bg-[#f9fbf7] p-4 sm:p-5">
    <summary className="cursor-pointer text-sm font-semibold">Nearby sharing and private receipts</summary>
    <div className="mt-3 space-y-3 text-sm">
      <p>Nearby transfer and waiting or rejected evidence stay in the native pilot. WLS Files shows receipts after the server saves them.</p>
      <p>Further Bluetooth development, Android legacy expansion and native BLE testing are stopped unless the founder explicitly restarts them. Existing receipts and online sharing are preserved.</p>
      <nav aria-label="Nearby sharing tools" className="flex flex-wrap gap-2">
        <Link href="/p2p-terminal#pilot-setup" className={action}>Bluetooth stopped · retained guidance</Link>
        <a href={WLS_OFFLINE_RECEIPTS_LINK} className={action}>Open native receipt queue</a>
      </nav>
      {!online ? <p role="status">Offline. Current server receipts are unavailable; the native queue is separate.</p>
        : !result ? <p role="status">Checking recent nearby receipts…</p>
        : "message" in result ? <p role="status">{result.message}</p>
        : result.rows.length ? <ul className="space-y-2" aria-label="Recent private nearby receipts">
          {result.rows.map(({ offline, block }) => <li key={offline.receiptId} className="border-t border-[#d3dfd5] pt-2">
            <a href={wlsReceiptPath(offline.receiptId)} className="break-all font-semibold text-[#356c4c] underline">{offline.name}</a>
            <p className="break-all text-xs">Operation {offline.id} · {block?.integrity === "linkage_checked" ? "Included" : block ? "Inclusion needs review" : "Private receipt saved"} · Read while connected</p>
          </li>)}
        </ul> : <p role="status">No nearby receipts saved for this account yet.</p>}
      {online && <button type="button" className={action} onClick={refresh}>Refresh nearby receipts</button>}
    </div>
  </details>;
}

export function WlsNearbyReceiptCard({ receipt, owner, onIncluded }: {
  receipt: NearbyReceipt; owner: string; onIncluded(): void;
}) {
  const { offline, block, canInclude } = receipt;
  const [permission, setPermission] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); active.current = null; }, []);
  async function include() {
    if (!canInclude || !permission || active.current) return;
    const request = new AbortController();
    active.current = request;
    setPending(true); setFeedback("");
    try {
      const raw = await includeWlsNearbyReceipt(offline.receiptId, { permission: true }, options(owner, request.signal));
      if (request.signal.aborted) return;
      const saved = readNearbyReceipt(raw, owner, offline.receiptId);
      if (saved.offline.id !== offline.id || !saved.block) throw new Error("Inclusion response does not match");
      onIncluded();
    } catch {
      if (!request.signal.aborted) setFeedback("Inclusion was not confirmed. Check the receipt again or retry the same action. No file will be resent.");
    } finally {
      if (active.current === request) { active.current = null; setPending(false); }
    }
  }
  return <article data-testid="wls-nearby-receipt" className="space-y-3 rounded-xl border border-[#d6e1d6] p-4">
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-[#417653]">Nearby Bluetooth · Private receipt saved</p>
      <h3 className="mt-1 break-all font-semibold">{offline.name}</h3>
      <p className="text-sm">The server accepted the signed acknowledgement. This private receipt contains no file bytes.</p>
    </div>
    <dl className="grid gap-2 text-xs sm:grid-cols-2 [&_dd]:break-all [&_dt]:font-semibold">
      <div><dt>Operation ID</dt><dd>{offline.id}</dd></div>
      <div><dt>Receipt ID</dt><dd>{offline.receiptId}</dd></div>
      <div><dt>Your role</dt><dd>{owner === offline.senderId ? "Sender" : "Recipient"}</dd></div>
      <div><dt>File size</dt><dd>{offline.size.toLocaleString()} bytes</dd></div>
      <div><dt>Server accepted</dt><dd>{date(offline.serverAcceptedAt)}</dd></div>
      <div><dt>Device-reported acknowledgement</dt><dd>{date(offline.deviceReported.acknowledged)}</dd></div>
      <div><dt>Private file digest</dt><dd>{offline.digest}</dd></div>
      <div><dt>Program</dt><dd>{offline.profile} · {offline.cycles} cycles</dd></div>
    </dl>
    {block ? (block.integrity === "linkage_checked" ? <p className="text-sm">
      <Link href={explorerUrl("blocks", "block", block.id)} className={action}>Open exact block #{block.number} in Explorer</Link>
    </p> : <p role="status" className="text-sm">A block was recorded, but its linkage needs review.</p>)
      : canInclude ? <div className="space-y-2 border-t border-[#d3dfd5] pt-3">
        <p className="text-sm">Optional: include a blinded, non-financial record in Explorer. It exposes the receipt identifier, not the participants, filename, raw digest or file.</p>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={permission} disabled={pending} className="mt-1"
            onChange={event => setPermission(event.target.checked)} />
          I approve public inclusion of this exact acknowledgement
        </label>
        <button type="button" className={action} disabled={!permission || pending} onClick={() => void include()}>
          {pending ? "Checking inclusion…" : "Include in Explorer"}
        </button>
        {feedback && <p role="alert" className="text-sm">{feedback}</p>}
      </div> : <p className="text-sm">This receipt was saved without eligibility for public inclusion. No public block was created.</p>}
  </article>;
}
