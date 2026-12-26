import { useEffect, useRef, useState } from "react";
import { compileWlsCore } from "@shared/wls-core-runtime";
import { executeWlsFile, WLS_FILE_MAX_BYTES, WLS_FILE_SOURCE, type WlsFileOperation, type WlsFileBlock, type WlsFileSelection } from "@shared/wls-file-execution";
import { P2PFileConnection } from "@/lib/p2p-file-transfer";
import { explorerUrl } from "@/lib/explorer-read";
import { readWlsFileBlocks, readWlsFileOperations } from "@/lib/wls-file-read";
import { sendWlsSignal, WlsFileHttpError } from "@/lib/wls-file-signaling";
import { readNearbyReceipt, useWlsOnline } from "@/lib/wls-nearby-read";
import type { NearbyReceipt } from "@shared/wls-nearby-receipt";

export type WlsLocalFile = { progress: number; status: string; verified?: boolean; digest?: string; url?: string; failed?: boolean; verifying?: boolean; reconnecting?: boolean };
export type WlsActionFeedback = { state: "working" | "success" | "error"; message?: string };
type ReceiptEvidence = {
  id: string; owner: string; attempt: number;
  result: { state: "ready"; operation: WlsFileOperation } | { state: "nearby"; receipt: NearbyReceipt } |
    { state: "unavailable" | "error" | "offline" };
};
const sha256 = async (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", buffer)), x => x.toString(16).padStart(2, "0")).join("");
export function useWlsFileWorkflow(ownerId: string, options: { createPeer?: () => RTCPeerConnection; openedRequest?: string; openedReceipt?: string } = {}) {
  const [source, changeSource] = useState(WLS_FILE_SOURCE), [bytecode, setBytecode] = useState("");
  const [compiledSource, setCompiledSource] = useState(""), [permission, setPermission] = useState(false);
  const [recipient, changeRecipient] = useState(""), [selection, setSelection] = useState<WlsFileSelection | null>(null);
  const [invitation, setInvitation] = useState<{ token: string; expiresAt: string } | null>(null);
  const [operations, setOperations] = useState<WlsFileOperation[]>([]), [blocks, setBlocks] = useState<WlsFileBlock[]>([]);
  const [local, setLocal] = useState<Record<string, WlsLocalFile>>({}), [error, setError] = useState("");
  const [checking, setChecking] = useState(true);
  const [feedback, setFeedback] = useState<Record<string, WlsActionFeedback>>({});
  const [confirmedRequestId, setConfirmedRequestId] = useState<string | null>(null);
  const [runSelectionId, setRunSelectionId] = useState<string | null>(null);
  const [receiptEvidence, setReceiptEvidence] = useState<ReceiptEvidence | null>(null);
  const [receiptAttempt, setReceiptAttempt] = useState(0);
  const online = useWlsOnline();
  const owner = useRef(""), generation = useRef(0), selecting = useRef(0);
  const abort = useRef(new AbortController()), queue = useRef<Promise<void>>(Promise.resolve());
  const files = useRef(new Map<string, File>()), cursors = useRef(new Map<string, string>());
  const peers = useRef(new Map<string, P2PFileConnection>()), urls = useRef<string[]>([]);
  const started = useRef(new Set<string>());
  const file = useRef<File | null>(null);
  const running = useRef(false);
  const openedRequest = useRef(options.openedRequest);
  openedRequest.current = options.openedRequest;
  const incomingRetry = useRef<{ id: string; after: number } | null>(null);
  function cleanup() {
    generation.current++; selecting.current++; abort.current.abort(); abort.current = new AbortController();
    peers.current.forEach(peer => peer.close()); peers.current.clear();
    urls.current.forEach(URL.revokeObjectURL); urls.current = [];
    files.current.clear(); cursors.current.clear(); started.current.clear(); file.current = null;
    running.current = false;
    incomingRetry.current = null;
    setOperations([]); setBlocks([]); setLocal({}); setSelection(null); setError(""); setFeedback({});
    setConfirmedRequestId(null); setRunSelectionId(null);
    setReceiptEvidence(null);
    changeRecipient(""); setInvitation(null); setPermission(false); changeSource(WLS_FILE_SOURCE); setBytecode(""); setCompiledSource("");
  }
  async function api(path: string, body?: unknown, expected = owner.current, signal = abort.current.signal) {
    const epoch = generation.current;
    const response = await fetch("/api/wls/files/" + path, { credentials: "include", cache: "no-store", signal,
      headers: { "Content-Type": "application/json", "X-WLS-Owner": expected },
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }) });
    if (epoch !== generation.current || expected !== owner.current) throw new DOMException("Account changed", "AbortError");
    const value = await response.json().catch(error => {
      if (!response.ok) throw new WlsFileHttpError("WLS file action failed", response.status);
      throw error;
    });
    if (epoch !== generation.current || expected !== owner.current) throw new DOMException("Account changed", "AbortError");
    if (!response.ok) throw new WlsFileHttpError(value?.error || "WLS file action failed", response.status);
    return value;
  }
  async function action(run: () => Promise<void>, clearError = true, feedbackKey?: string) {
    const epoch = generation.current;
    if (!owner.current || owner.current !== ownerId) return;
    if (feedbackKey) setFeedback(previous => ({ ...previous, [feedbackKey]: { state: "working" } }));
    if (clearError) setError("");
    try {
      await run();
      if (feedbackKey && epoch === generation.current) setFeedback(previous => ({ ...previous, [feedbackKey]: { state: "success" } }));
    }
    catch (cause) {
      if (epoch !== generation.current || (cause instanceof DOMException && cause.name === "AbortError")) return;
      const message = cause instanceof Error ? cause.message : "WLS file action failed";
      if (feedbackKey) setFeedback(previous => ({ ...previous, [feedbackKey]: { state: "error", message } }));
      setError(message);
      setOperations([]); setBlocks([]); setChecking(false);
    }
  }
  function update(id: string, patch: Partial<WlsLocalFile>) {
    setLocal(previous => ({ ...previous, [id]: { ...(previous[id] ?? { progress: 0, status: "waiting" }), ...patch } }));
  }
  function refresh() {
    const epoch = generation.current, expected = owner.current;
    const next = queue.current.catch(() => {}).then(async () => {
      if (!expected || epoch !== generation.current || expected !== owner.current) return;
      const [rawOperations, rawBlocks] = await Promise.all([api("operations", undefined, expected), api("blocks", undefined, expected)]);
      const items = readWlsFileOperations(rawOperations, expected), publicItems = readWlsFileBlocks(rawBlocks);
      const target = openedRequest.current, retry = incomingRetry.current;
      if (target && !items.some(item => item.id === target) && (retry?.id !== target || Date.now() >= retry.after)) {
        try {
          const raw = await api(`incoming/${target}`, undefined, expected);
          const [item] = readWlsFileOperations([raw], expected);
          if (epoch !== generation.current || expected !== owner.current) return;
          if (openedRequest.current === target && item.id === target && item.recipientId === expected) items.unshift(item);
        } catch {
          if (epoch !== generation.current || expected !== owner.current) return;
          incomingRetry.current = { id: target, after: Date.now() + 5000 };
        }
      }
      if (epoch !== generation.current || expected !== owner.current) return;
      setOperations(items); setBlocks(publicItems); setChecking(false);
      for (const operation of items as WlsFileOperation[]) {
        if (epoch !== generation.current) return;
        if (operation.state === "accepted" && operation.senderId === expected && !started.current.has(operation.id)) {
          const sourceFile = files.current.get(operation.id);
          if (sourceFile) {
            try {
              await makePeer(operation, sourceFile).start();
            } catch {
              if (epoch !== generation.current) return;
              peers.current.get(operation.id)?.close();
              update(operation.id, { status: "This tab could not start the peer connection", failed: true });
            }
          }
        }
        if (operation.verifiedAt && operation.senderId === expected) peers.current.get(operation.id)?.acknowledged();
        if (operation.state === "cancelled") {
          peers.current.get(operation.id)?.close(); files.current.delete(operation.id);
          update(operation.id, { status: "cancelled" });
        }
        if (operation.state === "accepted" && peers.current.has(operation.id)) {
          const signals = await api(`signals/${operation.id}?after=${cursors.current.get(operation.id) || "0"}`, undefined, expected);
          for (const message of signals) {
            if (epoch !== generation.current) return;
            await peers.current.get(operation.id)?.signal(message.body); cursors.current.set(operation.id, message.sequence);
          }
        }
      }
    });
    queue.current = next; return next;
  }
  function makePeer(operation: WlsFileOperation, sourceFile?: File) {
    const epoch = generation.current, expected = owner.current;
    const current = () => epoch === generation.current && owner.current === expected;
    if (peers.current.size >= 4) throw new Error("Finish or cancel a current WLS file transfer first");
    started.current.add(operation.id);
    const signaling = new AbortController();
    const peer: P2PFileConnection = new P2PFileConnection({
      id: operation.id, info: { name: operation.name, size: operation.size, type: "application/octet-stream" },
      file: sourceFile, merkle: true, ...(options.createPeer ? { createPeer: options.createPeer } : {}),
      signal: signal => {
        if (!current() || signaling.signal.aborted) return;
        void sendWlsSignal(attempt => api(`signal/${operation.id}`, signal, expected, attempt), signaling.signal).catch(() => {
          if (!current() || signaling.signal.aborted) return;
          peer.close();
          update(operation.id, { status: "Could not exchange connection details. Delivery was not confirmed.",
            failed: true, verifying: false, reconnecting: false });
        });
      },
      progress: progress => { if (current()) update(operation.id, { progress, status: "transferring" }); },
      reconnecting: reconnecting => { if (current()) update(operation.id, { reconnecting }); },
      received: blob => {
        if (!current()) return;
        update(operation.id, { verifying: true, status: "Verifying file" });
        void action(async () => {
          let digest: string;
          try {
            digest = await sha256(await blob.arrayBuffer());
            if (!current()) return;
            if (digest !== operation.digest || blob.size !== operation.size) throw new Error("Selected-file binding failed");
          } catch (cause) {
            if (current()) update(operation.id, { verifying: false, failed: true, status: "File verification failed" });
            throw cause;
          }
          if (!current()) return;
          const url = URL.createObjectURL(blob); urls.current.push(url);
          update(operation.id, { verified: true, verifying: false, digest, url, progress: 100, status: "File verified locally" });
          await api(`verify/${operation.id}`, { digest, size: blob.size }, expected); await refresh();
        });
      },
      failed: message => { if (current()) update(operation.id, { status: message, failed: true, verifying: false, reconnecting: false }); },
      closed: () => {
        signaling.abort();
        if (current()) { peers.current.delete(operation.id); files.current.delete(operation.id); }
      },
    });
    peers.current.set(operation.id, peer); update(operation.id, { status: "connecting" }); return peer;
  }
  useEffect(() => {
    cleanup(); owner.current = ownerId; setChecking(!!ownerId);
    if (!ownerId) return;
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      await action(refresh, false);
      if (!stopped) timer = setTimeout(tick, 1000);
    };
    let timer: ReturnType<typeof setTimeout>;
    void tick();
    return () => { stopped = true; clearTimeout(timer); abort.current.abort(); peers.current.forEach(peer => peer.close()); urls.current.forEach(URL.revokeObjectURL); };
  }, [ownerId]);
  useEffect(() => {
    const id = options.openedReceipt;
    if (!ownerId || !id || !online) { setReceiptEvidence(null); return; }
    const request = new AbortController();
    const refreshOnFocus = () => setReceiptAttempt(attempt => attempt + 1);
    window.addEventListener("focus", refreshOnFocus);
    const show = (result: ReceiptEvidence["result"]) => {
      if (!request.signal.aborted) setReceiptEvidence({ id, owner: ownerId, attempt: receiptAttempt, result });
    };
    void (async () => {
      try {
        const raw = await api(`receipts/${id}`, undefined, ownerId, request.signal);
        if (raw && typeof raw === "object" && "offline" in raw) {
          show({ state: "nearby", receipt: readNearbyReceipt(raw, ownerId, id) }); return;
        }
        const [operation] = readWlsFileOperations([raw], ownerId);
        if (operation.receiptId !== id || operation.state !== "included" || operation.block?.receiptId !== id)
          throw new Error("The returned WLS evidence does not match this receipt");
        show({ state: "ready", operation });
      } catch (error) {
        show({ state: error instanceof WlsFileHttpError && [403, 404].includes(error.status) ? "unavailable" : "error" });
      }
    })();
    return () => { request.abort(); window.removeEventListener("focus", refreshOnFocus); };
  }, [ownerId, options.openedReceipt, receiptAttempt, online]);
  async function selectFile(selected?: File) {
    const sequence = ++selecting.current, epoch = generation.current;
    file.current = null; setSelection(null); setPermission(false);
    if (!selected) return;
    await action(async () => {
      if (selected.size < 1 || selected.size > WLS_FILE_MAX_BYTES) throw new Error("Choose a non-empty file up to 64 KiB");
      if (selected.name.length > 128) throw new Error("File names are limited to 128 characters for WLS requests");
      const digest = await sha256(await selected.arrayBuffer());
      if (sequence !== selecting.current || epoch !== generation.current) return;
      file.current = selected;
      setSelection({ id: crypto.randomUUID(), recipient, name: selected.name, size: selected.size, digest });
    }, true, "select");
  }
  function setRecipient(value: string) {
    changeRecipient(value); setInvitation(null); selecting.current++; file.current = null; setSelection(null); setPermission(false);
    setFeedback(previous => {
      const { select, ...remaining } = previous;
      return remaining;
    });
  }
  function useInvitation(address: string, token: string, expiresAt: string) {
    setRecipient(address);
    setInvitation({ token, expiresAt });
  }
  function setSource(value: string) { changeSource(value); setBytecode(""); setCompiledSource(""); }
  function compile() {
    setError("");
    try { const result = compileWlsCore(source); setBytecode(JSON.stringify(result.code, null, 2)); setCompiledSource(source); }
    catch (cause) { setBytecode(""); setCompiledSource(""); setError(String(cause)); }
  }
  async function run() {
    if (running.current || !selection || confirmedRequestId === selection.id || owner.current !== ownerId) return;
    const epoch = generation.current;
    running.current = true; setRunSelectionId(selection.id);
    try {
      await action(async () => {
        if (!file.current || selection.recipient !== recipient || !permission || compiledSource !== source)
          throw new Error("Compile, select the recipient and file, and authorise this exact request first");
        executeWlsFile(source, selection);
        const sourceFile = file.current;
        const raw = await api("admit", { source, selection, permission, ...(invitation ? { invite: invitation.token } : {}) });
        const [result] = readWlsFileOperations([raw], ownerId);
        if (result.id !== selection.id || result.senderId !== ownerId)
          throw new Error("The server did not confirm this exact request");
        if (result.state === "requested" || result.state === "accepted") files.current.set(result.id, sourceFile);
        setConfirmedRequestId(result.id);
        await refresh();
      }, true, "run");
    } finally {
      if (epoch === generation.current) running.current = false;
    }
  }
  const participantAction = (name: string, id: string, body: unknown = {}) => action(async () => {
    await api(`${name}/${id}`, body); if (name === "cancel") peers.current.get(id)?.close(); await refresh();
  }, true, `${name}:${id}`);
  const visible = owner.current === ownerId;
  const openedEvidence = !online && options.openedReceipt ? { state: "offline" as const } :
    visible && receiptEvidence && receiptEvidence.id === options.openedReceipt &&
    receiptEvidence.owner === ownerId && receiptEvidence.attempt === receiptAttempt ? receiptEvidence.result : undefined;
  return {
    source: visible ? source : WLS_FILE_SOURCE, setSource, example: WLS_FILE_SOURCE, compile,
    bytecode: visible ? bytecode : "", recipient: visible ? recipient : "", setRecipient, selectFile,
    selection: visible ? selection : null, permission: visible && permission, setPermission,
    operations: visible ? operations : [], blocks: visible ? blocks : [], local: visible ? local : {},
    error: visible ? error : "", checking: !visible || checking, feedback: visible ? feedback : {},
    runFeedback: visible && (runSelectionId === selection?.id || feedback.run?.state === "working") ? feedback.run : undefined,
    openedEvidence, retryReceipt: () => setReceiptAttempt(attempt => attempt + 1),
    confirmedRequestId: visible && confirmedRequestId === selection?.id ? confirmedRequestId : null,
    canRun: visible && !!ownerId && !!selection && selection.id !== confirmedRequestId &&
      selection.recipient === recipient && permission && compiledSource === source && !!bytecode,
    invitation: visible && invitation ? { expiresAt: invitation.expiresAt } : null,
    useInvitation,
    issueInvitation: () => api("invites/issue", {}, ownerId),
    resolveInvitation: (token: string) => api("invites/resolve", { token }, ownerId),
    revokeInvitation: (token: string) => api("invites/revoke", { token }, ownerId),
    run, refresh: () => action(async () => { incomingRetry.current = null; setChecking(true); setOperations([]); setBlocks([]); await refresh(); }, true, "refresh"),
    accept: (id: string) => action(async () => {
      const operation = operations.find(op => op.id === id);
      if (!operation || operation.recipientId !== owner.current || peers.current.has(id)) throw new Error("Receiver request unavailable");
      makePeer(operation); await api(`accept/${id}`, {}); await refresh();
    }, true, `accept:${id}`),
    saveVerification: (id: string) => action(async () => {
      const operation = operations.find(op => op.id === id), verified = local[id];
      if (!operation || !verified?.verified || !verified.digest) throw new Error("A verified local file is required");
      await api(`verify/${id}`, { digest: verified.digest, size: operation.size }); await refresh();
    }, true, `verify:${id}`),
    acknowledge: (id: string) => action(async () => {
      const operation = operations.find(op => op.id === id);
      if (!local[id]?.verified || !operation?.ackToken) throw new Error("Verify this file locally before explicitly acknowledging");
      await api(`ack/${id}`, { token: operation.ackToken }); await refresh();
    }, true, `ack:${id}`),
    cancel: (id: string) => participantAction("cancel", id),
    recover: (id: string) => participantAction("recover", id),
    explorerLink: (block: WlsFileBlock) => explorerUrl("blocks", "block", block.id),
  };
}
