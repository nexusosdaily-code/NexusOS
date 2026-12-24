import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Linking } from "react-native";
import { addNetworkStateListener, getNetworkStateAsync } from "expo-network";
import { getRandomBytesAsync, randomUUID } from "expo-crypto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { getDocumentAsync } from "expo-document-picker";
import { Directory, File, FileMode, Paths } from "expo-file-system";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import { bytesToHex } from "@noble/hashes/utils.js";
import { z } from "zod";
import {
  offlineAddress, offlineAuthority, offlineBinding, offlineDigest, offlineId,
  type OfflineOperation,
} from "../../../shared/wls-offline";
import { WLS_FILE_MAX_BYTES } from "../../../shared/wls-file-execution";
import { API_PATH, pairingSchema, pilotApi, PilotHttpError, pilotOrigin, receiptSchema, sessionSchema, type Receipt } from "./pilot-api";
import { allowRadio, bleRole, pilotUnavailable, requireRadio } from "./native";
import { wlsReceiptPath } from "../../../shared/wls-offline-links";
import { PilotVault, VAULT_RECORD, queueId, type QueueRow, type Vault } from "./vault";
import { BlePipe, canonicalDeviceSignature } from "./ble-channel";
import { transfer, type Approval, type PilotFile } from "./transfer";

type Pairing = { id: string; secret: string; confirmation: string; key: string };
type Prompt = { action: Approval; operation: OfflineOperation };
type Delivered = { file: PilotFile; digest: string; id: string };
const errorText = (error: unknown) => error instanceof Error && !(error instanceof z.ZodError)
  ? error.message.slice(0, 250) : "Unexpected pilot response or invalid input.";
const protection = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const VAULT_KEY = "nexusos.offline.v1.storage";
const persistence = {
  readCiphertext: () => AsyncStorage.getItem(VAULT_RECORD),
  writeCiphertext: (data: string) => AsyncStorage.setItem(VAULT_RECORD, data),
  readKey: () => SecureStore.getItemAsync(VAULT_KEY, protection),
  writeKey: (key: string) => SecureStore.setItemAsync(VAULT_KEY, key, protection),
  random: getRandomBytesAsync,
};
const connected = async () => {
  const network = await getNetworkStateAsync();
  return network.isConnected === true && network.isInternetReachable !== false;
};
async function requireOnline() {
  if (!await connected()) throw new Error("Reconnect to the internet before using NexusOS account or receipt services.");
}
function checkReceipt(receipt: Receipt, row: Extract<QueueRow, { status: "waiting" }>) {
  const operation = row.evidence.operation;
  if (receipt.id !== operation.id || receipt.digest !== operation.digest || receipt.name !== operation.name ||
      receipt.size !== operation.size || receipt.programHash !== operation.programHash ||
      receipt.senderId !== operation.senderAccount || receipt.recipientId !== operation.recipientAccount ||
      receipt.deviceReported.approved !== operation.approved || receipt.deviceReported.accepted !== row.evidence.acceptance.accepted ||
      receipt.deviceReported.verified !== row.evidence.acknowledgement.verified ||
      receipt.deviceReported.acknowledged !== row.evidence.acknowledgement.acknowledged)
    throw new Error("The returned receipt did not match the local operation.");
}

