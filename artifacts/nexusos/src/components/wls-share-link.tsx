import { useState } from "react";
import { Copy, Share2 } from "lucide-react";

export const wlsInviteControl = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[#bdd0bf] px-3 py-2 text-xs font-semibold text-[#2d5941] hover:bg-[#e6efe5] focus-visible:outline-2 disabled:opacity-50";

export function WlsShareLink({ link, kind }: { link: string; kind: "receive" | "request" }) {
  const [message, setMessage] = useState("");
  const [manual, setManual] = useState(false);
  const title = kind === "receive" ? "Send me a file on NexusOS" : "Accept my file request on NexusOS";
  const text = kind === "receive"
    ? "Sign in to NexusOS to choose a file to send me. This one-use link expires after five minutes."
    : "Sign in to NexusOS to review this private request. You decide whether to accept.";
  async function copy() {
    setMessage(""); setManual(false);
    try {
      await navigator.clipboard.writeText(link);
      setMessage("Invitation link copied.");
    } catch {
      setManual(true);
      setMessage("Automatic copying is unavailable. Select and copy the link below.");
    }
  }
  async function share() {
    setMessage(""); setManual(false);
    try {
      await navigator.share({ title, text, url: link });
      setMessage("Sharing finished. This does not confirm that the invitation was received.");
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setManual(true);
      setMessage("Sharing is unavailable here. Use Copy link or select the link below.");
    }
  }
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2">
      {typeof navigator.share === "function" && <button className={wlsInviteControl} type="button" onClick={() => void share()}>
        <Share2 size={15} /> Share invitation link
      </button>}
      <button className={wlsInviteControl} type="button" onClick={() => void copy()}>
        <Copy size={15} /> Copy invitation link
      </button>
    </div>
    {manual && <label className="block text-xs font-semibold">Copy this invitation link
      <input className="mt-1 w-full rounded-lg border border-[#bdd0bf] bg-white px-3 py-2 font-normal"
        readOnly value={link} onFocus={event => event.currentTarget.select()} />
    </label>}
    {message && <p role="status" className="text-xs">{message}</p>}
  </div>;
}
