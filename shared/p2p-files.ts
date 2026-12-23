export const P2P_MAX_FILE_BYTES = 256 * 1024 * 1024;
export const P2P_CHUNK_BYTES = 16 * 1024;
/** Batch local Blob reads only; never changes the 16 KiB wire protocol. */
export const P2P_READ_BYTES = P2P_CHUNK_BYTES * 4;
export const P2P_MAX_ACTIVE = 4;
export const P2P_MAX_NOTE_CHARS = 500;
export const P2P_NOTE_MIME = "application/x-wnsp-p2p-note";
export const P2P_NOTE_LABEL = "Encrypted P2P note";
export type P2PFileInfo = { name: string; size: number; type: string };
export function isP2PNoteOnlyInfo(info: P2PFileInfo): boolean {
  return info.type === P2P_NOTE_MIME && info.size === 0;
}
export type P2PEncryptedNote = {
  id: string;
  direction: "sent" | "received";
  text: string;
  status: "queued" | "sending" | "verified" | "failed";
  epoch?: number;
  counter?: number;
  envelopeId?: string;
  receiptId?: string;
  error?: string;
};
export type P2PFileOffer = {
  id: string; file: P2PFileInfo; from: string; broadcast: boolean;
  pqProtected?: boolean;
  adaptiveFec?: boolean;
  kind?: "file" | "note";
  /**
   * Set when the Delivery Agent re-offered a failed handover. It is a new
   * offer: the recipient must accept it again.
   */
  retry?: { attempt: number; maxAttempts: number };
};
export type P2PTransfer = P2PFileOffer & {
  direction: "sending" | "receiving";
  status: "offered" | "connecting" | "transferring" | "complete" | "failed" | "declined" | "cancelled";
  progress: number; peer: string; error?: string; downloadUrl?: string;
  reconnecting?: boolean;
  integrity?: "SHA-256" | "SHA-256 + Merkle";
  merkle?: import("./p2p-integrity").MerkleReceipt;
  chunkCheck?: { index: number; passed: boolean };
  pq?: import("./p2p-pq-framing").P2PPqSessionState;
  telemetry?: import("./p2p-adaptive-telemetry-core").P2PAdaptiveTelemetrySnapshot;
  fec?: import("./p2p-adaptive-telemetry-core").P2PAdaptiveFecState;
  notes?: P2PEncryptedNote[];
  notesFinalizing?: boolean;
};
