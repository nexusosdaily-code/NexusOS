import { useState, useEffect, useRef, type ChangeEvent } from "react";
import { Link } from "wouter";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import {
  KeyRound, ShieldCheck, Download, Upload, Send, Copy, CheckCircle2,
  AlertTriangle, Trash2, Lock, Unlock, Loader2, Radio, Plus, RefreshCw, Blocks, FileLock2,
} from "lucide-react";
import {
  ensureDeviceKemIdentity,
  deriveDefaultPsiCoordinate,
  formatPsiCoordinate,
  signSelfCustodialTx,
  verifySelfCustodialTx,
  verifyRelayBlock,
  encryptDeviceKeyBackup,
  decryptDeviceKeyBackup,
  sealPrivateVaultRecord,
  detectAccidentalSecretMaterial,
  RELAY_BLOCK_SCHEMA,
  SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA,
  type DeviceIdentity,
  type PairedDeviceIdentity,
  type WlsPsiCoordinate,
  type WlsPsiPolarisation,
  type WlsPsiDirection,
  type OpenedPrivateVaultRecord,
  type SignedSelfCustodialTx,
  type SelfCustodialTxKind,
  type VerifiedSelfCustodialTx,
  type VerifiedRelayBlock,
  SELF_CUSTODIAL_SCHEME,
  SELF_CUSTODIAL_CUSTODY,
} from "@shared/wls-self-custodial-tx";
import {
  generatePqDeviceIdentity,
  attachKemToDeviceIdentity,
  toPqPublicBundle,
  verifyPqPublicBundle,
  sealPqEnvelope,
  openPqEnvelope,
  verifyPqEnvelopeOuter,
  createOneshotReturnReceipt,
  verifyPqReturnReceiptOffline,
  formatWlsCoordinate,
  WLS_PQ_BUNDLE_SCHEMA,
  WLS_PQ_ENVELOPE_SCHEMA,
  WLS_PQ_RECEIPT_SCHEMA,
  WLS_PQ_KEM_SCHEME,
  type PqDeviceIdentity,
  type PqDevicePublicBundle,
  type SignedPqEnvelope,
  type OpenedPqEnvelope,
  type SignedPqReturnReceipt,
  type VerifiedPqEnvelopeOuter,
  type VerifiedPqReturnReceipt,
} from "@shared/wls-pq-envelope";
import {
  verifyPqV2EnvelopeOuter,
  verifyPqV2ReturnReceiptOffline,
  verifyPqV2PublicBundle,
  WLS_PQ_ENVELOPE_V2_SCHEMA,
  WLS_PQ_RECEIPT_V2_SCHEMA,
  WLS_PQ_BUNDLE_V2_SCHEMA,
  toPqV2PublicBundle,
  sealPqV2Envelope,
  openPqV2Envelope,
  createPqV2OneshotReturnReceipt,
  pqObjectVersion,
  type PqV2DevicePublicBundle,
  type SignedPqV2Envelope,
  type OpenedPqV2Envelope,
  type SignedPqV2ReturnReceipt,
  type VerifiedPqV2EnvelopeOuter,
  type VerifiedPqV2ReturnReceipt,
} from "@shared/wls-pq-envelope-v2";
import { deviceIdentityV2 } from "@shared/wave-vault-pq-v2";
import { openAnyPrivateVaultRecord } from "@shared/wave-vault-owner-v2";

import {
  DEVICE_IDENTITY_STORAGE_KEY,
  ensureStoredPairedDeviceIdentity,
  loadStoredDeviceIdentity,
  saveStoredDeviceIdentitySafe,
} from "@/lib/private-vault-crypto";
import { recordDeviceKeyBackup } from "@/lib/device-key-backup-marker";

function fromPqDeviceIdentity(pq: PqDeviceIdentity): PairedDeviceIdentity {
  return {
    scheme: SELF_CUSTODIAL_SCHEME,
    custody: SELF_CUSTODIAL_CUSTODY,
    address: pq.address,
    signerKeyId: pq.signerKeyId,
    publicKey: pq.publicKey,
    secretKey: pq.secretKey,
    createdAt: pq.createdAt,
    kemScheme: pq.kemScheme,
    kemKeyId: pq.kemKeyId,
    kemPublicKey: pq.kemPublicKey,
    kemSecretKey: pq.kemSecretKey,
    bundleSignature: pq.bundleSignature,
  };
}

function asPqDeviceIdentity(id: DeviceIdentity | null): PqDeviceIdentity | null {
  if (!id || !id.kemPublicKey || !id.kemSecretKey || !id.kemKeyId || !id.bundleSignature) {
    return null;
  }
  return {
    schema: WLS_PQ_BUNDLE_SCHEMA,
    address: id.address,
    signerKeyId: id.signerKeyId,
    kemKeyId: id.kemKeyId,
    signingScheme: SELF_CUSTODIAL_SCHEME,
    kemScheme: WLS_PQ_KEM_SCHEME,
    custody: SELF_CUSTODIAL_CUSTODY,
    publicKey: id.publicKey,
    kemPublicKey: id.kemPublicKey,
    createdAt: id.createdAt,
    bundleSignature: id.bundleSignature,
    secretKey: id.secretKey,
    kemSecretKey: id.kemSecretKey,
  };
}

const LOCAL_STORAGE_KEY = DEVICE_IDENTITY_STORAGE_KEY;
const LOCAL_RELAYS_KEY = "nexusos_community_relays_v1";

interface RelayHealthSnapshot {
  ok: boolean;
  label?: string;
  mempoolCount?: number;
  blockHeight?: number;
  peerCount?: number;
  mempoolRoot?: string;
  latencyMs?: number;
  error?: string;
}

interface RelayBroadcastReceipt {
  url: string;
  ok: boolean;
  duplicate?: boolean;
  mempoolRoot?: string;
  message: string;
}

function shortHex(v: string, head = 12, tail = 6): string {
  if (v.length <= head + tail + 3) return v;
  return `${v.slice(0, head)}…${v.slice(-tail)}`;
}

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function validatePublicRelayUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    throw new Error("Enter a valid https:// community relay URL.");
  }
  if (u.protocol !== "https:") {
    throw new Error("Community relay URL must use https://.");
  }
  if (u.username || u.password || u.search || u.hash) {
    throw new Error("Relay URL must not include credentials, query strings, or fragments.");
  }
  const host = u.hostname.toLowerCase();
  if (
    !host ||
    !host.includes(".") ||
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^127\.|^10\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[0-1])\.|^0\.|^\[/.test(host)
  ) {
    throw new Error("Relay URL must be a public HTTPS host (not localhost or a private network address).");
  }
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

