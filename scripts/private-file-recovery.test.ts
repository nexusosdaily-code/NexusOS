import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  createSyntheticRecovery, recoverSyntheticFile, RECOVERY_FIXTURE, RECOVERY_MAX_BYTES,
} from "./fixtures/private-file-recovery";

type Fixture = Awaited<ReturnType<typeof createSyntheticRecovery>>;
let first: Fixture, second: Fixture;
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const decode = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));
const mutateHex = (value: string) => (value.startsWith("00") ? "01" : "00") + value.slice(2);
const restore = (backup = first.backup, file = first.file, secret = first.recoverySecret, binding = first.binding) =>
  recoverSyntheticFile(backup, file, secret, binding);
// Re-authenticate deliberately invalid manifests with the fixture participant's
// own secret so inner validation is exercised, not just GCM's tamper rejection.
async function changedManifest(patch: Record<string, unknown>) {
  const packet = decode(first.backup);
  const fromHex = (value: string) => Uint8Array.from(value.match(/../g)!, byte => parseInt(byte, 16));
  const toHex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  const key = await crypto.subtle.importKey("raw", first.recoverySecret, "AES-GCM", false, ["encrypt", "decrypt"]);
  const aad = encode(["wnsp-synthetic-file-recovery", packet.version, "file-decryption-only",
    first.binding.participantPin, first.binding.fileId]);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromHex(packet.iv), additionalData: aad, tagLength: 128 },
    key, fromHex(packet.ciphertext),
  );
  const manifest = { ...JSON.parse(new TextDecoder().decode(plain)), ...patch };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 }, key, encode(manifest),
  );
  return encode({ ...packet, iv: toHex(iv), ciphertext: toHex(new Uint8Array(encrypted)) });
}
beforeAll(async () => {
  first = await createSyntheticRecovery("a".repeat(64));
  second = await createSyntheticRecovery("b".repeat(64));
});

