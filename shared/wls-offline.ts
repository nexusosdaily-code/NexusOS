import { z } from "zod";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { executeWlsFile, WLS_FILE_MAX_BYTES } from "./wls-file-execution";

export const OFFLINE_PROFILE = "WLS-FILE-OFFLINE/1" as const;
export const OFFLINE_CAPABILITY = "files.request_transfer/1" as const;
export const OFFLINE_SOURCE = `// Offline file request only. No filesystem, network, or wallet effects.
field send() {
  files.request_transfer(operation, recipient, fileDigest, fileSize)
}
send()
`;
export const OFFLINE_WIRE_LIMIT = 8192;
export const OFFLINE_CLOCK_SKEW = 120_000;
export const offlineId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
export const offlineHash = z.string().regex(/^[0-9a-f]{64}$/);
export const offlineKey = z.string().regex(/^04[0-9a-f]{128}$/);
export const offlineSignature = z.string().regex(/^30(?:[0-9a-f]{2}){7,71}$/);
export const offlineAddress = z.string().max(600).regex(/^wnsp:\/\/Ψ\(\d+,\d+,[HV]\)(?:\/[^\s?#]*)?$/u);
const time = z.number().int().min(0).max(8_640_000_000_000_000);
const account = z.string().min(1).max(128);
export const offlineRole = z.enum(["central", "peripheral"]);
export type OfflineRole = z.infer<typeof offlineRole>;

export const offlineAuthority = z.strictObject({
  id: offlineId, device: offlineId, account, address: offlineAddress, key: offlineKey,
  role: offlineRole, issued: time, expires: time,
});
export type OfflineAuthority = z.infer<typeof offlineAuthority>;
export const offlineHello = z.strictObject({
  authority: offlineId, ephemeral: offlineKey, challenge: offlineHash, sending: z.boolean(),
});
const hello = offlineHello;
export const offlineTranscript = z.strictObject({ central: hello, peripheral: hello });
export type OfflineTranscript = z.infer<typeof offlineTranscript>;
export const offlineOperation = z.strictObject({
  id: offlineId, profile: z.literal(OFFLINE_PROFILE),
  sender: offlineId, recipient: offlineId,
  senderAccount: account, recipientAccount: account,
  name: z.string().min(1).max(128).regex(/^[^\u0000-\u001f\u007f/\\]+$/u),
  size: z.number().int().min(1).max(WLS_FILE_MAX_BYTES),
  digest: offlineHash, sourceHash: offlineHash, programHash: offlineHash,
  exchange: offlineTranscript, approved: time,
});
export type OfflineOperation = z.infer<typeof offlineOperation>;
export const offlineOffer = z.strictObject({ operation: offlineOperation, consent: offlineSignature });
export const offlineAcceptance = z.strictObject({ accepted: time, signature: offlineSignature });
export const offlineAcknowledgement = z.strictObject({ verified: time, acknowledged: time, signature: offlineSignature });
export const offlineEvidence = offlineOffer.extend({ acceptance: offlineAcceptance, acknowledgement: offlineAcknowledgement });
export type OfflineEvidence = z.infer<typeof offlineEvidence>;
export type OfflineOffer = z.infer<typeof offlineOffer>;
export type OfflineAcceptance = z.infer<typeof offlineAcceptance>;
export type OfflineAcknowledgement = z.infer<typeof offlineAcknowledgement>;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export function canonicalOffline(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(canonicalOffline).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalOffline(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
export const offlineDigest = (value: string | Uint8Array) =>
  bytesToHex(sha256(typeof value === "string" ? utf8ToBytes(value) : value));
export const offlineBinding = (domain: string, value: Json) =>
  canonicalOffline([OFFLINE_PROFILE, domain, value]);
export const consentMessage = (operation: OfflineOperation) => offlineBinding("sender-consent", operation);
export const acceptMessage = (offer: OfflineOffer, accepted: number) =>
  offlineBinding("recipient-acceptance", { ...offer, accepted });
export const ackMessage = (offer: OfflineOffer, acceptance: OfflineAcceptance, verified: number, acknowledged: number) =>
  offlineBinding("recipient-verified-and-acknowledged", { ...offer, acceptance, verified, acknowledged });
export const joinMessage = (role: OfflineRole, exchange: OfflineTranscript) =>
  offlineBinding(`session-${role}`, exchange);

export function offlineProgram(operation: Pick<OfflineOperation, "id" | "name" | "size" | "digest">, address: string) {
  const { id, name, size, digest } = operation;
  const vm = executeWlsFile(OFFLINE_SOURCE, { id, name, size, digest, recipient: address });
  return {
    sourceHash: offlineDigest(OFFLINE_SOURCE),
    programHash: offlineDigest(offlineBinding("restricted-program", {
      capability: OFFLINE_CAPABILITY, vmProfile: vm.profile, code: JSON.stringify(vm.code),
    })),
    cycles: vm.cycles,
  };
}

export function checkOfflineOperation(operation: OfflineOperation, sender: OfflineAuthority, receiver: OfflineAuthority) {
  const { exchange } = operation;
  if (sender.id !== operation.sender || receiver.id !== operation.recipient ||
      sender.account !== operation.senderAccount || receiver.account !== operation.recipientAccount ||
      sender.account === receiver.account || sender.device === receiver.device || sender.role === receiver.role ||
      exchange[sender.role].authority !== sender.id || exchange[receiver.role].authority !== receiver.id ||
      !exchange[sender.role].sending || exchange[receiver.role].sending ||
      exchange.central.challenge === exchange.peripheral.challenge ||
      exchange.central.ephemeral === exchange.peripheral.ephemeral)
    throw new Error("Participant or exchange binding rejected");
  const program = offlineProgram(operation, receiver.address);
  if (operation.sourceHash !== program.sourceHash || operation.programHash !== program.programHash)
    throw new Error("Offline WLS program binding rejected");
  return program;
}

export function checkOfflineTimes(evidence: OfflineEvidence, sender: OfflineAuthority, receiver: OfflineAuthority, now: number) {
  const { approved } = evidence.operation;
  const { accepted } = evidence.acceptance;
  const { verified, acknowledged } = evidence.acknowledgement;
  const start = Math.max(sender.issued, receiver.issued) - OFFLINE_CLOCK_SKEW;
  const end = Math.min(sender.expires, receiver.expires, now + OFFLINE_CLOCK_SKEW);
  if ([approved, accepted, verified, acknowledged].some(t => t < start || t > end) ||
      accepted + OFFLINE_CLOCK_SKEW < approved || accepted > verified || verified > acknowledged)
    throw new Error("Device-reported event times require review");
}
