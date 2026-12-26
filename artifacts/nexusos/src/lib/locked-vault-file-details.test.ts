import { describe, expect, it } from "vitest";
import { ensureDeviceKemIdentity, exportDevicePqPublicBundle, generateDeviceIdentity } from "@shared/wls-self-custodial-tx";
import { LOCKED_FILE_DETAILS_SCHEMA, type VaultFile } from "@shared/wave-vault";
import {
  displayVaultFileDetails,
  lockVaultFileDetails,
  openVaultFileDetails,
  wrapVaultFileDetailsForRecipient,
} from "./locked-vault-file-details";

const identity = async (seed: number) =>
  ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(seed)), new Uint8Array(64).fill(seed + 1));

describe("locked file details", () => {
  it("locks the name and folder so only the owner's key opens them", async () => {
    const alice = await identity(11);
    const eve = await identity(21);
    const locked = await lockVaultFileDetails({ name: "rune2.png", folder: "art/runes" }, alice);
    expect(locked.schema).toBe(LOCKED_FILE_DETAILS_SCHEMA);
    expect(JSON.stringify(locked)).not.toContain("rune2");
    expect(JSON.stringify(locked)).not.toContain("art/runes");
    await expect(openVaultFileDetails(locked, alice)).resolves.toEqual({ name: "rune2.png", folder: "art/runes" });
    await expect(openVaultFileDetails(locked, eve)).rejects.toThrow();
  });

  it("rejects altered ciphertext and a record moved under a different details key", async () => {
    const alice = await identity(31);
    const a = await lockVaultFileDetails({ name: "a.txt", folder: "" }, alice);
    const b = await lockVaultFileDetails({ name: "b.txt", folder: "" }, alice);
    const flipped = a.ciphertextHex.slice(0, -2) + (a.ciphertextHex.endsWith("00") ? "01" : "00");
    await expect(openVaultFileDetails({ ...a, ciphertextHex: flipped }, alice)).rejects.toThrow(/could not be opened/);
    await expect(openVaultFileDetails({ ...a, keyEnvelope: b.keyEnvelope }, alice)).rejects.toThrow();
  });

  it("keeps the same details key on rename so an existing recipient still reads the new name", async () => {
    const alice = await identity(41);
    const bob = await identity(51);
    const original = await lockVaultFileDetails({ name: "draft.pdf", folder: "work" }, alice);
    const wrap = await wrapVaultFileDetailsForRecipient(original, alice, exportDevicePqPublicBundle(bob));
    expect(wrap.recipientAddress).toBe(bob.address);
    await expect(openVaultFileDetails(original, bob, wrap)).resolves.toEqual({ name: "draft.pdf", folder: "work" });
    await expect(openVaultFileDetails(original, bob)).rejects.toThrow();

    const renamed = await lockVaultFileDetails({ name: "final.pdf", folder: "work/done" }, alice, { existing: original });
    expect(renamed.keyEnvelope.envelopeId).toBe(original.keyEnvelope.envelopeId);
    expect(renamed.ciphertextHex).not.toBe(original.ciphertextHex);
    await expect(openVaultFileDetails(renamed, bob, wrap)).resolves.toEqual({ name: "final.pdf", folder: "work/done" });
  });

  it("shows a placeholder until unlocked and leaves older files unchanged", () => {
    const base = { name: "Locked file", folder: "" } as VaultFile;
    const locked = { ...base, lockedDetails: { schema: LOCKED_FILE_DETAILS_SCHEMA } } as VaultFile;
    expect(displayVaultFileDetails(locked, undefined)).toEqual({ name: "Locked file", folder: "", locked: true });
    expect(displayVaultFileDetails(locked, { status: "locked" }).locked).toBe(true);
    expect(displayVaultFileDetails(locked, { status: "unlocked", name: "x.txt", folder: "f" })).toEqual({ name: "x.txt", folder: "f", locked: false });
    const older = { name: "older.txt", folder: "notes" } as VaultFile;
    expect(displayVaultFileDetails(older, { status: "locked" })).toEqual({ name: "older.txt", folder: "notes", locked: false });
  });
});
