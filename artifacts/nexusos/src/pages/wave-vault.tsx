import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { describeAddressInputProblem, describeBundleInputProblem } from "@/lib/vault-bundle-input";
import { DEVICE_KEY_BACKUP_MARKER_STORAGE_KEY, backupMarkerMatches, loadDeviceKeyBackupMarker } from "@/lib/device-key-backup-marker";
import { Link } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useWaveVault, type VaultGrant, type WaitingVaultShare } from "@/hooks/use-wave-vault";
import { VaultRecoveryFileForm } from "@/components/VaultRecoveryFileForm";
import { VaultDeviceLinkPanel } from "@/components/VaultDeviceLinkPanel";
import { SpectralGapKeyCheck } from "@/components/spectral-gap-key-check";
import { DEVICE_LINK_FRAGMENT_PARAM } from "@shared/wave-vault-device-link";
import { VAULT_AUTO_KEY_STORAGE_KEY, autoKeyMarkerMatches, loadVaultAutoKeyMarker, saveVaultAutoKeyMarker, type VaultAutoKeyMarker } from "@/lib/vault-auto-key";
import WaveRecipientPicker from "@/components/wave-recipient-picker";
import { VAULT_VISIBILITY_SECTION_ID, VaultVisibilityTable } from "@/components/VaultVisibilityTable";
import { ActivityIndicator, activityAttributes, activityClassName, type ActivityState } from "@/components/ui/activity-feedback";
import type { LockedVaultFileDetails, VaultFile } from "@shared/wave-vault";
import {
  formatPsiCoordinate,
  type DeviceIdentity,
  type DevicePqPublicBundle,
} from "@shared/wls-self-custodial-tx";
import {
  exportDevicePqV2PublicBundle,
  privateVaultKeyWrapVersion,
  type AnyPrivateVaultRecipientKeyWrap as PrivateVaultRecipientKeyWrap,
} from "@shared/wave-vault-pq-v2";
import {
  DEVICE_IDENTITY_STORAGE_KEY,
  DeviceIdentityStorageError,
  MAX_SEALED_VAULT_PLAINTEXT_BYTES,
  createAndStoreDeviceIdentity,
  ensureStoredPairedDeviceIdentity,
  isSealedVaultMediaType,
  loadStoredDeviceIdentity,
  openDownloadedVaultResponse,
  resolveVaultPsiCoordinate,
  sealVaultFileForUpload,
  exportDevicePqPublicBundle,
  isChunkedSealedVaultMediaType,
  parseAndVerifyRecipientPqBundle,
  readChunkedVaultHeaderPrefix,
  wrapVaultFileBytesForRecipient,
  type PrivateVaultChunkedProgress,
  verifyDevicePqPublicBundle,
  type PrivateVaultChunkedSealProgress,
} from "@/lib/private-vault-crypto";
import {
  LOCKED_FILE_PLACEHOLDER_NAME,
  displayVaultFileDetails,
  lockVaultFileDetails,
  openVaultFileDetails,
  wrapVaultFileDetailsForRecipient,
  type VaultFileDetailsState,
} from "@/lib/locked-vault-file-details";
import { putVaultUploadWithProgress, type VaultUploadTransferProgress } from "@/lib/vault-upload-transfer";
import {
  FolderOpen, KeyRound, LoaderCircle, LockKeyhole, Pencil, Plus, Radio, RefreshCw, Search, Share2, ShieldCheck, Trash2, X,
  AlertTriangle, ArrowDownToLine, ArrowLeft, Check, Copy, File, FilePlus2, Folder,
} from "lucide-react";

type VaultTab = "owned" | "shared";
/** Where the signed-in person's published encryption key stands, relative to the key on this device. */
export type RecipientKeyState = "published" | "published_other_device" | "not_published";
type EditTarget = { file: VaultFile; name: string; folder: string };
/** A listed file with its locked name and folder opened on this device when possible. */
type ShownVaultFile = VaultFile & { nameHidden?: boolean };
type ActionError = { message: string; showDeviceSignerLink?: boolean };
type RecipientBundleLookup =
  | { status: "idle" }
  | { status: "loading"; address: string }
  | { status: "verified"; address: string; bundle: DevicePqPublicBundle; bundleV2: unknown; updatedAt: string }
  | { status: "none"; address: string }
  | { status: "invalid"; address: string; reason: string }
  | { status: "error"; address: string; reason: string };
