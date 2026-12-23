import { useState, useEffect, useCallback } from "react";
import { Globe, Clock, CheckCircle2, XCircle, LoaderCircle, ExternalLink, Megaphone, ChevronDown, ChevronUp } from "lucide-react";
import {
  PUBLIC_BROADCAST_MAX_BYTES,
  PUBLIC_BROADCAST_MESSAGE_MAX,
  PUBLIC_BROADCAST_TITLE_MAX,
  PUBLIC_BROADCAST_TTL_HOURS,
  formatBroadcastTtlLabel,
  isAllowedBroadcastMedia,
  type PublicBroadcastStatus,
  type PublicBroadcastTtlHours,
} from "@shared/public-broadcasts";

interface MyBroadcastItem {
  id: string;
  title: string;
  message: string;
  linkUrl: string | null;
  filename: string | null;
  mimeType: string | null;
  hasMedia: boolean;
  ttlHours: number;
  status: PublicBroadcastStatus;
  reviewNote: string | null;
  expiresAt: string;
  createdAt: string;
}

function formatBytesShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function statusBadge(status: PublicBroadcastStatus) {
  if (status === "approved") {
    return "border-emerald-400/35 bg-emerald-400/10 text-emerald-200";
  }
  if (status === "pending") {
    return "border-amber-300/35 bg-amber-300/10 text-amber-100";
  }
  return "border-rose-400/35 bg-rose-400/10 text-rose-200";
}

