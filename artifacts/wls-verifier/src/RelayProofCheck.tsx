import { useState, type ChangeEvent } from "react";
import {
  verifySelfCustodialTx,
  verifyRelayBlock,
  decryptDeviceKeyBackup,
  detectAccidentalSecretMaterial,
  RELAY_BLOCK_SCHEMA,
  MAX_RELAY_BLOCK_BYTES,
  SELF_CUSTODIAL_SCHEME,
  SELF_CUSTODIAL_CUSTODY,
  type VerifiedSelfCustodialTx,
  type VerifiedRelayBlock,
  type DeviceIdentity,
} from "../../../shared/wls-self-custodial-tx";
import {
  verifyPqEnvelopeOuter,
  verifyPqReturnReceiptOffline,
  verifyPqPublicBundle,
  openPqEnvelope,
  createOneshotReturnReceipt,
  formatWlsCoordinate,
  WLS_PQ_ENVELOPE_SCHEMA,
  WLS_PQ_RECEIPT_SCHEMA,
  WLS_PQ_BUNDLE_SCHEMA,
  WLS_PQ_KEM_SCHEME,
  type PqDeviceIdentity,
  type SignedPqEnvelope,
  type VerifiedPqEnvelopeOuter,
  type VerifiedPqReturnReceipt,
  type OpenedPqEnvelope,
  type SignedPqReturnReceipt,
} from "../../../shared/wls-pq-envelope";
import {
  verifyPqV2EnvelopeOuter,
  verifyPqV2ReturnReceiptOffline,
  verifyPqV2PublicBundle,
  openPqV2Envelope,
  createPqV2OneshotReturnReceipt,
  WLS_PQ_ENVELOPE_V2_SCHEMA,
  WLS_PQ_RECEIPT_V2_SCHEMA,
  WLS_PQ_BUNDLE_V2_SCHEMA,
  XWING_DRAFT,
  type SignedPqV2Envelope,
  type VerifiedPqV2EnvelopeOuter,
  type VerifiedPqV2ReturnReceipt,
  type OpenedPqV2Envelope,
  type SignedPqV2ReturnReceipt,
} from "../../../shared/wls-pq-envelope-v2";
import {
  deviceIdentityV2,
  verifyPrivateVaultRecipientKeyWrapV2Outer,
  PRIVATE_VAULT_KEY_WRAP_V2_SCHEMA,
  type PrivateVaultRecipientKeyWrapV2,
} from "../../../shared/wave-vault-pq-v2";

const MAX_UPLOAD_BYTES = MAX_RELAY_BLOCK_BYTES;
const HEX64_RE = /^[a-f0-9]{64}$/;

interface VerifiedBundleResult {
  ok: true;
  version: 1 | 2;
  address: string;
  signerKeyId: string;
  kemKeyId: string;
}

type AnyVerifiedOuter = VerifiedPqEnvelopeOuter | VerifiedPqV2EnvelopeOuter;
type AnyVerifiedReceipt = VerifiedPqReturnReceipt | VerifiedPqV2ReturnReceipt;
type AnyEnvelope = SignedPqEnvelope | SignedPqV2Envelope;
type AnyOpened = OpenedPqEnvelope | OpenedPqV2Envelope;
type AnySignedReceipt = SignedPqReturnReceipt | SignedPqV2ReturnReceipt;

/** Version 2 results carry `version: 2`; version 1 results have no version field. */
const versionOf = (value: object): 1 | 2 => ("version" in value && value.version === 2 ? 2 : 1);

function toPqIdentity(id: DeviceIdentity): PqDeviceIdentity | null {
  if (!id.kemPublicKey || !id.kemSecretKey || !id.kemKeyId) return null;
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
    bundleSignature: id.bundleSignature ?? "",
    secretKey: id.secretKey,
    kemSecretKey: id.kemSecretKey,
  };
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