const DEVICE_SIGNER_PATH = "/marketplace?tab=mirrors";
/** Remembers, per account on this browser, that the "refresh your published key" prompt was dismissed. */
const VAULT_KEY_REFRESH_V2_STORAGE_PREFIX = "nexusos_vault_key_refresh_v2_dismissed:";
const lookupAddressHint = /^(?:wnsp:\/\/)?Ψ\(\d+,\d+,[HV]\)(?:\/[^\s?#]*)?$|^NXT-[A-Z0-9-]{4,80}$/;
const shell = "rounded-2xl border border-[#d6d3c8] bg-[#f8f7f1]";
const field = "min-h-11 w-full rounded-xl border border-[#d4d1c6] bg-[#fdfcf8] px-3.5 text-sm text-[#283b35] placeholder:text-[#9b9c91] outline-none transition focus:border-[#287c70] focus:ring-2 focus:ring-[#287c70]/10";
const primary = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#155b50] px-4 text-sm font-semibold text-[#f4f3e8] transition hover:bg-[#0e493f] disabled:cursor-not-allowed disabled:opacity-50";
const quiet = "inline-flex min-h-9 items-center justify-center gap-2 rounded-xl border border-[#d4d1c6] px-3 text-xs font-semibold text-[#40524e] transition hover:border-[#8caaa2] hover:bg-[#eeeee6] disabled:cursor-not-allowed disabled:opacity-50";
const uuidPath = /^\/api\/wave-vault\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/content$/i;
const upgradeUploadPath = /^\/api\/wave-vault\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/upgrade\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/content$/i;
const sizeLabel = (size: number) => size < 1024 ? `${size} B` : size < 1024 ** 2 ? `${(size / 1024).toFixed(1)} KiB` : `${(size / 1024 ** 2).toFixed(1)} MiB`;
const dateLabel = (date: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(date));
const shortAddress = (value: string) => value.length > 30 ? `${value.slice(0, 14)}…${value.slice(-10)}` : value;
function formatLegacyKeyUpgradeStorageError(error: DeviceIdentityStorageError, action: string): string {
  const detail = error.storageDetail ? ` (${error.storageDetail})` : "";
  return `Could not save your upgraded ML-KEM-768 device key to browser storage while ${action}${detail}. Your existing legacy device key is still intact and no files were sealed with an unsaved key. Free browser storage or check storage permissions, and back up your key in Device Signer before retrying.`;
}

function Notice({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warning" | "error" }) {
  const styles = {
    info: "border-[#bfd0cf] bg-[#e9f0ec] text-[#3d6867]",
    warning: "border-[#e2c89d] bg-[#f7eedc] text-[#795d32]",
    error: "border-[#dfbbb1] bg-[#f5e9e4] text-[#8a5040]",
  };
  return <div role={tone === "error" ? "alert" : "status"} className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-xs leading-relaxed ${styles[tone]}`}><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><div>{children}</div></div>;
}

function LockedSharedFileHelp({ file, recipientKeyState, localKemKeyId, localAddress, hasLocalKey, publishing, onPublishKey }: {
  file: VaultFile; recipientKeyState: RecipientKeyState; localKemKeyId: string | null; localAddress: string | null; hasLocalKey: boolean; publishing: boolean; onPublishKey: () => void;
}) {
  const wrap = file.recipientKeyWrap ?? null;
  const owner = shortAddress(file.ownerWave);
  if (!wrap && file.waitingForOwnerShare) {
    return <div className="mt-2 rounded-xl border border-[#cfd8cf] bg-[#edf2ea] px-3 py-2.5 text-[11px] leading-relaxed text-[#2b4239]" data-testid={`vault-waiting-owner-${file.id}`}>
      <div className="font-semibold text-[#1e4b3f]">Waiting for the owner to finish sharing</div>
      <p className="mt-0.5">{owner} shared this locked file with you before you had an encryption key.{recipientKeyState === "published"
        ? " Your key is published, so their Wave Vault will finish sharing it the next time they open it. Nothing more to do."
        : " Once your key is published, their Wave Vault finishes sharing it the next time they open it."}</p>
      {recipientKeyState !== "published" && hasLocalKey && <div className="mt-2"><button type="button" disabled={publishing} onClick={onPublishKey} className={quiet} data-testid={`vault-waiting-owner-publish-${file.id}`}>{publishing ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5 text-[#1e5c4c]" />}{publishing ? "Publishing…" : recipientKeyState === "published_other_device" ? "Update my published key" : "Publish my key"}</button></div>}
      <p className="mt-1.5 text-[9px] text-[#6f8077]">Technical: waiting share with no ML-KEM-768 key wrap yet; the owner&apos;s device wraps the file key to your verified published key.</p>
    </div>;
  }
  if (wrap) {
    // Shared to a key; only explain when this device holds a different key (or none).
    if (hasLocalKey && localKemKeyId && wrap.recipientKemKeyId === localKemKeyId) return null;
    // Version 2 wraps use the X-Wing key derived from the same device key, so the device address decides.
    if (hasLocalKey && privateVaultKeyWrapVersion(wrap) === 2 && localAddress && wrap.recipientAddress === localAddress) return null;
    return <div className="mt-2 rounded-xl border border-[#e2c89d] bg-[#f7eedc] px-3 py-2.5 text-[11px] leading-relaxed text-[#6d5328]" data-testid={`vault-wrong-key-${file.id}`}>
      <div className="font-semibold text-[#5c4420]">Can&apos;t open on this device yet</div>
      <p className="mt-0.5">{owner} shared this file with your encryption key, but {hasLocalKey ? "this device has a different key" : "that key isn't on this device"}. Restore your key from its backup file, then download again.</p>
      <Link href={DEVICE_SIGNER_PATH} className="mt-1.5 inline-flex min-h-9 items-center gap-1.5 font-semibold text-[#155b50] underline underline-offset-2" data-testid={`vault-wrong-key-restore-${file.id}`}><KeyRound className="h-3.5 w-3.5" />Restore my key from backup</Link>
      <p className="mt-1 font-mono text-[9px] text-[#8a7650]">Locked to key {wrap.recipientKemKeyId.slice(0, 12)}…</p>
    </div>;
  }
  return <div className="mt-2 rounded-xl border border-[#e2c89d] bg-[#f7eedc] px-3 py-2.5 text-[11px] leading-relaxed text-[#6d5328]" data-testid={`vault-cant-open-${file.id}`}>
    <div className="font-semibold text-[#5c4420]">Can&apos;t open yet</div>
    <p className="mt-0.5">This is a locked file. {owner} shared it with your account, but not with your encryption key, so only they can open it right now.</p>
    <ul className="mt-1.5 space-y-1">
      <li data-testid={`vault-cant-open-you-${file.id}`}><strong>You:</strong>{" "}
        {recipientKeyState === "not_published"
          ? "publish your encryption key so the owner can share with you."
          : recipientKeyState === "published_other_device"
            ? "your published key is from another device. Update it to the key on this device, or open the file on that device."
            : "your key is published. Nothing more to do — wait for the owner."}
      </li>
      <li data-testid={`vault-cant-open-sender-${file.id}`}><strong>The owner:</strong> open this file&apos;s Access and share it with you again. It will then lock to your published key.</li>
    </ul>
    {recipientKeyState !== "published" && <div className="mt-2 flex flex-wrap gap-2">
      {hasLocalKey
        ? <button type="button" disabled={publishing} onClick={onPublishKey} className={quiet} data-testid={`vault-cant-open-publish-${file.id}`}>{publishing ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5 text-[#1e5c4c]" />}{publishing ? "Publishing…" : recipientKeyState === "published_other_device" ? "Update my published key" : "Publish my key"}</button>
        : <Link href={DEVICE_SIGNER_PATH} className={quiet} data-testid={`vault-cant-open-setup-${file.id}`}><KeyRound className="h-3.5 w-3.5" />Set up my encryption key first</Link>}
    </div>}
    <p className="mt-1.5 text-[9px] text-[#8a7650]">Technical: no ML-KEM-768 key wrap for your published WLS_PQ_DEVICE_BUNDLE/1; the server holds ciphertext only.</p>
  </div>;
}

function FileRow({ file, downloading, downloadState = "idle", downloadProgress = null, onDownload, onCancelDownload, onEdit, onDelete, onShare, keyHelp, onUpgrade, upgrading = null, upgradeBusy = false }: {
  file: VaultFile; downloading: boolean; downloadState?: "idle" | "success" | "error"; downloadProgress?: PrivateVaultChunkedProgress | null;
  /** Owner-chosen upgrade of a version 1 locked file; never automatic. */
  onUpgrade?: (file: VaultFile) => void; upgrading?: string | null; upgradeBusy?: boolean;
  onDownload: (file: VaultFile) => void; onCancelDownload?: () => void;
  onEdit: (file: VaultFile) => void; onDelete: (file: VaultFile) => void; onShare: (file: VaultFile) => void;
  keyHelp?: { recipientKeyState: RecipientKeyState; localKemKeyId: string | null; localAddress: string | null; hasLocalKey: boolean; publishing: boolean; onPublishKey: () => void };
}) {
  const statusText: Record<string, string> = { pending: "Preparing", uploading: "Uploading", ready: "Ready", failed: "Failed", deleting: "Deleting" };
  const statusTone = file.status === "ready" ? "text-[#3b795f] bg-[#e6f0e7]" : file.status === "failed" ? "text-[#8a5040] bg-[#f5e9e4]" : "text-[#806338] bg-[#f7eedc]";
  const sealed = isSealedVaultMediaType(file.mediaType);
  const progressPercent =
    downloading && downloadProgress && downloadProgress.totalChunks > 0
      ? downloadProgress.totalBytes > 0
        ? Math.min(100, Math.round((downloadProgress.bytesDecrypted / downloadProgress.totalBytes) * 100))
        : Math.min(100, Math.round((downloadProgress.chunksDecrypted / downloadProgress.totalChunks) * 100))
      : null;
  return <article className="grid gap-3 border-b border-[#e6e4da] px-4 py-4 last:border-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center" data-testid={`vault-file-${file.id}`}>
    <div className="flex min-w-0 items-start gap-3">
      <span className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#d9ded1] bg-[#edf1e8] text-[#477363]">{sealed ? <LockKeyhole className="h-4 w-4" /> : <File className="h-4 w-4" />}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="max-w-full break-all text-sm font-semibold text-[#2b3934]" title={file.name}>{file.name}</h3>
          <span className={`rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider ${statusTone}`} role="status">{statusText[file.status] ?? file.status}</span>
          {sealed && <span className="inline-flex items-center gap-1 rounded-full bg-[#e3efe8] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#1e5c4c]" data-testid={`vault-sealed-badge-${file.id}`} title={file.encryptionVersion === 2 ? "Encrypted on-device with encryption version 2 (WLS_PQ_ENVELOPE/2: X-Wing = ML-KEM-768 + X25519)" : file.encryptionVersion === 1 ? "Encrypted on-device with encryption version 1 (WLS_PQ_ENVELOPE/1: ML-KEM-768)" : "Encrypted on-device"}><ShieldCheck className="h-3 w-3" />Locked file</span>}
          {sealed && file.encryptionVersion && <span className="rounded-full bg-[#eeede5] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#4f5f57]" data-testid={`vault-file-version-${file.id}`} title={file.encryptionVersion === 2 ? "File locked with encryption version 2: X-Wing (ML-KEM-768 + X25519)" : "File locked with encryption version 1: ML-KEM-768"}>File v{file.encryptionVersion}</span>}
          {sealed && !file.isOwner && file.recipientKeyWrap && <span className="inline-flex items-center gap-1 rounded-full bg-[#dcebe6] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#155b50]" data-testid={`vault-key-wrapped-badge-${file.id}`} title={privateVaultKeyWrapVersion(file.recipientKeyWrap) === 2 ? "Key wrapped with encryption version 2 (X-Wing: ML-KEM-768 + X25519)" : "Key wrapped with encryption version 1 (ML-KEM-768)"}><KeyRound className="h-3 w-3" />Shared to your key</span>}
          {sealed && !file.isOwner && file.recipientKeyWrap && <span className="rounded-full bg-[#eeede5] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#4f5f57]" data-testid={`vault-key-wrap-version-${file.id}`}>Encryption v{privateVaultKeyWrapVersion(file.recipientKeyWrap) ?? 1}</span>}
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-[#7e867b]">
          <span className="inline-flex items-center gap-1"><Folder className="h-3 w-3" />{(file as ShownVaultFile).nameHidden ? "Folder hidden" : file.folder || "Root"}</span>
          <span>{sizeLabel(file.size)}</span><span>{dateLabel(file.createdAt)}</span>
          <span className="max-w-full truncate font-mono" title={file.uri}>URI: {file.uri}</span>
        </div>
        {!file.isOwner && <p className="mt-1 text-[10px] text-[#829087]">Owned by {shortAddress(file.ownerWave)}</p>}
        {(file as ShownVaultFile).nameHidden && <p className="mt-1 text-[10px] leading-relaxed text-[#795d32]" data-testid={`vault-name-locked-${file.id}`}>The real name and folder are locked. They open only with {file.isOwner ? "your encryption key" : "an encryption key this file was shared to"} on this device.</p>}
        {sealed && !file.isOwner && keyHelp && <LockedSharedFileHelp file={file} {...keyHelp} />}
        {downloading && downloadProgress && progressPercent !== null && (
          <div className="mt-2 max-w-md" data-testid={`vault-download-progress-${file.id}`}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-medium text-[#1e5c4c]">
              <span>Decrypting {progressPercent}% · Chunk {downloadProgress.chunksDecrypted}/{downloadProgress.totalChunks}</span>
              <span className="font-mono">{sizeLabel(downloadProgress.bytesDecrypted)} / {sizeLabel(downloadProgress.totalBytes)}</span>
            </div>
            <div
              role="progressbar"
              aria-label={`Decrypting ${file.name}`}
              aria-valuenow={progressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#dfe6dd]"
            >
              <div className="h-full rounded-full bg-[#155b50] transition-[width] duration-150" style={{ width: `${progressPercent}%` }} />
            </div>
          </div>
        )}
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-1 sm:justify-end">
      <button type="button" onClick={() => onDownload(file)} disabled={file.status !== "ready" || downloading} {...activityAttributes(downloading ? "working" : downloadState)} className={`${activityClassName} ${quiet} max-w-full flex-wrap`} aria-label={`Download ${file.name}`} data-testid={`vault-download-${file.id}`}>
        {downloading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ArrowDownToLine className="h-3.5 w-3.5" />}
        {downloading ? (progressPercent !== null ? `Decrypting ${progressPercent}%` : "Fetching") : downloadState === "success" ? "Requested" : downloadState === "error" ? "Failed" : "Download"}
        {(downloading || downloadState !== "idle") && <ActivityIndicator compact state={downloading ? "working" : downloadState} label={downloading ? (downloadProgress && downloadProgress.totalChunks > 0 ? `Chunk ${downloadProgress.chunksDecrypted}/${downloadProgress.totalChunks}` : "Fetching") : downloadState === "success" ? "Sent to browser" : "Download failed"} />}
      </button>
      {downloading && onCancelDownload && (
        <button type="button" onClick={onCancelDownload} className={quiet} aria-label={`Cancel download for ${file.name}`} data-testid={`vault-download-cancel-${file.id}`}>
          <X className="h-3.5 w-3.5" />Cancel
        </button>
      )}
      {file.isOwner && file.status === "ready" && <>
        <button type="button" onClick={() => onEdit(file)} className={quiet} aria-label={`Rename or move ${file.name}`} data-testid={`vault-edit-${file.id}`}><Pencil className="h-3.5 w-3.5" /><span className="sr-only sm:not-sr-only">Organize</span></button>
        <button type="button" onClick={() => onShare(file)} className={quiet} aria-label={`Manage access for ${file.name}`} data-testid={`vault-share-${file.id}`}><Share2 className="h-3.5 w-3.5" /><span className="sr-only sm:not-sr-only">Access</span></button>
        {sealed && file.encryptionVersion === 1 && onUpgrade && <button type="button" onClick={() => onUpgrade(file)} disabled={upgradeBusy} {...activityAttributes(upgrading ? "working" : "idle")} className={`${activityClassName} ${quiet}`} aria-label={`Upgrade ${file.name} to encryption version 2`} title="Re-lock this file on this device with encryption version 2 (X-Wing: ML-KEM-768 + X25519). The old copy is replaced only after the new one is confirmed." data-testid={`vault-upgrade-${file.id}`}>{upgrading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5 text-[#1e5c4c]" />}{upgrading ?? "Upgrade to version 2"}</button>}
      </>}
      {file.isOwner && <button type="button" onClick={() => onDelete(file)} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-xl border border-[#dfc7b3] px-3 text-xs font-semibold text-[#855b3c] transition hover:bg-[#f6eee5]" aria-label={`${file.status === "deleting" ? "Retry cleanup for" : "Delete"} ${file.name}`} data-testid={`vault-delete-${file.id}`}><Trash2 className="h-3.5 w-3.5" /><span className="sr-only sm:not-sr-only">{file.status === "deleting" ? "Retry cleanup" : "Delete"}</span></button>}
    </div>
  </article>;
}

function readDeviceLinkFragment(): string | null {
  if (typeof window === "undefined") return null;
  const match = window.location.hash.match(new RegExp(`[#&]${DEVICE_LINK_FRAGMENT_PARAM}=([^&]+)`));
  if (!match) return null;
  try {
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  } catch {
    // Leaving the fragment in place is harmless; it is never sent to the server.
  }
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export default function WaveVaultPage() {
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const vault = useWaveVault(isAuthenticated, user?.id);
  const [tab, setTab] = useState<VaultTab>("owned");
  const [search, setSearch] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [folder, setFolder] = useState("");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [actionError, setActionErrorState] = useState<ActionError | null>(null);
  const setActionError = (message: string, options?: { showDeviceSignerLink?: boolean }) =>
    setActionErrorState(message ? { message, showDeviceSignerLink: Boolean(options?.showDeviceSignerLink) } : null);
  const [uploadingNames, setUploadingNames] = useState<string[]>([]);
  const [uploadStarting, setUploadStarting] = useState(false);
  const [sealingProgress, setSealingProgress] = useState<{ fileName: string; progress: PrivateVaultChunkedSealProgress } | null>(null);
  const [transferProgress, setTransferProgress] = useState<{ fileName: string; progress: VaultUploadTransferProgress } | null>(null);
  // Position of the file currently being processed in a multi-file batch ("File 2 of 5").
  const [batchPosition, setBatchPosition] = useState<{ index: number; total: number } | null>(null);
  const [downloadId, setDownloadId] = useState("");
  const [downloadProgress, setDownloadProgress] = useState<PrivateVaultChunkedProgress | null>(null);
  const [downloadFeedback, setDownloadFeedback] = useState<{ fileId: string; isOwner: boolean; state: "success" | "error" } | null>(null);
  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
  const [shareTarget, setShareTarget] = useState<VaultFile | null>(null);
  const [grants, setGrants] = useState<VaultGrant[]>([]);
  const [grantAddress, setGrantAddress] = useState("");
  const [grantBundleText, setGrantBundleText] = useState("");
  const [recipientBundleLookup, setRecipientBundleLookup] = useState<RecipientBundleLookup>({ status: "idle" });
  const grantBundleProblem = describeBundleInputProblem(grantBundleText);
  const grantAddressProblem = describeAddressInputProblem(grantAddress);
  const [grantLoading, setGrantLoading] = useState(false);
  const [copiedBundle, setCopiedBundle] = useState(false);
  const [bundlePublishing, setBundlePublishing] = useState(false);
  const [bundleStatusMessage, setBundleStatusMessage] = useState("");
  const [keyRefreshDismissed, setKeyRefreshDismissed] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [upgrade, setUpgrade] = useState<{ fileId: string; stage: string } | null>(null);
  const [upgradeResult, setUpgradeResult] = useState<{ fileId: string; name: string; reshared: number; needsReshare: string[] } | null>(null);
  const [deleteRetry, setDeleteRetry] = useState<VaultFile | null>(null);
  const [deviceIdentity, setDeviceIdentity] = useState<DeviceIdentity | null>(() => loadStoredDeviceIdentity());
  const [encryptOnDevice, setEncryptOnDevice] = useState<boolean>(() => loadStoredDeviceIdentity() !== null);
  const [creatingDeviceKey, setCreatingDeviceKey] = useState(false);
  const [backupMarker, setBackupMarker] = useState(() => loadDeviceKeyBackupMarker());
  const [autoKeyMarker, setAutoKeyMarker] = useState<VaultAutoKeyMarker | null>(() => loadVaultAutoKeyMarker());
  const [autoSetupProblem, setAutoSetupProblem] = useState<{ message: string; storage: boolean } | null>(null);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  // A scanned "add another device" QR opens here with the code in the URL fragment
  // (never sent to the server). Take it out of the address bar straight away.
  const [deviceLinkCode] = useState<string | null>(() => readDeviceLinkFragment());
  const [deviceLinkRequest, setDeviceLinkRequest] = useState(0);
  const [waitingResults, setWaitingResults] = useState<{ done: string[]; failed: string[] }>({ done: [], failed: [] });
  const autoSetupAttempted = useRef(new Set<string>());
  const autoPublishAttempted = useRef(new Set<string>());
  const waitingAttempted = useRef(new Set<string>());
  const waitingBusy = useRef(false);
  const [lockedDetailsById, setLockedDetailsById] = useState<Record<string, VaultFileDetailsState>>({});
  const lockedDetailsCache = useRef(new Map<string, VaultFileDetailsState>());
  const controllers = useRef(new Set<AbortController>());
  const uploadControllers = useRef(new Set<AbortController>());
  const uploadBatch = useRef(0);
  const currentUserId = useRef(user?.id);
  const previousUserId = useRef(user?.id);
  const mounted = useRef(false);
  const downloadController = useRef<AbortController | null>(null);
  const bundleLookupController = useRef<AbortController | null>(null);
  const bundleLookupSession = useRef(0);
  const shareTargetRef = useRef<VaultFile | null>(null);
  const shareSession = useRef(0);
  const editSession = useRef(0);
  currentUserId.current = user?.id;
  const isCurrentOwner = (ownerId: string | undefined) => mounted.current && !!ownerId && currentUserId.current === ownerId;

  useLayoutEffect(() => {
    if (previousUserId.current !== user?.id) {
      previousUserId.current = user?.id;
      setTab("owned");
      setSearch("");
      controllers.current.forEach(controller => controller.abort());
      controllers.current.clear();
      uploadControllers.current.clear();
      uploadBatch.current++;
      downloadController.current = null;
      bundleLookupController.current = null;
      bundleLookupSession.current++;
      shareTargetRef.current = null;
      shareSession.current++;
      editSession.current++;
      setShareTarget(null); setGrants([]); setGrantAddress(""); setGrantBundleText(""); setRecipientBundleLookup({ status: "idle" }); setSelectedFiles([]);
      setUploadingNames([]); setUploadStarting(false); setSealingProgress(null); setTransferProgress(null); setBatchPosition(null); setUploadOpen(false); setEditTarget(null); setActionError("");
      setGrantLoading(false); setCopiedBundle(false); setBundlePublishing(false); setBundleStatusMessage(""); setDeleteRetry(null); setSaving(false); setDownloadId(""); setDownloadProgress(null); setDownloadFeedback(null);
      setAutoSetupProblem(null); setRecoveryOpen(false); setWaitingResults({ done: [], failed: [] }); waitingBusy.current = false;
    }
  }, [user?.id]);
  useEffect(() => {
    mounted.current = true;
    const syncDeviceKey = (event: StorageEvent) => {
      if (!event.key || event.key === DEVICE_KEY_BACKUP_MARKER_STORAGE_KEY) setBackupMarker(loadDeviceKeyBackupMarker());
      if (!event.key || event.key === VAULT_AUTO_KEY_STORAGE_KEY) setAutoKeyMarker(loadVaultAutoKeyMarker());
      if (event.key && event.key !== DEVICE_IDENTITY_STORAGE_KEY) return;
      const loaded = loadStoredDeviceIdentity();
      setDeviceIdentity(loaded);
      // Never silently clear encryptOnDevice when a key is removed in another tab;
      // preserve encryption intent so uploads block until a key is restored or
      // the user explicitly unchecks on-device sealing.
      if (loaded) setEncryptOnDevice(true);
    };
    window.addEventListener("storage", syncDeviceKey);
    return () => {
      mounted.current = false;
      window.removeEventListener("storage", syncDeviceKey);
      shareSession.current++;
      editSession.current++;
      controllers.current.forEach(controller => controller.abort());
      controllers.current.clear();
      uploadControllers.current.clear();
      uploadBatch.current++;
      downloadController.current = null;
      bundleLookupController.current = null;
      bundleLookupSession.current++;
    };
  }, []);
  const activePsiCoord = useMemo(() => {
    if (!deviceIdentity) return null;
    try {
      return resolveVaultPsiCoordinate(vault.files.data?.address, deviceIdentity.address);
    } catch {
      return null;
    }
  }, [deviceIdentity, vault.files.data?.address]);
  const limits = vault.files.data?.limits;
  const maxSealableBytes = limits
    ? Math.min(MAX_SEALED_VAULT_PLAINTEXT_BYTES, Math.max(0, limits.maxFileBytes - 1024 * 1024))
    : MAX_SEALED_VAULT_PLAINTEXT_BYTES;
  const oversizedForSealing = useMemo(
    () => selectedFiles.filter(file => file.size > maxSealableBytes),
    [selectedFiles, maxSealableBytes],
  );
  const handleCreateDeviceKey = async () => {
    setCreatingDeviceKey(true);
    setActionError("");
    try {
      const created = await createAndStoreDeviceIdentity();
      if (!mounted.current) return;
      setDeviceIdentity(created);
      setEncryptOnDevice(true);
    } catch (error) {
      if (mounted.current) {
        setActionError(error instanceof Error ? error.message : "Could not generate a device key.");
      }
    } finally {
      if (mounted.current) setCreatingDeviceKey(false);
    }
  };
  const handleCopyMyPqBundle = async () => {
    setActionError("");
    try {
      const paired = await ensureStoredPairedDeviceIdentity();
      if (!paired) {
        throw new Error("There's no encryption key on this device yet. Create one (or restore it from your backup file) first.");
      }
      if (mounted.current) setDeviceIdentity(paired);
      const bundleJson = JSON.stringify(exportDevicePqPublicBundle(paired));
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        throw new Error("Clipboard access is unavailable in this browser.");
      }
      await navigator.clipboard.writeText(bundleJson);
      if (mounted.current) {
        setCopiedBundle(true);
        window.setTimeout(() => {
          if (mounted.current) setCopiedBundle(false);
        }, 2500);
      }
    } catch (error) {
      if (mounted.current) {
        if (error instanceof DeviceIdentityStorageError) {
          setDeviceIdentity(loadStoredDeviceIdentity());
          setActionError(formatLegacyKeyUpgradeStorageError(error, "exporting your PQ public bundle"), { showDeviceSignerLink: true });
        } else {
          setActionError(error instanceof Error ? error.message : "Could not copy your encryption key.");
        }
      }
    }
  };
  const publishedPqBundle = vault.files.data?.publishedPqBundle ?? null;
  const publishedMatchesLocal = Boolean(
    publishedPqBundle &&
    deviceIdentity &&
    publishedPqBundle.deviceAddress === deviceIdentity.address &&
    (!("kemKeyId" in deviceIdentity) || !deviceIdentity.kemKeyId || publishedPqBundle.kemKeyId === deviceIdentity.kemKeyId),
  );
  // One-time prompt: the published key is this device's key but has no version 2 (X-Wing) part yet.
  const keyRefreshStorageKey = user?.id ? `${VAULT_KEY_REFRESH_V2_STORAGE_PREFIX}${user.id}` : null;
  const keyRefreshPromptDismissed = Boolean(keyRefreshStorageKey) && (keyRefreshDismissed === keyRefreshStorageKey ||
    (typeof window !== "undefined" && (() => { try { return window.localStorage.getItem(keyRefreshStorageKey!) === "1"; } catch { return false; } })()));
  const showKeyRefreshPrompt = Boolean(deviceIdentity && publishedPqBundle && publishedMatchesLocal && !publishedPqBundle.bundleV2 && !keyRefreshPromptDismissed);
  const dismissKeyRefreshPrompt = () => {
    if (!keyRefreshStorageKey) return;
    try { window.localStorage.setItem(keyRefreshStorageKey, "1"); } catch { /* the prompt still hides for this visit */ }
    setKeyRefreshDismissed(keyRefreshStorageKey);
  };
  const handlePublishMyPqBundle = async () => {
    const ownerId = user?.id;
    if (!isCurrentOwner(ownerId) || !vault.publishPqBundle) return;
    setBundlePublishing(true);
    setActionError("");
    setBundleStatusMessage("");
    try {
      const paired = await ensureStoredPairedDeviceIdentity();
      if (!paired) {
        throw new Error("There's no encryption key on this device yet. Create one (or restore it from your backup file) first.");
      }
      if (!isCurrentOwner(ownerId)) return;
      setDeviceIdentity(paired);
      const { bundle: verified } = await verifyDevicePqPublicBundle(exportDevicePqPublicBundle(paired));
      const wasPublished = Boolean(publishedPqBundle);
      // Publish the version 2 (X-Wing) part too; it comes from the same device key.
      await vault.publishPqBundle(verified, { bundleV2: await exportDevicePqV2PublicBundle(paired) });
      if (!isCurrentOwner(ownerId)) return;
      await vault.refresh();
      if (!isCurrentOwner(ownerId)) return;
      setBundleStatusMessage(
        wasPublished
          ? "Your published encryption key now matches the key on this device. New shares will lock to it. (Verified WLS_PQ_DEVICE_BUNDLE/1 and /2 replaced.)"
          : "Your encryption key is published. People can now share locked files with you without pasting anything. If someone already shared a file you can't open, ask them to share it again. (Verified WLS_PQ_DEVICE_BUNDLE/1 and /2.)",
      );
    } catch (error) {
      if (isCurrentOwner(ownerId)) {
        setActionError(error instanceof Error ? error.message : "Could not publish your encryption key.");
      }
    } finally {
      if (isCurrentOwner(ownerId)) setBundlePublishing(false);
    }
  };
  const handleUnpublishMyPqBundle = async () => {
    const ownerId = user?.id;
    if (!isCurrentOwner(ownerId) || !vault.unpublishPqBundle) return;
    setBundlePublishing(true);
    setActionError("");
    setBundleStatusMessage("");
    try {
      await vault.unpublishPqBundle();
      if (!isCurrentOwner(ownerId)) return;
      await vault.refresh();
      if (!isCurrentOwner(ownerId)) return;
      dismissAutoPublishNotice();
      setBundleStatusMessage("Your encryption key is no longer published. People can't share new locked files with you until you publish it again. Wave Vault won't publish it again unless you press \"Publish my key\".");
    } catch (error) {
      if (isCurrentOwner(ownerId)) {
        setActionError(error instanceof Error ? error.message : "Could not unpublish your encryption key.");
      }
    } finally {
      if (isCurrentOwner(ownerId)) setBundlePublishing(false);
    }
  };
  const dismissAutoPublishNotice = () => {
    const current = loadVaultAutoKeyMarker();
    if (!current || current.noticeDismissed) return;
    const next = { ...current, noticeDismissed: true };
    saveVaultAutoKeyMarker(next);
    setAutoKeyMarker(next);
  };
  const publishHistory = vault.files.data?.pqPublishHistory;
  // Only a server that says "never published" allows automatic setup. Older or
  // failed responses leave it off, so nobody with an earlier key is changed.
  const neverPublished = publishHistory?.everPublished === false;
  const runAutoSetup = async (ownerId: string) => {
    setCreatingDeviceKey(true);
    setAutoSetupProblem(null);
    try {
      const created = await createAndStoreDeviceIdentity();
      // Never keep a key that isn't saved: it would be lost on reload.
      const stored = loadStoredDeviceIdentity();
      if (!stored || stored.address !== created.address) {
        throw new DeviceIdentityStorageError("Browser storage did not keep the new encryption key.");
      }
      if (!isCurrentOwner(ownerId)) return;
      const marker: VaultAutoKeyMarker = { userId: ownerId, address: created.address, createdAt: new Date().toISOString(), noticeDismissed: false };
      saveVaultAutoKeyMarker(marker);
      setAutoKeyMarker(marker);
      setDeviceIdentity(created);
      setEncryptOnDevice(true);
    } catch (error) {
      if (!isCurrentOwner(ownerId)) return;
      setAutoSetupProblem(error instanceof DeviceIdentityStorageError
        ? { storage: true, message: "This browser wouldn't save an encryption key, so locked files and private sharing are off here. This happens in private browsing, or when site storage is blocked or full. Allow site storage and reload, or use another browser. Nothing was published." }
        : { storage: false, message: `We couldn't set up your encryption key automatically (${error instanceof Error ? error.message : "unknown error"}). Press "Create my key" to try again.` });
    } finally {
      if (isCurrentOwner(ownerId)) setCreatingDeviceKey(false);
    }
  };
  const runAutoPublish = async (ownerId: string) => {
    if (!vault.publishPqBundle) return;
    setBundlePublishing(true);
    try {
      const paired = await ensureStoredPairedDeviceIdentity();
      if (!paired || !isCurrentOwner(ownerId)) return;
      const { bundle: verified } = await verifyDevicePqPublicBundle(exportDevicePqPublicBundle(paired));
      await vault.publishPqBundle(verified, { automatic: true, bundleV2: await exportDevicePqV2PublicBundle(paired) });
      if (!isCurrentOwner(ownerId)) return;
      await vault.refresh();
    } catch (error) {
      if (isCurrentOwner(ownerId)) {
        setAutoSetupProblem({ storage: false, message: `Your encryption key is ready, but we couldn't publish it automatically (${error instanceof Error ? error.message : "unknown error"}). Press "Publish my key" so people can share locked files with you.` });
      }
    } finally {
      if (isCurrentOwner(ownerId)) setBundlePublishing(false);
    }
  };
  useEffect(() => {
    const ownerId = user?.id;
    if (!ownerId || !isAuthenticated || !vault.files.data || !neverPublished || publishedPqBundle) return;
    // Never create a key over one that exists, or for someone who backed one up here.
    if (deviceIdentity || loadStoredDeviceIdentity() || backupMarker) return;
    // Someone bringing their key from another device must not get a new one first.
    if (deviceLinkCode || deviceLinkRequest) return;
    if (autoSetupAttempted.current.has(ownerId)) return;
    autoSetupAttempted.current.add(ownerId);
    void runAutoSetup(ownerId);
  }, [user?.id, isAuthenticated, vault.files.data, neverPublished, publishedPqBundle, deviceIdentity, backupMarker, deviceLinkCode, deviceLinkRequest]);
  useEffect(() => {
    const ownerId = user?.id;
    if (!ownerId || !deviceIdentity || !vault.files.data || !neverPublished || publishedPqBundle) return;
    // Publish automatically only a key Wave Vault itself created for this account.
    if (!autoKeyMarkerMatches(autoKeyMarker, ownerId, deviceIdentity.address)) return;
    const attempt = `${ownerId}:${deviceIdentity.address}`;
    if (autoPublishAttempted.current.has(attempt)) return;
    autoPublishAttempted.current.add(attempt);
    void runAutoPublish(ownerId);
  }, [user?.id, deviceIdentity, vault.files.data, neverPublished, publishedPqBundle, autoKeyMarker]);
  const localKemKeyId = deviceIdentity && "kemKeyId" in deviceIdentity && typeof deviceIdentity.kemKeyId === "string" ? deviceIdentity.kemKeyId : null;
  const recipientKeyState: RecipientKeyState = !publishedPqBundle
    ? "not_published"
    : publishedMatchesLocal || !deviceIdentity ? "published" : "published_other_device";
  const autoPublishedNotice = Boolean(
    deviceIdentity && publishedMatchesLocal && autoKeyMarker && !autoKeyMarker.noticeDismissed &&
    autoKeyMarkerMatches(autoKeyMarker, user?.id, deviceIdentity.address),
  );
  const backupDone = Boolean(deviceIdentity) && backupMarkerMatches(backupMarker, deviceIdentity ? { address: deviceIdentity.address, kemKeyId: localKemKeyId } : null);
  const stepLink = "inline-flex min-h-9 items-center gap-1.5 self-start text-xs font-semibold text-[#155b50] underline underline-offset-2 hover:text-[#0e493f]";
  const keySteps: { id: "setup" | "backup" | "publish"; title: string; done: boolean; detail: string; action: ReactNode }[] = [
    {
      id: "setup",
      title: "Set up your key",
      done: Boolean(deviceIdentity),
      detail: deviceIdentity
        ? `Your encryption key is on this device (${shortAddress(deviceIdentity.address)}). It never leaves this device.`
        : creatingDeviceKey
          ? "Setting up your encryption key on this device…"
          : "Create an encryption key on this device. It never leaves your device.",
      action: deviceIdentity ? null : <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={creatingDeviceKey} onClick={() => void handleCreateDeviceKey()} className={quiet} data-testid="vault-checklist-create-key"><KeyRound className="h-3.5 w-3.5" />{creatingDeviceKey ? "Creating…" : "Create my key"}</button>
        <button type="button" onClick={() => { setDeviceLinkRequest(count => count + 1); document.getElementById("vault-device-link-panel")?.scrollIntoView({ block: "nearest" }); }} className={stepLink} data-testid="vault-checklist-link-device">Get it from my other device</button>
        <Link href={DEVICE_SIGNER_PATH} className={stepLink} data-testid="vault-checklist-restore-key">I have a backup file</Link>
      </div>,
    },
    {
      id: "backup",
      title: "Save my recovery file",
      done: backupDone,
      detail: !deviceIdentity
        ? "After step 1, save a recovery file so you never lose your locked files."
        : backupDone
          ? "A recovery file of this key was downloaded on this browser. Keep the file and its password safe."
          : "Save a password-protected recovery file once. Only you hold it — without it, a lost or cleared browser means lost files.",
      action: deviceIdentity ? <button type="button" onClick={() => setRecoveryOpen(open => !open)} aria-expanded={recoveryOpen} aria-controls="vault-recovery-panel" className={`${quiet} self-start`} data-testid="vault-checklist-backup"><ArrowDownToLine className="h-3.5 w-3.5" />{recoveryOpen ? "Hide recovery file form" : backupDone ? "Save another recovery file" : "Save my recovery file"}</button> : null,
    },
    {
      id: "publish",
      title: "Publish it so others can share with you",
      done: recipientKeyState === "published" && Boolean(deviceIdentity),
      detail: !deviceIdentity
        ? publishedPqBundle
          ? "A key is published from another device. Set up or restore that key here to open files shared to it."
          : "After step 1, publish your key so people can share locked files with you without pasting anything."
        : recipientKeyState === "published"
          ? "Your key is published. People who share locked files with you will use it automatically."
          : recipientKeyState === "published_other_device"
            ? "Your published key is from another device. Update it so new shares open on this device."
            : publishHistory?.unpublishedAt
              ? "You unpublished your key, so Wave Vault won't publish it again by itself. Publish it when you want people to share locked files with you."
              : "Publish your key so people can share locked files with you. Only public parts are published.",
      action: deviceIdentity && recipientKeyState !== "published"
        ? <button type="button" disabled={bundlePublishing} onClick={() => void handlePublishMyPqBundle()} className={`${quiet} self-start`} data-testid="vault-checklist-publish">{bundlePublishing ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5 text-[#1e5c4c]" />}{bundlePublishing ? "Publishing…" : recipientKeyState === "published_other_device" ? "Update my published key" : "Publish my key"}</button>
        : null,
    },
  ];
  const lookupRecipientBundle = async (rawAddress: string): Promise<RecipientBundleLookup> => {
    const ownerId = user?.id;
    const targetFile = shareTargetRef.current;
    const session = shareSession.current;
    bundleLookupController.current?.abort();
    bundleLookupController.current = null;
    const lookupId = ++bundleLookupSession.current;
    const trimmed = rawAddress.trim();
    if (!targetFile || !isSealedVaultMediaType(targetFile.mediaType) || !trimmed || !vault.lookupRecipientPqBundle) {
      const idleState: RecipientBundleLookup = { status: "idle" };
      setRecipientBundleLookup(idleState);
      return idleState;
    }
    const targetId = targetFile.id;
    const controller = new AbortController();
    bundleLookupController.current = controller;
    controllers.current.add(controller);
    const isCurrentLookup = () =>
      isCurrentOwner(ownerId) &&
      !controller.signal.aborted &&
      bundleLookupSession.current === lookupId &&
      shareSession.current === session &&
      shareTargetRef.current?.id === targetId;
    setRecipientBundleLookup({ status: "loading", address: trimmed });
    try {
      const response = await vault.lookupRecipientPqBundle(trimmed, controller.signal);
      if (!isCurrentLookup()) return { status: "idle" };
      if (!response?.publishedPqBundle?.bundle) {
        const noneState: RecipientBundleLookup = { status: "none", address: trimmed };
        setRecipientBundleLookup(noneState);
        return noneState;
      }
      try {
        const verified = await verifyDevicePqPublicBundle(response.publishedPqBundle.bundle);
        if (!isCurrentLookup()) return { status: "idle" };
        const verifiedState: RecipientBundleLookup = {
          status: "verified",
          address: trimmed,
          bundle: verified.bundle,
          // Checked again on this device before use; a bad version 2 key falls back to version 1.
          bundleV2: response.publishedPqBundle.bundleV2 ?? null,
          updatedAt: response.publishedPqBundle.updatedAt,
        };
        setRecipientBundleLookup(verifiedState);
        return verifiedState;
      } catch (verifyError) {
        if (!isCurrentLookup()) return { status: "idle" };
        const invalidState: RecipientBundleLookup = {
          status: "invalid",
          address: trimmed,
          reason: verifyError instanceof Error ? verifyError.message : "Client-side ML-DSA-65 verification failed.",
        };
        setRecipientBundleLookup(invalidState);
        return invalidState;
      }
    } catch (error) {
      if (!isCurrentLookup()) return { status: "idle" };
      const errorState: RecipientBundleLookup = {
        status: "error",
        address: trimmed,
        reason: error instanceof Error ? error.message : "The lookup did not finish.",
      };
      setRecipientBundleLookup(errorState);
      return errorState;
    } finally {
      controllers.current.delete(controller);
      if (bundleLookupController.current === controller) bundleLookupController.current = null;
    }
  };
  useEffect(() => {
    if (!shareTarget || !isSealedVaultMediaType(shareTarget.mediaType)) return;
    const trimmed = grantAddress.trim();
    if (!trimmed || !lookupAddressHint.test(trimmed)) {
      bundleLookupController.current?.abort();
      bundleLookupController.current = null;
      bundleLookupSession.current++;
      setRecipientBundleLookup({ status: "idle" });
      return;
    }
    if (recipientBundleLookup.status !== "idle" && recipientBundleLookup.address === trimmed) return;
    bundleLookupController.current?.abort();
    bundleLookupController.current = null;
    bundleLookupSession.current++;
    setRecipientBundleLookup({ status: "loading", address: trimmed });
    const timer = window.setTimeout(() => {
      void lookupRecipientBundle(trimmed);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [grantAddress, shareTarget?.id, shareTarget?.mediaType]);
  const listedFiles = vault.files.data?.files;
  useEffect(() => {
    // Open locked names and folders on this device. The server only stores "Locked file".
    const files = (listedFiles ?? []).filter(file => file.lockedDetails);
    if (!files.length) return;
    const identity = deviceIdentity;
    let cancelled = false;
    void (async () => {
      const next: Record<string, VaultFileDetailsState> = {};
      for (const file of files) {
        const locked = file.lockedDetails!;
        const cacheKey = [identity?.address ?? "", file.id, locked.keyEnvelope.envelopeId, locked.ciphertextHex, file.recipientDetailsKeyWrap?.wrapId ?? ""].join("|");
        let state = lockedDetailsCache.current.get(cacheKey);
        if (!state) {
          if (!identity) state = { status: "locked" };
          else {
            try {
              const opened = await openVaultFileDetails(locked, identity, file.isOwner ? null : file.recipientDetailsKeyWrap);
              state = { status: "unlocked", name: opened.name, folder: opened.folder };
            } catch {
              state = { status: "locked" };
            }
          }
          lockedDetailsCache.current.set(cacheKey, state);
        }
        if (cancelled) return;
        next[file.id] = state;
      }
      if (!cancelled) setLockedDetailsById(next);
    })();
    return () => { cancelled = true; };
  }, [listedFiles, deviceIdentity]);
  const allFiles = useMemo<ShownVaultFile[]>(() => (listedFiles ?? []).map(file => {
    if (!file.lockedDetails) return file;
    const shown = displayVaultFileDetails(file, lockedDetailsById[file.id]);
    return { ...file, name: shown.name, folder: shown.folder, nameHidden: shown.locked };
  }), [listedFiles, lockedDetailsById]);
  const waitingShares = vault.files.data?.waitingShares;
  const completeWaitingShares = async (ownerId: string, shares: WaitingVaultShare[], files: ShownVaultFile[]) => {
    const done: string[] = [];
    const failed: string[] = [];
    const isCurrent = () => isCurrentOwner(ownerId);
    for (const share of shares) {
      if (!isCurrent()) return;
      const published = share.recipientPqBundle!;
      waitingAttempted.current.add(`${share.fileId}:${share.userId}:${published.kemKeyId}`);
      const file = files.find(item => item.id === share.fileId && item.isOwner);
      const label = `"${file?.name ?? "a locked file"}" with ${shortAddress(share.waveAddress)}`;
      try {
        if (!file || !isSealedVaultMediaType(file.mediaType)) throw new Error("The file is no longer in your list.");
        // Check the published key on this device and make sure it is the one the server listed.
        const { bundle } = await verifyDevicePqPublicBundle(published.bundle);
        if (bundle.address !== published.deviceAddress || bundle.kemKeyId !== published.kemKeyId) {
          throw new Error("Their published key didn't match its listing, so it wasn't used.");
        }
        const wraps = await wrapFileForRecipient(file, bundle, isCurrent, published.bundleV2 ?? null);
        if (!wraps) return;
        await vault.completeWaitingGrant(share.fileId, share.userId, wraps.keyWrap, wraps.detailsKeyWrap);
        done.push(label);
      } catch (error) {
        failed.push(`${label}: ${error instanceof Error ? error.message : "could not finish"}`);
      }
    }
    if (!isCurrent()) return;
    if (done.length || failed.length) {
      setWaitingResults(current => ({ done: [...current.done, ...done], failed: [...current.failed, ...failed] }));
    }
    if (done.length) await vault.refresh();
  };
  useEffect(() => {
    const ownerId = user?.id;
    if (!ownerId || !deviceIdentity || !waitingShares?.length || waitingBusy.current || !vault.completeWaitingGrant) return;
    const ready = waitingShares.filter(share => share.recipientPqBundle &&
      !waitingAttempted.current.has(`${share.fileId}:${share.userId}:${share.recipientPqBundle.kemKeyId}`));
    if (!ready.length) return;
    waitingBusy.current = true;
    void completeWaitingShares(ownerId, ready, allFiles).finally(() => {
      if (isCurrentOwner(ownerId)) waitingBusy.current = false;
    });
  }, [user?.id, deviceIdentity, waitingShares, allFiles]);
  const ownedCount = allFiles.filter(file => file.isOwner).length;
  const sharedCount = allFiles.filter(file => !file.isOwner).length;
  const shownFiles = useMemo(() => allFiles.filter(file => {
    const isOwned = file.isOwner;
    const matchesTab = tab === "owned" ? isOwned : !isOwned;
    const term = search.trim().toLocaleLowerCase();
    return matchesTab && (!term || [file.name, file.folder, file.uri].some(value => value.toLocaleLowerCase().includes(term)));
  }), [allFiles, tab, search]);
  const used = Number(vault.files.data?.usedBytes ?? 0);
  const usedLabel = Number.isFinite(used) ? sizeLabel(used) : vault.files.data?.usedBytes ?? "—";
  const currentDownloadFile = downloadId ? allFiles.find(file => file.id === downloadId) : undefined;
  const sealingPercent =
    sealingProgress && sealingProgress.progress.totalChunks > 0
      ? sealingProgress.progress.totalBytes > 0
        ? Math.min(100, Math.round((sealingProgress.progress.bytesEncrypted / sealingProgress.progress.totalBytes) * 100))
        : Math.min(100, Math.round((sealingProgress.progress.chunksEncrypted / sealingProgress.progress.totalChunks) * 100))
      : null;
  const transferPercent =
    transferProgress
      ? transferProgress.progress.totalBytes > 0
        ? Math.min(100, Math.round((transferProgress.progress.bytesSent / transferProgress.progress.totalBytes) * 100))
        : 100
      : null;
  const batchPositionLabel = batchPosition && batchPosition.total > 1 ? `File ${batchPosition.index} of ${batchPosition.total}` : null;
  const tabActivity = (target: VaultTab): { state: ActivityState; label: string } => {
    const targetFiles = allFiles.filter(file => file.isOwner === (target === "owned"));
    const targetDownloading = !!downloadId && (
      currentDownloadFile ? currentDownloadFile.isOwner === (target === "owned") : target === tab
    );
    const hasDownloadFeedback = downloadFeedback?.isOwner === (target === "owned");
    const hasFileFailure = targetFiles.some(file => file.status === "failed");
    if (vault.files.isError || actionError || hasFileFailure || (hasDownloadFeedback && downloadFeedback?.state === "error")) {
      return { state: "error", label: "Action failed" };
    }
    if ((uploadStarting || uploadingNames.length > 0) && target === "owned") {
      if (sealingPercent !== null) return { state: "working", label: `Sealing ${sealingPercent}%` };
      if (transferPercent !== null) return { state: "working", label: `Uploading ${transferPercent}%` };
      return { state: "working", label: "Uploading" };
    }
    if (targetDownloading) {
      if (downloadProgress && downloadProgress.totalChunks > 0) {
        const pct = downloadProgress.totalBytes > 0
          ? Math.min(100, Math.round((downloadProgress.bytesDecrypted / downloadProgress.totalBytes) * 100))
          : Math.min(100, Math.round((downloadProgress.chunksDecrypted / downloadProgress.totalChunks) * 100));
        return { state: "working", label: `Decrypting ${pct}%` };
      }
      return { state: "working", label: "Downloading" };
    }
    if (vault.files.isFetching) return { state: "working", label: "Refreshing" };
    if (hasDownloadFeedback && downloadFeedback?.state === "success") return { state: "success", label: "Sent to browser" };
    if (vault.files.data) return { state: "success", label: "Listed" };
    return { state: "waiting", label: "Waiting" };
  };
  const openSharedFiles = () => {
    setSearch("");
    setTab("shared");
    void vault.refresh().catch(error => {
      setActionError(error instanceof Error ? error.message : "Could not refresh shared files.");
    });
  };
  const refreshFiles = () => {
    void vault.refresh().catch(error => {
      setActionError(error instanceof Error ? error.message : "Could not refresh vault files.");
    });
  };

  const finishUpload = async (file: File): Promise<"continue" | "abort-batch"> => {
    if (!vault.files.data?.storageReady) return "continue";
    const ownerId = user?.id;
    setActionError("");
    setSealingProgress(null);
    setTransferProgress(null);
    const controller = new AbortController();
    controllers.current.add(controller);
    uploadControllers.current.add(controller);
    setUploadingNames(current => [...current, file.name]);
    try {
      let uploadSize = file.size;
      let uploadMediaType = file.type || "application/octet-stream";
      let uploadBody: Blob = file;
      const uploadFolder = folder.trim().replace(/^\/+|\/+$/g, "");
      let lockedDetails: LockedVaultFileDetails | undefined;

      if (encryptOnDevice) {
        const paired = await ensureStoredPairedDeviceIdentity();
        if (!paired) {
          throw new Error("No device key is loaded on this device. Generate or restore your device key before sealing private vault uploads.");
        }
        if (mounted.current) setDeviceIdentity(paired);
        const sealed = await sealVaultFileForUpload(file, {
          owner: paired,
          waveAddress: vault.files.data?.address,
          maxPlaintextBytes: maxSealableBytes,
          signal: controller.signal,
          onProgress: progress => {
            if (isCurrentOwner(ownerId) && !controller.signal.aborted) {
              setSealingProgress({ fileName: file.name, progress });
            }
          },
        });
        if (isCurrentOwner(ownerId)) setSealingProgress(null);
        uploadSize = sealed.size;
        uploadMediaType = sealed.mediaType;
        uploadBody = sealed.blob;
        // Lock the real name and folder too; the server only sees "Locked file".
        lockedDetails = await lockVaultFileDetails({ name: file.name, folder: uploadFolder }, paired, { waveAddress: vault.files.data?.address });
        if (controller.signal.aborted) throw new DOMException("Upload cancelled", "AbortError");
      }

      const created = await vault.createFile(lockedDetails
        ? { name: LOCKED_FILE_PLACEHOLDER_NAME, size: uploadSize, mediaType: uploadMediaType, folder: "", lockedDetails }
        : { name: file.name, size: uploadSize, mediaType: uploadMediaType, folder: uploadFolder }, controller.signal);
      const parsedUrl = new URL(created.uploadUrl, window.location.origin);
      if (parsedUrl.origin !== window.location.origin || !uuidPath.test(parsedUrl.pathname) || parsedUrl.search || parsedUrl.hash) {
        throw new Error("The server returned an unsafe upload destination. No file bytes were sent.");
      }
      const response = await putVaultUploadWithProgress(parsedUrl.href, uploadBody, {
        signal: controller.signal,
        onProgress: progress => {
          if (isCurrentOwner(ownerId) && !controller.signal.aborted) {
            setTransferProgress({ fileName: file.name, progress });
          }
        },
      });
      if (isCurrentOwner(ownerId)) setTransferProgress(null);
      const body = response.body as { error?: unknown } | null;
      if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : `Upload failed (${response.status})`);
      await vault.refresh();
      return "continue";
    } catch (error) {
      if (isCurrentOwner(ownerId)) {
        if (error instanceof DeviceIdentityStorageError) {
          setDeviceIdentity(loadStoredDeviceIdentity());
          setActionError(formatLegacyKeyUpgradeStorageError(error, "sealing private files"), { showDeviceSignerLink: true });
          return "abort-batch";
        }
        const message = (error instanceof DOMException || error instanceof Error) && error.name === "AbortError"
          ? `Upload cancelled: ${file.name}`
          : error instanceof Error ? error.message : `Could not upload ${file.name}.`;
        setActionError(message);
        await vault.refresh().catch(refreshError => {
          if (isCurrentOwner(ownerId)) setActionError(`${message} Refresh failed: ${refreshError instanceof Error ? refreshError.message : "try again."}`);
        });
      }
      return "continue";
    } finally {
      controllers.current.delete(controller);
      uploadControllers.current.delete(controller);
      if (isCurrentOwner(ownerId)) {
        setSealingProgress(null);
        setTransferProgress(null);
        setUploadingNames(current => current.filter(name => name !== file.name));
      }
    }
  };
  const startUploads = async () => {
    if (!vault.files.data?.storageReady || selectedFiles.length === 0) return;
    const files = [...selectedFiles];
    const uploadOwner = user?.id;
    const batch = ++uploadBatch.current;
    setSelectedFiles([]);
    setUploadStarting(true);
    try {
      for (const [index, file] of files.entries()) {
        if (!isCurrentOwner(uploadOwner) || uploadBatch.current !== batch) break;
        setBatchPosition({ index: index + 1, total: files.length });
        const outcome = await finishUpload(file);
        if (outcome === "abort-batch") break;
      }
    } finally {
      if (isCurrentOwner(uploadOwner) && uploadBatch.current === batch) {
        setUploadStarting(false);
        setBatchPosition(null);
        setUploadOpen(false);
      }
    }
  };
  const cancelDownload = () => {
    const controller = downloadController.current;
    if (!controller) return;
    downloadController.current = null;
    controller.abort();
    controllers.current.delete(controller);
    setDownloadId("");
    setDownloadProgress(null);
  };
  const download = async (file: VaultFile) => {
    const ownerId = user?.id;
    if (!isCurrentOwner(ownerId)) return;
    downloadController.current?.abort();
    const controller = new AbortController();
    downloadController.current = controller;
    controllers.current.add(controller);
    setActionError(""); setDownloadId(file.id); setDownloadProgress(null); setDownloadFeedback(null);
    try {
      const response = await fetch(`/api/wave-vault/${encodeURIComponent(file.id)}/content`, { credentials: "include", signal: controller.signal });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(typeof body?.error === "string" ? body.error : `Download failed (${response.status})`);
      }
      if (!isCurrentOwner(ownerId) || controller.signal.aborted || downloadController.current !== controller) {
        void response.body?.cancel?.().catch(() => {});
        return;
      }
      const opened = await openDownloadedVaultResponse(response, {
        mediaType: file.mediaType,
        owner: loadStoredDeviceIdentity(),
        signal: controller.signal,
        keyWrap: file.recipientKeyWrap ?? undefined,
        onProgress: progress => {
          if (isCurrentOwner(ownerId) && !controller.signal.aborted && downloadController.current === controller) {
            setDownloadProgress(progress);
          }
        },
      });
      if (!isCurrentOwner(ownerId) || controller.signal.aborted || downloadController.current !== controller) return;
      const objectUrl = URL.createObjectURL(opened.blob);
      if (!isCurrentOwner(ownerId) || controller.signal.aborted || downloadController.current !== controller) {
        URL.revokeObjectURL(objectUrl);
        return;
      }
      const anchor = document.createElement("a");
      anchor.href = objectUrl; anchor.download = file.name; anchor.style.display = "none";
      if (!isCurrentOwner(ownerId) || controller.signal.aborted || downloadController.current !== controller) {
        URL.revokeObjectURL(objectUrl);
        return;
      }
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
      if (isCurrentOwner(ownerId) && !controller.signal.aborted && downloadController.current === controller) {
        setDownloadFeedback({ fileId: file.id, isOwner: file.isOwner, state: "success" });
      }
    } catch (error) {
      if (isCurrentOwner(ownerId) && !controller.signal.aborted && downloadController.current === controller) {
        setActionError(error instanceof Error ? error.message : "Download failed.");
        setDownloadFeedback({ fileId: file.id, isOwner: file.isOwner, state: "error" });
      }
    } finally {
      controllers.current.delete(controller);
      if (downloadController.current === controller) {
        downloadController.current = null;
        if (isCurrentOwner(ownerId)) {
          setDownloadId("");
          setDownloadProgress(null);
        }
      }
    }
  };
  const saveEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editTarget) return;
    const ownerId = user?.id;
    const session = editSession.current;
    const fileId = editTarget.file.id;
    setSaving(true); setActionError("");
    try {
      const name = editTarget.name.trim();
      const editFolder = editTarget.folder.trim().replace(/^\/+|\/+$/g, "");
      const existingLocked = editTarget.file.lockedDetails;
      if (existingLocked) {
        // Keep the name locked: re-lock it on this device with the same details key.
        const paired = await ensureStoredPairedDeviceIdentity();
        if (!paired) throw new Error("Your encryption key isn't on this device, so this locked file's name can't be changed here. Restore your key from its backup file first.");
        const lockedDetails = await lockVaultFileDetails({ name, folder: editFolder }, paired, { existing: existingLocked });
        if (!isCurrentOwner(ownerId) || editSession.current !== session) return;
        await vault.updateFile(fileId, { name: LOCKED_FILE_PLACEHOLDER_NAME, folder: "", lockedDetails });
      } else {
        await vault.updateFile(fileId, { name, folder: editFolder });
      }
      if (!isCurrentOwner(ownerId) || editSession.current !== session) return;
      setEditTarget(null);
      await vault.refresh();
    } catch (error) {
      if (isCurrentOwner(ownerId) && editSession.current === session) setActionError(error instanceof Error ? error.message : "Could not update file.");
    } finally {
      if (isCurrentOwner(ownerId) && editSession.current === session) setSaving(false);
    }
  };
  const deleteFile = async (file: VaultFile) => {
    if (!window.confirm(`Delete “${file.name}”? Shared access will end, but this cannot erase copies already downloaded.`)) return;
    const ownerId = user?.id;
    if (!isCurrentOwner(ownerId)) return;
    setActionError("");
    setDeleteRetry(null);
    try {
      await vault.deleteFile(file.id);
      if (isCurrentOwner(ownerId)) await vault.refresh();
    } catch (error) {
      if (isCurrentOwner(ownerId)) {
        setDeleteRetry(file);
        setActionError(error instanceof Error ? error.message : "Could not delete file.");
      }
    }
  };
  const retryDelete = async () => {
    if (!deleteRetry) return;
    const file = deleteRetry;
    const ownerId = user?.id;
    if (!isCurrentOwner(ownerId)) return;
    setSaving(true); setActionError("");
    try {
      await vault.deleteFile(file.id);
      if (isCurrentOwner(ownerId)) {
        setDeleteRetry(null);
        await vault.refresh();
      }
    } catch (error) {
      if (isCurrentOwner(ownerId)) setActionError(error instanceof Error ? error.message : "Cleanup is still pending. Retry when ready.");
    } finally { if (isCurrentOwner(ownerId)) setSaving(false); }
  };
  const openEdit = (file: ShownVaultFile) => {
    if (file.nameHidden) {
      setActionError("This file's name is locked and can't be opened on this device, so it can't be renamed here. Use the device that holds your encryption key, or restore your key from its backup file.");
      return;
    }
    editSession.current++;
    setEditTarget({ file, name: file.name, folder: file.folder });
  };
  const closeEdit = () => {
    editSession.current++;
    setEditTarget(null);
    setSaving(false);
  };
  const openShare = async (file: VaultFile) => {
    const ownerId = user?.id;
    if (!isCurrentOwner(ownerId)) return;
    const session = ++shareSession.current;
    bundleLookupController.current?.abort();
    bundleLookupController.current = null;
    bundleLookupSession.current++;
    shareTargetRef.current = file;
    setShareTarget(file); setGrantAddress(""); setGrantBundleText(""); setRecipientBundleLookup({ status: "idle" }); setGrants([]); setActionError(""); setGrantLoading(true);
    try {
      const response = await vault.getGrants(file.id);
      if (isCurrentOwner(ownerId) && shareSession.current === session && shareTargetRef.current?.id === file.id) setGrants(response.grants);
    } catch (error) {
      if (isCurrentOwner(ownerId) && shareSession.current === session && shareTargetRef.current?.id === file.id) setActionError(error instanceof Error ? error.message : "Could not load access list.");
    } finally {
      if (isCurrentOwner(ownerId) && shareSession.current === session && shareTargetRef.current?.id === file.id) setGrantLoading(false);
    }
  };
  /**
   * Owner-chosen upgrade of a version 1 locked file to version 2. This device opens the
   * file, re-locks it with version 2 and re-wraps each share to the person's published key.
   * The server switches to the new copy only after it is uploaded and confirmed; on any
   * failure the original file and its shares stay as they were.
   */
  const upgradeFile = async (file: VaultFile) => {
    const ownerId = user?.id;
    if (!isCurrentOwner(ownerId) || upgrade || file.encryptionVersion !== 1 || !isSealedVaultMediaType(file.mediaType)) return;
    if (!window.confirm(`Upgrade "${file.name}" to encryption version 2?\n\nThis device opens the file, locks it again with version 2 and replaces the stored copy only after the new one is confirmed. People it is shared with are moved to their published key; anyone without one is listed for you.`)) return;
    setActionError("");
    setUpgradeResult(null);
    const controller = new AbortController();
    controllers.current.add(controller);
    const stage = (text: string) => { if (isCurrentOwner(ownerId)) setUpgrade({ fileId: file.id, stage: text }); };
    let replacementId: string | null = null;
    let confirming = false;
    try {
      stage("Opening");
      const paired = await ensureStoredPairedDeviceIdentity();
      if (!paired) throw new Error("Your encryption key isn't on this device, so this file can't be upgraded here. Restore your key from its backup file first.");
      if (mounted.current) setDeviceIdentity(paired);
      const response = await fetch(`/api/wave-vault/${encodeURIComponent(file.id)}/content`, { credentials: "include", signal: controller.signal });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(typeof body?.error === "string" ? body.error : `Could not read the file (${response.status})`);
      }
      const opened = await openDownloadedVaultResponse(response, { mediaType: file.mediaType, owner: paired, signal: controller.signal });
      if (opened.encryptionVersion !== 1) throw new Error("This file is not on encryption version 1, so it was left unchanged.");
      stage("Locking v2");
      const plaintext = new globalThis.File([opened.blob], "upgrade", { type: opened.contentType });
      const sealed = await sealVaultFileForUpload(plaintext, { owner: paired, waveAddress: vault.files.data?.address, signal: controller.signal });
      if (sealed.encryptionVersion !== 2) throw new Error("This device could not lock the file with version 2. Nothing was changed.");
      const header = sealed.chunked ? await readChunkedVaultHeaderPrefix(new Response(sealed.blob)) : sealed.bytes;

      stage("Re-sharing");
      const { grants: currentGrants } = await vault.getGrants(file.id);
      const wraps: { userId: string; keyWrap: PrivateVaultRecipientKeyWrap; detailsKeyWrap?: PrivateVaultRecipientKeyWrap }[] = [];
      for (const grant of currentGrants.filter(item => item.hasKeyWrap)) {
        let lookup;
        try {
          lookup = await vault.lookupRecipientPqBundle(grant.waveAddress, controller.signal);
        } catch (error) {
          throw new Error(`Could not look up the encryption key of ${grant.waveAddress}: ${error instanceof Error ? error.message : "try again"}. Nothing was changed.`);
        }
        if (!lookup.publishedPqBundle?.bundle) continue; // listed afterwards as needing a re-share
        const verified = await verifyDevicePqPublicBundle(lookup.publishedPqBundle.bundle).catch(() => null);
        if (!verified) continue;
        const bundleV2 = lookup.publishedPqBundle.bundleV2 ?? null;
        const keyWrap = await wrapVaultFileBytesForRecipient(header, { mediaType: sealed.mediaType, owner: paired, recipientBundle: verified.bundle, recipientBundleV2: bundleV2 });
        const detailsKeyWrap = file.lockedDetails ? await wrapVaultFileDetailsForRecipient(file.lockedDetails, paired, verified.bundle, bundleV2) : undefined;
        wraps.push(detailsKeyWrap ? { userId: grant.userId, keyWrap, detailsKeyWrap } : { userId: grant.userId, keyWrap });
      }

      stage("Uploading");
      const begun = await vault.beginUpgrade(file.id, { size: sealed.size, mediaType: sealed.mediaType }, controller.signal);
      replacementId = begun.replacementId;
      const parsedUrl = new URL(begun.uploadUrl, window.location.origin);
      if (parsedUrl.origin !== window.location.origin || !upgradeUploadPath.test(parsedUrl.pathname) || parsedUrl.search || parsedUrl.hash) {
        throw new Error("The server returned an unsafe upload destination. No file bytes were sent.");
      }
      const uploaded = await putVaultUploadWithProgress(parsedUrl.href, sealed.blob, { signal: controller.signal });
      const uploadBody = uploaded.body as { error?: unknown } | null;
      if (!uploaded.ok) throw new Error(typeof uploadBody?.error === "string" ? uploadBody.error : `Upload failed (${uploaded.status})`);

      stage("Confirming");
      confirming = true;
      const result = await vault.commitUpgrade(file.id, replacementId, wraps, controller.signal);
      replacementId = null;
      if (isCurrentOwner(ownerId)) {
        setUpgradeResult({ fileId: file.id, name: file.name, reshared: wraps.length, needsReshare: result.needsReshare.map(item => item.waveAddress) });
      }
      await vault.refresh();
    } catch (error) {
      if (replacementId) void vault.cancelUpgrade(file.id, replacementId).catch(() => {});
      if (isCurrentOwner(ownerId)) {
        if (error instanceof DeviceIdentityStorageError) {
          setDeviceIdentity(loadStoredDeviceIdentity());
          setActionError(formatLegacyKeyUpgradeStorageError(error, "upgrading locked files"), { showDeviceSignerLink: true });
        } else {
          const message = (error instanceof DOMException || error instanceof Error) && error.name === "AbortError"
            ? "Upgrade cancelled"
            : error instanceof Error ? error.message : "Could not upgrade the file.";
          // A lost confirmation reply does not prove the switch did not happen.
          setActionError(confirming
            ? `${message} The upgrade may or may not have finished; the list below shows the stored version. The original is replaced only if it now shows "File v2".`
            : `${message} The original version 1 file and its shares are unchanged.`);
        }
        await vault.refresh().catch(() => {});
      }
    } finally {
      controllers.current.delete(controller);
      if (isCurrentOwner(ownerId)) setUpgrade(null);
    }
  };
  /**
   * Wraps a locked file's key (and its locked name) to a verified recipient key on
   * this device. Returns null when the page moved on before it finished.
   */
  const wrapFileForRecipient = async (targetFile: VaultFile, verifiedBundle: DevicePqPublicBundle, isCurrent: () => boolean, recipientBundleV2: unknown = null) => {
    const pairedOwner = await ensureStoredPairedDeviceIdentity();
    if (!pairedOwner) {
      throw new Error("Your own encryption key isn't on this device, so this file can't be shared to the recipient's key. Restore your key from its backup file first. (Paired ML-DSA-65 + ML-KEM-768 device key required.)");
    }
    if (mounted.current) setDeviceIdentity(pairedOwner);
    const controller = new AbortController();
    controllers.current.add(controller);
    let sourceBytes: Uint8Array;
    try {
      const response = await fetch(`/api/wave-vault/${encodeURIComponent(targetFile.id)}/content`, {
        credentials: "include",
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(typeof body?.error === "string" ? body.error : `Could not read sealed header (${response.status})`);
      }
      sourceBytes = isChunkedSealedVaultMediaType(targetFile.mediaType)
        ? await readChunkedVaultHeaderPrefix(response)
        : new Uint8Array(await response.arrayBuffer());
    } finally {
      controllers.current.delete(controller);
    }
    if (!isCurrent()) return null;
    const keyWrap = await wrapVaultFileBytesForRecipient(sourceBytes, {
      mediaType: targetFile.mediaType,
      owner: pairedOwner,
      recipientBundle: verifiedBundle,
      // Version 2 only when they published a matching version 2 key; otherwise version 1.
      recipientBundleV2,
    });
    if (!isCurrent()) return null;
    let detailsKeyWrap: PrivateVaultRecipientKeyWrap | undefined;
    if (targetFile.lockedDetails) {
      // Share the locked name and folder to the same recipient key.
      detailsKeyWrap = await wrapVaultFileDetailsForRecipient(targetFile.lockedDetails, pairedOwner, verifiedBundle, recipientBundleV2);
      if (!isCurrent()) return null;
    }
    return { keyWrap, detailsKeyWrap };
  };
  const addGrant = async (event: FormEvent) => {
    event.preventDefault();
    if (!shareTarget || !grantAddress.trim()) return;
    // The inline hint already explains the mistake; never send a pasted key as an address.
    if (describeAddressInputProblem(grantAddress)) return;
    const ownerId = user?.id;
    const targetFile = shareTarget;
    const targetId = targetFile.id;
    const session = shareSession.current;
    const address = grantAddress;
    const trimmedAddress = address.trim();
    const bundleInput = grantBundleText.trim();
    const lookupSnapshot = recipientBundleLookup;
    const isCurrentShare = () => isCurrentOwner(ownerId) && shareSession.current === session && shareTargetRef.current?.id === targetId;
    setSaving(true); setActionError("");
    try {
      let keyWrap: PrivateVaultRecipientKeyWrap | undefined;
      let detailsKeyWrap: PrivateVaultRecipientKeyWrap | undefined;
      let waitForKey = false;
      if (isSealedVaultMediaType(targetFile.mediaType)) {
        let verifiedBundle: DevicePqPublicBundle | null = null;
        // A pasted key is version 1 only; a published key may also carry version 2.
        let verifiedBundleV2: unknown = null;
        if (bundleInput) {
          const bundleProblem = describeBundleInputProblem(bundleInput);
          if (bundleProblem) throw new Error(bundleProblem);
          verifiedBundle = await parseAndVerifyRecipientPqBundle(bundleInput);
        } else {
          const canLookup = typeof vault.lookupRecipientPqBundle === "function";
          let resolvedLookup = lookupSnapshot;
          if (
            canLookup &&
            (resolvedLookup.status === "idle" ||
              resolvedLookup.status === "loading" ||
              resolvedLookup.address !== trimmedAddress)
          ) {
            resolvedLookup = await lookupRecipientBundle(trimmedAddress);
            if (!isCurrentShare()) return;
          }
          if (resolvedLookup.status === "verified" && resolvedLookup.address === trimmedAddress) {
            const rechecked = await verifyDevicePqPublicBundle(resolvedLookup.bundle);
            verifiedBundle = rechecked.bundle;
            verifiedBundleV2 = resolvedLookup.bundleV2;
          } else if (resolvedLookup.status === "invalid" && resolvedLookup.address === trimmedAddress) {
            throw new Error("The recipient's published encryption key failed its safety check, so it wasn't used. Ask them to publish their key again from Wave Vault, or paste a key they send you in \"Their encryption key\" below. (Published PQ bundle failed client-side ML-DSA-65 verification.)");
          } else if (resolvedLookup.status === "error" && resolvedLookup.address === trimmedAddress) {
            throw new Error(`Couldn't check whether the recipient has published an encryption key (${resolvedLookup.reason}). Try again, or paste a key they send you in "Their encryption key" below.`);
          } else if (canLookup && resolvedLookup.status !== "none") {
            return;
          }
        }
        if (verifiedBundle) {
          const wraps = await wrapFileForRecipient(targetFile, verifiedBundle, isCurrentShare, verifiedBundleV2);
          if (!wraps) return;
          keyWrap = wraps.keyWrap;
          detailsKeyWrap = wraps.detailsKeyWrap;
        } else {
          // No published key yet: share now and let this owner's device finish it later.
          waitForKey = true;
        }
      }
      await (keyWrap
        ? (detailsKeyWrap ? vault.createGrant(targetId, address, keyWrap, detailsKeyWrap) : vault.createGrant(targetId, address, keyWrap))
        : waitForKey ? vault.createWaitingGrant(targetId, address) : vault.createGrant(targetId, address));
      if (!isCurrentShare()) return;
      bundleLookupController.current?.abort();
      bundleLookupController.current = null;
      bundleLookupSession.current++;
      setGrantAddress("");
      setGrantBundleText("");
      setRecipientBundleLookup({ status: "idle" });
      const response = await vault.getGrants(targetId);
      if (isCurrentShare()) setGrants(response.grants);
    } catch (error) {
      if (isCurrentShare()) {
        if (error instanceof DeviceIdentityStorageError) {
          setDeviceIdentity(loadStoredDeviceIdentity());
          setActionError(formatLegacyKeyUpgradeStorageError(error, "wrapping a file key for a recipient"), { showDeviceSignerLink: true });
        } else {
          setActionError(error instanceof Error ? error.message : "Could not grant access.");
        }
      }
    }
    finally { if (isCurrentShare()) setSaving(false); }
  };
  const removeGrant = async (grant: VaultGrant) => {
    if (!shareTarget || !window.confirm(`Revoke access for ${grant.waveAddress}?`)) return;
    const ownerId = user?.id;
    const targetId = shareTarget.id;
    const session = shareSession.current;
    const isCurrentShare = () => isCurrentOwner(ownerId) && shareSession.current === session && shareTargetRef.current?.id === targetId;
    setSaving(true); setActionError("");
    try {
      await vault.revokeGrant(targetId, grant.userId);
      if (isCurrentShare()) setGrants(current => current.filter(item => item.userId !== grant.userId));
    } catch (error) { if (isCurrentShare()) setActionError(error instanceof Error ? error.message : "Could not revoke access."); }
    finally { if (isCurrentShare()) setSaving(false); }
  };
  const closeShare = () => {
    shareSession.current++;
    bundleLookupController.current?.abort();
    bundleLookupController.current = null;
    bundleLookupSession.current++;
    shareTargetRef.current = null;
    setShareTarget(null); setGrants([]); setGrantAddress(""); setGrantBundleText(""); setRecipientBundleLookup({ status: "idle" }); setGrantLoading(false); setSaving(false);
  };
  const showVisibilityTable = (event: MouseEvent<HTMLAnchorElement>) => {
    const section = document.getElementById(VAULT_VISIBILITY_SECTION_ID);
    if (!section) return;
    event.preventDefault();
    section.scrollIntoView?.({ behavior: "smooth", block: "start" });
    section.focus({ preventScroll: true });
  };
  const pickFiles = (event: ChangeEvent<HTMLInputElement>) => setSelectedFiles(Array.from(event.target.files ?? []));

  return <main data-activity-surface className="min-h-[100dvh] bg-[#eeede5] text-[#25332f]" data-testid="wave-vault">
    <div className="mx-auto max-w-[1180px] px-4 pb-16 pt-5 sm:px-7 lg:px-10">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#d7d5ca] pb-4">
        <div className="flex items-center gap-3">
          <Link href="/hub" title="Back to hub" className="grid h-9 w-9 place-items-center rounded-xl border border-[#d6d4c9] bg-[#f7f6ef] text-[#68776f] transition hover:text-[#155b50] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#287c70] focus-visible:ring-offset-2" aria-label="Back to hub" data-testid="vault-back-to-hub"><ArrowLeft className="h-4 w-4" /></Link>
          <div><div className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-[#4f8e72]" /><span className="text-[10px] font-bold uppercase tracking-[.22em] text-[#587469]">NexusOS · Private storage</span></div><h1 className="mt-0.5 font-[var(--font-display)] text-xl font-semibold tracking-tight text-[#273a34] sm:text-2xl">Wave Vault</h1></div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {deviceIdentity && <button type="button" onClick={() => void handleCopyMyPqBundle()} className={quiet} title="Copy your encryption key (public parts only, WLS_PQ_DEVICE_BUNDLE/1) to send to someone who wants to share locked files with you" data-testid="vault-copy-pq-bundle">{copiedBundle ? <Check className="h-3.5 w-3.5 text-[#1e5c4c]" /> : <Copy className="h-3.5 w-3.5" />}{copiedBundle ? "Encryption key copied" : "Copy my encryption key"}</button>}
          {deviceIdentity && !publishedPqBundle && <button type="button" disabled={bundlePublishing} onClick={() => void handlePublishMyPqBundle()} className={quiet} data-testid="vault-publish-pq-bundle">{bundlePublishing ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5 text-[#1e5c4c]" />}{bundlePublishing ? "Publishing…" : "Publish my key"}</button>}
          {deviceIdentity && publishedPqBundle && !publishedMatchesLocal && <button type="button" disabled={bundlePublishing} onClick={() => void handlePublishMyPqBundle()} className={quiet} data-testid="vault-rotate-pq-bundle">{bundlePublishing ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5 text-[#1e5c4c]" />}{bundlePublishing ? "Updating…" : "Update my published key"}</button>}
          {publishedPqBundle && <span className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#bfd5ca] bg-[#e6f0ea] px-3 text-xs font-semibold text-[#1e5c4c]" data-testid="vault-pq-bundle-published"><ShieldCheck className="h-3.5 w-3.5" />{publishedMatchesLocal ? "Key published" : `Key published from another device (${shortAddress(publishedPqBundle.deviceAddress)})`}</span>}
          {publishedPqBundle && <button type="button" disabled={bundlePublishing} onClick={() => void handleUnpublishMyPqBundle()} className={quiet} data-testid="vault-unpublish-pq-bundle">{bundlePublishing ? "Updating…" : "Unpublish my key"}</button>}
          <Link href="/streaming" className={quiet} data-testid="vault-live-broadcasts"><Radio className="h-3.5 w-3.5" />Live broadcasts</Link>
          <Link href="/live-guide" className={quiet} aria-label="Read the Live streaming guide">Live streaming guide</Link>
          {user && <span className="rounded-full border border-[#d4d8cd] bg-[#f6f5ed] px-3 py-2 text-[10px] font-semibold text-[#586f63]">{user.username || "Signed in"}</span>}
        </div>
      </header>

      {isAuthenticated && <section className={`${shell} mt-4 p-4 sm:p-5`} aria-labelledby="vault-key-checklist-title" data-testid="vault-key-checklist">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 id="vault-key-checklist-title" className="flex items-center gap-2 text-sm font-semibold text-[#2b3934]"><KeyRound className="h-4 w-4 text-[#1e5c4c]" />Your encryption key</h2>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[#6f7a70]">Locked files open only with your encryption key. Wave Vault sets it up and publishes the public part for you; you only need to save your recovery file once.</p>
          </div>
          <span className="rounded-full bg-[#eeeee6] px-2.5 py-1 text-[10px] font-semibold text-[#52675c]" data-testid="vault-key-checklist-progress">{keySteps.filter(step => step.done).length} of 3 done</span>
        </div>
        <ol className="mt-3 grid gap-2 sm:grid-cols-3">
          {keySteps.map((step, index) => <li key={step.id} className={`flex min-w-0 flex-col gap-2 rounded-xl border px-3 py-2.5 ${step.done ? "border-[#bfd5ca] bg-[#e6f0ea]" : "border-[#d6d3c8] bg-[#fdfcf8]"}`} data-testid={`vault-key-step-${step.id}`} data-done={step.done ? "true" : "false"}>
            <div className="flex items-start gap-2">
              <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-bold ${step.done ? "bg-[#1e5c4c] text-[#f4f3e8]" : "border border-[#a9b3a8] text-[#52675c]"}`} aria-hidden="true">{step.done ? <Check className="h-3 w-3" /> : index + 1}</span>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#2b3934]">{step.title}<span className="sr-only">{step.done ? " (done)" : " (not done)"}</span></div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[#5f6d64]">{step.detail}</p>
              </div>
            </div>
            {step.action}
          </li>)}
        </ol>
        {autoPublishedNotice && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#bfd5ca] bg-[#e6f0ea] px-3 py-2 text-[11px] leading-relaxed text-[#1e5c4c]" role="status" data-testid="vault-auto-publish-notice">
          <span className="min-w-0 flex-1">We published the <strong>public</strong> part of your encryption key so people can share locked files with you. Your private key stays on this device. You can unpublish it any time, and we won&apos;t publish it again unless you ask.</span>
          <span className="flex flex-wrap gap-2">
            <button type="button" disabled={bundlePublishing} onClick={() => void handleUnpublishMyPqBundle()} className={quiet} data-testid="vault-auto-publish-unpublish">Unpublish my key</button>
            <button type="button" onClick={dismissAutoPublishNotice} className={quiet} data-testid="vault-auto-publish-dismiss">OK</button>
          </span>
        </div>}
        {autoSetupProblem && <div className="mt-3" data-testid={autoSetupProblem.storage ? "vault-auto-setup-storage-error" : "vault-auto-setup-error"}><Notice tone={autoSetupProblem.storage ? "error" : "warning"}>{autoSetupProblem.message}</Notice></div>}
        {deviceIdentity && !backupDone && !recoveryOpen && <p className="mt-3 rounded-xl border border-[#e2c89d] bg-[#f7eedc] px-3 py-2 text-[11px] leading-relaxed text-[#6d5328]" data-testid="vault-recovery-reminder">Reminder: save your recovery file. If this browser is cleared or your phone is lost, it&apos;s the only way to open your locked files again.</p>}
        <SpectralGapKeyCheck hexDigest={localKemKeyId} label="Your spectral key check" testId="vault-own-spectral-key-check" />
        {deviceIdentity && recoveryOpen && <div id="vault-recovery-panel" className="mt-3 max-w-md rounded-xl border border-[#d6d3c8] bg-[#fdfcf8] p-3" data-testid="vault-recovery-panel">
          <VaultRecoveryFileForm identity={deviceIdentity} coordinate={activePsiCoord} onSaved={() => setBackupMarker(loadDeviceKeyBackupMarker())} />
          <p className="mt-2 text-[10px] text-[#7b8178]">Restoring a recovery file, or advanced key options, are in <Link href={DEVICE_SIGNER_PATH} className="font-semibold underline underline-offset-2" data-testid="vault-recovery-device-signer">Device Signer</Link>.</p>
        </div>}
        <div id="vault-device-link-panel">
          <VaultDeviceLinkPanel
            identity={deviceIdentity}
            publishedKemKeyId={publishedPqBundle?.kemKeyId ?? null}
            initialCode={deviceLinkCode}
            receiveRequest={deviceLinkRequest}
            onKeyAdded={added => { setDeviceIdentity(added); setEncryptOnDevice(true); setAutoSetupProblem(null); }}
            onKeyRemoved={() => { setDeviceIdentity(loadStoredDeviceIdentity()); setRecoveryOpen(false); }}
          />
        </div>
      </section>}

      <section className="relative mt-6 overflow-hidden rounded-[26px] border border-[#ced6c8] bg-[#dae3d4] p-5 sm:p-8">
        <div className="pointer-events-none absolute -right-8 -top-24 h-72 w-72 rounded-full border border-[#92aa98]/40" />
        <div className="relative flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#8fad9a]/50 bg-[#edf1e7]/70 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[.15em] text-[#4e7464]"><LockKeyhole className="h-3 w-3" /> Coordinates are catalogue namespaces</div>
            <h2 className="mt-4 font-[var(--font-display)] text-3xl font-semibold leading-tight tracking-[-.04em] text-[#244038] sm:text-5xl">Your files, filed<br className="hidden sm:block" /> by wave address.</h2>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#566b5d]">Keep original bytes organized in private folders. Grant access only to an exact registered wave address.</p>
          </div>
          <div className="flex shrink-0 items-center gap-3 rounded-2xl border border-[#b9cbbb]/70 bg-[#f4f4ea]/65 px-4 py-3">
            <FolderOpen className="h-5 w-5 text-[#54786a]" /><div><div className="text-[9px] font-semibold uppercase tracking-[.14em] text-[#698074]">Account storage</div><div className="mt-1 font-mono text-sm font-semibold text-[#314a3e]">{usedLabel}{limits ? ` / ${sizeLabel(limits.maxAccountBytes)}` : ""}</div></div>
          </div>
        </div>
      </section>

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <Notice tone="warning"><strong>Locked files are locked on your device.</strong> When you upload with &ldquo;Lock on this device&rdquo; (up to {sizeLabel(maxSealableBytes)} per file), the file is encrypted before it leaves your browser. Files uploaded without it, and older files, are stored as they are and protected only by account access. <span className="text-[10px] opacity-80">(New files use WLS_PQ_ENVELOPE/2 — X-Wing: ML-KEM-768 + X25519 — bound to your Ψ coordinates, chunked above 256 KiB. Older version 1 files keep opening unchanged.)</span> <a href={`#${VAULT_VISIBILITY_SECTION_ID}`} onClick={showVisibilityTable} className="mt-1 inline-flex min-h-9 items-center gap-1.5 font-semibold text-[#155b50] underline underline-offset-2 hover:text-[#0e493f]" data-testid="vault-visibility-link"><ShieldCheck className="h-3.5 w-3.5" />What each party can see</a></Notice>
        <Notice>
          <div className="space-y-2">
            <div><strong>Keep a recovery file of your encryption key.</strong> Locked files open only with your encryption key. If you clear this browser without a recovery file, those files stay locked forever. There is no server copy, and nobody can recover it for you. Removing someone&apos;s access cannot erase copies they already downloaded. <span className="text-[10px] opacity-80">(ML-KEM-768 + ML-DSA-65 device key.)</span></div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">{deviceIdentity && <button type="button" onClick={() => setRecoveryOpen(true)} className="inline-flex min-h-9 items-center gap-1.5 font-semibold text-[#155b50] underline underline-offset-2 hover:text-[#0e493f]" data-testid="vault-backup-inline"><ArrowDownToLine className="h-3.5 w-3.5" />Save my recovery file</button>}<Link href={DEVICE_SIGNER_PATH} className="inline-flex min-h-9 items-center gap-1.5 font-semibold text-[#155b50] underline underline-offset-2 hover:text-[#0e493f]" data-testid="vault-backup-device-key"><KeyRound className="h-3.5 w-3.5" />Restore or advanced options in Device Signer</Link></div>
          </div>
        </Notice>
      </div>
      <p className="mt-2 text-[10px] leading-relaxed text-[#7b8178]">Vault file grants and live broadcast invitations are separate permissions. Sharing a file never grants access to a live room.</p>

      {showKeyRefreshPrompt && <div className="mt-4" data-testid="vault-key-refresh-prompt"><Notice>
        <div className="space-y-2">
          <div><strong>Refresh your published encryption key.</strong> A stronger lock is available: new files shared with you will use two locks at once (a post-quantum one and a classic one), so they stay safe even if one is ever broken. Your key stays the same and every file you can open now keeps opening.</div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={bundlePublishing} onClick={() => void handlePublishMyPqBundle()} className={quiet} data-testid="vault-key-refresh-confirm">{bundlePublishing ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5 text-[#1e5c4c]" />}{bundlePublishing ? "Refreshing…" : "Refresh my published key"}</button>
            <button type="button" onClick={dismissKeyRefreshPrompt} className={quiet} data-testid="vault-key-refresh-dismiss">Not now</button>
          </div>
          <p className="text-[9px] text-[#6f8077]">Technical: adds a WLS_PQ_DEVICE_BUNDLE/2 (X-Wing: ML-KEM-768 + X25519, derived from your existing device key) next to your WLS_PQ_DEVICE_BUNDLE/1.</p>
        </div>
      </Notice></div>}
      {bundleStatusMessage && <div className="mt-4" data-testid="vault-pq-bundle-status"><Notice>{bundleStatusMessage}</Notice></div>}
      {(waitingResults.done.length > 0 || waitingResults.failed.length > 0) && <div className="mt-4 space-y-2" data-testid="vault-waiting-results">
        {waitingResults.done.length > 0 && <div data-testid="vault-waiting-completed"><Notice><strong>Finished sharing.</strong> They can open it now: <ul className="mt-1 list-disc pl-4">{waitingResults.done.map(item => <li key={item} className="break-words">{item}</li>)}</ul></Notice></div>}
        {waitingResults.failed.length > 0 && <div data-testid="vault-waiting-failed"><Notice tone="warning"><strong>Some waiting shares couldn&apos;t be finished.</strong> They stay waiting; you can also share again from the file&apos;s Access. <ul className="mt-1 list-disc pl-4">{waitingResults.failed.map(item => <li key={item} className="break-words">{item}</li>)}</ul></Notice></div>}
        <button type="button" onClick={() => setWaitingResults({ done: [], failed: [] })} className={quiet} data-testid="vault-waiting-results-dismiss">Dismiss</button>
      </div>}
       {vault.files.data && !vault.files.data.storageReady && <div className="mt-4" data-testid="vault-storage-not-ready"><Notice tone="warning"><strong>Storage setup or verification is incomplete.</strong> Uploads are disabled until private storage is verified. You can browse stored filenames, but downloads may also be unavailable.</Notice></div>}
      {upgradeResult && <div className="mt-4" data-testid="vault-upgrade-result"><Notice><div className="space-y-1.5"><div><strong>&ldquo;{upgradeResult.name}&rdquo; now uses encryption version 2.</strong> The old version 1 copy was replaced after the new one was confirmed; its locked name was kept.{upgradeResult.reshared > 0 ? ` ${upgradeResult.reshared} ${upgradeResult.reshared === 1 ? "share was" : "shares were"} moved to the person's published key.` : ""}</div>{upgradeResult.needsReshare.length > 0 && <div data-testid="vault-upgrade-needs-reshare"><span>These people can&apos;t open the new copy until you share it again. Their shares now wait for their key, and your Wave Vault finishes them when they publish one:</span><ul className="mt-1 list-disc pl-4 font-mono text-[10px]">{upgradeResult.needsReshare.map(address => <li key={address} className="break-all">{address}</li>)}</ul></div>}<button type="button" onClick={() => setUpgradeResult(null)} className={quiet} data-testid="vault-upgrade-result-dismiss">Dismiss</button></div></Notice></div>}
      {actionError && <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><Notice tone="error">{actionError.showDeviceSignerLink ? <div className="space-y-2"><div>{actionError.message}</div><div><Link href={DEVICE_SIGNER_PATH} className="inline-flex items-center gap-1.5 font-semibold text-[#6e3829] underline underline-offset-2 hover:text-[#4e261b]" data-testid="vault-storage-warning-device-signer"><KeyRound className="h-3.5 w-3.5" />Back up my encryption key in Device Signer</Link></div></div> : actionError.message}</Notice><div className="flex gap-2">{deleteRetry && <button type="button" disabled={saving} onClick={() => void retryDelete()} className={quiet} data-testid="vault-delete-retry"><RefreshCw className="h-3.5 w-3.5" />{saving ? "Retrying…" : "Retry cleanup"}</button>}<button type="button" onClick={() => { setActionError(""); void vault.refresh(); }} className={quiet}>Dismiss & refresh</button></div></div>}

      <section className={`${shell} mt-5 p-4 sm:p-5`} aria-label="Vault limits">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-xs font-bold uppercase tracking-[.14em] text-[#52675c]">Storage rules</h2><p className="mt-1 text-[11px] text-[#82877c]">Any file type · original bytes · no wallet charge or NXT</p></div>
          <div className="flex flex-wrap gap-2 text-[10px] font-medium text-[#62736a]">
            <span className="rounded-lg bg-[#eeeee6] px-2.5 py-2">Up to {limits ? sizeLabel(limits.maxFileBytes) : "256 MiB"} / file</span>
            <span className="rounded-lg bg-[#eeeee6] px-2.5 py-2">Up to {limits ? sizeLabel(limits.maxAccountBytes) : "1 GiB"} / account</span>
            <span className="rounded-lg bg-[#eeeee6] px-2.5 py-2">Up to {limits?.maxFiles ?? 200} live files</span>
          </div>
        </div>
      </section>

      <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
        <nav className="flex w-full flex-wrap border-b border-[#d6d4c9]" aria-label="Vault files">
          {(["owned", "shared"] as const).map((id, index) => {
            const activity = tabActivity(id);
            return <button type="button" key={id} onClick={() => { setTab(id); if (id === "shared") void vault.refresh().catch(error => setActionError(error instanceof Error ? error.message : "Could not refresh shared files.")); }} {...activityAttributes(activity.state)} className={`${activityClassName} inline-flex min-h-11 min-w-0 flex-1 flex-wrap items-center justify-center gap-2 border-b-2 px-3 py-1 text-xs font-semibold transition ${tab === id ? "border-[#287b6a] text-[#21594e]" : "border-transparent text-[#899087] hover:text-[#52675c]"}`} aria-current={tab === id ? "page" : undefined} aria-pressed={tab === id} data-testid={`vault-tab-${id}`}><span className="inline-flex min-w-0 items-center gap-1.5">{index === 0 ? <Folder className="h-3.5 w-3.5 shrink-0" /> : <Share2 className="h-3.5 w-3.5 shrink-0" />}<span>{index === 0 ? "My files" : "Shared with me"}</span></span><span className="rounded-full bg-[#eeeee6] px-1.5 py-0.5 text-[9px] font-mono text-[#68776f]" aria-label={`${id === "owned" ? ownedCount : sharedCount} files`}>{id === "owned" ? ownedCount : sharedCount}</span><ActivityIndicator compact state={activity.state} label={activity.label} /></button>;
          })}
        </nav>
        <div className="flex flex-1 flex-col gap-2 sm:flex-row">
          <label className="relative flex-1"><span className="sr-only">Search by filename, folder, or wave file URI</span><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#899087]" /><input className={`${field} pl-9`} value={search} onChange={event => setSearch(event.target.value)} placeholder="Search name, folder, or URI" data-testid="vault-search" /></label>
          <button type="button" className={`${activityClassName} ${primary} min-h-11`} onClick={() => { setUploadOpen(true); setActionError(""); }} disabled={!isAuthenticated || !vault.files.data?.storageReady || vault.files.isLoading} {...activityAttributes(vault.files.isLoading ? "waiting" : "idle")} title={!vault.files.data?.storageReady ? "Storage setup or verification must complete before upload." : undefined} data-testid="vault-upload-open"><FilePlus2 className="h-4 w-4" />Add files{vault.files.isLoading && <ActivityIndicator compact state="waiting" label="Checking storage" />}</button>
        </div>
      </div>

      {tab === "owned" && sharedCount > 0 && <div className="mt-3" data-testid="vault-shared-discoverability">
        <Notice><div className="flex flex-wrap items-center justify-between gap-3"><span>You have {sharedCount} {sharedCount === 1 ? "file" : "files"} shared with you. They’re in Shared with me.</span><button type="button" onClick={openSharedFiles} className={`${quiet} shrink-0`} data-testid="vault-open-shared">Open Shared with me<ArrowLeft className="h-3.5 w-3.5 rotate-180" /></button></div></Notice>
      </div>}

      <section className={`${shell} mt-4 overflow-hidden`} aria-label={tab === "owned" ? "Your files" : "Files shared with you"}>
        <div className="flex items-center justify-between border-b border-[#e4e2d8] px-4 py-3">
          <div><h2 className="text-sm font-semibold text-[#344540]">{tab === "owned" ? "My files" : "Shared with me"}</h2><p className="mt-0.5 text-[10px] text-[#878b80]">{shownFiles.length} listed · folders are virtual paths</p></div>
          <button type="button" onClick={refreshFiles} className={`${activityClassName} ${quiet}`} disabled={vault.files.isFetching} {...activityAttributes(vault.files.isFetching ? "working" : "idle")} aria-label="Refresh files" data-testid="vault-refresh"><RefreshCw className={`h-3.5 w-3.5 ${vault.files.isFetching ? "animate-spin" : ""}`} />{vault.files.isFetching ? "Refreshing" : "Refresh"}{vault.files.isFetching && <ActivityIndicator compact state="working" label="Working" />}</button>
        </div>
        {vault.files.isLoading || authLoading ? <div className="space-y-3 p-5" aria-label="Loading files" data-testid="vault-loading"><div className="h-5 w-40 animate-pulse rounded bg-[#e9e8de]" /><div className="h-16 animate-pulse rounded-xl bg-[#eeede5]" /><div className="h-16 animate-pulse rounded-xl bg-[#eeede5]" /></div>
          : vault.files.isError ? <div className="p-5"><Notice tone="error">{vault.files.error instanceof Error ? vault.files.error.message : "Could not load vault files."}</Notice><button type="button" onClick={() => void vault.files.refetch()} className={`${quiet} mt-3`}><RefreshCw className="h-3.5 w-3.5" />Retry</button></div>
          : shownFiles.length === 0 ? <div className="px-6 py-12 text-center" data-testid="vault-empty"><div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-[#d9ded1] bg-[#edf1e8] text-[#477363]"><FolderOpen className="h-5 w-5" /></div><h3 className="mt-3 text-sm font-semibold text-[#344540]">{search ? "No matching files" : tab === "owned" ? "Nothing filed here yet" : "No files shared with you"}</h3><p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-[#7b8178]">{search ? "Try a different filename, folder path, or wave file URI." : tab === "owned" ? "Add original files and organize them in virtual nested folders." : "When an owner grants your registered wave address access, files will appear here."}</p></div>
          : shownFiles.map(file => <FileRow key={file.id} file={file} downloading={downloadId === file.id} downloadState={downloadFeedback?.fileId === file.id ? downloadFeedback.state : "idle"} downloadProgress={downloadId === file.id ? downloadProgress : null} onDownload={download} onCancelDownload={downloadId === file.id ? cancelDownload : undefined} onEdit={openEdit} onDelete={deleteFile} onShare={openShare} onUpgrade={file => void upgradeFile(file)} upgrading={upgrade?.fileId === file.id ? `${upgrade.stage}…` : null} upgradeBusy={Boolean(upgrade)} keyHelp={{ recipientKeyState, localKemKeyId, localAddress: deviceIdentity?.address ?? null, hasLocalKey: Boolean(deviceIdentity), publishing: bundlePublishing, onPublishKey: () => void handlePublishMyPqBundle() }} />)}
      </section>
      {uploadingNames.length > 0 && <section className="mt-4 rounded-2xl border border-[#bfd0cf] bg-[#e9f0ec] p-4" role="status" aria-live="polite" data-testid="vault-upload-progress">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#3d6867]">
          <LoaderCircle className="h-4 w-4 animate-spin" />
          {sealingProgress && sealingPercent !== null ? `Sealing on-device (${sealingPercent}%)` : transferProgress && transferPercent !== null ? `Uploading (${transferPercent}%)` : encryptOnDevice ? "Preparing locked upload" : "Uploading original file bytes"}
          <ActivityIndicator compact state="working" label={sealingProgress && sealingPercent !== null ? `Chunk ${sealingProgress.progress.chunksEncrypted}/${sealingProgress.progress.totalChunks}` : transferProgress && transferPercent !== null ? `${transferPercent}% sent` : "In progress"} />
          {batchPositionLabel && <span className="rounded-full border border-[#bfd0cf] bg-[#f4f8f5] px-2 py-0.5 text-[10px] font-semibold text-[#1e5c4c]" data-testid="vault-upload-batch-position-banner">{batchPositionLabel}</span>}
        </div>
        <ul className="mt-2 space-y-1 text-xs text-[#58746d]">
          {uploadingNames.map((name, index) => <li key={`${name}-${index}`} className="flex items-center justify-between gap-3"><span className="min-w-0 truncate">{name}</span><button type="button" className="underline underline-offset-2" onClick={() => { uploadBatch.current++; uploadControllers.current.forEach(controller => controller.abort()); setUploadStarting(false); setSealingProgress(null); setTransferProgress(null); setBatchPosition(null); }}>Cancel upload</button></li>)}
        </ul>
        {sealingProgress && sealingPercent !== null ? (
          <div className="mt-2.5 max-w-md" data-testid="vault-seal-progress-banner">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-medium text-[#1e5c4c]">
              <span>Encrypting {sealingPercent}% · Chunk {sealingProgress.progress.chunksEncrypted}/{sealingProgress.progress.totalChunks}</span>
              <span className="font-mono">{sizeLabel(sealingProgress.progress.bytesEncrypted)} / {sizeLabel(sealingProgress.progress.totalBytes)}</span>
            </div>
            <div
              role="progressbar"
              aria-label={`Encrypting ${sealingProgress.fileName}`}
              aria-valuenow={sealingPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#d3dfd6]"
            >
              <div className="h-full rounded-full bg-[#155b50] transition-[width] duration-150" style={{ width: `${sealingPercent}%` }} />
            </div>
          </div>
        ) : transferProgress && transferPercent !== null ? (
          <div className="mt-2.5 max-w-md" data-testid="vault-transfer-progress-banner">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-medium text-[#1e5c4c]">
              <span>Uploading {transferPercent}%</span>
              <span className="font-mono">{sizeLabel(transferProgress.progress.bytesSent)} / {sizeLabel(transferProgress.progress.totalBytes)}</span>
            </div>
            <div
              role="progressbar"
              aria-label={`Uploading ${transferProgress.fileName}`}
              aria-valuenow={transferPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#d3dfd6]"
            >
              <div className="h-full rounded-full bg-[#155b50] transition-[width] duration-150" style={{ width: `${transferPercent}%` }} />
            </div>
          </div>
        ) : (
          <p className="mt-2 text-[10px]">Preparing the transfer.</p>
        )}
      </section>}

      <VaultVisibilityTable className="mt-4" />
    </div>

    {uploadOpen && <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#24342f]/35 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setUploadOpen(false); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="upload-title" className="w-full max-w-lg rounded-t-[24px] border border-[#d6d3c8] bg-[#f8f7f1] p-5 shadow-2xl sm:rounded-[24px] sm:p-6" data-testid="vault-upload-dialog">
        <div className="flex items-start justify-between"><div><h2 id="upload-title" className="font-[var(--font-display)] text-xl font-semibold text-[#293a34]">Add private files</h2><p className="mt-1 text-xs text-[#7b8178]">{encryptOnDevice ? "Files are encrypted on this device before upload." : "Files are uploaded unchanged; a folder is just a catalogue path."}</p></div><button type="button" className={quiet} onClick={() => setUploadOpen(false)} aria-label="Close upload dialog"><X className="h-4 w-4" /></button></div>
        {!vault.files.data?.storageReady && <div className="mt-4"><Notice tone="warning">Private storage setup or verification is incomplete. Upload cannot start.</Notice></div>}
        {uploadStarting && <div className="mt-4 rounded-xl border border-[#bfd0cf] bg-[#e9f0ec] p-3 text-xs text-[#3d6867]">
          <div className="flex flex-wrap items-center gap-2">
            {batchPositionLabel && <span className="rounded-full border border-[#bfd0cf] bg-[#f4f8f5] px-2 py-0.5 text-[10px] font-semibold text-[#1e5c4c]" data-testid="vault-upload-batch-position-dialog">{batchPositionLabel}</span>}
            <ActivityIndicator compact state="working" label={sealingProgress && sealingPercent !== null ? `Sealing ${sealingPercent}%` : transferProgress && transferPercent !== null ? `Uploading ${transferPercent}%` : "Uploading"} />
            <span>{sealingProgress && sealingPercent !== null ? `Encrypting ${sealingProgress.fileName} on this device before upload.` : transferProgress && transferPercent !== null ? `Sending ${encryptOnDevice ? "the locked copy of " : ""}${transferProgress.fileName} to private storage.` : encryptOnDevice ? "Encrypting on this device and uploading." : "Original bytes are still being transferred."}</span>
          </div>
          {sealingProgress && sealingPercent !== null && (
            <div className="mt-2" data-testid="vault-seal-progress-dialog">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-medium text-[#1e5c4c]">
                <span>Encrypting {sealingPercent}% · Chunk {sealingProgress.progress.chunksEncrypted}/{sealingProgress.progress.totalChunks}</span>
                <span className="font-mono">{sizeLabel(sealingProgress.progress.bytesEncrypted)} / {sizeLabel(sealingProgress.progress.totalBytes)}</span>
              </div>
              <div
                role="progressbar"
                aria-label={`Encrypting ${sealingProgress.fileName}`}
                aria-valuenow={sealingPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#d3dfd6]"
              >
                <div className="h-full rounded-full bg-[#155b50] transition-[width] duration-150" style={{ width: `${sealingPercent}%` }} />
              </div>
            </div>
          )}
          {!(sealingProgress && sealingPercent !== null) && transferProgress && transferPercent !== null && (
            <div className="mt-2" data-testid="vault-transfer-progress-dialog">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-medium text-[#1e5c4c]">
                <span>Uploading {transferPercent}%</span>
                <span className="font-mono">{sizeLabel(transferProgress.progress.bytesSent)} / {sizeLabel(transferProgress.progress.totalBytes)}</span>
              </div>
              <div
                role="progressbar"
                aria-label={`Uploading ${transferProgress.fileName}`}
                aria-valuenow={transferPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#d3dfd6]"
              >
                <div className="h-full rounded-full bg-[#155b50] transition-[width] duration-150" style={{ width: `${transferPercent}%` }} />
              </div>
            </div>
          )}
          {uploadingNames.length > 0 && <ul className="mt-2 space-y-1 text-[#58746d]">{uploadingNames.map((name, index) => <li key={`${name}-${index}`} className="truncate">{name}</li>)}</ul>}
        </div>}
        <div className="mt-4 rounded-xl border border-[#cfd8cf] bg-[#edf2ea] p-3.5 text-xs text-[#2b4239]" data-testid="vault-encryption-panel">
          <div className="flex items-start justify-between gap-3">
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 rounded border-[#8fad9a] text-[#155b50] focus:ring-[#287c70]"
                checked={encryptOnDevice}
                disabled={uploadStarting || (!deviceIdentity && !encryptOnDevice)}
                onChange={event => setEncryptOnDevice(event.target.checked)}
                data-testid="vault-encrypt-toggle"
              />
              <span>
                <span className="font-semibold text-[#1e4b3f]">Lock on this device before upload (encrypt)</span>
                <span className="mt-0.5 block text-[11px] text-[#566b5d]">
                  {deviceIdentity && activePsiCoord
                    ? `Only your encryption key can open it · up to ${sizeLabel(maxSealableBytes)}/file · key ${shortAddress(deviceIdentity.address)} (WLS_PQ_ENVELOPE/2, ${formatPsiCoordinate(activePsiCoord)})`
                    : "Needs your encryption key on this device, so only you can open the file. (ML-DSA-65 + ML-KEM-768 device key.)"}
                </span>
              </span>
            </label>
          </div>
          {!deviceIdentity && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#d5dfd4] pt-2.5">
            <span className="text-[11px] text-[#587066]">There&apos;s no encryption key on this device yet.</span>
            <button type="button" disabled={creatingDeviceKey || uploadStarting} onClick={() => void handleCreateDeviceKey()} className={quiet} data-testid="vault-generate-device-key">
              <KeyRound className="h-3.5 w-3.5" />{creatingDeviceKey ? "Creating…" : "Create my encryption key"}
            </button>
          </div>}
        </div>
        {encryptOnDevice && !deviceIdentity && <div className="mt-3" data-testid="vault-missing-key-warning"><Notice tone="warning">&ldquo;Lock on this device&rdquo; is on, but there&apos;s no encryption key on this device. Create a key above, or restore yours from its backup file in <Link href={DEVICE_SIGNER_PATH} className="font-semibold underline underline-offset-2">Device Signer</Link>. Or turn locking off to upload the file as it is.</Notice></div>}
        {encryptOnDevice && oversizedForSealing.length > 0 && <div className="mt-3" data-testid="vault-seal-size-warning"><Notice tone="warning">Locked files can be up to {sizeLabel(maxSealableBytes)} each. Remove the larger files, or turn locking off to upload them as they are. <span className="text-[10px] opacity-80">(The encrypted envelope needs headroom.)</span></Notice></div>}
        <label className="mt-4 block text-xs font-semibold text-[#51665c]">Choose files<input type="file" multiple disabled={uploadStarting} onChange={pickFiles} className="mt-2 block w-full text-xs file:mr-3 file:min-h-10 file:rounded-xl file:border-0 file:bg-[#e8eee3] file:px-4 file:font-semibold file:text-[#31584d] hover:file:bg-[#dde8dc]" data-testid="vault-file-input" /></label>
        {selectedFiles.length > 0 && <div className="mt-3 max-h-32 overflow-y-auto rounded-xl bg-[#eeeee6] p-3 text-xs text-[#52675c]">{selectedFiles.map((file, index) => <div key={`${file.name}-${index}`} className="flex justify-between gap-3 py-1"><span className="truncate">{file.name}</span><span className="shrink-0">{sizeLabel(file.size)}</span></div>)}</div>}
        <label className="mt-4 block text-xs font-semibold text-[#51665c]">Folder path <span className="font-normal text-[#879087]">(optional; e.g. projects/field-notes)</span><input disabled={uploadStarting} className={`${field} mt-2`} value={folder} onChange={event => setFolder(event.target.value)} placeholder="projects/field-notes" data-testid="vault-upload-folder" /></label>
        <p className="mt-3 text-[10px] leading-relaxed text-[#82877c]">Maximum {limits ? sizeLabel(limits.maxFileBytes) : "256 MiB"} per file (up to {sizeLabel(maxSealableBytes)} when sealed on-device), {limits ? sizeLabel(limits.maxAccountBytes) : "1 GiB"} per account, {limits?.maxFiles ?? 200} live files. Empty files are allowed.</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" className={quiet} onClick={() => setUploadOpen(false)}>{uploadStarting ? "Close" : "Cancel"}</button>
          {uploadStarting && <button type="button" className={quiet} onClick={() => { uploadBatch.current++; uploadControllers.current.forEach(controller => controller.abort()); setUploadStarting(false); setSealingProgress(null); setTransferProgress(null); setBatchPosition(null); setUploadOpen(false); }}>Cancel uploads</button>}
          <button type="button" className={`${activityClassName} ${primary}`} disabled={uploadStarting || !selectedFiles.length || !vault.files.data?.storageReady || (encryptOnDevice && (!deviceIdentity || oversizedForSealing.length > 0))} {...activityAttributes(uploadStarting ? "working" : "idle")} onClick={() => void startUploads()} data-testid="vault-upload-submit">
            {uploadStarting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : encryptOnDevice ? <LockKeyhole className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {uploadStarting ? (sealingProgress && sealingPercent !== null ? `Sealing ${sealingPercent}%` : transferProgress && transferPercent !== null ? `Uploading ${transferPercent}%` : encryptOnDevice ? "Locking & uploading" : "Uploading files") : `${encryptOnDevice ? "Lock & upload" : "Upload"} ${selectedFiles.length || ""} file${selectedFiles.length === 1 ? "" : "s"}`}
            {uploadStarting && <ActivityIndicator compact state="working" label={sealingProgress && sealingPercent !== null ? `Chunk ${sealingProgress.progress.chunksEncrypted}/${sealingProgress.progress.totalChunks}` : "In progress"} />}
          </button>
        </div>
      </section>
    </div>}

    {editTarget && <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#24342f]/35 p-0 backdrop-blur-[2px] sm:items-center sm:p-4">
      <form onSubmit={saveEdit} role="dialog" aria-modal="true" aria-labelledby="edit-title" className="w-full max-w-md rounded-t-[24px] border border-[#d6d3c8] bg-[#f8f7f1] p-5 sm:rounded-[24px] sm:p-6" data-testid="vault-edit-dialog">
        <h2 id="edit-title" className="font-[var(--font-display)] text-xl font-semibold text-[#293a34]">Organize file</h2>
        <label className="mt-4 block text-xs font-semibold text-[#51665c]">Filename<input required className={`${field} mt-2`} value={editTarget.name} onChange={event => setEditTarget({ ...editTarget, name: event.target.value })} data-testid="vault-edit-name" /></label>
        <label className="mt-4 block text-xs font-semibold text-[#51665c]">Folder path<input className={`${field} mt-2`} value={editTarget.folder} onChange={event => setEditTarget({ ...editTarget, folder: event.target.value })} placeholder="Root or nested/path" data-testid="vault-edit-folder" /></label>
        <div className="mt-5 flex justify-end gap-2"><button type="button" className={quiet} onClick={closeEdit}>Cancel</button><button type="submit" className={`${activityClassName} ${primary}`} disabled={saving || !editTarget.name.trim()} {...activityAttributes(saving ? "working" : "idle")}>{saving ? "Saving…" : "Save changes"}{saving && <ActivityIndicator compact state="working" label="Saving" />}</button></div>
      </form>
    </div>}

    {shareTarget && <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#24342f]/35 p-0 backdrop-blur-[2px] sm:items-center sm:p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="access-title" className="w-full max-w-lg rounded-t-[24px] border border-[#d6d3c8] bg-[#f8f7f1] p-5 sm:rounded-[24px] sm:p-6" data-testid="vault-access-dialog">
        <div className="flex items-start justify-between gap-3"><div><h2 id="access-title" className="font-[var(--font-display)] text-xl font-semibold text-[#293a34]">Private access</h2><p className="mt-1 break-all text-xs text-[#7b8178]">{shareTarget.name}</p></div><button type="button" className={quiet} onClick={closeShare} aria-label="Close access dialog"><X className="h-4 w-4" /></button></div>
        {isSealedVaultMediaType(shareTarget.mediaType) && <div className="mt-3"><Notice tone="warning"><strong>This is a locked file.</strong> To let someone open it, it must be shared to their encryption key. When you pick a person, we look up their published key and check it on this device. If they have no published key yet, the share waits for it, and your Wave Vault finishes it automatically the next time you open it after they set up. <span className="mt-1 block text-[10px] opacity-80">Technical: sealed on-device to your {shareTarget.encryptionVersion === 2 ? "X-Wing (ML-KEM-768 + X25519) key derived from your device key" : "ML-KEM-768 device key"}; their published device bundle is verified client-side to wrap this file&apos;s key. Without a key wrap, grantees can download the sealed envelope, but only the holder&apos;s device key can decrypt it.</span></Notice></div>}
        <p className="mt-4 rounded-xl bg-[#eeeee6] px-3 py-2 text-[11px] leading-relaxed text-[#68766d]">Share with a person by their exact wave address. Removing access stops future downloads but cannot erase copies already downloaded.</p>
        <form className="mt-4 space-y-2.5" onSubmit={addGrant}>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="min-w-0 flex-1"><span className="sr-only">Exact registered wave address</span><input className={field} value={grantAddress} onChange={event => setGrantAddress(event.target.value)} placeholder="Their wave address, e.g. wnsp://Ψ(52,3,H)/name" required data-testid="vault-grant-address" aria-invalid={grantAddressProblem ? true : undefined} aria-describedby={grantAddressProblem ? "vault-grant-address-hint" : undefined} /></label>
            <button type="submit" className={`${activityClassName} ${primary}`} disabled={saving || !grantAddress.trim() || Boolean(grantAddressProblem) || (!grantBundleText.trim() && isSealedVaultMediaType(shareTarget.mediaType) && recipientBundleLookup.status === "loading")} {...activityAttributes(saving ? "working" : "idle")} data-testid="vault-grant-submit"><Share2 className="h-4 w-4" />{saving ? "Granting access" : isSealedVaultMediaType(shareTarget.mediaType) && (grantBundleText.trim() || (recipientBundleLookup.status === "verified" && recipientBundleLookup.address === grantAddress.trim())) ? "Share to their key" : isSealedVaultMediaType(shareTarget.mediaType) && recipientBundleLookup.status === "none" && recipientBundleLookup.address === grantAddress.trim() ? "Share when their key is ready" : "Grant access"}{saving && <ActivityIndicator compact state="working" label="Working" />}</button>
          </div>
          {grantAddressProblem && <p id="vault-grant-address-hint" role="alert" className="rounded-lg border border-[#e2c3a5] bg-[#fbefe2] px-2.5 py-2 text-[11px] leading-relaxed text-[#7a4a22]" data-testid="vault-grant-address-hint">{grantAddressProblem}</p>}
          {isSealedVaultMediaType(shareTarget.mediaType) && recipientBundleLookup.status !== "idle" && (
            <div data-testid="vault-recipient-bundle-status">
              {recipientBundleLookup.status === "loading" && (
                <div className="flex items-center gap-2 rounded-xl border border-[#cfd8cf] bg-[#edf2ea] px-3 py-2 text-xs text-[#3d6867]">
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin shrink-0" />
                  <span>Looking for this person&apos;s published encryption key and checking it…</span>
                </div>
              )}
              {recipientBundleLookup.status === "verified" && (
                <div className="flex items-start gap-2 rounded-xl border border-[#bfd5ca] bg-[#e6f0ea] px-3 py-2 text-xs text-[#1e5c4c]" data-testid="vault-recipient-bundle-verified">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <div className="font-semibold">Key found and checked. They will be able to open this file.</div>
                    <div className="mt-0.5">Next: press &ldquo;Share to their key&rdquo;.</div>
                    <div className="mt-0.5 font-mono text-[10px] text-[#3b6659]">
                      Device {shortAddress(recipientBundleLookup.bundle.address)} · KEM {recipientBundleLookup.bundle.kemKeyId.slice(0, 12)}…
                      {grantBundleText.trim() ? " · The key you pasted below will be used instead" : " · Verified published PQ bundle (ML-DSA-65 checked on-device)"}
                    </div>
                    <SpectralGapKeyCheck
                      hexDigest={recipientBundleLookup.bundle.kemKeyId}
                      label="Recipient spectral key check"
                      testId="vault-recipient-spectral-key-check"
                    />
                  </div>
                </div>
              )}
              {recipientBundleLookup.status === "none" && (
                <div className="rounded-xl border border-[#d6d3c8] bg-[#f1f0e8] px-3 py-2 text-xs text-[#647169]" data-testid="vault-recipient-bundle-none">
                  <div className="font-semibold text-[#4f5d55]">This person hasn&apos;t published an encryption key yet.</div>
                  <div className="mt-0.5">You can still share now: it will show as &ldquo;Waiting for their key&rdquo;. When they open Wave Vault, their key is set up for them, and your Wave Vault finishes the share the next time you open it. Or paste a key they send you below.</div>
                  <div className="mt-0.5 text-[10px] opacity-80">No published PQ bundle (<span className="font-mono">WLS_PQ_DEVICE_BUNDLE/1</span>) found for this address.</div>
                </div>
              )}
              {recipientBundleLookup.status === "invalid" && (
                <div data-testid="vault-recipient-bundle-invalid">
                  <Notice tone="error"><strong>Their published key failed our safety check, so it won&apos;t be used.</strong> Next: ask them to publish their key again from Wave Vault, or paste a key they send you below. <span className="mt-0.5 block text-[10px] opacity-80">Published PQ bundle failed client-side ML-DSA-65 verification: {recipientBundleLookup.reason}</span></Notice>
                </div>
              )}
              {recipientBundleLookup.status === "error" && (
                <div className="rounded-xl border border-[#e2c89d] bg-[#f7eedc] px-3 py-2 text-xs text-[#795d32]" data-testid="vault-recipient-bundle-error">
                  <div className="font-semibold">We couldn&apos;t check for their encryption key.</div>
                  <div className="mt-0.5">Next: pick the person again to retry, or paste a key they send you below. <span className="text-[10px] opacity-80">({recipientBundleLookup.reason})</span></div>
                </div>
              )}
            </div>
          )}
          {isSealedVaultMediaType(shareTarget.mediaType) && <label className="block text-xs font-semibold text-[#51665c]">
            Their encryption key <span className="font-normal text-[#879087]">(only if they sent you one — it starts with {"{"}; technical name WLS_PQ_DEVICE_BUNDLE/1)</span>
            <textarea
              rows={3}
              disabled={saving}
              className={`${field} mt-1.5 py-2 font-mono text-[11px]`}
              value={grantBundleText}
              onChange={event => setGrantBundleText(event.target.value)}
              placeholder='Paste the key they copied with "Copy my encryption key" — not their wave address'
              data-testid="vault-grant-pq-bundle"
              aria-invalid={grantBundleProblem ? true : undefined}
              aria-describedby={grantBundleProblem ? "vault-grant-pq-bundle-hint" : undefined}
            />
            {grantBundleProblem && <span id="vault-grant-pq-bundle-hint" role="alert" className="mt-1.5 block rounded-lg border border-[#e2c3a5] bg-[#fbefe2] px-2.5 py-2 text-[11px] font-normal leading-relaxed text-[#7a4a22]" data-testid="vault-grant-pq-bundle-hint">{grantBundleProblem}</span>}
          </label>}
        </form>
        <div className="mt-2"><WaveRecipientPicker isAuthenticated={isAuthenticated} accountKey={user?.id} variant="light" onSelect={selected => { setGrantAddress(selected); void lookupRecipientBundle(selected); }} /></div>
        <h3 className="mt-5 text-[10px] font-bold uppercase tracking-[.14em] text-[#728076]">Current grants</h3>
        {grantLoading ? <div className="mt-3 h-12 animate-pulse rounded-xl bg-[#eeede5]" aria-label="Loading grants" /> : grants.length ? <ul className="mt-2 divide-y divide-[#e5e3d9] rounded-xl border border-[#e5e3d9]">{grants.map(grant => <li key={grant.userId} className="flex items-center justify-between gap-3 px-3 py-3"><div className="min-w-0"><div className="break-all font-mono text-xs text-[#40574c]">{grant.waveAddress}</div><div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-[#878b80]"><span>Granted {dateLabel(grant.createdAt)}</span>{isSealedVaultMediaType(shareTarget.mediaType) && (grant.hasKeyWrap ? <><span className="inline-flex items-center gap-1 rounded-full bg-[#e3efe8] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#1e5c4c]" data-testid={`vault-grant-wrapped-${grant.userId}`}><KeyRound className="h-2.5 w-2.5" />Can open · shared to their key{grant.recipientDeviceAddress ? ` · ${shortAddress(grant.recipientDeviceAddress)}` : ""}</span><span className="rounded-full bg-[#eeede5] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#4f5f57]" data-testid={`vault-grant-version-${grant.userId}`} title={grant.keyWrapVersion === 2 ? "Encryption version 2: X-Wing (ML-KEM-768 + X25519)" : "Encryption version 1: ML-KEM-768"}>Encryption v{grant.keyWrapVersion ?? 1}</span></> : grant.waitingForKey ? <span className="inline-flex items-center gap-1 rounded-full bg-[#edf2ea] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#3d6867]" data-testid={`vault-grant-waiting-${grant.userId}`} title="Waiting share: your device wraps the file key when they publish theirs"><LoaderCircle className="h-2.5 w-2.5" />Waiting for their key</span> : <span className="rounded-full bg-[#f7eedc] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#795d32]" data-testid={`vault-grant-unwrapped-${grant.userId}`} title="Ciphertext only: no key wrap for this person">Can&apos;t open yet · no key</span>)}</div></div><button type="button" disabled={saving} onClick={() => void removeGrant(grant)} className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl border border-[#dfc7b3] px-3 text-xs font-semibold text-[#855b3c] hover:bg-[#f6eee5]" data-testid={`vault-revoke-${grant.userId}`}><X className="h-3.5 w-3.5" />Revoke</button></li>)}</ul> : <p className="mt-2 rounded-xl border border-dashed border-[#d6d3c8] px-3 py-4 text-center text-xs text-[#82877c]">No addresses have access yet.</p>}
        {!grantLoading && isSealedVaultMediaType(shareTarget.mediaType) && grants.some(grant => !grant.hasKeyWrap && !grant.waitingForKey) && <p className="mt-2 text-[11px] leading-relaxed text-[#795d32]" data-testid="vault-grants-unwrapped-help">People marked &ldquo;Can&apos;t open yet&rdquo; can download this file but not open it. Ask them to press &ldquo;Publish my key&rdquo; in Wave Vault, then share with them again here.</p>}
        {!grantLoading && isSealedVaultMediaType(shareTarget.mediaType) && grants.some(grant => grant.waitingForKey) && <p className="mt-2 text-[11px] leading-relaxed text-[#3d6867]" data-testid="vault-grants-waiting-help">&ldquo;Waiting for their key&rdquo; finishes by itself: once they open Wave Vault, your Wave Vault shares the file to their key the next time you open it. Nothing is unlocked on the server.</p>}
      </section>
    </div>}
  </main>;
}
