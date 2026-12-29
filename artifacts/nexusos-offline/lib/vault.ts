import { gcm } from "@noble/ciphers/aes.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { z } from "zod";
import { offlineAuthority, offlineEvidence, offlineHash, type OfflineEvidence } from "../../../shared/wls-offline";
import { receiptSchema } from "./pilot-api";

export const VAULT_RECORD = "nexusos.offline.v1.vault";
const MAX_QUEUE = 16;
const MAX_ENVELOPE = 200_000;
const statusSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("waiting"), evidence: offlineEvidence }),
  z.object({ status: z.literal("review"), evidence: offlineEvidence, reason: z.string().max(200) }),
  z.object({ status: z.literal("saved"), receipt: receiptSchema, localRole: z.enum(["sender", "recipient"]) }),
]);
export type QueueRow = z.infer<typeof statusSchema>;
const vaultSchema = z.object({
  identity: offlineAuthority.nullable(), token: offlineHash.nullable(), peer: offlineAuthority.nullable(),
  queue: z.array(statusSchema).max(MAX_QUEUE),
});
export type Vault = z.infer<typeof vaultSchema>;
const empty = (): Vault => ({ identity: null, token: null, peer: null, queue: [] });
const aad = utf8ToBytes(VAULT_RECORD);
export const queueId = (row: QueueRow) => row.status === "saved" ? row.receipt.id : row.evidence.operation.id;

type Persistence = {
  readCiphertext(): Promise<string | null>;
  writeCiphertext(packed: string): Promise<void>;
  readKey(): Promise<string | null>;
  writeKey(key: string): Promise<void>;
  random(size: number): Promise<Uint8Array>;
};
export class PilotVault {
  private value = empty();
  private key: Uint8Array | undefined;
  private running: Promise<unknown> = Promise.resolve();
  constructor(private readonly storage: Persistence, private readonly changed: (snapshot: Vault) => void) {}
  current() { return this.value; }
  private async load() {
    const packed = await this.storage.readCiphertext();
    const stored = await this.storage.readKey();
    if (packed && !stored) throw new Error("The encrypted receipt queue cannot be opened. Its storage key is missing. No evidence was changed.");
    if (stored) this.key = hexToBytes(offlineHash.parse(stored));
    if (packed) {
      try {
        if (packed.length > MAX_ENVELOPE) throw new Error();
        const bytes = hexToBytes(packed);
        const plaintext = gcm(this.key!, bytes.subarray(0, 12), aad).decrypt(bytes.subarray(12));
        this.value = vaultSchema.parse(JSON.parse(new TextDecoder().decode(plaintext)));
      } catch { throw new Error("The encrypted receipt queue could not be verified. No evidence was changed."); }
    }
    this.changed(this.value);
  }
  open() { return this.serial(() => this.load()); }
  private serial<T>(run: () => Promise<T>) {
    const next = this.running.then(run);
    this.running = next.catch(() => {});
    return next;
  }
  update(edit: (old: Vault) => Vault) {
    return this.serial(async () => {
      const next = vaultSchema.parse(edit(this.value));
      if (!this.key) {
        const key = await this.storage.random(32);
        await this.storage.writeKey(bytesToHex(key));
        this.key = key;
      }
      const nonce = await this.storage.random(12);
      const bytes = gcm(this.key, nonce, aad).encrypt(utf8ToBytes(JSON.stringify(next)));
      const packed = bytesToHex(nonce) + bytesToHex(bytes);
      if (packed.length > MAX_ENVELOPE) throw new Error("Receipt queue storage is full.");
      try { await this.storage.writeCiphertext(packed); }
      catch { throw new Error("Could not save encrypted evidence. Check device storage; no local receipt was confirmed."); }
      this.value = next;
      this.changed(next);
    });
  }
  assertSpace() {
    if (this.value.queue.filter(row => row.status !== "saved").length >= MAX_QUEUE)
      throw new Error("Encrypted receipt queue is full. Sync waiting evidence before transferring another file.");
  }
  enqueue(evidence: OfflineEvidence) {
    return this.update(old => {
      this.assertSpace();
      if (!old.identity || ![evidence.operation.senderAccount, evidence.operation.recipientAccount].includes(old.identity.account))
        throw new Error("The enrolled account changed; evidence was not queued.");
      if (old.queue.some(entry => queueId(entry) === evidence.operation.id)) throw new Error("This transfer is already in the queue.");
      const entry: QueueRow = { status: "waiting", evidence };
      const unresolved = old.queue.filter(row => row.status !== "saved");
      const saved = old.queue.filter(row => row.status === "saved");
      return { ...old, queue: [entry, ...unresolved, ...saved].slice(0, MAX_QUEUE) };
    });
  }
}