export function usePilot() {
  const [snapshot, setSnapshot] = useState<Vault | null>(null);
  const store = useRef<PilotVault | null>(null);
  if (!store.current) store.current = new PilotVault(persistence, setSnapshot);
  const vault = store.current;
  const [message, setMessage] = useState<string | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [selected, setSelected] = useState<PilotFile | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [delivered, setDelivered] = useState<Delivered | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ bytes: number; total: number } | null>(null);
  const [remote, setRemote] = useState<Receipt[]>([]);
  const [remoteCheckedAt, setRemoteCheckedAt] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [signInRequired, setSignInRequired] = useState(false);
  const task = useRef(false);
  const syncingRef = useRef(false);
  const link = useRef<BlePipe | null>(null);
  const confirm = useRef<(() => void) | null>(null);
  const mounted = useRef(false);
  const networkEpoch = useRef(0);

  const run = useCallback(async (work: () => Promise<void>) => {
    if (task.current || !mounted.current) return;
    task.current = true; setBusy(true); setMessage(null);
    try { await work(); }
    catch (error) { if (mounted.current) setMessage(errorText(error)); }
    finally { task.current = false; if (mounted.current) setBusy(false); }
  }, []);

  const sync = useCallback(async (manual = false) => {
    const { queue, identity, token } = vault.current();
    if (!identity || syncingRef.current || task.current || link.current || AppState.currentState !== "active") return;
    if (!token) { if (manual || queue.some(row => row.status === "waiting")) setSignInRequired(true); return; }
    syncingRef.current = true; setSyncing(true);
    const epoch = networkEpoch.current;
    if (manual) setSyncMessage(null);
    try {
      if (!await connected()) { if (manual) setSyncMessage("Offline. Waiting evidence stays on this device."); return; }
      // Deliberately small batches so reconnects do not monopolise the service.
      for (const row of queue.filter(row => row.status === "waiting").slice(0, 4)) {
        if (link.current || AppState.currentState !== "active" || vault.current().token !== token) return;
        const id = row.evidence.operation.id;
        const change = (entry: QueueRow) => vault.update(old => ({
          ...old, queue: old.queue.map(item => queueId(item) === id && item.status === "waiting" ? entry : item),
        }));
        try {
          const saved = await pilotApi("/reconcile", receiptSchema, row.evidence, token);
          checkReceipt(saved, row);
          await change({ status: "saved", receipt: saved,
            localRole: row.evidence.operation.recipientAccount === identity.account ? "recipient" : "sender" });
        } catch (error) {
          if (error instanceof PilotHttpError && [400, 403, 404, 409, 410, 422].includes(error.status)) {
            await change({ status: "review", evidence: row.evidence, reason: error.message });
          } else throw error;
        }
      }
      const receipts = await pilotApi("/receipts", z.array(receiptSchema).max(32), undefined, token);
      if (vault.current().token === token && epoch === networkEpoch.current && await connected() && epoch === networkEpoch.current) {
        if (receipts.some(r => ![r.senderId, r.recipientId].includes(identity.account))) throw new Error("Unexpected receipt account");
        setRemote(receipts); setRemoteCheckedAt(new Date().toISOString()); setSignInRequired(false);
        if (manual) setSyncMessage("Checked private receipts. No file bytes were sent.");
      }
    } catch (error) {
      setRemote([]); setRemoteCheckedAt(null);
      if (error instanceof PilotHttpError && error.status === 401) {
        if (vault.current().token !== token) return;
        setSignInRequired(true); setRemote([]); setReceipt(null);
        await vault.update(old => old.token === token ? { ...old, token: null } : old).catch(() => {
          setSyncMessage("Could not update saved sign-in. Your evidence was not removed.");
        });
      } else setSyncMessage("Sync was not confirmed. Waiting evidence stays on this device; retry does not send the file.");
    } finally { syncingRef.current = false; setSyncing(false); }
  }, [vault]);

  useEffect(() => {
    mounted.current = true;
    if (pilotUnavailable) return () => { mounted.current = false; };
    let active = true;
    void vault.open().then(() => { if (active) void sync(); }).catch(error => { if (active) setMessage(errorText(error)); });
    const net = addNetworkStateListener(state => {
      if (!active) return;
      if (state.isConnected && state.isInternetReachable !== false) void sync();
      else {
        networkEpoch.current++;
        setRemote([]); setRemoteCheckedAt(null);
      }
    });
    const app = AppState.addEventListener("change", state => {
      if (state !== "active") link.current?.close("Nearby transfer stopped when the app left the foreground.");
      else void sync();
    });
    const timer = setInterval(() => { if (vault.current().queue.some(row => row.status === "waiting")) void sync(); }, 30_000);
    return () => { active = false; mounted.current = false; clearInterval(timer); net.remove(); app.remove(); link.current?.close(); };
  }, [sync, vault]);

  const startPairing = (mode: "enrol" | "resume") => run(async () => {
    const native = requireRadio();
    if (!snapshot) throw new Error("Open the encrypted vault before enrolling.");
    await requireOnline();
    const existingKey = await native.publicKey(false);
    if (mode === "resume" && (!existingKey || !snapshot.identity || snapshot.identity.key !== existingKey))
      throw new Error("The local signing key is missing or changed. Choose Enrol or renew and use the same NexusOS account.");
    const key = existingKey ?? await native.publicKey(true);
    if (!key) throw new Error("The protected device signing key could not be created.");
    const secret = bytesToHex(await getRandomBytesAsync(32));
    const confirmation = bytesToHex(await getRandomBytesAsync(6));
    const { id } = await pilotApi("/pair", pairingSchema, {
      proof: offlineDigest(secret), confirmation: offlineDigest(confirmation), publicKey: key, role: bleRole, mode,
    });
    setPairing({ id, secret, confirmation, key });
  });
  const openApproval = () => run(async () => {
    if (!pairing) return;
    await requireOnline();
    await Linking.openURL(`${pilotOrigin()}${API_PATH}/approve/${pairing.id}`);
  });
  const finishPairing = async () => {
    await run(async () => {
      if (!pairing) return;
      const native = requireRadio();
      await requireOnline();
      const proof = offlineDigest(pairing.secret);
      const signature = canonicalDeviceSignature(await native.sign(offlineBinding("browser-pairing", { id: pairing.id, proof })));
      const result = await pilotApi("/exchange", sessionSchema, { id: pairing.id, secret: pairing.secret, signature });
      const a = result.authority;
      if (a.key !== pairing.key || a.role !== bleRole) throw new Error("Enrolment does not match this device.");
      await vault.update(old => {
        if (old.identity && old.identity.account !== a.account) throw new Error("Use the original NexusOS account for this device.");
        return { ...old, identity: a, token: result.token, peer: old.identity?.id === a.id ? old.peer : null };
      });
      setPairing(null); setSignInRequired(false);
    });
    await sync();
  };
  const preparePeer = (device: string, address: string) => run(async () => {
    await requireOnline();
    const valid = z.object({ device: offlineId, address: offlineAddress }).safeParse({ device: device.trim(), address: address.trim() });
    if (!valid.success) throw new Error("Enter the other device’s exact NexusOS wave address and device ID.");
    const { token, identity } = vault.current();
    if (!token || !identity) throw new Error("Enrol or sign in to NexusOS first.");
    const peer = await pilotApi("/peer", offlineAuthority, valid.data, token);
    if (peer.role === identity.role || peer.account === identity.account || peer.device !== valid.data.device ||
        peer.address !== valid.data.address) throw new Error("Choose the other platform and a different NexusOS account.");
    await vault.update(old => ({ ...old, peer }));
    setSelected(null); setMessage("Peer prepared. Both devices must prepare each other before going offline.");
  });
  const chooseFile = () => run(async () => {
    requireRadio();
    const result = await getDocumentAsync({ copyToCacheDirectory: false, multiple: false });
    if (result.canceled) return;
    const asset = result.assets[0];
    if (!asset || (asset.size !== undefined && (asset.size < 1 || asset.size > WLS_FILE_MAX_BYTES)) ||
        !/^[^\u0000-\u001f\u007f/\\]{1,128}$/u.test(asset.name) || asset.name === "." || asset.name === "..")
      throw new Error("Choose a non-empty file up to 64 KiB with a valid file name.");
    const handle = new File(asset.uri).open(FileMode.ReadOnly);
    try {
      const bytes = await handle.readBytes(WLS_FILE_MAX_BYTES + 1);
      if (!bytes.length || bytes.length > WLS_FILE_MAX_BYTES || (asset.size != null && asset.size !== bytes.length))
        throw new Error("The file was empty, too large or changed while reading.");
      setSelected({ name: asset.name, bytes });
    } finally { handle.close(); }
  });
  const start = async (sending: boolean) => {
    await run(async () => {
      const native = requireRadio();
      const { identity, peer } = vault.current();
      if (!identity || !peer) throw new Error("Enrol and prepare the other device while online first.");
      if (identity.expires <= Date.now() || peer.expires <= Date.now()) throw new Error("Enrolment expired. Renew and prepare each other again online.");
      if (await native.publicKey(false) !== identity.key) throw new Error("Signing key changed or is missing. Enrol again while online.");
      if (sending && !selected) throw new Error("Choose a file to offer.");
      vault.assertSpace();
      await allowRadio();
      if (AppState.currentState !== "active") throw new Error("Keep NexusOS open in the foreground.");
      setStage("Starting Bluetooth…"); setProgress(null);
      const pipe = new BlePipe(native, state => setStage(({ searching: "Looking for the iPad…",
        linking: "Opening Bluetooth…", advertising: "Waiting for the Galaxy…", ready: "Authenticating the prepared peer…" })[state] ?? "Opening Bluetooth…"));
      link.current = pipe;
      let queued = false;
      try {
        await transfer(pipe, identity, peer, sending ? selected : null, async message => canonicalDeviceSignature(await native.sign(message)), {
          permission: async (action, operation) => {
            setStage({ approve: "Review the exact file operation", accept: "Review the incoming file", acknowledge: "The bytes matched the signed digest" }[action]);
            setPrompt({ action, operation });
            const wait = new Promise<void>(resolve => { confirm.current = resolve; });
            const timer = setTimeout(() => pipe.close("Approval timed out. Start a new nearby transfer."), 95_000);
            try { await pipe.untilClosed(wait); }
            finally { clearTimeout(timer); confirm.current = null; setPrompt(null); }
            setStage(action === "approve" ? "Waiting for recipient acceptance…"
              : action === "accept" ? "Receiving bytes by Bluetooth…" : "Saving signed evidence on this device…");
          },
          progress: (bytes, total) => { setStage(bytes === total && sending ? "Waiting for recipient acknowledgement…" : "Transferring over Bluetooth only…"); setProgress({ bytes, total }); },
          verified: (file, digest, id) => { setDelivered({ file, digest, id }); },
          queue: evidence => vault.enqueue(evidence),
          queued: () => { queued = true; setStage("Signed acknowledgement saved on this device"); if (sending) setSelected(null); },
        }, { random: getRandomBytesAsync, operationId: randomUUID });
      } catch (error) {
        if (queued) setMessage("Signed evidence is saved locally. Final Bluetooth confirmation was interrupted.");
        else {
          setStage(null);
          throw new Error(`${errorText(error)} This device did not queue an acknowledgement. Check the receipt queue before starting a new transfer.`);
        }
      } finally {
        pipe.close(); await pipe.finished().catch(() => {});
        setPrompt(null); link.current = null;
      }
    });
    await sync();
  };
  const exportFile = () => run(async () => {
    if (!delivered || !await isAvailableAsync()) throw new Error("File export is unavailable on this device.");
    const folder = new Directory(Paths.cache, "wls-offline-export");
    if (!folder.exists) folder.create({ idempotent: true });
    const target = new File(folder, `received-${delivered.file.name}`);
    target.create({ overwrite: true }); target.write(delivered.file.bytes);
    await shareAsync(target.uri, { dialogTitle: "Save verified file" });
  });
  const openReceipt = (value: Receipt) => setReceipt(value);
  const removeReviewedCopy = (id: string) => run(async () => {
    await vault.update(old => ({ ...old, queue: old.queue.filter(row => row.status !== "review" || queueId(row) !== id) }));
  });
  const lookupReceipt = (id: string) => run(async () => {
    await requireOnline();
    const token = vault.current().token;
    if (!token) { setSignInRequired(true); return; }
    const receiptId = offlineId.safeParse(id.trim());
    if (!receiptId.success) throw new Error("Enter the original private receipt ID.");
    try {
      const result = await pilotApi(`/receipts/${receiptId.data}`, receiptSchema, undefined, token);
      const account = vault.current().identity?.account;
      if (result.receiptId !== receiptId.data || !account || ![result.senderId, result.recipientId].includes(account))
        throw new Error("The returned evidence does not match this account and receipt.");
      setReceipt(result);
    }
    catch (error) {
      if (error instanceof PilotHttpError && error.status === 401) setSignInRequired(true);
      throw error;
    }
  });
  const openWebReceipt = (id: string) => run(async () => {
    await requireOnline();
    const path = wlsReceiptPath(id);
    if (!path) throw new Error("This private receipt link is unavailable.");
    await Linking.openURL(`${pilotOrigin()}${path}`);
  });
  return { snapshot, busy, syncing, message, syncMessage, signInRequired, pairing, selected, prompt, delivered, stage, progress,
    remote, remoteCheckedAt, receipt, canCancel: !!link.current, startPairing, openApproval, finishPairing,
    preparePeer, chooseFile, start, exportFile, openReceipt, lookupReceipt, removeReviewedCopy, openWebReceipt,
    closeReceipt: () => setReceipt(null), clearPairing: () => setPairing(null), cancel: () => link.current?.close(),
    approve: () => { confirm.current?.(); }, sync };
}