describe("offline participant-held synthetic recovery", () => {
  it("recovers exact file metadata/content from copied material in-process (not a native browser context)", async () => {
    const recovered = await restore(
      new Uint8Array(first.backup), new Uint8Array(first.file),
      new Uint8Array(first.recoverySecret), { ...first.binding },
    );
    expect(recovered).toEqual(RECOVERY_FIXTURE);
    expect(Object.isFrozen(recovered)).toBe(true);
    expect(Object.keys(first).sort()).toEqual(["backup", "binding", "file", "recoverySecret"]);
  });
  it("does not expose private labels, contents or file keys in either server-visible packet", () => {
    for (const bytes of [first.backup, first.file]) {
      const visible = new TextDecoder().decode(bytes);
      for (const value of Object.values(RECOVERY_FIXTURE)) expect(visible).not.toContain(value);
      expect(Object.keys(decode(bytes)).sort()).toEqual(
        ["ciphertext", "fileId", "iv", "participantPin", "version"],
      );
    }
    expect(first.recoverySecret.length).toBe(32);
  });
  it("uses distinct secrets, IVs, ciphertext and identifiers for each new backup", async () => {
    const another = await createSyntheticRecovery(first.binding.participantPin);
    expect(another.recoverySecret).not.toEqual(first.recoverySecret);
    expect(another.binding.fileId).not.toBe(first.binding.fileId);
    expect(decode(another.backup).iv).not.toBe(decode(first.backup).iv);
    expect(decode(another.file).iv).not.toBe(decode(first.file).iv);
    expect(another.backup).not.toEqual(first.backup);
  });
  it("refuses wrong or lost secrets; account labels provide no recovery authority", async () => {
    await expect(restore(first.backup, first.file, second.recoverySecret)).rejects.toThrow("refused");
    await expect(restore(first.backup, first.file, new Uint8Array(32))).rejects.toThrow("refused");
    for (const length of [0, 31, 33]) {
      await expect(restore(first.backup, first.file, new Uint8Array(length))).rejects.toThrow("refused");
    }
  });
  for (const target of ["backup", "file"] as const) {
    for (const field of ["version", "participantPin", "fileId", "iv", "ciphertext", "extra"] as const) {
      it(`rejects ${target} ${field} substitution`, async () => {
        const packet = decode(first[target]);
        if (field === "iv" || field === "ciphertext") packet[field] = mutateHex(packet[field]);
        else if (field === "participantPin") packet[field] = second.binding.participantPin;
        else if (field === "fileId") packet[field] = second.binding.fileId;
        else packet[field] = "substituted";
        const bytes = encode(packet);
        await expect(restore(
          target === "backup" ? bytes : first.backup,
          target === "file" ? bytes : first.file,
        )).rejects.toThrow("refused");
      });
    }
    it(`rejects missing, truncated, malformed and oversized ${target}`, async () => {
      for (const bytes of [
        new Uint8Array(), first[target].slice(0, -1), encode(null), encode([]),
        new Uint8Array([255]), new Uint8Array(RECOVERY_MAX_BYTES + 1),
      ]) {
        await expect(restore(
          target === "backup" ? bytes : first.backup,
          target === "file" ? bytes : first.file,
        )).rejects.toThrow("refused");
      }
    });
  }
  it("rejects cross-participant and cross-file recovery even with a valid secret", async () => {
    await expect(restore(first.backup, first.file, first.recoverySecret, second.binding)).rejects.toThrow();
    const another = await createSyntheticRecovery(first.binding.participantPin);
    await expect(restore(first.backup, another.file)).rejects.toThrow();
    await expect(restore(second.backup)).rejects.toThrow();
  });
  for (const [field, value] of [
    ["scope", "restore-signing-identity"], ["participantPin", "d".repeat(64)],
    ["fileId", "00000000-0000-4000-8000-000000000000"], ["fileKey", "00"],
    ["fileKey", "0".repeat(64)], ["fileSha256", "0".repeat(64)], ["extra", "unrecognised"],
  ] as const) {
    it(`rejects authenticated invalid recovery material: ${field} / ${value.length}`, async () => {
      await expect(restore(await changedManifest({ [field]: value }))).rejects.toThrow("refused");
    });
  }
  it("rejects malformed expected context and participant fingerprints", async () => {
    for (const participantPin of ["admin", "", "A".repeat(64), "a".repeat(65)]) {
      await expect(createSyntheticRecovery(participantPin)).rejects.toThrow();
      await expect(restore(first.backup, first.file, first.recoverySecret,
        { ...first.binding, participantPin })).rejects.toThrow();
    }
  });
  it("snapshots input buffers/context across asynchronous decryption without mutating caller data", async () => {
    const backup = first.backup.slice(), file = first.file.slice(), secret = first.recoverySecret.slice();
    const binding = { ...first.binding };
    const promise = restore(backup, file, secret, binding);
    backup.fill(0); file.fill(0); secret.fill(0); binding.fileId = second.binding.fileId;
    expect(await promise).toEqual(RECOVERY_FIXTURE);
    expect(await restore()).toEqual(RECOVERY_FIXTURE);
  });
  it("does not call network APIs or print secrets during creation, recovery or rejection", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => { throw new Error("Network forbidden"); });
    const logs = (["log", "info", "warn", "error", "debug"] as const)
      .map(level => vi.spyOn(console, level).mockImplementation(() => undefined));
    try {
      const fixture = await createSyntheticRecovery("c".repeat(64));
      await recoverSyntheticFile(fixture.backup, fixture.file, fixture.recoverySecret, fixture.binding);
      await expect(recoverSyntheticFile(fixture.backup, fixture.file, new Uint8Array(32), fixture.binding)).rejects.toThrow();
      expect(fetchSpy).not.toHaveBeenCalled();
      for (const log of logs) expect(log).not.toHaveBeenCalled();
    } finally { fetchSpy.mockRestore(); for (const log of logs) log.mockRestore(); }
  });
  it("does not restore service access, signing identity or revoke previously retained copies", async () => {
    expect(Object.keys(await restore()).sort()).toEqual(Object.keys(RECOVERY_FIXTURE).sort());
    // No grant/session/device argument exists: recovery is offline, not authorisation.
    // A retained valid backup can still decrypt later; there is no remote-erasure claim.
    expect(await restore()).toEqual(await restore());
  });
});
