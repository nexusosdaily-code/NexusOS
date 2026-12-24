import { useEffect, useRef, useState } from "react";
import { compileWlsCore } from "../../../shared/wls-core-runtime";
import { P2PFileConnection } from "../../../client/src/lib/p2p-file-transfer";
import { readValidated } from "../../../client/src/lib/explorer-read";
import { EXAMPLE, execute, MAX_FILE, validatePublicBlocks, type Operation, type PublicBlock, type Selection } from "./contract";

export type DemoModel = ReturnType<typeof useDemo>;
type Local = { progress: number; status: string; url?: string; verified?: boolean };
const sha256 = async (bytes: ArrayBuffer) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
  b => b.toString(16).padStart(2, "0")).join("");
export function useDemo() {
  const readOnly = document.body.dataset.readOnly === "true";
  const [actor, setActor] = useState("");
  const [source, setSourceState] = useState(EXAMPLE);
  const [bytecode, setBytecode] = useState("");
  const [compiledSource, setCompiledSource] = useState("");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [permission, setPermission] = useState(false);
  const [operations, setOperations] = useState<Operation[]>([]);
  const [blocks, setBlocks] = useState<PublicBlock[]>([]);
  const [local, setLocal] = useState<Record<string, Local>>({});
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(true);
  const [fault, setFault] = useState("none");
  const owner = useRef(""), epoch = useRef(0), abort = useRef(new AbortController());
  const files = useRef(new Map<string, File>()), peers = useRef(new Map<string, P2PFileConnection>());
  const cursors = useRef(new Map<string, number>()), urls = useRef<string[]>([]);
  const refreshQueue = useRef<Promise<void>>(Promise.resolve());
  const selecting = useRef(0);
  function cleanup() {
    epoch.current++; selecting.current++; abort.current.abort(); abort.current = new AbortController();
    peers.current.forEach(p => p.close()); peers.current.clear(); files.current.clear(); cursors.current.clear();
    urls.current.forEach(URL.revokeObjectURL); urls.current = [];
    setOperations([]); setBlocks([]); setLocal({}); setSelection(null); setError(""); setChecking(true);
    setPermission(false);
    setSourceState(EXAMPLE); setBytecode(""); setCompiledSource("");
  }
  async function api(path: string, body?: unknown, expected = owner.current) {
    const response = await fetch("/demo-api/" + path, {
      method: body === undefined ? "GET" : "POST", credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Demo-Owner": expected },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: abort.current.signal,
    });
    const value = await response.json();
    if (expected !== owner.current && path !== "session") throw new Error("Account changed");
    if (!response.ok) throw new Error(value.error || "Evidence unavailable");
    return value;
  }
  async function action(fn: () => Promise<void>) {
    const generation = epoch.current;
    setError("");
    try { await fn(); } catch (cause) {
      if (generation === epoch.current && !(cause instanceof DOMException && cause.name === "AbortError"))
        setError(cause instanceof Error ? cause.message : "Request failed");
    }
  }
  async function signIn(next: string) {
    cleanup(); owner.current = ""; setActor("");
    const generation = epoch.current;
    await action(async () => {
      const result = await api("session", { actor: next }, "");
      if (generation !== epoch.current) return;
      owner.current = result.actor; setActor(result.actor); setChecking(false);
    });
  }
  useEffect(() => {
    void action(async () => {
      const value = await api("session");
      owner.current = value.actor; setActor(value.actor); setChecking(false);
    });
    return () => { abort.current.abort(); peers.current.forEach(p => p.close()); urls.current.forEach(URL.revokeObjectURL); };
  }, []);
  function update(id: string, value: Partial<Local>) {
    setLocal(prev => ({ ...prev, [id]: { ...(prev[id] ?? { progress: 0, status: "waiting" }), ...value } }));
  }
  function refresh(expected = owner.current) {
    const generation = epoch.current;
    // Polling and explicit UI actions can overlap. Apply each signal exactly
    // once, in cursor order, rather than racing two setRemoteDescription calls.
    const next = refreshQueue.current.catch(() => {}).then(async () => {
      if (generation !== epoch.current || expected !== owner.current) return;
      await refreshOnce(expected);
    });
    refreshQueue.current = next;
    return next;
  }
  async function refreshOnce(expected: string) {
    const generation = epoch.current;
    const [privateData, publicData] = await Promise.all([
      api("operations", undefined, expected),
      // Reuse the application's no-store, cancellable explorer reader, but
      // validate against the separate non-financial record schema.
      readValidated("/demo-api/blocks", validatePublicBlocks, abort.current.signal),
    ]);
    if (generation !== epoch.current || expected !== owner.current) return;
    setOperations(privateData); setBlocks(publicData); setChecking(false);
    for (const operation of privateData as Operation[]) {
      if (operation.state === "admitted" && operation.acceptedAt && operation.sender === expected &&
          files.current.has(operation.id) && !peers.current.has(operation.id)) {
        const peer = makePeer(operation, files.current.get(operation.id));
        await peer.start();
      }
      if (operation.verifiedAt && operation.sender === expected) peers.current.get(operation.id)?.acknowledged();
      if (operation.state === "cancelled") { peers.current.get(operation.id)?.close(); update(operation.id, { status: "cancelled" }); }
      if (peers.current.has(operation.id) && operation.state === "admitted") {
        const messages = await api(`signals/${operation.id}?after=${cursors.current.get(operation.id) || 0}`, undefined, expected);
        for (const message of messages) {
          await peers.current.get(operation.id)?.signal(message.body);
          cursors.current.set(operation.id, message.sequence);
        }
      }
    }
  }
  useEffect(() => {
    if (!actor) return;
    let cancelled = false, timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try { await refresh(actor); }
      catch (cause) {
        if (!cancelled) {
          // Never display stale private success when authority or evidence is unavailable.
          setOperations([]); setBlocks([]); setChecking(true);
          setError(cause instanceof Error ? cause.message : "Evidence unavailable");
        }
      }
      if (!cancelled) timer = setTimeout(tick, 350);
    };
    void tick();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [actor]);
  function makePeer(operation: Operation, file?: File) {
    const expected = owner.current, generation = epoch.current;
    const current = () => expected === owner.current && generation === epoch.current;
    const peer = new P2PFileConnection({
      id: operation.id, info: { name: operation.name, size: operation.size, type: "application/octet-stream" }, file, merkle: true,
      createPeer: () => new RTCPeerConnection({ iceServers: [], iceCandidatePoolSize: 0 }),
      signal: signal => { if (current()) void action(async () => { await api(`signal/${operation.id}`, signal, expected); }); },
      progress: progress => { if (current()) update(operation.id, { progress, status: "transferring" }); },
      received: (blob) => {
        if (!current()) return;
        void action(async () => {
          const hash = await sha256(await blob.arrayBuffer());
          if (!current()) return;
          if (hash !== operation.digest || blob.size !== operation.size) throw new Error("Selected-file binding failed");
          const url = URL.createObjectURL(blob); urls.current.push(url);
          update(operation.id, { verified: true, progress: 100, status: "integrity verified locally; acknowledgement required", url });
          await api(`verify/${operation.id}`, { digest: hash, size: blob.size }, expected);
          await refresh(expected);
        });
      },
      failed: message => { if (current()) update(operation.id, { status: message }); },
    });
    peers.current.set(operation.id, peer); update(operation.id, { status: "connecting" }); return peer;
  }
  function setSource(value: string) { setSourceState(value); setBytecode(""); setCompiledSource(""); }
  async function selectFile(file?: File) {
    const sequence = ++selecting.current, generation = epoch.current;
    setSelection(null);
    if (!file) return;
    await action(async () => {
      if (file.size < 1 || file.size > MAX_FILE) throw new Error("Choose a non-empty synthetic file no larger than 64 KiB");
      const digest = await sha256(await file.arrayBuffer());
      if (sequence !== selecting.current || generation !== epoch.current) return;
      const selected = { id: crypto.randomUUID(), recipient: "bob", name: file.name, size: file.size, digest };
      files.current.set(selected.id, file); setSelection(selected);
    });
  }
  function compile() {
    setError("");
    try { const program = compileWlsCore(source); setBytecode(JSON.stringify(program.code, null, 2)); setCompiledSource(source); }
    catch (cause) { setBytecode(""); setCompiledSource(""); setError(String(cause)); }
  }
  async function run() { await action(async () => {
    if (!selection || !permission || compiledSource !== source) throw new Error("Compile and select an authorised test file first");
    execute(source, selection); // Real local VM plus independently re-executed host VM, no log parsing.
    await api("admit", { source, selection, permission });
    await refresh();
  }); }
  async function accept(id: string) { await action(async () => {
    const operation = operations.find(op => op.id === id);
    if (!operation || owner.current !== operation.recipient || peers.current.has(id)) throw new Error("Receiver offer unavailable");
    makePeer(operation); await api(`accept/${id}`, {}); await refresh();
  }); }
  async function acknowledge(id: string) { await action(async () => {
    const operation = operations.find(op => op.id === id);
    if (!local[id]?.verified || !operation?.ackToken) throw new Error("Verify the received file before explicit acknowledgement");
    await api(`ack/${id}`, { token: operation.ackToken }); await refresh();
  }); }
  async function recover(id: string) { await action(async () => { await api(`recover/${id}`, {}); await refresh(); }); }
  async function cancel(id: string) { await action(async () => { await api(`cancel/${id}`, {}); peers.current.get(id)?.close(); await refresh(); }); }
  async function chooseFault(value: string) { await action(async () => { await api("fault", { fault: value }); setFault(value); }); }
  return { actor, signIn, source, setSource, example: EXAMPLE, bytecode, selection, selectFile, permission, setPermission,
    compile, run, operations, blocks, local, checking, error, fault, chooseFault, accept, acknowledge, recover, cancel,
    readOnly, canRun: !readOnly && !!selection && permission && compiledSource === source && !!bytecode,
    refresh: () => action(async () => { setOperations([]); setBlocks([]); setChecking(true); await refresh(); }) };
}
