import { assertVmSource } from "@shared/vm-security";
import { assertModuleSource, isPythonModule } from "@shared/wls-python-module";
import { assertExtendedBuildSource, hasExtendedBuildHeader } from "@shared/wls-build-contract";

// Explicit profiles have separate limits. Old profiles keep their original cap.
function assertHandoffSource(source: unknown): asserts source is string {
  if (typeof source === "string" && isPythonModule(source)) assertModuleSource(source);
  else if (typeof source === "string" && hasExtendedBuildHeader(source)) assertExtendedBuildSource(source);
  else assertVmSource(source);
}

// Never put program text in URLs, storage or server requests.
let pendingSource: string | null = null;

export function queueVmSource(source: string): void {
  pendingSource = null;
  assertHandoffSource(source);
  if (!source.trim()) throw new Error("Enter a program before opening the VM.");
  pendingSource = source;
}

export function consumeVmSource(): string | null {
  const source = pendingSource;
  pendingSource = null;
  return source;
}

const TAB_IMPORT_KEY = "vm-import";
const CHANNEL_PREFIX = "wls-vm-import:";

/** A user-initiated new tab receives a snapshot over a one-use, same-origin channel. */
export function openVmInNewTab(source: string): void {
  assertHandoffSource(source);
  if (!source.trim()) throw new Error("Enter a program before opening the VM.");
  if (typeof BroadcastChannel === "undefined") {
    throw new Error("This browser cannot transfer a program between tabs. Use Open in VM in the same tab.");
  }
  const token = crypto.randomUUID().replace(/-/g, "");
  const channel = new BroadcastChannel(CHANNEL_PREFIX + token);
  const dispose = () => {
    clearTimeout(timeout);
    channel.close();
  };
  const timeout = setTimeout(dispose, 60_000);
  channel.onmessage = event => {
    if (event.data?.type === "ready") channel.postMessage({ type: "source", source });
    if (event.data?.type === "received") dispose();
  };
  try {
    // Opening synchronously preserves the user gesture and permits popup-block detection.
    // Sever the opener before navigation; the program travels over BroadcastChannel only.
    const tab = window.open("about:blank", "_blank");
    if (!tab) throw new Error("The browser blocked the new tab. Allow popups for this site, then try again.");
    tab.opener = null;
    tab.location.replace(new URL(`/wnsp-vm#${TAB_IMPORT_KEY}=${token}`, window.location.href).href);
  } catch (error) {
    dispose();
    throw error;
  }
}

/** Returns cleanup for a VM tab waiting for its source; never executes received code. */
export function receiveVmTabSource(onSource: (source: string) => void, onError: (message: string) => void): () => void {
  const token = new URLSearchParams(window.location.hash.slice(1)).get(TAB_IMPORT_KEY);
  if (token === null) return () => {};
  if (!/^[a-f0-9]{32}$/.test(token) || typeof BroadcastChannel === "undefined") {
    onError("This VM tab cannot receive the program. Return to the Compiler and open it again, or use the same-tab option.");
    return () => {};
  }
  const channel = new BroadcastChannel(CHANNEL_PREFIX + token);
  let received = false;
  const dispose = () => { clearTimeout(timeout); clearInterval(retry); channel.close(); };
  const timeout = setTimeout(() => {
    dispose();
    onError("The program transfer timed out. Keep the Compiler tab open and select Open VM in new tab again.");
  }, 15_000);
  const retry = setInterval(() => channel.postMessage({ type: "ready" }), 500);
  channel.onmessage = event => {
    if (received || event.data?.type !== "source") return;
    received = true;
    try {
      assertHandoffSource(event.data.source);
      if (!event.data.source.trim()) throw new Error("The transferred program is empty.");
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      channel.postMessage({ type: "received" });
      onSource(event.data.source);
    } catch (error) {
      onError((error as Error).message);
    } finally {
      dispose();
    }
  };
  channel.postMessage({ type: "ready" });
  return dispose;
}
