import { PORTABLE_PROOF_BYTES, portableCanonical, type PortableProof } from "../../../shared/wls-portable-proof";
import { CONTRACT_LINK_MAX_BYTES, checkContractBlockLink, contractContentHash, type AnyProofView } from "../../../shared/wls-contract-signature";
import { managedPin, trustFreshness, type TrustSnapshot } from "../../../shared/wls-verifier-trust";
import { bundledPins, readTrustCheckpoint } from "./verifier-trust-client";
import { LIVE_ISSUER_KINDS, liveIssuerIds } from "./verifier-trust-client";
import buildSample from "./samples/build.wlsproof?raw";
import fileSample from "./samples/file.wlsproof?raw";
import ReplayWorker from "./replay.worker?worker&inline";
import VerificationWorker from "./verification.worker?worker&inline";
import { verificationJob } from "./verification-job";
import { BUILD_LINK_MAX_BYTES, checkBuildBlockLink } from "../../../shared/wls-build-link";
import { FINANCE_LINK_MAX_BYTES, checkFinanceBlockLink } from "../../../shared/wls-finance-link";
import { RECEIPT_LINK_MAX_BYTES, checkReceiptBlockLink } from "../../../shared/wls-chain-receipt";
import { FILE_HANDOFF_SLOT, FILE_HANDOFF_TTL_MS } from "../../../shared/wls-verifier-handoff";

declare const __WLS_PREVIEW_TEST_TOOLS__: boolean;

export const MAX_BYTES = PORTABLE_PROOF_BYTES;
export type ProofView = AnyProofView;
const approved = new WeakMap<ProofView, TrustSnapshot | null>();
const liveViews = new WeakSet<ProofView>();
/** True when the proof was signed by the NexusOS live issuer rather than a test or Preview key. */
export const isLiveIssuer = (view: ProofView) => liveViews.has(view);
const previewBuildText = __WLS_PREVIEW_TEST_TOOLS__ ? new WeakMap<ProofView, string>() : null;
const deadline = 3000;
const base = new URL(import.meta.env.BASE_URL, location.origin);
const sw = new URL("offline-sw.js", base).href;

export function takeExplorerFileProof(ticket: string) {
  try {
    const raw = sessionStorage.getItem(FILE_HANDOFF_SLOT);
    if (!raw || raw.length > MAX_BYTES * 2 + 256) return null;
    const {ticket: stored, proof, at} = JSON.parse(raw);
    if (ticket !== stored) return null;
    sessionStorage.removeItem(FILE_HANDOFF_SLOT);
    const age = Date.now() - at;
    if (typeof at !== "number" || !Number.isFinite(age) || age < 0 || age > FILE_HANDOFF_TTL_MS ||
        typeof proof !== "string" || !proof.length || new TextEncoder().encode(proof).length > MAX_BYTES) return null;
    return new File([proof], "wls-file-acknowledgement.wlsproof", {type:"application/json"});
  } catch { return null; }
}

export async function verifyLocalFile(file: File, signal?: AbortSignal): Promise<ProofView> {
  if (file.size > MAX_BYTES) throw new Error("This proof exceeds the supported size.");
  let checkpoint: TrustSnapshot | undefined;
  let previewText: string | undefined;
  let live = false;
  const result = await verificationJob(() => new VerificationWorker(), file, async keyId => {
    live = liveIssuerIds.has(keyId);
    if (Object.hasOwn(bundledPins, keyId)) return bundledPins[keyId];
    checkpoint = await readTrustCheckpoint();
    return checkpoint && managedPin(checkpoint, keyId);
  }, async reply => {
    if (checkpoint) await requireCurrent(checkpoint);
    // The live key is approved for contract signatures, financial transfer, and chain/P2P receipt proofs only.
    if (live && !LIVE_ISSUER_KINDS.has(reply.view.kind)) throw new Error("The issuer is not trusted for this proof type.");
    // Structured cloning does not preserve freezes made by the shared verifier.
    const view = reply.view;
    for (const field of [view.buildLinkClaim, view.fileBlock, view.financeClaim,
      view.financeRecord, view.receiptClaim, view.receiptRecord,
      ...(view.kind === "contract" ? [view.contractClaim, view.contractRecord, view.contractSigned] : [])]) {
      if (field) Object.freeze(field);
    }
    previewText = reply.previewText;
    return Object.freeze(view);
  }, signal);
  // A cancelled/timed-out readback must never create an approved view.
  if (signal?.aborted) throw new Error("Local verification was cancelled.");
  if (!checkpoint && result.kind === "build" && previewText) previewBuildText?.set(result, previewText);
  if (live) liveViews.add(result);
  approved.set(result, checkpoint ?? null);
  return result;
}

