import { PORTABLE_PROOF_BYTES, type PortablePin } from "../../../shared/wls-portable-proof";
import { verifyAnyPortableProof } from "../../../shared/wls-contract-signature";
import type { VerificationReply } from "./verification-job";

declare const __WLS_PREVIEW_TEST_TOOLS__: boolean;
const send = (reply: VerificationReply) => self.postMessage(reply);
let started = false;
let pendingPin: ((pin: PortablePin | undefined) => void) | undefined;

self.onmessage = async ({data}) => {
  if (data?.type === "pin" && pendingPin) {
    const resolve = pendingPin;
    pendingPin = undefined;
    resolve(data.pin);
    return;
  }
  if (started || data?.type !== "verify") return;
  started = true;
  try {
    const file = data.file;
    if (!(file instanceof Blob) || file.size > PORTABLE_PROOF_BYTES)
      throw new Error("This proof exceeds the supported size.");
    let text: string;
    try { text = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}).decode(await file.arrayBuffer()); }
    catch { throw new Error("Could not read a UTF-8 proof file."); }
    const view = await verifyAnyPortableProof(text, keyId => new Promise(resolve => {
      pendingPin = resolve;
      send({type: "pin", keyId});
    }));
    send({type: "verified", view,
      ...(__WLS_PREVIEW_TEST_TOOLS__ && view.kind === "build" ? {previewText: text} : {})});
  } catch (error) {
    send({type: "error", message: error instanceof Error ? error.message : "This proof could not be verified."});
  }
};
