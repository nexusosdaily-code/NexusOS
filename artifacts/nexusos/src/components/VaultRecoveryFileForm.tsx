import { useState, type FormEvent } from "react";
import { ArrowDownToLine, LoaderCircle } from "lucide-react";
import { encryptDeviceKeyBackup, type DeviceIdentity, type WlsPsiCoordinate } from "@shared/wls-self-custodial-tx";
import { ensureStoredPairedDeviceIdentity } from "@/lib/private-vault-crypto";
import { recordDeviceKeyBackup } from "@/lib/device-key-backup-marker";

const field = "min-h-11 w-full rounded-xl border border-[#d4d1c6] bg-[#fdfcf8] px-3.5 text-sm text-[#283b35] placeholder:text-[#9b9c91] outline-none transition focus:border-[#287c70] focus:ring-2 focus:ring-[#287c70]/10";
const primary = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#155b50] px-4 text-sm font-semibold text-[#f4f3e8] transition hover:bg-[#0e493f] disabled:cursor-not-allowed disabled:opacity-50";

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Saves a password-protected recovery file of this device's encryption key.
 * Same file format as Device Signer, so Device Signer can restore it. The file is
 * made on this device and downloaded; nothing is sent to the server.
 */
export function VaultRecoveryFileForm({ identity, coordinate, onSaved }: {
  identity: DeviceIdentity;
  coordinate?: WlsPsiCoordinate | null;
  onSaved: () => void;
}) {
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [saved, setSaved] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setProblem("");
    setSaved(false);
    if (passphrase.length < 8) { setProblem("Use at least 8 characters for your recovery password."); return; }
    if (passphrase !== confirm) { setProblem("The two passwords don't match. Type the same password in both boxes."); return; }
    setBusy(true);
    try {
      const paired = await ensureStoredPairedDeviceIdentity();
      if (!paired || paired.address !== identity.address) {
        throw new Error("The encryption key on this device changed. Reload Wave Vault and try again.");
      }
      const backup = await encryptDeviceKeyBackup(paired, passphrase, coordinate ? { coordinate } : undefined);
      downloadJson(`wls-device-key-${paired.address.slice(0, 12)}.wlskey.json`, backup);
      recordDeviceKeyBackup(paired);
      setPassphrase("");
      setConfirm("");
      setSaved(true);
      onSaved();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not make the recovery file.");
    } finally {
      setBusy(false);
    }
  };

  return <form onSubmit={submit} className="space-y-2" data-testid="vault-recovery-form">
    <p className="text-[11px] leading-relaxed text-[#5f6d64]">Pick a password, then download the file. Keep the file and the password somewhere safe. Nobody else has a copy: we can&apos;t recover it for you.</p>
    <label className="block text-[11px] font-semibold text-[#51665c]">Recovery password
      <input type="password" autoComplete="new-password" className={`${field} mt-1`} value={passphrase} onChange={event => setPassphrase(event.target.value)} disabled={busy} data-testid="vault-recovery-passphrase" />
    </label>
    <label className="block text-[11px] font-semibold text-[#51665c]">Type it again
      <input type="password" autoComplete="new-password" className={`${field} mt-1`} value={confirm} onChange={event => setConfirm(event.target.value)} disabled={busy} data-testid="vault-recovery-confirm" />
    </label>
    {problem && <p role="alert" className="rounded-lg border border-[#e2c3a5] bg-[#fbefe2] px-2.5 py-2 text-[11px] leading-relaxed text-[#7a4a22]" data-testid="vault-recovery-problem">{problem}</p>}
    {saved && <p role="status" className="text-[11px] font-semibold text-[#1e5c4c]" data-testid="vault-recovery-saved">Recovery file downloaded. Keep it with its password.</p>}
    <button type="submit" disabled={busy || !passphrase || !confirm} className={`${primary} w-full sm:w-auto`} data-testid="vault-recovery-download">
      {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ArrowDownToLine className="h-4 w-4" />}{busy ? "Making the file…" : "Download recovery file"}
    </button>
    <p className="text-[9px] text-[#8a8f84]">Technical: passphrase-encrypted WLS key backup (.wlskey.json), restorable in Device Signer.</p>
  </form>;
}
