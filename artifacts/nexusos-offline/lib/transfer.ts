import { z } from "zod";
import {
  OFFLINE_PROFILE, ackMessage, acceptMessage, checkOfflineOperation, consentMessage, offlineAcceptance,
  offlineAcknowledgement, offlineDigest, offlineOffer, offlineProgram, type OfflineAuthority, type OfflineEvidence, type OfflineOffer,
} from "../../../shared/wls-offline";
import { authenticatePeer, BlePipe, verifyDeviceSignature } from "./ble-channel";

const CHUNK = 1024;
const wire = <T extends z.ZodType>(type: string, payload: T) => z.strictObject({ type: z.literal(type), payload });
const phase = (type: string) => z.strictObject({ type: z.literal(type) });
const advance = wire("next", z.number().int().min(1).max(64));
export type PilotFile = { name: string; bytes: Uint8Array };
export type Approval = "approve" | "accept" | "acknowledge";
export type TransferHooks = {
  permission(action: Approval, offer: OfflineOffer["operation"]): Promise<void>;
  progress(bytes: number, expected: number): void;
  verified(file: PilotFile, digest: string, id: string): void;
  queue(evidence: OfflineEvidence): Promise<void>;
  queued(): void;
};

export async function transfer(pipe: BlePipe, local: OfflineAuthority, peer: OfflineAuthority, file: PilotFile | null,
  sign: (message: string) => Promise<string>, ui: TransferHooks,
  entropy: { random(size: number): Promise<Uint8Array>; operationId(): string }) {
  await pipe.open();
  const link = await authenticatePeer(pipe, local, peer, file !== null, sign, entropy.random);
  if (file) {
    const selection = { id: entropy.operationId(), name: file.name, digest: offlineDigest(file.bytes), size: file.bytes.length };
    const { sourceHash, programHash } = offlineProgram(selection, peer.address);
    const draft = { ...selection, profile: OFFLINE_PROFILE, sender: local.id, recipient: peer.id,
      senderAccount: local.account, recipientAccount: peer.account, exchange: link.exchange,
      sourceHash, programHash, approved: 0 };
    await ui.permission("approve", draft);
    const operation = { ...draft, approved: Date.now() };
    checkOfflineOperation(operation, local, peer);
    const offer = offlineOffer.parse({ operation, consent: await sign(consentMessage(operation)) });
    await link.control({ type: "offer", payload: offer });
    const { payload: acceptance } = wire("accept", offlineAcceptance).parse(await link.expect());
    if (!verifyDeviceSignature(peer, acceptMessage(offer, acceptance.accepted), acceptance.signature))
      throw new Error("The recipient’s acceptance did not verify.");
    for (let offset = 0, index = 0; offset < file.bytes.length; offset += CHUNK, index++) {
      const chunk = file.bytes.subarray(offset, offset + CHUNK);
      const frame = new Uint8Array(3 + chunk.length);
      frame[0] = 1; frame[1] = index >>> 8; frame[2] = index & 255;
      frame.set(chunk, 3);
      await link.send(frame);
      const { payload } = advance.parse(await link.expect());
      if (payload !== index + 1) throw new Error("Bluetooth chunk confirmation did not match.");
      ui.progress(offset + chunk.length, file.bytes.length);
    }
    const { payload: acknowledgement } = wire("ack", offlineAcknowledgement).parse(await link.expect());
    if (!verifyDeviceSignature(peer, ackMessage(offer, acceptance, acknowledgement.verified, acknowledgement.acknowledged), acknowledgement.signature))
      throw new Error("The recipient’s acknowledgement did not verify.");
    const evidence = { ...offer, acceptance, acknowledgement };
    await ui.queue(evidence);
    ui.queued();
    await link.control({ type: "stored" });
    phase("done").parse(await link.expect());
    return;
  }
  const { payload: offer } = wire("offer", offlineOffer).parse(await link.expect());
  const { operation } = offer;
  checkOfflineOperation(operation, peer, local);
  if (JSON.stringify(operation.exchange) !== JSON.stringify(link.exchange) ||
      !verifyDeviceSignature(peer, consentMessage(operation), offer.consent))
    throw new Error("The sender’s exact operation approval did not verify.");
  await ui.permission("accept", operation);
  const accepted = Date.now();
  const acceptance = offlineAcceptance.parse({ accepted, signature: await sign(acceptMessage(offer, accepted)) });
  await link.control({ type: "accept", payload: acceptance });
  const bytes = new Uint8Array(operation.size);
  for (let offset = 0, index = 0; offset < bytes.length; offset += CHUNK, index++) {
    const frame = await link.receive();
    const expected = Math.min(CHUNK, bytes.length - offset);
    if (frame.length !== 3 + expected || frame[0] !== 1 || (frame[1] * 256 + frame[2]) !== index)
      throw new Error("Unexpected Bluetooth chunk; no file was verified.");
    bytes.set(frame.subarray(3), offset);
    await link.control({ type: "next", payload: index + 1 });
    ui.progress(offset + expected, bytes.length);
  }
  const digest = offlineDigest(bytes);
  if (digest !== operation.digest) throw new Error("The received file failed SHA-256 verification.");
  const verified = Date.now();
  ui.verified({ name: operation.name, bytes }, digest, operation.id);
  await ui.permission("acknowledge", operation);
  const acknowledged = Date.now();
  const acknowledgement = offlineAcknowledgement.parse({ verified, acknowledged,
    signature: await sign(ackMessage(offer, acceptance, verified, acknowledged)) });
  const evidence = { ...offer, acceptance, acknowledgement };
  await ui.queue(evidence);
  ui.queued();
  await link.control({ type: "ack", payload: acknowledgement });
  phase("stored").parse(await link.expect());
  await link.control({ type: "done" });
}
