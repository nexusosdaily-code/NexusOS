import { BUILD_ASSET_BYTES, BUILD_ASSET_COUNT, BUILD_DIGEST, BUILD_ID, BUILD_PROFILES, type BuildAssetBinding, type BuildProfile, type BuildReceipt } from "@shared/wls-build-contract";
import { VM_MAX_CYCLES } from "@shared/vm-security";
import type { BuildProofCheck } from "@shared/coordinator-proof-integrity";
import type { ReviewedWlsBuildInput } from "@workspace/api-client-react";

export class BuildActionError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
/** Owner-only pre-check status added by the proof agent; not part of the pinned receipt contract. */
export type OwnedBuildReceipt = BuildReceipt & { proofCheck?: BuildProofCheck };
const CHECK_CODE = /^[a-z][a-z0-9_]{0,63}$/;
function validProofCheck(value: unknown) {
  const c = value as BuildProofCheck | null;
  return !!c && typeof c === "object" &&
    ["waiting", "running", "finished", "failed", "awaiting_person", "cancelled"].includes(c.status) &&
    (c.prompt === null || (typeof c.prompt === "string" && CHECK_CODE.test(c.prompt))) &&
    (c.errorCode === null || (typeof c.errorCode === "string" && CHECK_CODE.test(c.errorCode))) &&
    (c.durationMs === null || (Number.isInteger(c.durationMs) && c.durationMs >= 0)) &&
    typeof c.updatedAt === "string" && Number.isFinite(Date.parse(c.updatedAt));
}
export function validateBuildReceipt(value: unknown): OwnedBuildReceipt {
  const row = value as Partial<OwnedBuildReceipt> | null;
  if (!row || typeof row !== "object" || typeof row.id !== "string" || !BUILD_ID.test(row.id) ||
      !BUILD_PROFILES.includes(row.profile as BuildProfile) || typeof row.cycles !== "number" ||
      !Number.isInteger(row.cycles) || row.cycles < 1 || row.cycles > VM_MAX_CYCLES ||
      ![row.programDigest, row.resultDigest].every(v => typeof v === "string" && BUILD_DIGEST.test(v)) ||
      typeof row.recordedAt !== "string" || !Number.isFinite(Date.parse(row.recordedAt)) ||
      !["included", "private", "unavailable"].includes(row.inclusion ?? "") ||
      (row.inclusion === "included" ? typeof row.publicBlockId !== "string" || !BUILD_ID.test(row.publicBlockId) : row.publicBlockId !== null) ||
      (row.blockLinkAvailable !== undefined && (row.blockLinkAvailable !== true || row.inclusion !== "included")) ||
      (row.assets !== undefined && (!Array.isArray(row.assets) || row.assets.length > BUILD_ASSET_COUNT ||
        !row.assets.every(a => a && a.disposition === "attached_not_consumed" && Number.isSafeInteger(a.size) && a.size > 0 &&
          typeof a.digest === "string" && BUILD_DIGEST.test(a.digest)) || row.assets.reduce((n,a) => n+a.size,0) > BUILD_ASSET_BYTES)))
    throw new Error("Build receipt response could not be verified");
  if (row.proofCheck !== undefined && !validProofCheck(row.proofCheck)) {
    // The pre-check status is advisory; never let it block the receipt itself.
    const { proofCheck: _ignored, ...rest } = row as OwnedBuildReceipt;
    return rest;
  }
  return row as OwnedBuildReceipt;
}

