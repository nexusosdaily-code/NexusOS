import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { TransactionReconciliation } from "../../../shared/TransactionReconciliation";

// Fixture-only scheduling seams: the bytes/hash always come from the native
// implementation. One gate is armed at a time, but several native completions
// may be held simultaneously and released individually by id. Evidence and
// results are never replaced. A "verify" gate waits for the named native read
// to return (so the handler passes its post-read guard), then holds the next
// native WebCrypto digest inside the unchanged engine.
type Kind = "file" | "digest" | "verify";
type Gate = { id: number; kind: Kind; name?: string };
let armed: Gate | null = null, nextId = 0;
const releases = new Map<number, () => void>();
const state = {
  held: false,
  heldIds: [] as number[],
  heldKind: "",
  completed: {} as Record<string, number>,
  reads: [] as string[],
  urls: 0,
  arm(kind: Kind, name?: string) {
    if (armed) throw new Error("A gate is already armed");
    armed = { id: ++nextId, kind, name };
    return armed.id;
  },
  release(id?: number) {
    if (id === undefined) {
      if (releases.size !== 1) throw new Error("Name the held completion to release");
      id = [...releases.keys()][0];
    }
    const resume = releases.get(id);
    if (!resume) throw new Error(`Native completion ${id} is not held`);
    releases.delete(id);
    sync();
    resume();
  },
};
function sync() {
  state.heldIds = [...releases.keys()]; state.held = releases.size > 0;
  if (!state.held) state.heldKind = "";
}
async function hold<T>(kind: "file" | "digest", native: Promise<T>, name?: string): Promise<T> {
  const gate = armed;
  if (!gate || gate.kind !== kind || (gate.name && gate.name !== name)) return native;
  armed = null;
  const value = await native;
  const stage = kind === "digest" && name ? `digest after ${name}` : kind;
  await new Promise<void>(resolve => { releases.set(gate.id, resolve); state.heldKind = stage; sync(); });
  return value;
}
const arrayBuffer = File.prototype.arrayBuffer;
File.prototype.arrayBuffer = function () {
  state.reads.push(this.name);
  const gate = armed, name = this.name;
  if (gate?.kind === "verify" && gate.name === name) {
    armed = null;
    // Arm only after the real bytes have been returned to the handler's await.
    return arrayBuffer.call(this).then(bytes => { armed = { id: gate.id, kind: "digest", name }; return bytes; });
  }
  return hold("file", arrayBuffer.call(this), name);
};
const digest = crypto.subtle.digest.bind(crypto.subtle);
crypto.subtle.digest = function (...args: Parameters<SubtleCrypto["digest"]>) {
  const name = armed?.kind === "digest" ? armed.name : undefined;
  return hold("digest", digest(...args), name);
};
const createObjectURL = URL.createObjectURL.bind(URL);
URL.createObjectURL = function (object) { state.urls++; return createObjectURL(object); };
Object.assign(window, { race: state });
window.addEventListener("reconciliation-operation-completed", event => {
  const operation = (event as CustomEvent<string>).detail;
  state.completed[operation] = (state.completed[operation] ?? 0) + 1;
});

function Fixture() {
  const [mounted, setMounted] = useState(true);
  return <>
    <button data-testid="toggle-panel" onClick={() => setMounted(value => !value)}>Toggle panel</button>
    {mounted && <TransactionReconciliation surface="wls-verifier" />}
  </>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
