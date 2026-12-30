import { assertLockedFor, isLockedMessage } from "@shared/locked-private-message";
import { ElectionError } from "./governance/community-election-service";
import { publishedMessageKey, type Queryable } from "./wave-vault-service";

/** Refuses any new private message the server could read. Nothing is stored on refusal. */
export async function requireLockedMessage(db: Queryable, senderId: string, recipientId: string, content: string) {
  if (!isLockedMessage(content)) {
    throw new ElectionError(400, "Private messages must be locked on your device. Reload the page and try again. Nothing was sent.");
  }
  const sender = await publishedMessageKey(db, senderId);
  if (!sender) throw new ElectionError(409, "Publish your encryption key in Wave Vault first. Nothing was sent.");
  const recipient = await publishedMessageKey(db, recipientId);
  if (!recipient) throw new ElectionError(409, "The recipient has no encryption key yet. Nothing was sent.");
  try {
    await assertLockedFor(content, sender, recipient);
  } catch {
    throw new ElectionError(409, "An encryption key changed or the locked message is damaged. Reload and try again. Nothing was sent.");
  }
}