async function requireCurrent(original: TrustSnapshot) {
  const checkpoint = await readTrustCheckpoint();
  if (!checkpoint || checkpoint.sequence !== original.sequence || trustFreshness(checkpoint) !== "current")
    throw new Error("Issuer trust changed or expired. Verify this proof again with current trust.");
}

async function requireApproval(view: ProofView) {
  const checkpoint = approved.get(view);
  if (checkpoint === undefined) throw new Error("Verify the proof before using its result.");
  if (checkpoint) await requireCurrent(checkpoint);
}

export async function openSample(kind: "build" | "file") {
  return new File([kind === "build" ? buildSample : fileSample], `synthetic-${kind}.wlsproof`, {type: "application/json"});
}

export async function verifyLocalBlockLink(view: ProofView, file: File) {
  await requireApproval(view);
  if (!view.buildLinkClaim) throw new Error("This build proof does not support block links.");
  if (file.size > BUILD_LINK_MAX_BYTES) throw new Error("The block-link file is too large.");
  let text: string;
  try { text = new TextDecoder("utf-8", {fatal:true, ignoreBOM:true}).decode(await file.arrayBuffer()); }
  catch { throw new Error("Could not read a UTF-8 block-link file."); }
  const result = await checkBuildBlockLink(text, view.buildLinkClaim);
  await requireApproval(view);
  return result;
}

export async function verifyLocalFinanceLink(view: ProofView, file: File) {
  await requireApproval(view);
  if (view.kind !== "finance" || !view.financeClaim || !view.financeRecord) throw new Error("Verify a signed financial proof first.");
  if (file.size > FINANCE_LINK_MAX_BYTES) throw new Error("The block-link file is too large.");
  let text: string;
  try { text = new TextDecoder("utf-8", {fatal:true, ignoreBOM:true}).decode(await file.arrayBuffer()); }
  catch { throw new Error("Could not read a UTF-8 block-link file."); }
  const result = await checkFinanceBlockLink(text, view.financeClaim, view.financeRecord);
  await requireApproval(view);
  return result;
}

export async function verifyLocalReceiptLink(view: ProofView, file: File) {
  await requireApproval(view);
  if (view.kind !== "receipt" || !view.receiptClaim || !view.receiptRecord) throw new Error("Verify a signed receipt proof first.");
  if (file.size > RECEIPT_LINK_MAX_BYTES) throw new Error("The block-link file is too large.");
  let text: string;
  try { text = new TextDecoder("utf-8", {fatal:true, ignoreBOM:true}).decode(await file.arrayBuffer()); }
  catch { throw new Error("Could not read a UTF-8 block-link file."); }
  const result = await checkReceiptBlockLink(text, view.receiptClaim, view.receiptRecord);
  await requireApproval(view);
  return result;
}

/** Contract proof step 04: the block link opens the private commitment to this exact signer and signature. Offline. */
export async function verifyLocalContractLink(view: ProofView, file: File) {
  await requireApproval(view);
  if (view.kind !== "contract") throw new Error("Verify a signed contract proof first.");
  if (file.size > CONTRACT_LINK_MAX_BYTES) throw new Error("The block-link file is too large.");
  let text: string;
  try { text = new TextDecoder("utf-8", {fatal:true, ignoreBOM:true}).decode(await file.arrayBuffer()); }
  catch { throw new Error("Could not read a UTF-8 block-link file."); }
  const result = await checkContractBlockLink(text, view.contractClaim,
    {record: view.contractRecord, signed: view.contractSigned});
  await requireApproval(view);
  return result;
}