export function WlsDeviceSignerPanel() {
  const { toast } = useToast();

  const [identity, setIdentity] = useState<DeviceIdentity | null>(null);
  const [savedToDevice, setSavedToDevice] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const identityRef = useRef<DeviceIdentity | null>(null);
  const savedToDeviceRef = useRef(false);
  identityRef.current = identity;
  savedToDeviceRef.current = savedToDevice;

  // Encrypted backup / restore & safety confirmations
  const [backupPassphrase, setBackupPassphrase] = useState("");
  const [backupPassphraseConfirm, setBackupPassphraseConfirm] = useState("");
  const [backupDownloaded, setBackupDownloaded] = useState(false);
  const [confirmAction, setConfirmAction] = useState<"forget" | "regenerate" | "save_browser" | null>(null);
  const [restoreJson, setRestoreJson] = useState("");
  const [restorePassphrase, setRestorePassphrase] = useState("");
  const [showRestore, setShowRestore] = useState(false);
  const [psiCoord, setPsiCoord] = useState<WlsPsiCoordinate>({ wdm: 0, oam: 0, pol: "H", dir: "+k" });

  // Private vault record envelope (WLS_PQ_ENVELOPE/1)
  const [vaultPlaintext, setVaultPlaintext] = useState("");
  const [vaultEnvelopeJson, setVaultEnvelopeJson] = useState("");
  const [vaultOpened, setVaultOpened] = useState<OpenedPrivateVaultRecord | null>(null);
  const [vaultError, setVaultError] = useState<string | null>(null);

  // Sign intent form
  const [txKind, setTxKind] = useState<SelfCustodialTxKind>("transfer_intent");
  const [toAddress, setToAddress] = useState("");
  const [amountSats, setAmountSats] = useState("1000");
  const [nonce, setNonce] = useState("0");
  const [payloadHash, setPayloadHash] = useState("");
  const [attachPqMemo, setAttachPqMemo] = useState(false);
  const [pqMemoKind, setPqMemoKind] = useState<"memo" | "invoice">("memo");
  const [pqMemoText, setPqMemoText] = useState("");
  const [pqRecipientBundleJson, setPqRecipientBundleJson] = useState("");
  const [pqWdm, setPqWdm] = useState("52");
  const [pqOam, setPqOam] = useState("3");
  const [signedTx, setSignedTx] = useState<SignedSelfCustodialTx | null>(null);

  // Recipient local decryption & -k return receipt
  const [decryptInput, setDecryptInput] = useState("");
  const [openedPq, setOpenedPq] = useState<
    { version: 1; opened: OpenedPqEnvelope } | { version: 2; opened: OpenedPqV2Envelope } | null
  >(null);
  const [returnReceipt, setReturnReceipt] = useState<SignedPqReturnReceipt | SignedPqV2ReturnReceipt | null>(null);
  /** Envelope version used for the memo in the most recently signed intent (null = no memo). */
  const [signedMemoVersion, setSignedMemoVersion] = useState<1 | 2 | null>(null);
  const [decryptError, setDecryptError] = useState<string | null>(null);

  // Offline verify & direct-to-relay broadcast
  const [verifyInput, setVerifyInput] = useState("");
  const [verifyResult, setVerifyResult] = useState<VerifiedSelfCustodialTx | null>(null);
  const [verifyBlockResult, setVerifyBlockResult] = useState<VerifiedRelayBlock | null>(null);
  const [verifyPqOuterResult, setVerifyPqOuterResult] = useState<VerifiedPqEnvelopeOuter | VerifiedPqV2EnvelopeOuter | null>(null);
  const [verifyPqReceiptResult, setVerifyPqReceiptResult] = useState<VerifiedPqReturnReceipt | VerifiedPqV2ReturnReceipt | null>(null);
  const [verifyPqBundleResult, setVerifyPqBundleResult] = useState<{ version: 1 | 2; address: string; signerKeyId: string; kemKeyId: string } | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const [relayUrl, setRelayUrl] = useState("");
  const [savedRelays, setSavedRelays] = useState<string[]>([]);
  const [relayHealth, setRelayHealth] = useState<Record<string, RelayHealthSnapshot>>({});
  const [broadcastReceipts, setBroadcastReceipts] = useState<RelayBroadcastReceipt[]>([]);
  const [relayStatus, setRelayStatus] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    try {
      const parsed = loadStoredDeviceIdentity();
      if (parsed) {
        setIdentity(parsed);
        setSavedToDevice(true);
        try {
          setPsiCoord(deriveDefaultPsiCoordinate(parsed.address));
        } catch {
          // ignore coordinate derivation error on malformed storage
        }
      }
      const rawRelays = window.localStorage.getItem(LOCAL_RELAYS_KEY);
      if (rawRelays) {
        const list = JSON.parse(rawRelays);
        if (Array.isArray(list)) {
          const valid: string[] = [];
          for (const item of list) {
            if (typeof item !== "string") continue;
            try {
              const clean = validatePublicRelayUrl(item);
              if (!valid.includes(clean)) valid.push(clean);
            } catch {
              // ignore invalid saved entry
            }
          }
          setSavedRelays(valid);
        }
      }
    } catch {
      // Ignore unavailable storage
    }
  }, []);

  const pqIdentity = asPqDeviceIdentity(identity);

  async function handleGenerateKey(confirmed = false) {
    if (identity && !confirmed) {
      setConfirmAction("regenerate");
      return;
    }
    setConfirmAction(null);
    setBusy("keygen");
    try {
      const pqNext = await generatePqDeviceIdentity();
      const next = fromPqDeviceIdentity(pqNext);
      setIdentity(next);
      setPsiCoord(deriveDefaultPsiCoordinate(next.address));
      setSavedToDevice(false);
      setBackupDownloaded(false);
      setBackupPassphrase("");
      setBackupPassphraseConfirm("");
      setSignedTx(null);
      setVaultEnvelopeJson("");
      setVaultOpened(null);
      setVaultError(null);
      setOpenedPq(null);
      setReturnReceipt(null);
      toast({
        title: "Your encryption key was created on this device",
        description: `Next: download a backup file below, then publish your key in Wave Vault. Key address ${shortHex(next.address, 14, 6)} (ML-DSA-65 + ML-KEM-768).`,
      });
    } catch (err: any) {
      toast({ title: "Could not create your key", description: err?.message, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  }

  async function handleUpgradeWithKem() {
    if (!identity || pqIdentity) return;
    setBusy("upgrade_kem");
    try {
      const upgraded = await attachKemToDeviceIdentity(identity);
      const next = fromPqDeviceIdentity(upgraded);
      const { effective, storageFailed } = await commitUpgradedPairedIdentity(next);
      if (!storageFailed) {
        toast({
          title: "Encryption added to your existing key",
          description: `Same key address ${shortHex(effective.address, 14, 6)}. Download a new backup file so it includes the new encryption part (ML-KEM-768).`,
        });
      }
    } catch (err: any) {
      toast({ title: "Could not add encryption to your key", description: err?.message, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveToBrowser(confirmed = false) {
    if (!identity) return;
    if (!confirmed) {
      setConfirmAction("save_browser");
      return;
    }
    setConfirmAction(null);
    try {
      const persisted = await saveStoredDeviceIdentitySafe(identity);
      setIdentity(persisted);
      setSavedToDevice(true);
      toast({ title: "Key kept on this device", description: "It is saved in this browser's storage. Keep your backup file too." });
    } catch {
      toast({ title: "Could not access browser storage", variant: "destructive" });
    }
  }

  function handleForgetKey(confirmed = false) {
    if (identity && !confirmed) {
      setConfirmAction("forget");
      return;
    }
    setConfirmAction(null);
    const wasSavedToDevice = savedToDevice;
    let storageClearFailed = false;
    try {
      window.localStorage.removeItem(LOCAL_STORAGE_KEY);
    } catch {
      storageClearFailed = true;
    }
    setIdentity(null);
    setSavedToDevice(false);
    setBackupDownloaded(false);
    setBackupPassphrase("");
    setBackupPassphraseConfirm("");
    setSignedTx(null);
    if (wasSavedToDevice && storageClearFailed) {
      toast({
        title: "Browser storage could not be cleared",
        description:
          "The device key was cleared from this session, but browser storage threw an error — a saved copy may still remain in localStorage until you clear site data.",
        variant: "destructive",
      });
    } else {
      toast({ title: "Key removed from this browser", description: "Restore it from your backup file to open your locked files again." });
    }
  }

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key && event.key !== LOCAL_STORAGE_KEY) return;
      const latest = loadStoredDeviceIdentity();
      const current = identityRef.current;
      const isSaved = savedToDeviceRef.current;

      if (!current) {
        if (latest) {
          setIdentity(latest);
          setSavedToDevice(true);
          setBackupDownloaded(false);
          try {
            setPsiCoord(deriveDefaultPsiCoordinate(latest.address));
          } catch {
            // ignore coordinate derivation error on malformed storage
          }
        }
        return;
      }

      if (!latest) {
        if (isSaved) {
          // Another tab cleared browser storage; preserve the in-memory identity so
          // the user can still back it up or re-save without losing access.
          setSavedToDevice(false);
        }
        return;
      }

      // Only reconcile compatible same-address upgrades automatically; never silently
      // replace an active in-memory identity with a different address from another tab.
      if (latest.address === current.address) {
        const keyMaterialChanged =
          latest.kemKeyId !== current.kemKeyId ||
          latest.kemPublicKey !== current.kemPublicKey ||
          latest.publicKey !== current.publicKey;
        if (keyMaterialChanged) {
          setIdentity(latest);
          setBackupDownloaded(false);
        }
        setSavedToDevice(true);
      } else if (isSaved) {
        setSavedToDevice(false);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  async function commitUpgradedPairedIdentity(
    paired: PairedDeviceIdentity,
    preserveBackupFlag = false,
    storageError = false,
  ): Promise<{ effective: PairedDeviceIdentity; storageFailed: boolean }> {
    let effective = paired;
    let storageFailed = storageError;
    if (savedToDevice) {
      if (!storageFailed) {
        try {
          const persisted = await saveStoredDeviceIdentitySafe(paired);
          effective = persisted as PairedDeviceIdentity;
        } catch {
          storageFailed = true;
        }
      }
      if (storageFailed) {
        setSavedToDevice(false);
        setBackupDownloaded(false);
        toast({
          title: "Your updated key is not saved yet",
          description: "This browser's storage could not be updated. Press Remember on this device, or download a new backup file (.wlskey.json), so you do not lose access.",
          variant: "destructive",
        });
      }
    }
    setIdentity(effective);
    if (!preserveBackupFlag) {
      setBackupDownloaded(false);
    }
    return { effective, storageFailed };
  }

  async function resolvePairedIdentityForAction(
    preserveBackupFlag: boolean,
  ): Promise<{ paired: PairedDeviceIdentity; neededKemUpgrade: boolean; storageFailed: boolean }> {
    const neededKemUpgrade = !identity!.kemPublicKey || !identity!.kemSecretKey;
    let storageWriteFailed = false;
    if (savedToDevice) {
      try {
        const storedPaired = await ensureStoredPairedDeviceIdentity();
        if (storedPaired && storedPaired.address === identity!.address) {
          setIdentity(storedPaired);
          if (neededKemUpgrade && !preserveBackupFlag) {
            setBackupDownloaded(false);
          }
          return { paired: storedPaired, neededKemUpgrade, storageFailed: false };
        }
      } catch {
        storageWriteFailed = true;
      }
    }
    const paired = await ensureDeviceKemIdentity(identity!);
    if (neededKemUpgrade) {
      const { effective, storageFailed } = await commitUpgradedPairedIdentity(
        paired,
        preserveBackupFlag,
        storageWriteFailed,
      );
      return { paired: effective, neededKemUpgrade, storageFailed };
    }
    return { paired, neededKemUpgrade, storageFailed: false };
  }

  async function handleDownloadEncryptedBackup() {
    if (!identity) return;
    if (backupPassphrase.length < 8) {
      toast({ title: "Password too short", description: "Use at least 8 characters for your backup password.", variant: "destructive" });
      return;
    }
    if (backupPassphrase !== backupPassphraseConfirm) {
      toast({ title: "Passwords do not match", description: "Type the same backup password in both boxes.", variant: "destructive" });
      return;
    }
    setBusy("backup");
    try {
      const { paired, storageFailed } = await resolvePairedIdentityForAction(true);
      const backup = await encryptDeviceKeyBackup(paired, backupPassphrase, { coordinate: psiCoord });
      downloadJson(`wls-device-key-${paired.address.slice(0, 12)}.wlskey.json`, backup);
      setBackupPassphrase("");
      setBackupPassphraseConfirm("");
      setBackupDownloaded(true);
      recordDeviceKeyBackup(paired);
      if (!storageFailed) {
        toast({
          title: "Backup file downloaded",
          description: `Keep the file and your password somewhere safe. Next: publish your key in Wave Vault. (WLS_PQ_ENVELOPE/1 · ${formatPsiCoordinate(backup.coordinate)} · ML-DSA-65 + ML-KEM-768)`,
        });
      }
    } catch (err: any) {
      toast({ title: "Could not create the backup file", description: err?.message, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  }

  async function handleRestoreFilePick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (!file) return;
    if (file.size > 1024 * 1024) {
      toast({ title: "This file is too large to be a key backup", description: "A backup file (.wlskey.json) is under 1 MiB. Check you picked the right file.", variant: "destructive" });
      return;
    }
    try {
      const text = await file.text();
      setRestoreJson(text);
      toast({ title: "Backup file loaded", description: "Type your backup password and press Unlock & restore." });
    } catch {
      toast({ title: "Could not read that backup file", variant: "destructive" });
    }
  }

  async function handleRestoreBackup() {
    setBusy("restore");
    try {
      const parsed = JSON.parse(restoreJson);
      const restored = await decryptDeviceKeyBackup(parsed, restorePassphrase);
      setIdentity(restored);
      if (parsed?.schema === SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA && parsed?.coordinate) {
        setPsiCoord(parsed.coordinate);
      } else {
        setPsiCoord(deriveDefaultPsiCoordinate(restored.address));
      }
      setSavedToDevice(false);
      setBackupDownloaded(true);
      recordDeviceKeyBackup(restored);
      setConfirmAction(null);
      setRestoreJson("");
      setRestorePassphrase("");
      setShowRestore(false);
      setVaultEnvelopeJson("");
      setVaultOpened(null);
      setVaultError(null);
      const isPqV2 = parsed?.schema === SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA;
      toast({
        title: isPqV2 ? "Your encryption key is restored" : "Your older key is restored",
        description: isPqV2
          ? `Press Remember on this device to keep it here, then check it is published in Wave Vault. Key address ${shortHex(restored.address, 14, 6)} (ML-DSA-65 + ML-KEM-768, ${formatPsiCoordinate(parsed.coordinate)}).`
          : `This older backup has no encryption part yet. Download a new backup to upgrade it, then publish your key in Wave Vault. Key address ${shortHex(restored.address, 14, 6)} (legacy v1).`,
      });
    } catch (err: any) {
      toast({ title: "Could not restore your key", description: `Check the backup file and password. ${err?.message ?? ""}`.trim(), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  }

  async function handleSealPrivateVault() {
    if (!identity || !vaultPlaintext.trim()) return;
    setBusy("vault_seal");
    setVaultError(null);
    setVaultOpened(null);
    try {
      const { paired, neededKemUpgrade, storageFailed } = await resolvePairedIdentityForAction(false);
      const envelope = await sealPrivateVaultRecord(
        {
          payload: vaultPlaintext,
          coordinate: psiCoord,
          recordType: "vault_note",
        },
        paired,
      );
      setVaultEnvelopeJson(JSON.stringify(envelope, null, 2));
      if (!storageFailed) {
        toast({
          title: "Private vault record sealed on-device",
          description: neededKemUpgrade
            ? `Attached ML-KEM-768 vault key${savedToDevice ? " and updated browser storage" : " — download a new .wlskey.json backup to keep it safe"}. Locked at ${formatPsiCoordinate(envelope.coordinate)}.`
            : `Locked with WLS_PQ_ENVELOPE/1 at ${formatPsiCoordinate(envelope.coordinate)}.`,
        });
      }
    } catch (err: any) {
      setVaultError(err?.message || "Could not seal private vault record.");
    } finally {
      setBusy(null);
    }
  }

  async function handleOpenPrivateVault() {
    if (!identity || !vaultEnvelopeJson.trim()) return;
    setBusy("vault_open");
    setVaultError(null);
    setVaultOpened(null);
    try {
      const parsed = JSON.parse(vaultEnvelopeJson);
      const opened = await openAnyPrivateVaultRecord(parsed, identity);
      setVaultOpened(opened);
    } catch (err: any) {
      setVaultError(err?.message || "Could not open private vault envelope.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSignIntent() {
    if (!identity) return;
    setBusy("sign");
    try {
      const parsedNonce = Number.parseInt(nonce, 10);
      if (!Number.isSafeInteger(parsedNonce) || parsedNonce < 0) {
        throw new Error("Nonce must be a non-negative integer.");
      }

      let resolvedTo = toAddress.trim() || identity.address;
      let resolvedPayloadHash: string | null = payloadHash.trim() ? payloadHash.trim().toLowerCase() : null;
      let sealedPqEnvelope: SignedPqEnvelope | SignedPqV2Envelope | null = null;
      let memoVersion: 1 | 2 | null = null;

      if (attachPqMemo) {
        if (!pqIdentity) {
          throw new Error("Pair an ML-KEM-768 key with your device identity first to seal encrypted memos.");
        }
        if (!pqMemoText.trim()) {
          throw new Error("Enter a private memo or invoice message to encrypt.");
        }
        if (!pqRecipientBundleJson.trim()) {
          throw new Error(
            "Paste the recipient's WLS_PQ_DEVICE_BUNDLE/2 (or /1) public bundle, or click Use My Own Bundle.",
          );
        }
        const secretWarn = detectAccidentalSecretMaterial(pqRecipientBundleJson);
        if (secretWarn) {
          setPqRecipientBundleJson("");
          throw new Error(secretWarn);
        }
        const parsedBundleJson: unknown = JSON.parse(pqRecipientBundleJson);
        // Version rule: a recipient WLS_PQ_DEVICE_BUNDLE/2 gets a WLS_PQ_ENVELOPE/2 memo
        // (signed as a WLS_SELF_CUSTODIAL_TX/2 intent); any other bundle gets version 1.
        const bundleVersion = pqObjectVersion(parsedBundleJson) === 2 ? 2 : 1;
        const verifiedBundleAddress =
          bundleVersion === 2
            ? (await verifyPqV2PublicBundle(parsedBundleJson)).address
            : (await verifyPqPublicBundle(parsedBundleJson as PqDevicePublicBundle)).address;
        if (toAddress.trim() && toAddress.trim() !== verifiedBundleAddress) {
          throw new Error("Recipient Wallet Address must match the recipient's verified PQ public bundle address.");
        }
        resolvedTo = verifiedBundleAddress;
        const wdmNum = Number.parseInt(pqWdm, 10);
        const oamNum = Number.parseInt(pqOam, 10);
        const createdAt = new Date().toISOString();
        const privatePayload = JSON.stringify({
          type: pqMemoKind === "invoice" ? "wls_wallet_invoice" : "wls_wallet_memo",
          amountSats: txKind === "transfer_intent" ? amountSats.trim() || "0" : "0",
          note: pqMemoText.trim(),
          createdAt,
        });
        const memoTag = pqMemoKind === "invoice" ? "wallet-invoice" : "wallet-memo";
        if (bundleVersion === 2) {
          sealedPqEnvelope = await sealPqV2Envelope(
            {
              plaintext: privatePayload,
              recipient: parsedBundleJson as PqV2DevicePublicBundle,
              coordinate: { wdm: wdmNum, oam: oamNum, dir: "+k" },
              contentType: "application/json",
              memoTag,
              createdAt,
            },
            await deviceIdentityV2(pqIdentity),
          );
        } else {
          sealedPqEnvelope = await sealPqEnvelope(
            {
              plaintext: privatePayload,
              recipient: parsedBundleJson as PqDevicePublicBundle,
              coordinate: { wdm: wdmNum, oam: oamNum, pol: "H", dir: "+k" },
              contentType: "application/json",
              memoTag,
              createdAt,
            },
            pqIdentity,
          );
        }
        memoVersion = bundleVersion;
        resolvedPayloadHash = sealedPqEnvelope.envelopeId;
      }

      const envelope = await signSelfCustodialTx(
        {
          kind: txKind,
          toAddress: resolvedTo,
          amountSats: txKind === "transfer_intent" ? amountSats.trim() || "0" : "0",
          nonce: parsedNonce,
          payloadHash: resolvedPayloadHash,
          pqEnvelope: sealedPqEnvelope,
        },
        identity,
      );
      setSignedTx(envelope);
      setSignedMemoVersion(memoVersion);
      setNonce(String(parsedNonce + 1));
      setVerifyInput(JSON.stringify(envelope, null, 2));
      if (sealedPqEnvelope) {
        setDecryptInput(JSON.stringify(envelope, null, 2));
      }
      setVerifyResult(null);
      setVerifyBlockResult(null);
      setVerifyPqOuterResult(null);
      setVerifyPqReceiptResult(null);
      setVerifyPqBundleResult(null);
      setVerifyError(null);
      setRelayStatus(null);
      toast({
        title:
          memoVersion === 2
            ? "Signed on-device with a version 2 memo (WLS_PQ_ENVELOPE/2 · X-Wing)"
            : memoVersion === 1
              ? "Signed on-device with a version 1 memo (WLS_PQ_ENVELOPE/1 · ML-KEM-768)"
              : "Signed on-device with ML-DSA-65",
        description: `txId ${shortHex(envelope.txId, 12, 6)} — verifiable offline by any relay.`,
      });
    } catch (err: any) {
      toast({ title: "Signing failed", description: err?.message, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  }

  async function handleDecryptEnvelope() {
    if (!pqIdentity) return;
    setBusy("decrypt");
    setOpenedPq(null);
    setReturnReceipt(null);
    setDecryptError(null);
    try {
      const secretWarn = detectAccidentalSecretMaterial(decryptInput);
      if (secretWarn) {
        setDecryptInput("");
        throw new Error(secretWarn);
      }
      const parsed = JSON.parse(decryptInput);
      const targetEnv =
        parsed &&
        typeof parsed === "object" &&
        parsed.pqEnvelope &&
        (parsed.pqEnvelope.schema === WLS_PQ_ENVELOPE_SCHEMA || parsed.pqEnvelope.schema === WLS_PQ_ENVELOPE_V2_SCHEMA)
          ? parsed.pqEnvelope
          : parsed;
      if (targetEnv && typeof targetEnv === "object" && targetEnv.schema === WLS_PQ_ENVELOPE_V2_SCHEMA) {
        const opened = await openPqV2Envelope(targetEnv, await deviceIdentityV2(pqIdentity));
        setOpenedPq({ version: 2, opened });
        toast({
          title: "Decrypted locally with X-Wing + AES-256-GCM (version 2)",
          description: `Coordinate ${formatWlsCoordinate(opened.coordinate)} · both H & V lanes verified.`,
        });
      } else {
        const opened = await openPqEnvelope(targetEnv, pqIdentity);
        setOpenedPq({ version: 1, opened });
        toast({
          title: "Decrypted locally with ML-KEM-768 + AES-256-GCM (version 1)",
          description: `Coordinate ${formatWlsCoordinate(opened.coordinate)} · both H & V lanes verified.`,
        });
      }
    } catch (err: any) {
      setDecryptError(err?.message || "Could not decrypt this envelope.");
    } finally {
      setBusy(null);
    }
  }

  async function handleGenerateReturnReceipt() {
    if (!pqIdentity || !openedPq) return;
    setBusy("receipt");
    setDecryptError(null);
    try {
      const receipt =
        openedPq.version === 2
          ? await createPqV2OneshotReturnReceipt(await deviceIdentityV2(pqIdentity), openedPq.opened)
          : await createOneshotReturnReceipt(pqIdentity, openedPq.opened);
      setReturnReceipt(receipt);
      setVerifyInput(JSON.stringify(receipt, null, 2));
      toast({
        title: "Signed −k return receipt generated on-device",
        description: `receiptId ${shortHex(receipt.receiptId, 12, 6)} · ${formatWlsCoordinate(receipt.coordinate)}`,
      });
    } catch (err: any) {
      setDecryptError(err?.message || "Could not generate −k return receipt.");
    } finally {
      setBusy(null);
    }
  }

  async function handleVerifyOffline() {
    setBusy("verify");
    setVerifyResult(null);
    setVerifyBlockResult(null);
    setVerifyPqOuterResult(null);
    setVerifyPqReceiptResult(null);
    setVerifyPqBundleResult(null);
    setVerifyError(null);
    try {
      const secretWarning = detectAccidentalSecretMaterial(verifyInput);
      if (secretWarning) {
        setVerifyInput("");
        throw new Error(secretWarning);
      }
      const parsed = JSON.parse(verifyInput);
      if (parsed && typeof parsed === "object" && parsed.schema === RELAY_BLOCK_SCHEMA) {
        const verifiedBlock = await verifyRelayBlock(parsed);
        setVerifyBlockResult(verifiedBlock);
      } else if (parsed && typeof parsed === "object" && parsed.schema === WLS_PQ_ENVELOPE_SCHEMA) {
        const verifiedEnv = await verifyPqEnvelopeOuter(parsed);
        setVerifyPqOuterResult(verifiedEnv);
      } else if (parsed && typeof parsed === "object" && parsed.schema === WLS_PQ_RECEIPT_SCHEMA) {
        const verifiedRec = await verifyPqReturnReceiptOffline(parsed);
        setVerifyPqReceiptResult(verifiedRec);
      } else if (parsed && typeof parsed === "object" && parsed.schema === WLS_PQ_BUNDLE_SCHEMA) {
        const verifiedBundle = await verifyPqPublicBundle(parsed);
        setVerifyPqBundleResult({ ...verifiedBundle, version: 1 });
      } else if (parsed && typeof parsed === "object" && parsed.schema === WLS_PQ_ENVELOPE_V2_SCHEMA) {
        setVerifyPqOuterResult(await verifyPqV2EnvelopeOuter(parsed));
      } else if (parsed && typeof parsed === "object" && parsed.schema === WLS_PQ_RECEIPT_V2_SCHEMA) {
        setVerifyPqReceiptResult(await verifyPqV2ReturnReceiptOffline(parsed));
      } else if (parsed && typeof parsed === "object" && parsed.schema === WLS_PQ_BUNDLE_V2_SCHEMA) {
        const v2 = await verifyPqV2PublicBundle(parsed);
        setVerifyPqBundleResult({ version: 2, address: v2.address, signerKeyId: v2.signerKeyId, kemKeyId: v2.kemKeyId });
      } else {
        const verified = await verifySelfCustodialTx(parsed);
        setVerifyResult(verified);
      }
    } catch (err: any) {
      setVerifyError(err?.message || "Invalid signed envelope, PQ envelope, receipt, or relay block.");
    } finally {
      setBusy(null);
    }
  }

  function persistRelays(next: string[]) {
    setSavedRelays(next);
    try {
      window.localStorage.setItem(LOCAL_RELAYS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }

  function handleAddRelay() {
    setRelayStatus(null);
    try {
      const cleanUrl = validatePublicRelayUrl(relayUrl);
      if (savedRelays.includes(cleanUrl)) {
        setRelayStatus({ ok: true, message: `Relay already in your local list: ${cleanUrl}` });
        setRelayUrl("");
        return;
      }
      if (savedRelays.length >= 12) {
        throw new Error("Up to 12 community relays can be saved locally.");
      }
      persistRelays([...savedRelays, cleanUrl]);
      setRelayUrl("");
      setRelayStatus({ ok: true, message: `Saved ${cleanUrl} locally (never sent to wnsp.io).` });
    } catch (err: any) {
      setRelayStatus({ ok: false, message: err?.message || "Invalid relay URL." });
    }
  }

  function handleRemoveRelay(targetUrl: string) {
    persistRelays(savedRelays.filter((u) => u !== targetUrl));
    setRelayHealth((prev) => {
      const copy = { ...prev };
      delete copy[targetUrl];
      return copy;
    });
  }

  async function handlePingRelays() {
    const targets = [...savedRelays];
    if (relayUrl.trim()) {
      try {
        const clean = validatePublicRelayUrl(relayUrl);
        if (!targets.includes(clean)) targets.push(clean);
      } catch {
        // handled when adding
      }
    }
    if (targets.length === 0) return;
    setBusy("ping");
    setRelayStatus(null);
    try {
      const updates: Record<string, RelayHealthSnapshot> = {};
      await Promise.all(
        targets.map(async (url) => {
          const started = performance.now();
          try {
            const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(5000) });
            const latencyMs = Math.round(performance.now() - started);
            const body = await res.json().catch(() => ({}));
            if (!res.ok) {
              updates[url] = { ok: false, latencyMs, error: body?.error || `HTTP ${res.status}` };
            } else {
              updates[url] = {
                ok: true,
                label: typeof body.label === "string" ? body.label : undefined,
                mempoolCount: typeof body.mempoolCount === "number" ? body.mempoolCount : undefined,
                blockHeight: typeof body.blockHeight === "number" ? body.blockHeight : undefined,
                peerCount: typeof body.peerCount === "number" ? body.peerCount : undefined,
                mempoolRoot: typeof body.mempoolRoot === "string" ? body.mempoolRoot : undefined,
                latencyMs,
              };
            }
          } catch (err: any) {
            updates[url] = { ok: false, error: err?.message || "Unreachable" };
          }
        }),
      );
      setRelayHealth((prev) => ({ ...prev, ...updates }));
    } finally {
      setBusy(null);
    }
  }

  async function handleBroadcastToRelay() {
    if (!signedTx) return;
    const targets = [...savedRelays];
    if (relayUrl.trim()) {
      try {
        const clean = validatePublicRelayUrl(relayUrl);
        if (!targets.includes(clean)) targets.push(clean);
      } catch (err: any) {
        setRelayStatus({ ok: false, message: err?.message || "Invalid relay URL." });
        return;
      }
    }
    if (targets.length === 0) {
      setRelayStatus({ ok: false, message: "Enter or add at least one https:// community relay URL." });
      return;
    }

    setBusy("broadcast");
    setRelayStatus(null);
    setBroadcastReceipts([]);
    try {
      const receipts: RelayBroadcastReceipt[] = await Promise.all(
        targets.map(async (cleanUrl) => {
          try {
            const res = await fetch(`${cleanUrl}/mempool/tx`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(signedTx),
              signal: AbortSignal.timeout(7000),
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) {
              return {
                url: cleanUrl,
                ok: false,
                message: body?.error || `Relay returned HTTP ${res.status}`,
              };
            }
            const root = typeof body.mempoolRoot === "string" ? body.mempoolRoot : "";
            return {
              url: cleanUrl,
              ok: true,
              duplicate: Boolean(body.duplicate),
              mempoolRoot: root,
              message: `${body.duplicate ? "Already present" : "Admitted"} · root ${shortHex(root, 10, 6)}`,
            };
          } catch (err: any) {
            return {
              url: cleanUrl,
              ok: false,
              message: err?.message || "Could not reach community relay.",
            };
          }
        }),
      );

      setBroadcastReceipts(receipts);
      const okReceipts = receipts.filter((r) => r.ok);
      const uniqueRoots = new Set(okReceipts.map((r) => r.mempoolRoot).filter(Boolean));
      if (okReceipts.length > 0) {
        const rootNote =
          okReceipts.length > 1
            ? uniqueRoots.size === 1
              ? " · All relays agree on mempoolRoot"
              : " · Relays still syncing different mempoolRoots"
            : "";
        setRelayStatus({
          ok: true,
          message: `Admitted by ${okReceipts.length}/${receipts.length} relay(s)${rootNote}`,
        });
      } else {
        setRelayStatus({
          ok: false,
          message: `0/${receipts.length} relays admitted this envelope. Check relay URLs and health.`,
        });
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="p-4 sm:p-5 bg-slate-900/75 border-cyan-500/35 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <KeyRound className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-white">
              Self-Custodial Device Signer &amp; Hybrid Relay Mempool
            </h3>
            <Badge variant="outline" className="border-cyan-400/40 text-cyan-300 text-[10px]">
              ML-DSA-65 + ML-KEM-768 · On-Device Only
            </Badge>
          </div>
          <p className="text-sm text-slate-100 leading-relaxed" data-testid="device-signer-plain-intro">
            This is where your <strong>encryption key</strong> lives. Create it here, download a backup file, then
            publish it in Wave Vault so people can share locked files with you.
          </p>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            Technical detail: generate a paired post-quantum signing (ML-DSA-65) and encryption (ML-KEM-768) keypair strictly on your
            phone or browser. Sign wallet-address-only intents with optional end-to-end encrypted{" "}
            <span className="font-mono text-cyan-200">WLS_PQ_ENVELOPE/2</span> (or <span className="font-mono text-cyan-200">/1</span>) memos or invoices that community relays
            forward opaquely without reading plaintext — without trusting{" "}
            <span className="text-slate-100">wnsp.io</span>.
          </p>
        </div>
      </div>

      {/* Honest boundary disclosure */}
      <div className="rounded-lg bg-slate-950/70 border border-amber-500/30 p-3 text-xs text-amber-100/90 flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p>
            <strong className="text-amber-300">Honest custody &amp; privacy boundary:</strong> Your private key is
            generated and kept only on this device — <span className="font-mono">wnsp.io</span> never receives it.
            Public envelopes contain wallet addresses only (never names, emails, or wave addresses). Signed transfer
            intents propagate to community relays for independent verification and do{" "}
            <strong>not</strong> automatically debit custodial <span className="font-mono">wnsp.io</span> balances.
          </p>
        </div>
      </div>

      {/* Step 1: Device Key Management */}
      <div className="rounded-lg bg-slate-950/60 border border-slate-800 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-cyan-400" />
            1. Your encryption key
            <span className="font-normal text-[10px] text-slate-500">(device identity)</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void handleGenerateKey(false)}
              disabled={busy !== null}
              className="h-7 text-xs border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/10"
            >
              {busy === "keygen" ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <KeyRound className="w-3 h-3 mr-1" />}
              {identity ? "Replace with a new key" : "Create my encryption key"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setShowRestore((v) => !v)}
              className="h-7 text-xs text-slate-300 hover:text-white"
            >
              <Upload className="w-3 h-3 mr-1" />
              Restore from backup file
            </Button>
          </div>
        </div>

        {showRestore && (
          <div className="rounded-md bg-slate-900/90 border border-slate-700 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="text-xs text-slate-300">Choose your backup file (it ends in .wlskey.json), or paste its text</Label>
              <label className="inline-flex h-7 cursor-pointer items-center rounded-md border border-cyan-500/40 bg-slate-950 px-2.5 text-xs text-cyan-200 hover:bg-cyan-500/10">
                <Upload className="w-3 h-3 mr-1" />
                Choose backup file
                <input
                  type="file"
                  accept=".json,.wlskey.json,application/json"
                  onChange={(e) => void handleRestoreFilePick(e)}
                  className="sr-only"
                  data-testid="input-restore-key-file"
                />
              </label>
            </div>
            <textarea
              value={restoreJson}
              onChange={(e) => setRestoreJson(e.target.value)}
              rows={3}
              placeholder='Or paste {"schema":"WLS_DEVICE_KEY_BACKUP/2", ...} (PQ Ψ-bound) or legacy WLS_DEVICE_KEY_BACKUP/1 here'
              className="w-full rounded-md bg-slate-950 border border-slate-700 p-2 text-xs font-mono text-slate-200"
            />
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                type="password"
                value={restorePassphrase}
                onChange={(e) => setRestorePassphrase(e.target.value)}
                placeholder="Backup password"
                aria-label="Backup password"
                className="h-8 text-xs bg-slate-950 border-slate-700"
              />
              <Button size="sm" onClick={handleRestoreBackup} disabled={busy !== null || !restoreJson.trim() || !restorePassphrase} className="h-8 text-xs">
                Unlock &amp; restore
              </Button>
            </div>
          </div>
        )}

        {confirmAction && identity && (
          <div
            role="alert"
            data-testid="device-key-confirm-banner"
            className="rounded-md border border-amber-500/50 bg-amber-950/40 p-3 text-xs text-amber-100 space-y-2"
          >
            {confirmAction === "forget" && (
              <p>
                <strong>Remove your encryption key from this browser?</strong>{" "}
                {backupDownloaded
                  ? "Make sure you kept your backup file (.wlskey.json) and its password."
                  : "You have not downloaded a backup file in this session. Without a backup, this key and your locked files cannot be recovered."}
              </p>
            )}
            {confirmAction === "regenerate" && (
              <p>
                <strong>Replace your current encryption key with a brand new one?</strong>{" "}
                {backupDownloaded
                  ? "Your current key will be replaced in this session. Files locked to it need its backup file to open."
                  : "You have not downloaded a backup file in this session. Replacing this key now means you lose it, and files locked to it, permanently."}
              </p>
            )}
            {confirmAction === "save_browser" && (
              <p>
                <strong>Keep your key in this browser without a password?</strong> Only use{" "}
                <span className="font-semibold">Remember on this device</span> on your own phone or computer: browser
                storage is not password-protected. For long-term safety, or on a shared computer, download a backup
                file (<span className="font-mono">.wlskey.json</span>) instead.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant={confirmAction === "save_browser" ? "secondary" : "destructive"}
                onClick={() => {
                  if (confirmAction === "forget") handleForgetKey(true);
                  else if (confirmAction === "regenerate") void handleGenerateKey(true);
                  else handleSaveToBrowser(true);
                }}
                className="h-7 text-xs"
                data-testid="button-confirm-device-action"
              >
                {confirmAction === "forget"
                  ? "Yes, remove my key"
                  : confirmAction === "regenerate"
                    ? "Yes, replace key"
                    : "Yes, keep it on this personal device"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setConfirmAction(null)}
                className="h-7 text-xs border-slate-600 text-slate-200"
                data-testid="button-cancel-device-action"
              >
                Cancel
              </Button>
            </div>
          </div>
        )}

        {identity ? (
          <div className="space-y-2.5 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="rounded bg-slate-900/90 border border-slate-800 p-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Device Wallet Address</div>
                <div className="font-mono text-cyan-300 break-all flex items-center justify-between gap-1 mt-0.5">
                  <span>{identity.address}</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(identity.address);
                      toast({ title: "Copied device address" });
                    }}
                    className="text-slate-400 hover:text-white shrink-0"
                    title="Copy address"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="rounded bg-slate-900/90 border border-slate-800 p-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">ML-DSA-65 Signing Key ID</div>
                <div className="font-mono text-slate-200 mt-0.5">{shortHex(identity.signerKeyId, 16, 8)}</div>
              </div>
              <div className="rounded bg-slate-900/90 border border-slate-800 p-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">ML-KEM-768 Encryption Key ID</div>
                {pqIdentity ? (
                  <div className="font-mono text-emerald-300 mt-0.5">{shortHex(pqIdentity.kemKeyId, 16, 8)}</div>
                ) : (
                  <div className="mt-1">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void handleUpgradeWithKem()}
                      disabled={busy !== null}
                      className="h-6 px-2 text-[10px] border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/10"
                      data-testid="button-upgrade-device-kem"
                    >
                      {busy === "upgrade_kem" ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <FileLock2 className="w-3 h-3 mr-1" />}
                      Add encryption to this key
                    </Button>
                  </div>
                )}
              </div>
            </div>

            <div className="rounded bg-slate-900/70 border border-slate-800 p-2 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="text-[10px] uppercase tracking-wider text-slate-400">
                  Ψ Coordinate Binding (WLS_PQ_ENVELOPE/1)
                </span>
                <span className="font-mono text-[11px] text-cyan-300">{formatPsiCoordinate(psiCoord)}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                <Input
                  type="number"
                  min={0}
                  max={255}
                  value={psiCoord.wdm}
                  onChange={(e) => {
                    const n = Math.max(0, Math.min(255, Number.parseInt(e.target.value || "0", 10) || 0));
                    setPsiCoord((prev) => ({ ...prev, wdm: n }));
                  }}
                  aria-label="WDM channel (0-255)"
                  className="h-7 text-xs font-mono bg-slate-950 border-slate-700"
                  data-testid="input-psi-wdm"
                />
                <Input
                  type="number"
                  min={0}
                  max={49}
                  value={psiCoord.oam}
                  onChange={(e) => {
                    const n = Math.max(0, Math.min(49, Number.parseInt(e.target.value || "0", 10) || 0));
                    setPsiCoord((prev) => ({ ...prev, oam: n }));
                  }}
                  aria-label="OAM mode (0-49)"
                  className="h-7 text-xs font-mono bg-slate-950 border-slate-700"
                  data-testid="input-psi-oam"
                />
                <select
                  value={psiCoord.pol}
                  onChange={(e) => setPsiCoord((prev) => ({ ...prev, pol: e.target.value as WlsPsiPolarisation }))}
                  aria-label="Polarisation lane (H or V)"
                  className="h-7 rounded-md bg-slate-950 border border-slate-700 px-2 text-xs font-mono text-slate-100"
                  data-testid="select-psi-pol"
                >
                  <option value="H">Pol: H</option>
                  <option value="V">Pol: V</option>
                </select>
                <select
                  value={psiCoord.dir}
                  onChange={(e) => setPsiCoord((prev) => ({ ...prev, dir: e.target.value as WlsPsiDirection }))}
                  aria-label="Propagation direction (+k or -k)"
                  className="h-7 rounded-md bg-slate-950 border border-slate-700 px-2 text-xs font-mono text-slate-100"
                  data-testid="select-psi-dir"
                >
                  <option value="+k">Dir: +k</option>
                  <option value="-k">Dir: −k</option>
                </select>
              </div>
            </div>

            {pqIdentity && (
              <div className="flex flex-wrap items-center gap-2 rounded bg-slate-900/70 border border-cyan-500/25 px-2.5 py-1.5">
                <span className="text-[11px] text-slate-300">
                  Share your encryption key so others can send you locked files and memos. It contains public parts
                  only <span className="font-mono text-slate-400">(WLS_PQ_DEVICE_BUNDLE/1)</span>:
                </span>
                <div className="flex flex-wrap gap-1.5 ml-auto">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const pub = toPqPublicBundle(pqIdentity);
                      navigator.clipboard?.writeText(JSON.stringify(pub, null, 2));
                      toast({ title: "Encryption key copied", description: "Send it to the person sharing with you, or publish it in Wave Vault instead." });
                    }}
                    className="h-6 px-2 text-[11px] border-cyan-500/40 text-cyan-200"
                    data-testid="button-copy-pq-bundle"
                  >
                    <Copy className="w-3 h-3 mr-1" />
                    Copy my encryption key
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const pub = toPqPublicBundle(pqIdentity);
                      downloadJson(`wls-pq-bundle-${pqIdentity.address.slice(0, 12)}.json`, pub);
                    }}
                    className="h-6 px-2 text-[11px] border-slate-600 text-slate-200"
                    data-testid="button-download-pq-bundle"
                  >
                    <Download className="w-3 h-3 mr-1" />
                    Download my encryption key
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      try {
                        const pub = toPqV2PublicBundle(await deviceIdentityV2(pqIdentity));
                        downloadJson(`wls-pq-bundle-v2-${pqIdentity.address.slice(0, 12)}.json`, pub);
                      } catch (err) {
                        toast({ title: "Could not make the stronger key", description: err instanceof Error ? err.message : "Try again.", variant: "destructive" });
                      }
                    }}
                    className="h-6 px-2 text-[11px] border-slate-600 text-slate-200"
                    data-testid="button-download-pq-bundle-v2"
                    title="Version 2 adds a classic X25519 lock next to the post-quantum one (WLS_PQ_DEVICE_BUNDLE/2, X-Wing). It is made from the same device key."
                  >
                    <Download className="w-3 h-3 mr-1" />
                    Download stronger key (version 2)
                  </Button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {!savedToDevice ? (
                <Button size="sm" variant="secondary" onClick={() => handleSaveToBrowser(false)} className="h-7 text-xs">
                  Remember on this device
                </Button>
              ) : (
                <Badge variant="outline" className="border-emerald-500/40 text-emerald-300 text-[10px]">
                  Kept on this device (browser storage, not password-protected)
                </Badge>
              )}
              {backupDownloaded && (
                <Badge variant="outline" className="border-cyan-500/40 text-cyan-300 text-[10px]">
                  Backup file downloaded
                </Badge>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => handleForgetKey(false)}
                className="h-7 text-xs text-rose-300 hover:text-rose-200 ml-auto"
              >
                <Trash2 className="w-3 h-3 mr-1" />
                Remove key
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-1.5 pt-1">
              <Input
                type="password"
                value={backupPassphrase}
                onChange={(e) => setBackupPassphrase(e.target.value)}
                placeholder="Backup password (8+ characters)"
                aria-label="Backup password"
                className="h-7 text-xs bg-slate-950 border-slate-700"
                data-testid="input-backup-passphrase"
              />
              <Input
                type="password"
                value={backupPassphraseConfirm}
                onChange={(e) => setBackupPassphraseConfirm(e.target.value)}
                placeholder="Type the backup password again"
                aria-label="Confirm backup password"
                className="h-7 text-xs bg-slate-950 border-slate-700"
                data-testid="input-backup-passphrase-confirm"
              />
              <Button
                size="sm"
                variant="outline"
                onClick={handleDownloadEncryptedBackup}
                disabled={
                  busy !== null ||
                  backupPassphrase.length < 8 ||
                  backupPassphrase !== backupPassphraseConfirm
                }
                className="h-7 text-xs shrink-0"
                data-testid="button-download-encrypted-backup"
              >
                <Download className="w-3 h-3 mr-1" />
                Download backup file
              </Button>
            </div>
            {backupPassphraseConfirm.length > 0 && backupPassphrase !== backupPassphraseConfirm && (
              <p className="text-[11px] text-rose-300" role="alert">
                The two passwords do not match yet.
              </p>
            )}

            <div
              className="rounded-md border border-emerald-500/30 bg-emerald-950/25 p-3 space-y-2"
              data-testid="device-signer-next-steps"
            >
              <div className="text-xs font-semibold text-emerald-200">What to do next</div>
              <ol className="space-y-1.5 text-[11px] text-slate-200">
                <li className="flex items-start gap-2" data-testid="device-signer-step-saved" data-done={savedToDevice ? "true" : "false"}>
                  {savedToDevice ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-300 mt-0.5" /> : <span className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded-full border border-slate-500" aria-hidden="true" />}
                  <span>
                    {savedToDevice
                      ? "Your key is kept on this device, so Wave Vault can use it."
                      : "Press Remember on this device so Wave Vault can use this key on your own phone or computer."}
                  </span>
                </li>
                <li className="flex items-start gap-2" data-testid="device-signer-step-backup" data-done={backupDownloaded ? "true" : "false"}>
                  {backupDownloaded ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-300 mt-0.5" /> : <span className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded-full border border-slate-500" aria-hidden="true" />}
                  <span>
                    {backupDownloaded
                      ? "Backup file ready. Keep it and its password somewhere safe."
                      : "Choose a backup password above and press Download backup file. Without it, a lost browser means lost files."}
                  </span>
                </li>
                <li className="flex items-start gap-2" data-testid="device-signer-step-publish">
                  <span className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded-full border border-slate-500" aria-hidden="true" />
                  <span>
                    Go back to Wave Vault and press <strong>Publish my key</strong>, so people can share locked files
                    with you without pasting anything.
                  </span>
                </li>
              </ol>
              <Link
                href="/wave-vault"
                className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-emerald-400/50 bg-emerald-400/10 px-3 text-xs font-semibold text-emerald-100 hover:bg-emerald-400/20"
                data-testid="link-device-signer-to-wave-vault"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Go to Wave Vault to publish my key
              </Link>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-400" data-testid="device-signer-no-key">
            You don&apos;t have an encryption key on this device yet. Press <strong>Create my encryption key</strong>{" "}
            to make one here (it never leaves this device), or <strong>Restore from backup file</strong> if you made
            one before. <span className="text-slate-500">(ML-DSA-65 + ML-KEM-768 keypair)</span>
          </p>
        )}
      </div>

      {/* Step 2: Sign Wallet-Address-Only Transaction Intent */}
      {identity && (
        <div className="rounded-lg bg-slate-950/60 border border-slate-800 p-3.5 space-y-3">
          <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
            <Send className="w-3.5 h-3.5 text-cyan-400" />
            2. Sign Address-Only Intent on This Device
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <Label className="text-[11px] text-slate-300">Intent Type</Label>
              <select
                value={txKind}
                onChange={(e) => setTxKind(e.target.value as SelfCustodialTxKind)}
                className="w-full h-8 rounded-md bg-slate-900 border border-slate-700 px-2 text-xs text-slate-100"
              >
                <option value="transfer_intent">Transfer Intent (address-only)</option>
                <option value="proof_anchor">Proof Anchor (SHA-256 commitment)</option>
                <option value="cosign_attestation">Release Co-Sign Attestation</option>
                <option value="relay_checkpoint">Relay Checkpoint</option>
              </select>
            </div>

            <div className="space-y-1">
              <Label className="text-[11px] text-slate-300">Recipient Wallet Address (blank = self)</Label>
              <Input
                value={toAddress}
                onChange={(e) => setToAddress(e.target.value)}
                placeholder={identity.address}
                className="h-8 text-xs font-mono bg-slate-900 border-slate-700"
              />
            </div>

            {txKind === "transfer_intent" && (
              <div className="space-y-1">
                <Label className="text-[11px] text-slate-300">Amount (sats)</Label>
                <Input
                  value={amountSats}
                  onChange={(e) => setAmountSats(e.target.value.replace(/[^0-9]/g, ""))}
                  placeholder="1000"
                  className="h-8 text-xs font-mono bg-slate-900 border-slate-700"
                />
              </div>
            )}

            <div className="space-y-1">
              <Label className="text-[11px] text-slate-300">Nonce (anti-replay counter)</Label>
              <Input
                value={nonce}
                onChange={(e) => setNonce(e.target.value.replace(/[^0-9]/g, ""))}
                placeholder="0"
                className="h-8 text-xs font-mono bg-slate-900 border-slate-700"
              />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <Label className="text-[11px] text-slate-300">
                Optional Off-Chain Proof / Release SHA-256 (64 lowercase hex chars — auto-filled when a PQ memo is attached)
              </Label>
              <Input
                value={payloadHash}
                onChange={(e) => setPayloadHash(e.target.value.trim().toLowerCase())}
                disabled={attachPqMemo}
                placeholder={attachPqMemo ? "Auto-bound to the sealed memo's envelopeId" : "Leave blank or paste 64-char SHA-256 commitment"}
                className="h-8 text-xs font-mono bg-slate-900 border-slate-700 disabled:opacity-50"
              />
            </div>

            {/* Optional Post-Quantum Encrypted Memo / Invoice (WLS_PQ_ENVELOPE/2 or /1 · H/V + +k) */}
            <div className="sm:col-span-2 rounded-md bg-slate-900/75 border border-slate-800 p-3 space-y-2.5">
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={attachPqMemo}
                  onChange={(e) => setAttachPqMemo(e.target.checked)}
                  disabled={!pqIdentity}
                  data-testid="checkbox-attach-pq-memo"
                  className="rounded border-slate-600 bg-slate-950"
                />
                <FileLock2 className="w-3.5 h-3.5 text-cyan-400" />
                <span className="font-medium">
                  Attach Post-Quantum Encrypted Memo or Invoice (<span className="font-mono text-cyan-300">WLS_PQ_ENVELOPE/2</span>{" "}
                  for a version 2 key, otherwise <span className="font-mono text-cyan-300">/1</span> · H/V + +k)
                </span>
              </label>

              {attachPqMemo && pqIdentity && (
                <div className="space-y-2 pt-1 border-t border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="text-[11px] text-slate-300">
                      Recipient Public Bundle (<span className="font-mono">WLS_PQ_DEVICE_BUNDLE/2</span> or{" "}
                      <span className="font-mono">/1</span>)
                    </Label>
                    <div className="flex flex-wrap gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        try {
                          const selfBundle = toPqV2PublicBundle(await deviceIdentityV2(pqIdentity));
                          setPqRecipientBundleJson(JSON.stringify(selfBundle, null, 2));
                          setToAddress(selfBundle.address);
                        } catch (err: any) {
                          toast({ title: "Could not prepare your version 2 key", description: err?.message, variant: "destructive" });
                        }
                      }}
                      className="h-6 px-2 text-[11px] text-cyan-300 hover:text-cyan-200"
                      data-testid="button-use-own-pq-bundle-v2"
                    >
                      Use My Own v2 Bundle
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        const selfBundle = toPqPublicBundle(pqIdentity);
                        setPqRecipientBundleJson(JSON.stringify(selfBundle, null, 2));
                        setToAddress(selfBundle.address);
                      }}
                      className="h-6 px-2 text-[11px] text-cyan-300 hover:text-cyan-200"
                      data-testid="button-use-own-pq-bundle"
                    >
                      Use My Own v1 Bundle
                    </Button>
                    </div>
                  </div>
                  {(() => {
                    let detected: 1 | 2 | null = null;
                    try {
                      detected = pqRecipientBundleJson.trim() ? (pqObjectVersion(JSON.parse(pqRecipientBundleJson)) === 2 ? 2 : 1) : null;
                    } catch {
                      detected = null;
                    }
                    return detected ? (
                      <div className="text-[11px] text-slate-400" data-testid="text-pq-memo-version-plan">
                        {detected === 2
                          ? "Version 2 key detected: the memo will be sealed as WLS_PQ_ENVELOPE/2 (X-Wing) and signed as a WLS_SELF_CUSTODIAL_TX/2 intent. Relays and verifiers that only know version 1 will reject it."
                          : "Version 1 key: the memo will be sealed as WLS_PQ_ENVELOPE/1 (ML-KEM-768) on an unchanged WLS_SELF_CUSTODIAL_TX/1 intent."}
                      </div>
                    ) : null;
                  })()}
                  <textarea
                    value={pqRecipientBundleJson}
                    onChange={(e) => setPqRecipientBundleJson(e.target.value)}
                    rows={2}
                    placeholder='Paste recipient {"schema":"WLS_PQ_DEVICE_BUNDLE/1", ...} public bundle JSON...'
                    className="w-full rounded-md bg-slate-950 border border-slate-700 p-2 text-xs font-mono text-slate-200"
                    data-testid="textarea-pq-recipient-bundle"
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className="space-y-1">
                      <Label className="text-[11px] text-slate-300">Attachment Type</Label>
                      <select
                        value={pqMemoKind}
                        onChange={(e) => setPqMemoKind(e.target.value as "memo" | "invoice")}
                        className="w-full h-8 rounded-md bg-slate-950 border border-slate-700 px-2 text-xs text-slate-100"
                      >
                        <option value="memo">Private Payment Memo</option>
                        <option value="invoice">Private Invoice</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] text-slate-300">WDM Channel (0–255)</Label>
                      <Input
                        value={pqWdm}
                        onChange={(e) => setPqWdm(e.target.value.replace(/[^0-9]/g, ""))}
                        className="h-8 text-xs font-mono bg-slate-950 border-slate-700"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] text-slate-300">OAM Mode (0–49)</Label>
                      <Input
                        value={pqOam}
                        onChange={(e) => setPqOam(e.target.value.replace(/[^0-9]/g, ""))}
                        className="h-8 text-xs font-mono bg-slate-950 border-slate-700"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px] text-slate-300">
                      Encrypted Memo / Invoice Plaintext (sealed locally into H-lane with X-Wing or ML-KEM-768 + AES-256-GCM; relays never see this)
                    </Label>
                    <textarea
                      value={pqMemoText}
                      onChange={(e) => setPqMemoText(e.target.value)}
                      rows={2}
                      placeholder="Invoice #1042 — 1,000 sats for community relay bandwidth..."
                      className="w-full rounded-md bg-slate-950 border border-slate-700 p-2 text-xs text-slate-100"
                      data-testid="textarea-pq-memo-plaintext"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={handleSignIntent}
              disabled={busy !== null}
              className="h-8 text-xs bg-cyan-600 hover:bg-cyan-500 text-white"
            >
              {busy === "sign" ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5 mr-1" />}
              Sign Locally with ML-DSA-65
            </Button>

            {signedTx && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => downloadJson(`wls-tx-${signedTx.txId.slice(0, 12)}.json`, signedTx)}
                className="h-8 text-xs"
              >
                <Download className="w-3.5 h-3.5 mr-1" />
                Download Signed Envelope
              </Button>
            )}
          </div>

          {signedTx && (
            <div className="rounded-md bg-slate-900/90 border border-cyan-500/30 p-3 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-emerald-300 font-medium flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Signed Envelope Ready
                </span>
                <span className="font-mono text-[11px] text-slate-300">txId: {shortHex(signedTx.txId, 14, 6)}</span>
              </div>
              <div className="font-mono text-[11px] text-slate-300" data-testid="text-signed-memo-version">
                {signedTx.schema}
                {signedMemoVersion
                  ? ` · memo sealed with WLS_PQ_ENVELOPE/${signedMemoVersion}${signedMemoVersion === 2 ? " (X-Wing)" : " (ML-KEM-768)"}`
                  : " · no encrypted memo"}
              </div>

              {/* Direct-to-Community-Relay Multi-Node Broadcast */}
              <div className="pt-2 border-t border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label className="text-[11px] text-slate-300 flex items-center gap-1">
                    <Radio className="w-3 h-3 text-cyan-400" />
                    Direct Community Relay Broadcast ({savedRelays.length} saved locally · bypasses wnsp.io)
                  </Label>
                  {savedRelays.length > 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={handlePingRelays}
                      disabled={busy !== null}
                      className="h-6 px-2 text-[11px] text-slate-300 hover:text-white"
                    >
                      {busy === "ping" ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <RefreshCw className="w-3 h-3 mr-1" />}
                      Ping Health
                    </Button>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <Input
                    value={relayUrl}
                    onChange={(e) => setRelayUrl(e.target.value)}
                    placeholder="https://relay.example.org"
                    className="h-8 text-xs font-mono bg-slate-950 border-slate-700"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleAddRelay}
                    disabled={busy !== null || !relayUrl.trim()}
                    className="h-8 text-xs border-slate-600 text-slate-200 shrink-0"
                  >
                    <Plus className="w-3 h-3 mr-1" />
                    Save Relay
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleBroadcastToRelay}
                    disabled={busy !== null || (savedRelays.length === 0 && !relayUrl.trim())}
                    className="h-8 text-xs bg-cyan-600 hover:bg-cyan-500 text-white shrink-0"
                  >
                    {busy === "broadcast" ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Send className="w-3 h-3 mr-1" />}
                    {savedRelays.length > 1 ? `Fan-Out (${savedRelays.length})` : "Broadcast to Relay"}
                  </Button>
                </div>

                {savedRelays.length > 0 && (
                  <div className="space-y-1">
                    {savedRelays.map((u) => {
                      const h = relayHealth[u];
                      return (
                        <div
                          key={u}
                          className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-950/80 border border-slate-800 px-2.5 py-1.5 text-[11px]"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="font-mono text-slate-200 truncate">{u}</div>
                            {h && (
                              <div className={h.ok ? "text-emerald-300 font-mono text-[10px]" : "text-rose-300 text-[10px]"}>
                                {h.ok
                                  ? `${h.label || "Relay"} · mempool ${h.mempoolCount ?? 0} · blocks ${h.blockHeight ?? 0} · peers ${h.peerCount ?? 0} · ${h.latencyMs ?? 0}ms`
                                  : `Offline: ${h.error}`}
                              </div>
                            )}
                          </div>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleRemoveRelay(u)}
                            className="h-6 w-6 p-0 text-slate-400 hover:text-rose-300"
                            aria-label={`Remove ${u}`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {relayStatus && (
                  <p className={relayStatus.ok ? "text-emerald-300 text-[11px] font-medium" : "text-rose-300 text-[11px]"}>
                    {relayStatus.message}
                  </p>
                )}

                {broadcastReceipts.length > 0 && (
                  <div className="space-y-1 pt-1">
                    {broadcastReceipts.map((r) => (
                      <div
                        key={r.url}
                        className={`rounded px-2 py-1 font-mono text-[10px] border ${
                          r.ok
                            ? "bg-emerald-950/30 border-emerald-500/30 text-emerald-200"
                            : "bg-rose-950/30 border-rose-500/30 text-rose-200"
                        }`}
                      >
                        {r.url} → {r.message}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Step 3: Recipient Local Decryption & Signed -k Return Receipt */}
      {pqIdentity && (
        <div className="rounded-lg bg-slate-950/60 border border-slate-800 p-3.5 space-y-2.5" data-testid="section-device-pq-decrypt">
          <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
            <Unlock className="w-3.5 h-3.5 text-cyan-400" />
            3. Decrypt Received Private Wallet Envelope &amp; Return Signed −k Receipt
          </div>
          <p className="text-[11px] text-slate-400">
            Paste a received <span className="font-mono text-slate-200">WLS_SELF_CUSTODIAL_TX/2</span> or{" "}
            <span className="font-mono text-slate-200">/1</span> (with encrypted attachment) or a standalone{" "}
            <span className="font-mono text-slate-200">WLS_PQ_ENVELOPE/2</span> or <span className="font-mono text-slate-200">/1</span>{" "}
            to decrypt locally with your device key and sign a verifiable <span className="font-mono text-cyan-300">−k</span>{" "}
            delivery receipt.
          </p>
          <textarea
            value={decryptInput}
            onChange={(e) => setDecryptInput(e.target.value)}
            rows={3}
            placeholder="Paste a WLS_SELF_CUSTODIAL_TX/2 or /1 (with pqEnvelope), or a WLS_PQ_ENVELOPE/2 or /1 JSON addressed to this device..."
            className="w-full rounded-md bg-slate-900 border border-slate-700 p-2 text-xs font-mono text-slate-200"
            data-testid="textarea-device-pq-decrypt"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={handleDecryptEnvelope}
              disabled={busy !== null || !decryptInput.trim()}
              className="h-7 text-xs border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/10"
              data-testid="button-device-pq-decrypt"
            >
              {busy === "decrypt" ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Unlock className="w-3 h-3 mr-1" />}
              Decrypt Locally
            </Button>
            {openedPq && (
              <Button
                size="sm"
                onClick={handleGenerateReturnReceipt}
                disabled={busy !== null}
                className="h-7 text-xs bg-emerald-600 hover:bg-emerald-500 text-white"
                data-testid="button-generate-pq-receipt"
              >
                {busy === "receipt" ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <ShieldCheck className="w-3 h-3 mr-1" />}
                Sign −k Return Receipt
              </Button>
            )}
          </div>

          {decryptError && (
            <div className="rounded bg-rose-950/40 border border-rose-500/40 p-2.5 text-xs text-rose-200">
              {decryptError}
            </div>
          )}

          {openedPq && (
            <div
              className="rounded bg-cyan-950/35 border border-cyan-500/40 p-2.5 text-xs text-cyan-100 space-y-1.5"
              data-testid="result-device-pq-decrypted"
            >
              <div className="font-semibold flex items-center gap-1.5 text-cyan-200">
                <CheckCircle2 className="w-4 h-4 text-cyan-400" />
                Decrypted Locally · WLS_PQ_ENVELOPE/{openedPq.version} ·{" "}
                {formatWlsCoordinate(openedPq.opened.coordinate)} (H &amp; V Lanes Authenticated)
              </div>
              <div className="font-mono text-[11px] text-slate-300 space-y-0.5 break-all">
                <div>from: {openedPq.opened.fromAddress}</div>
                <div>envelopeId: {openedPq.opened.envelopeId}</div>
                <div>payloadSha256 (V-lane): {openedPq.opened.metadata.payloadSha256}</div>
              </div>
              <pre className="whitespace-pre-wrap break-words rounded bg-slate-950/90 border border-slate-800 p-2 font-mono text-xs text-slate-100">
                {openedPq.opened.plaintext}
              </pre>
            </div>
          )}

          {returnReceipt && (
            <div
              className="rounded bg-emerald-950/40 border border-emerald-500/40 p-2.5 text-xs text-emerald-200 space-y-1.5"
              data-testid="result-device-pq-receipt"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  Signed −k Return Receipt Ready ({formatWlsCoordinate(returnReceipt.coordinate)})
                </span>
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      navigator.clipboard?.writeText(JSON.stringify(returnReceipt, null, 2));
                      toast({ title: "Copied signed −k receipt JSON" });
                    }}
                    className="h-6 px-2 text-[11px] border-emerald-500/40 text-emerald-200"
                  >
                    <Copy className="w-3 h-3 mr-1" />
                    Copy JSON
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      downloadJson(`wls-pq-receipt-${returnReceipt.receiptId.slice(0, 12)}.json`, returnReceipt)
                    }
                    className="h-6 px-2 text-[11px] border-emerald-500/40 text-emerald-200"
                  >
                    <Download className="w-3 h-3 mr-1" />
                    Download
                  </Button>
                </div>
              </div>
              <div className="font-mono text-[11px] text-emerald-100/90 break-all space-y-0.5">
                <div>receiptId: {returnReceipt.receiptId}</div>
                <div>ackedEnvelopeId: {returnReceipt.ackedEnvelopeId}</div>
                <div>from (recipient): {returnReceipt.fromAddress} → to (sender): {returnReceipt.toAddress}</div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Step 4: 100% Offline Envelope, PQ Envelope, Receipt & Sealed Block Verifier */}
      <div className="rounded-lg bg-slate-950/60 border border-slate-800 p-3.5 space-y-2.5">
        <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          4. Verify Any Signed Intent, PQ Envelope, −k Receipt, or Sealed Block 100% Offline
        </div>
        <textarea
          value={verifyInput}
          onChange={(e) => setVerifyInput(e.target.value)}
          rows={3}
          placeholder="Paste a WLS_SELF_CUSTODIAL_TX/1 or /2, WLS_PQ_ENVELOPE/1 or /2, WLS_PQ_RECEIPT/1 or /2, WLS_PQ_DEVICE_BUNDLE/1 or /2, or WLS_RELAY_BLOCK/1 JSON..."
          className="w-full rounded-md bg-slate-900 border border-slate-700 p-2 text-xs font-mono text-slate-200"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={handleVerifyOffline}
            disabled={busy !== null || !verifyInput.trim()}
            className="h-7 text-xs border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10"
          >
            {busy === "verify" ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <ShieldCheck className="w-3 h-3 mr-1" />}
            Verify Offline (Zero Network)
          </Button>
          <span className="text-[11px] text-slate-400">
            Run your own tiny community relay with{" "}
            <code className="text-cyan-300">node scripts/wls-community-relay/relay.mjs</code>
          </span>
        </div>

        {verifyResult && (
          <div className="rounded bg-emerald-950/40 border border-emerald-500/40 p-2.5 text-xs text-emerald-200 space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              Valid ML-DSA-65 Device Signature (Verified Offline)
            </div>
            <div className="font-mono text-[11px] text-emerald-100/90 space-y-0.5 break-all">
              <div>schema: {verifyResult.schema}</div>
              <div>txId: {verifyResult.txId}</div>
              <div>from: {verifyResult.fromAddress} → to: {verifyResult.toAddress}</div>
              <div>kind: {verifyResult.kind} · amount: {verifyResult.amountSats} sats · nonce: {verifyResult.nonce}</div>
              {verifyResult.pqEnvelope && (
                <div>
                  pqEnvelope: VERIFIED OPAQUE · WLS_PQ_ENVELOPE/{verifyResult.pqEnvelope.version} ·{" "}
                  {formatWlsCoordinate(verifyResult.pqEnvelope.coordinate)} ·{" "}
                  envelopeId {shortHex(verifyResult.pqEnvelope.envelopeId, 14, 6)}
                </div>
              )}
            </div>
          </div>
        )}
        {verifyPqOuterResult && (
          <div className="rounded bg-emerald-950/40 border border-emerald-500/40 p-2.5 text-xs text-emerald-200 space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              Valid WLS_PQ_ENVELOPE/{"version" in verifyPqOuterResult ? verifyPqOuterResult.version : 1} Outer Signature &amp; H/V Coordinates (Verified Offline)
            </div>
            <div className="font-mono text-[11px] text-emerald-100/90 space-y-0.5 break-all">
              <div>envelopeId: {verifyPqOuterResult.envelopeId}</div>
              <div>from: {verifyPqOuterResult.fromAddress} → to: {verifyPqOuterResult.toAddress}</div>
              <div>coordinate: {formatWlsCoordinate(verifyPqOuterResult.coordinate)} · mode: {verifyPqOuterResult.mode}</div>
              <div data-testid="text-verify-pq-envelope-version">{"version" in verifyPqOuterResult ? "version 2 · X-Wing (ML-KEM-768 + X25519)" : "version 1 · ML-KEM-768"}</div>
            </div>
          </div>
        )}
        {verifyPqReceiptResult && (
          <div className="rounded bg-emerald-950/40 border border-emerald-500/40 p-2.5 text-xs text-emerald-200 space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              Valid WLS_PQ_RECEIPT/{"version" in verifyPqReceiptResult ? verifyPqReceiptResult.version : 1} Signed −k Return Receipt (Verified Offline)
            </div>
            <div className="font-mono text-[11px] text-emerald-100/90 space-y-0.5 break-all">
              <div>receiptId: {verifyPqReceiptResult.receiptId}</div>
              <div>ackedEnvelopeId: {verifyPqReceiptResult.ackedEnvelopeId}</div>
              <div>coordinate: {formatWlsCoordinate(verifyPqReceiptResult.coordinate)} · epoch {verifyPqReceiptResult.ackedEpoch} → {verifyPqReceiptResult.nextEpoch}</div>
            </div>
          </div>
        )}
        {verifyPqBundleResult && (
          <div className="rounded bg-emerald-950/40 border border-emerald-500/40 p-2.5 text-xs text-emerald-200 space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              {verifyPqBundleResult.version === 2
                ? "Valid WLS_PQ_DEVICE_BUNDLE/2 Paired ML-DSA-65 + X-Wing (ML-KEM-768 + X25519) Public Bundle"
                : "Valid WLS_PQ_DEVICE_BUNDLE/1 Paired ML-DSA-65 + ML-KEM-768 Public Bundle"}
            </div>
            <div className="font-mono text-[11px] text-emerald-100/90 space-y-0.5 break-all">
              <div>address: {verifyPqBundleResult.address}</div>
              <div>signerKeyId: {shortHex(verifyPqBundleResult.signerKeyId, 16, 8)} · kemKeyId: {shortHex(verifyPqBundleResult.kemKeyId, 16, 8)}</div>
            </div>
          </div>
        )}
        {verifyBlockResult && (
          <div className="rounded bg-emerald-950/40 border border-emerald-500/40 p-2.5 text-xs text-emerald-200 space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <Blocks className="w-4 h-4 text-emerald-400" />
              Valid Sealed Relay Block #{verifyBlockResult.height} (All {verifyBlockResult.txCount} Tx + Sealer Verified Offline)
            </div>
            <div className="font-mono text-[11px] text-emerald-100/90 space-y-0.5">
              <div>blockHash: {shortHex(verifyBlockResult.blockHash, 16, 8)}</div>
              <div>merkleRoot: {shortHex(verifyBlockResult.merkleRoot, 16, 8)}</div>
              <div>sealer: {verifyBlockResult.sealerAddress}</div>
              {verifyBlockResult.pqEnvelopeCount > 0 && (
                <div>pqEnvelopes: {verifyBlockResult.pqEnvelopeCount} opaque WLS_PQ_ENVELOPE/1 or /2 attachment(s) verified</div>
              )}
            </div>
          </div>
        )}
        {verifyError && (
          <div className="rounded bg-rose-950/40 border border-rose-500/40 p-2.5 text-xs text-rose-200">
            Verification failed: {verifyError}
          </div>
        )}
      </div>
      {/* Step 4: On-Device Private Vault Record Envelope (WLS_PQ_ENVELOPE/1) */}
      {identity && (
        <div className="rounded-lg bg-slate-950/60 border border-slate-800 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-cyan-400" />
              4. Private Vault Record Envelope (ML-KEM-768 + Ψ-Bound)
            </div>
            <span className="font-mono text-[11px] text-cyan-300">{formatPsiCoordinate(psiCoord)}</span>
          </div>
          <p className="text-[11px] text-slate-400">
            Lock private records on this device before storage using <span className="font-mono text-slate-200">WLS_PQ_ENVELOPE/1</span>.
            Only your device&apos;s ML-KEM-768 key can open it; any tampered Ψ coordinate fails decryption immediately.
          </p>
          <textarea
            value={vaultPlaintext}
            onChange={(e) => setVaultPlaintext(e.target.value)}
            rows={2}
            placeholder="Enter private note or JSON record to seal on this device..."
            className="w-full rounded-md bg-slate-900 border border-slate-700 p-2 text-xs font-mono text-slate-200"
            data-testid="input-private-vault-plaintext"
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={handleSealPrivateVault}
              disabled={busy !== null || !vaultPlaintext.trim()}
              className="h-7 text-xs border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/10"
              data-testid="button-seal-private-vault"
            >
              {busy === "vault_seal" ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Lock className="w-3 h-3 mr-1" />}
              Seal Locally (WLS_PQ_ENVELOPE/1)
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={handleOpenPrivateVault}
              disabled={busy !== null || !vaultEnvelopeJson.trim()}
              className="h-7 text-xs border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10"
              data-testid="button-open-private-vault"
            >
              {busy === "vault_open" ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <ShieldCheck className="w-3 h-3 mr-1" />}
              Open Envelope Locally
            </Button>
            {vaultEnvelopeJson.trim() && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  try {
                    downloadJson(`wls-vault-${identity.address.slice(0, 12)}.json`, JSON.parse(vaultEnvelopeJson));
                  } catch {
                    toast({ title: "Invalid envelope JSON", variant: "destructive" });
                  }
                }}
                className="h-7 text-xs text-slate-300 hover:text-white"
              >
                <Download className="w-3 h-3 mr-1" />
                Download Envelope
              </Button>
            )}
          </div>
          <textarea
            value={vaultEnvelopeJson}
            onChange={(e) => setVaultEnvelopeJson(e.target.value)}
            rows={3}
            placeholder='Sealed WLS_PQ_ENVELOPE/1 JSON appears here (or paste one to open with your device key)...'
            className="w-full rounded-md bg-slate-900 border border-slate-700 p-2 text-xs font-mono text-slate-200"
            data-testid="input-private-vault-envelope"
          />
          {vaultOpened && (
            <div className="rounded bg-emerald-950/40 border border-emerald-500/40 p-2.5 text-xs text-emerald-200 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                Decrypted &amp; Verified Offline ({formatPsiCoordinate(vaultOpened.coordinate)})
              </div>
              <div className="font-mono text-[11px] text-emerald-100/90 break-all whitespace-pre-wrap">
                {vaultOpened.plaintext}
              </div>
            </div>
          )}
          {vaultError && (
            <div className="rounded bg-rose-950/40 border border-rose-500/40 p-2.5 text-xs text-rose-200">
              Vault envelope error: {vaultError}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