export function RelayProofCheck() {
  const [rawJson, setRawJson] = useState("");
  const [expectedParent, setExpectedParent] = useState("");
  const [busy, setBusy] = useState(false);
  const [txResult, setTxResult] = useState<VerifiedSelfCustodialTx | null>(null);
  const [blockResult, setBlockResult] = useState<VerifiedRelayBlock | null>(null);
  const [pqOuterResult, setPqOuterResult] = useState<AnyVerifiedOuter | null>(null);
  const [pqReceiptResult, setPqReceiptResult] = useState<AnyVerifiedReceipt | null>(null);
  const [pqBundleResult, setPqBundleResult] = useState<VerifiedBundleResult | null>(null);
  const [vaultWrapResult, setVaultWrapResult] = useState<PrivateVaultRecipientKeyWrapV2 | null>(null);
  const [inspectableEnvelope, setInspectableEnvelope] = useState<AnyEnvelope | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Optional local-only recipient decryption state (strictly in-memory, never persisted)
  const [showDecrypt, setShowDecrypt] = useState(false);
  const [keyBackupJson, setKeyBackupJson] = useState("");
  const [keyPassphrase, setKeyPassphrase] = useState("");
  const [decryptBusy, setDecryptBusy] = useState(false);
  const [decryptError, setDecryptError] = useState<string | null>(null);
  const [openedEnvelope, setOpenedEnvelope] = useState<AnyOpened | null>(null);
  const [generatedReceipt, setGeneratedReceipt] = useState<AnySignedReceipt | null>(null);

  function resetDecryptState() {
    setShowDecrypt(false);
    setKeyBackupJson("");
    setKeyPassphrase("");
    setDecryptError(null);
    setOpenedEnvelope(null);
    setGeneratedReceipt(null);
  }

  async function verifyText(source: string) {
    setBusy(true);
    setTxResult(null);
    setBlockResult(null);
    setPqOuterResult(null);
    setPqReceiptResult(null);
    setPqBundleResult(null);
    setVaultWrapResult(null);
    setInspectableEnvelope(null);
    setError(null);
    resetDecryptState();
    try {
      const secretWarning = detectAccidentalSecretMaterial(source);
      if (secretWarning) {
        setRawJson("");
        throw new Error(secretWarning);
      }
      if (!source.trim()) {
        throw new Error("The file or text is empty. Choose a .json proof file or paste its JSON contents.");
      }
      let parsed;
      try {
        parsed = JSON.parse(source);
      } catch {
        throw new Error(
          "This is not valid JSON. Choose a .json envelope, receipt, bundle or sealed relay block (not a .wlsproof, image or other file).",
        );
      }
      if (parsed && typeof parsed === "object" && parsed.schema === RELAY_BLOCK_SCHEMA) {
        const parentTrimmed = expectedParent.trim().toLowerCase();
        if (parentTrimmed && !HEX64_RE.test(parentTrimmed)) {
          throw new Error("Expected parent block hash must be 64 lowercase hex characters (or leave blank).");
        }
        const verified = await verifyRelayBlock(
          parsed,
          parentTrimmed ? { expectedPreviousBlockHash: parentTrimmed } : undefined,
        );
        setBlockResult(verified);
      } else if (parsed && typeof parsed === "object" && parsed.schema === WLS_PQ_ENVELOPE_SCHEMA) {
        const verified = await verifyPqEnvelopeOuter(parsed);
        setPqOuterResult(verified);
        if (parsed.mode === "oneshot") {
          setInspectableEnvelope(parsed as SignedPqEnvelope);
        }
      } else if (parsed && typeof parsed === "object" && parsed.schema === WLS_PQ_RECEIPT_SCHEMA) {
        const verified = await verifyPqReturnReceiptOffline(parsed);
        setPqReceiptResult(verified);
      } else if (parsed && typeof parsed === "object" && parsed.schema === WLS_PQ_BUNDLE_SCHEMA) {
        const verified = await verifyPqPublicBundle(parsed);
        setPqBundleResult({ ...verified, version: 1 });
      } else if (parsed && typeof parsed === "object" && parsed.schema === WLS_PQ_ENVELOPE_V2_SCHEMA) {
        const verified = await verifyPqV2EnvelopeOuter(parsed);
        setPqOuterResult(verified);
        if (parsed.mode === "oneshot") {
          setInspectableEnvelope(parsed as SignedPqV2Envelope);
        }
      } else if (parsed && typeof parsed === "object" && parsed.schema === WLS_PQ_RECEIPT_V2_SCHEMA) {
        const verified = await verifyPqV2ReturnReceiptOffline(parsed);
        setPqReceiptResult(verified);
      } else if (parsed && typeof parsed === "object" && parsed.schema === WLS_PQ_BUNDLE_V2_SCHEMA) {
        const verified = await verifyPqV2PublicBundle(parsed);
        setPqBundleResult({ ok: true, version: 2, address: verified.address, signerKeyId: verified.signerKeyId, kemKeyId: verified.kemKeyId });
      } else if (parsed && typeof parsed === "object" && parsed.schema === PRIVATE_VAULT_KEY_WRAP_V2_SCHEMA) {
        setVaultWrapResult(await verifyPrivateVaultRecipientKeyWrapV2Outer(parsed));
      } else {
        const verified = await verifySelfCustodialTx(parsed);
        setTxResult(verified);
        if (verified.pqEnvelope && parsed?.pqEnvelope?.mode === "oneshot") {
          // /1 intents carry WLS_PQ_ENVELOPE/1; /2 intents carry WLS_PQ_ENVELOPE/2 (already checked above).
          setInspectableEnvelope(
            verified.pqEnvelope.version === 2
              ? (parsed.pqEnvelope as SignedPqV2Envelope)
              : (parsed.pqEnvelope as SignedPqEnvelope),
          );
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not verify this envelope, receipt, or sealed relay block.");
    } finally {
      setBusy(false);
    }
  }

  async function handleFilePick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      setError("File exceeds the 8 MiB local verification limit.");
      return;
    }
    const text = await file.text();
    setRawJson(text);
    await verifyText(text);
  }

  async function handleKeyBackupPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setDecryptError("Key backup file should be under 1 MiB.");
      return;
    }
    const text = await file.text();
    if (!text.trim()) {
      setKeyBackupJson("");
      setDecryptError("The selected key backup file is empty. Choose your encrypted .wlskey.json backup.");
      return;
    }
    setKeyBackupJson(text);
    setDecryptError(null);
  }

  async function handleLocalDecrypt(generateReceiptToo: boolean) {
    if (!inspectableEnvelope) return;
    setDecryptBusy(true);
    setDecryptError(null);
    setOpenedEnvelope(null);
    setGeneratedReceipt(null);
    try {
      let parsedBackup;
      try {
        parsedBackup = JSON.parse(keyBackupJson);
      } catch {
        throw new Error("The key backup is not valid JSON. Choose your encrypted .wlskey.json backup file.");
      }
      const restored = await decryptDeviceKeyBackup(parsedBackup, keyPassphrase);
      if (inspectableEnvelope.schema === WLS_PQ_ENVELOPE_V2_SCHEMA) {
        // Version 2: the X-Wing key is derived from the backed-up device signing key.
        const v2Id = await deviceIdentityV2(restored);
        const opened = await openPqV2Envelope(inspectableEnvelope, v2Id);
        setOpenedEnvelope(opened);
        if (generateReceiptToo) setGeneratedReceipt(await createPqV2OneshotReturnReceipt(v2Id, opened));
      } else {
        const pqId = toPqIdentity(restored);
        if (!pqId) {
          throw new Error(
            "This .wlskey.json backup only contains a legacy ML-DSA-65 signing key (no paired ML-KEM-768 decryption key).",
          );
        }
        const opened = await openPqEnvelope(inspectableEnvelope, pqId);
        setOpenedEnvelope(opened);
        if (generateReceiptToo) {
          const receipt = await createOneshotReturnReceipt(pqId, opened);
          setGeneratedReceipt(receipt);
        }
      }
      // Clear passphrase from React state immediately after in-memory decrypt
      setKeyPassphrase("");
    } catch (e) {
      setDecryptError(e instanceof Error ? e.message : "Could not decrypt this envelope locally.");
    } finally {
      setDecryptBusy(false);
    }
  }

  return (
    <section
      id="relay-proof-check"
      className="mt-5 border border-card-border bg-card p-4 sm:p-5"
      aria-label="Verify self-custodial intents, PQ envelopes, receipts, and sealed community relay blocks offline"
      data-testid="section-relay-proof-check"
    >
      <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
        10 / Self-Custodial Intents, PQ Envelopes &amp; Sealed Relay Blocks · 100% Offline
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Verify any device-signed <strong>WLS_SELF_CUSTODIAL_TX/1</strong> or <strong>/2</strong> intent,{" "}
        <strong>WLS_PQ_ENVELOPE/1</strong> encrypted envelope, <strong>WLS_PQ_RECEIPT/1</strong>{" "}
        <span className="font-mono">-k</span> return receipt, <strong>WLS_PQ_DEVICE_BUNDLE/1</strong> public bundle, or
        hash-chained <strong>WLS_RELAY_BLOCK/1</strong> sealed block directly in this browser — zero network calls, zero
        cookies, zero wnsp.io dependency. Version 2 (<strong>WLS_PQ_ENVELOPE/2</strong>, <strong>WLS_PQ_RECEIPT/2</strong>,{" "}
        <strong>WLS_PQ_DEVICE_BUNDLE/2</strong>, <strong>WLS_PQ_VAULT_KEY_WRAP/2</strong>, and payment memos on{" "}
        <strong>WLS_SELF_CUSTODIAL_TX/2</strong> intents) uses X-Wing (ML-KEM-768 + X25519,{" "}
        {XWING_DRAFT}) and base64url fields.
      </p>

      <div className="mt-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex min-h-11 cursor-pointer items-center border border-input bg-card px-4 text-sm font-medium hover:border-foreground">
            Choose JSON file (.json)
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleFilePick(e)}
              className="sr-only"
              data-testid="input-relay-proof-file"
            />
          </label>
          <button
            type="button"
            disabled={busy || !rawJson.trim()}
            onClick={() => void verifyText(rawJson)}
            data-testid="button-verify-relay-proof"
            className="min-h-11 border border-primary bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
          >
            {busy ? "Verifying…" : "Verify offline"}
          </button>
          {(rawJson || txResult || blockResult || pqOuterResult || pqReceiptResult || pqBundleResult || vaultWrapResult || error) && (
            <button
              type="button"
              onClick={() => {
                setRawJson("");
                setExpectedParent("");
                setTxResult(null);
                setBlockResult(null);
                setPqOuterResult(null);
                setPqReceiptResult(null);
                setPqBundleResult(null);
                setVaultWrapResult(null);
                setInspectableEnvelope(null);
                setError(null);
                resetDecryptState();
              }}
              className="min-h-11 border border-input bg-card px-3 text-sm font-medium"
            >
              Clear
            </button>
          )}
        </div>

        <div>
          <label htmlFor="relay-parent-hash" className="block font-mono text-[11px] text-muted-foreground">
            Optional expected parent blockHash (64 hex chars — verifies chain continuity for sealed blocks)
          </label>
          <input
            id="relay-parent-hash"
            type="text"
            value={expectedParent}
            onChange={(e) => setExpectedParent(e.target.value)}
            placeholder="Leave blank, or paste 64-char parent blockHash (64 zeros for height 0)"
            className="mt-1 w-full border border-input bg-background px-2.5 py-2 font-mono text-xs"
          />
        </div>

        <textarea
          value={rawJson}
          onChange={(e) => setRawJson(e.target.value)}
          rows={4}
          data-testid="textarea-relay-proof-json"
          placeholder="Paste a WLS_SELF_CUSTODIAL_TX/1 or /2 intent, WLS_PQ_ENVELOPE/1 or /2, WLS_PQ_RECEIPT/1 or /2 (-k), WLS_PQ_DEVICE_BUNDLE/1 or /2, WLS_PQ_VAULT_KEY_WRAP/2, or WLS_RELAY_BLOCK/1 JSON..."
          className="w-full border border-input bg-background p-2.5 font-mono text-xs"
        />

        {txResult && (
          <div
            role="status"
            data-testid="result-relay-tx-valid"
            className="border-l-4 border-primary bg-primary/5 p-3 text-xs space-y-1"
          >
            <div className="font-semibold text-foreground">
              PASS · Valid ML-DSA-65 Self-Custodial Device Signature (Verified Offline)
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono break-all">
              <dt className="text-muted-foreground">Schema</dt><dd data-testid="text-relay-tx-schema">{txResult.schema}</dd>
              <dt className="text-muted-foreground">txId</dt><dd>{txResult.txId}</dd>
              <dt className="text-muted-foreground">From</dt><dd>{txResult.fromAddress}</dd>
              <dt className="text-muted-foreground">To</dt><dd>{txResult.toAddress}</dd>
              <dt className="text-muted-foreground">Kind / Amount</dt>
              <dd>{txResult.kind} · {txResult.amountSats} sats · nonce {txResult.nonce}</dd>
              {txResult.pqEnvelope && (
                <>
                  <dt className="text-muted-foreground">PQ Envelope</dt>
                  <dd>
                    VERIFIED OPAQUE · WLS_PQ_ENVELOPE/{txResult.pqEnvelope.version} ·{" "}
                    {formatWlsCoordinate(txResult.pqEnvelope.coordinate)} (H/V lanes bound) ·{" "}
                    envelopeId {txResult.pqEnvelope.envelopeId}
                  </dd>
                </>
              )}
            </dl>
          </div>
        )}

        {pqOuterResult && (
          <div
            role="status"
            data-testid="result-pq-envelope-valid"
            className="border-l-4 border-primary bg-primary/5 p-3 text-xs space-y-1"
          >
            <div className="font-semibold text-foreground">
              PASS · Valid WLS_PQ_ENVELOPE/{versionOf(pqOuterResult)} Outer Signature &amp; H/V Coordinate Binding (Verified Offline)
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono break-all">
              <dt className="text-muted-foreground">envelopeId</dt><dd>{pqOuterResult.envelopeId}</dd>
              <dt className="text-muted-foreground">From</dt><dd>{pqOuterResult.fromAddress}</dd>
              <dt className="text-muted-foreground">To</dt><dd>{pqOuterResult.toAddress}</dd>
              <dt className="text-muted-foreground">Coordinate</dt>
              <dd>{formatWlsCoordinate(pqOuterResult.coordinate)} · mode {pqOuterResult.mode} · epoch {pqOuterResult.epoch} / #{pqOuterResult.counter}</dd>
              <dt className="text-muted-foreground">Recipient KEM</dt><dd>{pqOuterResult.recipientKemKeyId}</dd>
              <dt className="text-muted-foreground">Key agreement</dt>
              <dd data-testid="text-pq-envelope-version">{versionOf(pqOuterResult) === 2 ? `version 2 · X-Wing (ML-KEM-768 + X25519, ${XWING_DRAFT})` : "version 1 · ML-KEM-768"}</dd>
            </dl>
          </div>
        )}

        {pqReceiptResult && (
          <div
            role="status"
            data-testid="result-pq-receipt-valid"
            className="border-l-4 border-primary bg-primary/5 p-3 text-xs space-y-1"
          >
            <div className="font-semibold text-foreground">
              PASS · Valid WLS_PQ_RECEIPT/{versionOf(pqReceiptResult)} Signed Return (-k) Receipt (Verified Offline)
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono break-all">
              <dt className="text-muted-foreground">receiptId</dt><dd>{pqReceiptResult.receiptId}</dd>
              <dt className="text-muted-foreground">Acked Envelope</dt><dd>{pqReceiptResult.ackedEnvelopeId}</dd>
              <dt className="text-muted-foreground">Recipient (Signer)</dt><dd>{pqReceiptResult.fromAddress}</dd>
              <dt className="text-muted-foreground">Original Sender</dt><dd>{pqReceiptResult.toAddress}</dd>
              <dt className="text-muted-foreground">Coordinate</dt>
              <dd>{formatWlsCoordinate(pqReceiptResult.coordinate)} · epoch {pqReceiptResult.ackedEpoch} → {pqReceiptResult.nextEpoch}</dd>
              <dt className="text-muted-foreground">Received At</dt><dd>{pqReceiptResult.receivedAt}</dd>
              <dt className="text-muted-foreground">Transcript</dt>
              <dd data-testid="text-pq-receipt-transcript">
                {pqReceiptResult.transcriptConfirmation
                  ? `confirmation present (signed): ${pqReceiptResult.transcriptConfirmation} — only the original sender, who holds the epoch key, can check it against the frames it sent`
                  : "unconfirmed (older or one-shot receipt): no transcript confirmation, so the frames received in this epoch are not confirmed"}
              </dd>
            </dl>
          </div>
        )}

        {pqBundleResult && (
          <div
            role="status"
            data-testid="result-pq-bundle-valid"
            className="border-l-4 border-primary bg-primary/5 p-3 text-xs space-y-1"
          >
            <div className="font-semibold text-foreground">
              {pqBundleResult.version === 2
                ? "PASS · Valid WLS_PQ_DEVICE_BUNDLE/2 Paired ML-DSA-65 + X-Wing (ML-KEM-768 + X25519) Public Bundle"
                : "PASS · Valid WLS_PQ_DEVICE_BUNDLE/1 Paired ML-DSA-65 + ML-KEM-768 Public Bundle"}
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono break-all">
              <dt className="text-muted-foreground">Address</dt><dd>{pqBundleResult.address}</dd>
              <dt className="text-muted-foreground">ML-DSA-65 Key ID</dt><dd>{pqBundleResult.signerKeyId}</dd>
              <dt className="text-muted-foreground">{pqBundleResult.version === 2 ? "X-Wing Key ID" : "ML-KEM-768 Key ID"}</dt><dd>{pqBundleResult.kemKeyId}</dd>
            </dl>
          </div>
        )}

        {vaultWrapResult && (
          <div
            role="status"
            data-testid="result-vault-key-wrap-v2-valid"
            className="border-l-4 border-primary bg-primary/5 p-3 text-xs space-y-1"
          >
            <div className="font-semibold text-foreground">
              PASS · Valid WLS_PQ_VAULT_KEY_WRAP/2 Owner Signature &amp; Coordinate Binding (Verified Offline)
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono break-all">
              <dt className="text-muted-foreground">wrapId</dt><dd>{vaultWrapResult.wrapId}</dd>
              <dt className="text-muted-foreground">Owner</dt><dd>{vaultWrapResult.ownerAddress}</dd>
              <dt className="text-muted-foreground">Recipient</dt><dd>{vaultWrapResult.recipientAddress}</dd>
              <dt className="text-muted-foreground">Coordinate</dt><dd>{formatWlsCoordinate(vaultWrapResult.coordinate)} · {vaultWrapResult.wrapMode}</dd>
              <dt className="text-muted-foreground">Recipient X-Wing</dt><dd>{vaultWrapResult.recipientKemKeyId}</dd>
            </dl>
          </div>
        )}

        {blockResult && (
          <div
            role="status"
            data-testid="result-relay-block-valid"
            className="border-l-4 border-primary bg-primary/5 p-3 text-xs space-y-1"
          >
            <div className="font-semibold text-foreground">
              PASS · Valid Sealed Relay Block #{blockResult.height} (All {blockResult.txCount} Tx + Sealer Verified Offline)
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono break-all">
              <dt className="text-muted-foreground">blockHash</dt><dd>{blockResult.blockHash}</dd>
              <dt className="text-muted-foreground">previousBlockHash</dt><dd>{blockResult.previousBlockHash}</dd>
              <dt className="text-muted-foreground">merkleRoot</dt><dd>{blockResult.merkleRoot}</dd>
              <dt className="text-muted-foreground">Sealer</dt><dd>{blockResult.sealerAddress}</dd>
              <dt className="text-muted-foreground">Sealed at</dt><dd>{blockResult.sealedAt}</dd>
              {blockResult.pqEnvelopeCount > 0 && (
                <>
                  <dt className="text-muted-foreground">PQ Attachments</dt>
                  <dd>{blockResult.pqEnvelopeCount} opaque WLS_PQ_ENVELOPE/1 or /2 attachment(s) verified outer-only</dd>
                </>
              )}
            </dl>
          </div>
        )}

        {/* Optional local-only recipient decryption panel for verified oneshot PQ envelopes */}
        {inspectableEnvelope && (
          <div className="border border-border bg-background/60 p-3 text-xs space-y-2" data-testid="section-local-pq-decrypt">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-foreground">
                Recipient-only local decryption (optional · stays in this browser, zero network)
              </span>
              <button
                type="button"
                onClick={() => setShowDecrypt((v) => !v)}
                data-testid="button-toggle-local-decrypt"
                className="min-h-9 border border-input bg-card px-3 text-xs font-medium hover:border-foreground"
              >
                {showDecrypt ? "Hide local decryption" : "Decrypt as recipient"}
              </button>
            </div>

            {showDecrypt && (
              <div className="space-y-2 pt-1 border-t border-border">
                <p className="text-muted-foreground">
                  Load your encrypted <strong>.wlskey.json</strong> backup (containing your paired ML-KEM-768 key) and
                  enter your backup passphrase. Decryption runs strictly in memory and is never stored or transmitted.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex min-h-9 cursor-pointer items-center border border-input bg-card px-3 text-xs font-medium hover:border-foreground">
                    Choose .wlskey.json backup
                    <input
                      type="file"
                      accept=".json,.wlskey.json,application/json"
                      onChange={(e) => void handleKeyBackupPick(e)}
                      className="sr-only"
                      data-testid="input-local-decrypt-key-file"
                    />
                  </label>
                  {keyBackupJson && (
                    <span className="font-mono text-[11px] text-muted-foreground">Backup loaded in memory</span>
                  )}
                </div>
                <textarea
                  value={keyBackupJson}
                  onChange={(e) => setKeyBackupJson(e.target.value)}
                  rows={2}
                  placeholder='Or paste your encrypted {"schema":"WLS_DEVICE_KEY_BACKUP/1", ...} backup JSON here'
                  className="w-full border border-input bg-background p-2 font-mono text-xs"
                  data-testid="textarea-local-decrypt-backup"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    value={keyPassphrase}
                    onChange={(e) => setKeyPassphrase(e.target.value)}
                    placeholder="Backup passphrase"
                    className="min-w-[200px] flex-1 border border-input bg-background px-2.5 py-1.5 font-mono text-xs"
                    data-testid="input-local-decrypt-passphrase"
                  />
                  <button
                    type="button"
                    disabled={decryptBusy || !keyBackupJson.trim() || !keyPassphrase}
                    onClick={() => void handleLocalDecrypt(false)}
                    data-testid="button-run-local-decrypt"
                    className="min-h-9 border border-primary bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
                  >
                    {decryptBusy ? "Decrypting…" : "Decrypt locally"}
                  </button>
                  <button
                    type="button"
                    disabled={decryptBusy || !keyBackupJson.trim() || !keyPassphrase}
                    onClick={() => void handleLocalDecrypt(true)}
                    data-testid="button-run-local-decrypt-and-receipt"
                    className="min-h-9 border border-input bg-card px-3 text-xs font-medium hover:border-foreground disabled:opacity-40"
                  >
                    Decrypt &amp; sign -k receipt
                  </button>
                </div>

                {decryptError && (
                  <div role="alert" className="border-l-4 border-destructive bg-destructive/5 p-2 text-destructive">
                    {decryptError}
                  </div>
                )}

                {openedEnvelope && (
                  <div
                    role="status"
                    data-testid="result-local-decrypt-plaintext"
                    className="border-l-4 border-primary bg-primary/5 p-2.5 space-y-1.5"
                  >
                    <div className="font-semibold text-foreground">
                      DECRYPTED LOCALLY · Both H (payload) &amp; V (metadata) AES-256-GCM lanes authenticated
                    </div>
                    <div className="font-mono text-[11px] text-muted-foreground break-all">
                      Coordinate: {formatWlsCoordinate(openedEnvelope.coordinate)} · payloadSha256:{" "}
                      {openedEnvelope.metadata.payloadSha256}
                      {openedEnvelope.metadata.memoTag ? ` · tag: ${openedEnvelope.metadata.memoTag}` : ""}
                    </div>
                    <pre className="whitespace-pre-wrap break-words border border-border bg-background p-2 font-mono text-xs text-foreground">
                      {openedEnvelope.plaintext}
                    </pre>
                    {generatedReceipt && (
                      <div className="pt-1.5 border-t border-border space-y-1" data-testid="result-local-generated-receipt">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            Signed -k Return Receipt Ready ({formatWlsCoordinate(generatedReceipt.coordinate)})
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              downloadJson(
                                `wls-pq-receipt-${generatedReceipt.receiptId.slice(0, 12)}.json`,
                                generatedReceipt,
                              )
                            }
                            className="min-h-8 border border-input bg-card px-2.5 text-xs font-medium hover:border-foreground"
                          >
                            Download -k Receipt (.json)
                          </button>
                        </div>
                        <div className="font-mono text-[11px] text-muted-foreground break-all">
                          receiptId: {generatedReceipt.receiptId} · ackedEnvelopeId: {generatedReceipt.ackedEnvelopeId}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {error && (
          <div
            role="alert"
            data-testid="result-relay-proof-error"
            className="border-l-4 border-destructive bg-destructive/5 p-3 text-xs text-destructive"
          >
            Verification failed: {error}
          </div>
        )}
      </div>
    </section>
  );
}