async function requestBuild(url: string, owner: string, signal: AbortSignal, body?: unknown) {
  const response = await fetch(url, { method: body ? "POST" : "GET", credentials: "include", cache: "no-store",
    referrerPolicy: "no-referrer", signal, headers: { "X-WLS-Build-Owner": owner, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!response.ok) {
    const fallback = response.status === 401 ? "Sign in to continue." : "Build evidence is unavailable.";
    const data = await response.json().catch(() => null);
    throw new BuildActionError(response.status, typeof data?.error === "string" && data.error.length <= 192 ? data.error : fallback);
  }
  return response.json();
}

export async function readBuildReceipts(owner: string, id: string | null, signal: AbortSignal) {
  const data = await requestBuild(`/api/explorer/owned-builds${id === null ? "" : `?id=${encodeURIComponent(id)}`}`, owner, signal);
  if (!Array.isArray(data?.receipts) || data.receipts.length > 50 || typeof data.observedAt !== "string" ||
      !Number.isFinite(Date.parse(data.observedAt))) throw new Error("Build receipt list unavailable");
  const receipts: OwnedBuildReceipt[] = data.receipts.map(validateBuildReceipt);
  if (id !== null && (receipts.length !== 1 || receipts[0].id !== id)) throw new Error("Unexpected build receipt");
  return { receipts, observedAt: data.observedAt as string };
}
export async function launchReviewedBuild(owner: string, signal: AbortSignal,
    input: Omit<ReviewedWlsBuildInput, "consent">) {
  const data = await requestBuild("/api/wls/builds/launch", owner, signal, { ...input, consent: true });
  const receipt = validateBuildReceipt(data?.receipt);
  if (receipt.profile !== input.profile || receipt.programDigest !== input.programDigest) throw new Error("Build receipt is not bound to the reviewed program");
  const assetList = (assets: { size:number; digest:string }[] = []) => assets.map(a => `${a.size}:${a.digest}`).sort().join(",");
  if (assetList(receipt.assets) !== assetList(input.assets)) throw new Error("Build receipt does not match the reviewed attachments");
  return receipt;
}

export async function reserveBuildAssets(owner: string, requestId: string, assets: BuildAssetBinding[], signal: AbortSignal) {
  const data = await requestBuild("/api/wls/builds/assets/reserve",owner,signal,{ requestId,assets,consent:true });
  if (!Array.isArray(data?.ready) || data.ready.length > assets.length ||
      !data.ready.every((id:unknown) => assets.some(a => a.id === id))) throw new Error("Attachment reservation could not be confirmed");
  return new Set<string>(data.ready);
}

/** Browser sends the disk-backed File as-is; no arrayBuffer, base64 or whole-file VM value. */
export function uploadBuildAsset(owner: string, requestId: string, id: string, file: File, signal: AbortSignal,
    progress: (bytes:number) => void) {
  return new Promise<void>((resolve,reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    xhr.open("PUT",`/api/wls/builds/assets/${requestId}/${id}`);
    xhr.responseType = "json"; xhr.timeout = 125_000;
    xhr.setRequestHeader("X-WLS-Build-Owner",owner);
    xhr.setRequestHeader("Content-Type","application/octet-stream");
    xhr.upload.onprogress = event => { if (!signal.aborted) progress(event.loaded); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300 && xhr.response?.ready === true) resolve();
      else reject(new BuildActionError(xhr.status, typeof xhr.response?.error === "string" && xhr.response.error.length <= 192 ?
        xhr.response.error : "The private attachment was not confirmed."));
    };
    xhr.onabort = xhr.onerror = xhr.ontimeout = () => reject(new Error("Attachment transfer stopped before confirmation"));
    xhr.onloadend = () => signal.removeEventListener("abort",onAbort);
    signal.addEventListener("abort",onAbort,{ once:true });
    try { xhr.send(file); } catch (error) { signal.removeEventListener("abort",onAbort); reject(error); }
  });
}
export async function includeReviewedBuild(owner: string, signal: AbortSignal, id: string) {
  const data = await requestBuild(`/api/wls/builds/${encodeURIComponent(id)}/include`, owner, signal, { consent: true });
  const receipt = validateBuildReceipt(data?.receipt);
  if (receipt.id !== id || receipt.inclusion !== "included") throw new Error("Public inclusion could not be verified");
  return receipt;
}