/** Optional local check that a contract text matches the signed content hash. Nothing leaves the browser. */
export async function checkLocalContractText(view: ProofView, text: string) {
  await requireApproval(view);
  if (view.kind !== "contract") throw new Error("Verify a signed contract proof first.");
  const hash = await contractContentHash(text);
  return {hash, matches: hash === view.contractClaim.contentHash};
}

export async function replayVerified(view: ProofView, signal?: AbortSignal): Promise<"match" | "mismatch"> {
  await requireApproval(view);
  const result = await new Promise<"match" | "mismatch">((resolve, reject) => {
    if (view.kind !== "build" || !view.program || signal?.aborted) {
      reject(new Error("Verify an eligible build before replaying it.")); return;
    }
    const worker = new ReplayWorker();
    const abort = () => {stop(); reject(new Error("Local replay was cancelled."));};
    const timer = setTimeout(() => {stop(); reject(new Error("Local replay exceeded its time limit."));}, deadline);
    function stop() {clearTimeout(timer); signal?.removeEventListener("abort", abort); worker.terminate();}
    worker.onerror = () => {stop(); reject(new Error("Local replay could not run safely."));};
    worker.onmessage = ({data}) => {
      stop();
      if (data === "match" || data === "mismatch") resolve(data);
      else reject(new Error("The local runtime refused or could not complete this program."));
    };
    signal?.addEventListener("abort", abort, {once: true});
    try {worker.postMessage({program: view.program, profile: view.profile, resultDigest: view.resultDigest, cycles: view.cycles});}
    catch {stop(); reject(new Error("Could not start local replay."));}
  });
  await requireApproval(view);
  return result;
}

export async function offlinePrepared(): Promise<boolean> {
  const controller = navigator.serviceWorker?.controller;
  if (!controller || controller.scriptURL !== sw) return false;
  return new Promise((resolve) => {
    const {port1, port2} = new MessageChannel();
    const finish = (ready: boolean) => {clearTimeout(timer); port1.close(); resolve(ready);};
    const timer = setTimeout(() => finish(false), 1500);
    port1.onmessage = ({data}) => finish(data === "wls-offline-ready");
    try {controller.postMessage("wls-offline-ready?", [port2]);}
    catch {finish(false);}
  });
}

export async function prepareOffline() {
  if (!isSecureContext || !navigator.serviceWorker) throw new Error("This browser cannot prepare the offline app.");
  await navigator.serviceWorker.register(sw, {scope: base.pathname, updateViaCache: "none"});
  if (await offlinePrepared()) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error("The offline app was not prepared.")), 12_000);
    const change = () => {
      if (navigator.serviceWorker.controller?.scriptURL === sw) finish();
    };
    function finish(error?: Error) {
      clearTimeout(timer);
      navigator.serviceWorker.removeEventListener("controllerchange", change);
      if (error) reject(error); else resolve();
    }
    navigator.serviceWorker.addEventListener("controllerchange", change);
    change();
  });
  if (!await offlinePrepared()) throw new Error("The offline cache was not confirmed.");
}

export async function downloadAudit(view: ProofView, replay: "not-run" | "match" | "mismatch" | "rejected", stillSelected = () => true) {
  await requireApproval(view);
  if (!stillSelected()) return;
  // Deliberately omit program, file name, time, hashes, identifiers and output.
  const audit = {schema: "wls-verifier-audit/1", kind: view.kind, issuer: view.issuer,
    authenticity: view.authenticity, integrity: view.integrity, inclusion: view.inclusion,
    freshness: view.freshness, replay: view.kind === "build" ? replay : "not-run"};
  downloadLocalJson(JSON.stringify(audit, null, 2), "wls-verifier-local-audit.json");
}

export function downloadAlteredTestCopy(view: ProofView) {
  const text = previewBuildText?.get(view);
  if (!text) throw new Error("Verify a Preview build proof before making a test copy.");
  // The exact text has already been verified. Keep its original signature and change one signed claim.
  const proof = JSON.parse(text) as Extract<PortableProof, {kind: "build"}>;
  proof.claim.cycles += proof.claim.cycles < 2048 ? 1 : -1;
  downloadLocalJson(portableCanonical(proof), "wls-altered-test-copy.wlsproof");
}

function downloadLocalJson(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], {type: "application/json"}));
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