export function PublicBroadcastSubmit({
  selectedFile,
  initialNote,
  isAuthenticated,
  onSelectFile,
}: {
  selectedFile: File | null;
  initialNote: string;
  isAuthenticated: boolean;
  onSelectFile?: (file: File | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [ttlHours, setTtlHours] = useState<PublicBroadcastTtlHours>(72);
  const [attachSelectedFile, setAttachSelectedFile] = useState(true);
  const [confirmedRights, setConfirmedRights] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submitSuccess, setSubmitSuccess] = useState("");
  const [mine, setMine] = useState<MyBroadcastItem[]>([]);
  const [loadingMine, setLoadingMine] = useState(false);

  const loadMine = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoadingMine(true);
    try {
      const res = await fetch("/api/public-broadcasts/mine", { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        setMine(Array.isArray(data?.broadcasts) ? data.broadcasts : []);
      }
    } catch {
      // ignore transient fetch errors
    } finally {
      setLoadingMine(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (open && isAuthenticated) {
      void loadMine();
    }
  }, [open, isAuthenticated, loadMine]);

  useEffect(() => {
    if (!message && initialNote.trim()) {
      setMessage(initialNote.trim());
    }
  }, [initialNote, message]);

  const fileEligible =
    !selectedFile ||
    (selectedFile.size <= PUBLIC_BROADCAST_MAX_BYTES &&
      isAllowedBroadcastMedia(selectedFile.type, selectedFile.name));

  const willAttachMedia = Boolean(selectedFile && attachSelectedFile && fileEligible);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError("");
    setSubmitSuccess("");

    if (!isAuthenticated) {
      setSubmitError("Sign in to submit a front-page public broadcast.");
      return;
    }
    if (!confirmedRights) {
      setSubmitError("Please confirm you have the rights to share this broadcast publicly.");
      return;
    }
    if (selectedFile && attachSelectedFile && !fileEligible) {
      setSubmitError("Selected file must be MP4/WebM video or PNG/JPEG/WebP/GIF image up to 25 MB, or uncheck attach media.");
      return;
    }

    setSubmitting(true);
    try {
      let res: Response;
      if (willAttachMedia && selectedFile) {
        const form = new FormData();
        form.append("title", title.trim());
        form.append("message", message.trim());
        if (linkUrl.trim()) form.append("linkUrl", linkUrl.trim());
        form.append("ttlHours", String(ttlHours));
        form.append("confirmedRights", "true");
        form.append("media", selectedFile);
        res = await fetch("/api/public-broadcasts", {
          method: "POST",
          body: form,
          credentials: "include",
        });
      } else {
        res = await fetch("/api/public-broadcasts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            title: title.trim(),
            message: message.trim(),
            linkUrl: linkUrl.trim() || undefined,
            ttlHours,
            confirmedRights: true,
          }),
        });
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubmitError(data?.error || "Could not submit public broadcast.");
        return;
      }

      setTitle("");
      setMessage("");
      setLinkUrl("");
      setConfirmedRights(false);
      setSubmitSuccess("Submitted for admin review. Once approved, it will appear on the public front page until its expiry.");
      void loadMine();
    } catch {
      setSubmitError("Network error while submitting public broadcast.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-xl border border-cyan-400/20 bg-slate-950/50" data-testid="p2p-public-broadcast-section">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        data-testid="p2p-public-broadcast-toggle"
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-cyan-300/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 rounded-xl"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-cyan-400/10 text-cyan-300">
            <Megaphone className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-[0.1em] text-cyan-100">
                Front-page public broadcast
              </span>
              <span className="rounded-full border border-cyan-400/30 bg-cyan-400/10 px-1.5 py-0.5 text-[10px] font-medium text-cyan-200">
                Opt-in · Admin reviewed
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Promote a video, image, or announcement on the public front page (pinned with expiry).
            </p>
          </div>
        </div>
        {open ? <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" /> : <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />}
      </button>

      {open && (
        <div className="border-t border-slate-800 px-4 py-4 space-y-4">
          <div className="rounded-lg border border-amber-300/20 bg-amber-300/[0.04] px-3 py-2 text-[11px] leading-relaxed text-amber-100/90">
            <strong className="font-semibold">Public visibility notice:</strong> Approved broadcasts are shown to all visitors on the NexusOS front page until expiry. Private P2P transfers and Wave Vault files are never shared here.
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="pub-bcast-title" className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                  Broadcast headline
                </label>
                <span className="text-[10px] text-slate-500">{title.length}/{PUBLIC_BROADCAST_TITLE_MAX}</span>
              </div>
              <input
                id="pub-bcast-title"
                data-testid="pub-bcast-title"
                type="text"
                maxLength={PUBLIC_BROADCAST_TITLE_MAX}
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Community WavelengthScript workshop this Friday"
                className="min-h-10 w-full rounded-lg border border-slate-700 bg-slate-900/70 px-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-cyan-300/60 focus:outline-none"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="pub-bcast-message" className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                  Description / promo message
                </label>
                <span className="text-[10px] text-slate-500">{message.length}/{PUBLIC_BROADCAST_MESSAGE_MAX}</span>
              </div>
              <textarea
                id="pub-bcast-message"
                data-testid="pub-bcast-message"
                rows={3}
                maxLength={PUBLIC_BROADCAST_MESSAGE_MAX}
                required
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Share what visitors should know about your video, project, or announcement..."
                className="w-full rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-cyan-300/60 focus:outline-none"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="pub-bcast-link" className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                  Optional link (https://)
                </label>
                <input
                  id="pub-bcast-link"
                  data-testid="pub-bcast-link"
                  type="url"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://wnsp.io/..."
                  className="min-h-10 w-full rounded-lg border border-slate-700 bg-slate-900/70 px-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-cyan-300/60 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="pub-bcast-ttl" className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                  Pinned duration after approval
                </label>
                <select
                  id="pub-bcast-ttl"
                  data-testid="pub-bcast-ttl"
                  value={ttlHours}
                  onChange={(e) => setTtlHours(Number(e.target.value) as PublicBroadcastTtlHours)}
                  className="min-h-10 w-full rounded-lg border border-slate-700 bg-slate-900/70 px-3 text-sm text-slate-100 focus:border-cyan-300/60 focus:outline-none"
                >
                  {PUBLIC_BROADCAST_TTL_HOURS.map((h) => (
                    <option key={h} value={h}>
                      {formatBroadcastTtlLabel(h)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {selectedFile ? (
              <div className="rounded-lg border border-slate-700/80 bg-slate-900/60 px-3 py-2.5 text-xs">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={attachSelectedFile}
                    onChange={(e) => setAttachSelectedFile(e.target.checked)}
                    className="mt-0.5 rounded border-slate-600"
                  />
                  <div className="min-w-0">
                    <span className="font-medium text-slate-200">
                      Share P2P file on main promo pane ({selectedFile.name}, {formatBytesShort(selectedFile.size)})
                    </span>
                    {!fileEligible && (
                      <p className="mt-1 text-[11px] text-rose-300">
                        Public promo media must be MP4/WebM video or PNG/JPEG/WebP/GIF image up to 25 MB.
                      </p>
                    )}
                  </div>
                </label>
              </div>
            ) : onSelectFile ? (
              <div className="rounded-lg border border-dashed border-slate-700 bg-slate-900/40 px-3 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-400">
                  Want to attach a video or image (MP4, WebM, PNG, JPG, WebP, GIF · up to 25 MB)?
                </span>
                <label className="inline-flex cursor-pointer items-center rounded-lg border border-cyan-400/35 bg-cyan-400/10 px-2.5 py-1 text-[11px] font-medium text-cyan-200 hover:bg-cyan-400/20">
                  Choose P2P file
                  <input
                    type="file"
                    accept="video/mp4,video/webm,image/png,image/jpeg,image/webp,image/gif"
                    className="sr-only"
                    onChange={(e) => {
                      const picked = e.currentTarget.files?.[0];
                      if (picked) {
                        onSelectFile(picked);
                        setAttachSelectedFile(true);
                      }
                      e.currentTarget.value = "";
                    }}
                  />
                </label>
              </div>
            ) : null}

            <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                data-testid="pub-bcast-confirm-rights"
                checked={confirmedRights}
                onChange={(e) => setConfirmedRights(e.target.checked)}
                className="mt-0.5 rounded border-slate-600"
              />
              <span>
                I confirm I hold the rights to publish this content publicly on the NexusOS front page and understand it will be reviewed by an admin before going live.
              </span>
            </label>

            {submitError && (
              <p role="alert" className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-xs text-rose-200">
                {submitError}
              </p>
            )}
            {submitSuccess && (
              <p role="status" className="rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-3 py-2 text-xs text-emerald-200">
                {submitSuccess}
              </p>
            )}

            <button
              type="submit"
              data-testid="pub-bcast-submit"
              disabled={submitting || !confirmedRights}
              className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-cyan-400/20 border border-cyan-300/40 px-4 text-xs font-semibold text-cyan-100 transition-colors hover:bg-cyan-400/30 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Globe className="h-4 w-4" />}
              {submitting ? "Submitting for review…" : "Submit for front-page review"}
            </button>
          </form>

          {/* User's own submission status list */}
          <div className="border-t border-slate-800 pt-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Your front-page submissions
              </span>
              {loadingMine && <LoaderCircle className="h-3.5 w-3.5 animate-spin text-slate-500" />}
            </div>
            {mine.length === 0 ? (
              <p className="text-[11px] text-slate-500">No front-page broadcast submissions yet.</p>
            ) : (
              <div className="space-y-2">
                {mine.slice(0, 5).map((item) => (
                  <div key={item.id} className="rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-200 truncate">{item.title}</span>
                      <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${statusBadge(item.status)}`}>
                        {item.status}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" /> {formatBroadcastTtlLabel(item.ttlHours)}
                      </span>
                      {item.hasMedia && <span>· Media attached</span>}
                      {item.linkUrl && (
                        <a href={item.linkUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-cyan-300 hover:underline">
                          Link <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      )}
                    </div>
                    {item.reviewNote && (
                      <p className="mt-1 text-[11px] text-slate-400 flex items-center gap-1">
                        {item.status === "approved" ? <CheckCircle2 className="h-3 w-3 text-emerald-400 shrink-0" /> : <XCircle className="h-3 w-3 text-rose-400 shrink-0" />}
                        {item.reviewNote}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
