import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Html5Qrcode, Html5QrcodeSupportedFormats } from "html5-qrcode";
import { WlsFileWorkspace } from "../../../client/src/components/wls-file-workspace";
import { captureOpenedWlsInvite, readWlsReceiptId, readWlsRequestId, takeOpenedWlsInvite, watchWlsFileLinks } from "../../../client/src/lib/wls-invite-link";
import "./styles.css";

captureOpenedWlsInvite(window.location, window.history);

// Decode the real QR pixels with the application's scanner library. This is
// deliberately a file scan inside the disposable fixture, not a camera test.
Object.defineProperty(window, "__fixtureDecodeReceiveQr", { value: async (canvas: HTMLCanvasElement) => {
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Invitation QR could not be captured");
  const host = document.createElement("div");
  host.id = "wls-qr-test-decoder";
  host.style.cssText = "position:fixed;left:-10000px;width:400px";
  document.body.append(host);
  try {
    const scanner = new Html5Qrcode(host.id, { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE], verbose: false });
    try { return await scanner.scanFile(new File([blob], "invite.png", { type: "image/png" }), false); }
    finally { scanner.clear(); }
  } finally { host.remove(); }
} });

function Fixture() {
  const [owner, setOwner] = useState("");
  const [openedInvite, setOpenedInvite] = useState(() => takeOpenedWlsInvite());
  const [openedRequest, setOpenedRequest] = useState(() => readWlsRequestId(window.location.hash));
  const [openedReceipt, setOpenedReceipt] = useState(() => readWlsReceiptId(window.location.hash));
  useEffect(() => watchWlsFileLinks(window, () => {
    const token = takeOpenedWlsInvite();
    if (token) setOpenedInvite(token);
    setOpenedRequest(readWlsRequestId(window.location.hash));
    setOpenedReceipt(readWlsReceiptId(window.location.hash));
  }), []);
  return <>
    <nav aria-label="Disposable fixture identities">
      {["alice", "bob", "other"].map(actor => <button data-testid={`identity-${actor}`} key={actor}
        onClick={async () => {
          setOwner("");
          const response = await fetch("/fixture/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ actor }) });
          if (!response.ok) throw new Error("Fixture sign-in failed");
          setOwner((await response.json()).id);
        }}>{actor}</button>)}
    </nav>
    {owner && <WlsFileWorkspace key={owner} ownerId={owner} createPeer={() => new RTCPeerConnection({ iceServers: [] })}
      openedInvite={openedInvite ?? undefined} openedRequest={openedRequest} openedReceipt={openedReceipt}
      onOpenedInviteHandled={() => setOpenedInvite(null)} />}
  </>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
