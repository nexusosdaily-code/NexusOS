/**
 * "What each party can see" for locked Wave Vault files.
 *
 * Every row describes current behaviour, checked against the code at release:
 * - server/wave-vault-service.ts (stored columns, owner-only grant listing)
 * - server/wave-vault-routes.ts (signed-in published-key lookup by exact address)
 * - client/src/lib/private-vault-crypto.ts (real content type sealed inside the envelope)
 * - client/src/lib/locked-vault-file-details.ts (name/folder locked before upload)
 * - server/traffic-logger.ts (IP, browser and page recorded for every visit)
 * Update this file, docs/wave-vault.md and its test together when any of these change.
 */

export type VisibilityParty = "sender" | "recipient" | "server" | "mirrors" | "network";

export const VISIBILITY_PARTIES: { id: VisibilityParty; label: string }[] = [
  { id: "sender", label: "Sender (file owner)" },
  { id: "recipient", label: "Recipient" },
  { id: "server", label: "Our server and operator" },
  { id: "mirrors", label: "Mirrors" },
  { id: "network", label: "Network observers" },
];

/** "yes" = can see it, "partly" = can see some of it or only in a condition, "no" = cannot. */
export type VisibilityLevel = "yes" | "partly" | "no";
export type VisibilityCell = { level: VisibilityLevel; note: string };

export type VisibilityRow = {
  id: string;
  item: string;
  cells: Record<VisibilityParty, VisibilityCell>;
};

const no = (note: string): VisibilityCell => ({ level: "no", note });
const yes = (note: string): VisibilityCell => ({ level: "yes", note });
const partly = (note: string): VisibilityCell => ({ level: "partly", note });

export const VAULT_VISIBILITY_ROWS: VisibilityRow[] = [
  {
    id: "contents",
    item: "File contents",
    cells: {
      sender: yes("Opens on a device that holds their encryption key."),
      recipient: partly("Only if the file was shared to their encryption key."),
      server: no("Stores only the locked (encrypted) bytes."),
      mirrors: no("Wave Vault files are not copied to mirrors."),
      network: no("Locked before upload and sent over HTTPS."),
    },
  },
  {
    id: "name-folder",
    item: "File name and folder",
    cells: {
      sender: yes("Opened on their device with their encryption key."),
      recipient: partly("Only if shared to their key; otherwise they see \u201cLocked file\u201d."),
      server: partly("New locked files: no, it stores \u201cLocked file\u201d and no folder. Older locked files keep their readable name and folder."),
      mirrors: no("Not copied to mirrors."),
      network: no("Sent locked, over HTTPS."),
    },
  },
  {
    id: "file-type",
    item: "Real file type",
    cells: {
      sender: yes("Stored inside the locked file."),
      recipient: partly("Only if shared to their key."),
      server: no("Sees only that it is a locked file, and whether it was split into chunks."),
      mirrors: no("Not copied to mirrors."),
      network: no("Sent over HTTPS."),
    },
  },
  {
    id: "size",
    item: "Size",
    cells: {
      sender: yes("Shown in the file list."),
      recipient: yes("Shown in their Shared with me list."),
      server: yes("Stores the locked size. It grows with the real size, so it shows roughly how big the file is."),
      mirrors: no("Not copied to mirrors."),
      network: partly("Can estimate it from how much data is transferred."),
    },
  },
  {
    id: "owner",
    item: "Owner",
    cells: {
      sender: yes("Their own account."),
      recipient: yes("Sees the owner\u2019s wave address."),
      server: yes("Every file is stored against its owner\u2019s account."),
      mirrors: no("Not copied to mirrors."),
      network: no("Sent over HTTPS."),
    },
  },
  {
    id: "shared-with",
    item: "Who it\u2019s shared with",
    cells: {
      sender: yes("Sees each recipient\u2019s wave address and the key it was shared to."),
      recipient: partly("Only that it was shared with them, not the other recipients."),
      server: yes("Stores every share."),
      mirrors: no("Not copied to mirrors."),
      network: no("Sent over HTTPS."),
    },
  },
  {
    id: "times",
    item: "Times",
    cells: {
      sender: yes("Upload date."),
      recipient: yes("Upload date."),
      server: yes("Upload, change and share times."),
      mirrors: no("Not copied to mirrors."),
      network: partly("When your device connects to our site."),
    },
  },
  {
    id: "public-keys",
    item: "Published public keys",
    cells: {
      sender: yes("Their own published key."),
      recipient: yes("Their own, and the key of anyone whose exact wave address they enter."),
      server: yes("Stores published keys and which key each locked file is locked to. Any signed-in account can look one up by exact wave address."),
      mirrors: no("Not copied to mirrors."),
      network: no("Sent over HTTPS."),
    },
  },
  {
    id: "private-keys",
    item: "Private keys",
    cells: {
      sender: partly("Only their own, on their device and in their backup file."),
      recipient: partly("Only their own, on their device and in their backup file."),
      server: no("Never sent to us. See the limit about website code below."),
      mirrors: no("Never sent to mirrors."),
      network: no("Never sent over the network."),
    },
  },
  {
    id: "security-records",
    item: "Visit and IP security records",
    cells: {
      sender: no("Not shown to users."),
      recipient: no("Not shown to users."),
      server: yes("Recorded for every visit: IP address, browser type, page and time."),
      mirrors: partly("Only if you visit a mirror; its operator keeps its own records."),
      network: partly("Your IP address and that you connected to our site."),
    },
  },
];

/** Limits that the table alone cannot express. Each is shown in Wave Vault and the docs. */
export const VAULT_VISIBILITY_LIMITS: { id: string; title: string; text: string }[] = [
  {
    id: "website-code",
    title: "The website code is delivered by us.",
    text: "Locking runs in code our server sends to your browser on each visit. Whoever controls the server could send changed code that reads your files or keys. There is no independent check of that code yet.",
  },
  {
    id: "revoke-copies",
    title: "Revoking can\u2019t remove downloaded copies.",
    text: "Removing someone\u2019s access stops new downloads. Copies they already downloaded or opened stay with them.",
  },
  {
    id: "security-records",
    title: "Security records exist for every visit.",
    text: "Our server records the IP address, browser type, page and time of every visit, including visits to Wave Vault.",
  },
  {
    id: "unlocked-files",
    title: "This table is for locked files only.",
    text: "Files uploaded without \u201cLock on this device\u201d are stored as they are. Our server and storage provider can read them; they are protected only by account access.",
  },
];
