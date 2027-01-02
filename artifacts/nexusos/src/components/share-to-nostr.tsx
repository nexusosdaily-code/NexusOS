import { useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Founder only: shows the wording first, and posts nothing until "Post to Nostr" is pressed. */
export function ShareToNostrButton({ text, testId, className, onOpenChange }: {
  text: string; testId: string; className?: string; onOpenChange?: (open: boolean) => void;
}) {
  const isFounder = useAuth().user?.role === "admin";
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState("");
  const [state, setState] = useState<"ready" | "posting" | "done">("ready");
  const [message, setMessage] = useState("");

  if (!isFounder) return null;

  const change = (next: boolean) => {
    if (next) { setContent(text.slice(0, 2000)); setState("ready"); setMessage(""); }
    setOpen(next);
    onOpenChange?.(next);
  };

  const post = async () => {
    setState("posting");
    setMessage("");
    try {
      const res = await apiRequest("POST", "/api/nostr/publish", { kind: "note", content });
      const { relays } = await res.json() as { relays?: string[] };
      setState("done");
      setMessage(relays?.length
        ? `Posted. ${relays.length} public relay(s) confirmed it.`
        : "Sent, but no public relay confirmed it. Check our Nostr feed before posting again.");
    } catch {
      setState("done");
      setMessage("We couldn't confirm the post. Check our Nostr feed before trying again.");
    }
  };

  return (
    <>
      <button type="button" onClick={() => change(true)} data-testid={testId}
        className={className ?? "inline-flex items-center gap-1 rounded-lg border border-purple-400/40 px-2.5 py-1.5 text-[10px] font-bold text-purple-300 hover:bg-purple-400/10"}>
        Share to Nostr
      </button>
      <Dialog open={open} onOpenChange={change}>
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-lg">
          <DialogHeader>
            <DialogTitle>Share to Nostr</DialogTitle>
            <DialogDescription>
              This posts as NexusOS to public Nostr relays, and to ours when it is running. A post may not be removable.
            </DialogDescription>
          </DialogHeader>
          <Textarea value={content} onChange={e => setContent(e.target.value)} maxLength={2000} rows={7}
            aria-label="Post wording" data-testid="input-share-nostr" />
          {message && <p role="status" className="text-sm">{message}</p>}
          <Button type="button" onClick={() => void post()} disabled={state !== "ready" || !content.trim()}
            data-testid="button-share-nostr-post">
            {state === "posting" ? "Posting…" : "Post to Nostr"}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function liveNostrText(stream: { id: string; title: string }) {
  return `Live now on NexusOS: ${stream.title}\nhttps://wnsp.io/live/${encodeURIComponent(stream.id)}`;
}

export function promoNostrText(promo: {
  id: string; title: string; message: string; hasMedia: boolean; linkUrl?: string | null; expiresAt: string;
}) {
  const media = promo.hasMedia ? `https://wnsp.io/api/public-broadcasts/media/${promo.id}` : "";
  const until = new Date(promo.expiresAt).toUTCString().slice(5, 16);
  return [promo.title, promo.message, media && `${media}\n(picture or video available until ${until})`, promo.linkUrl || (media ? "" : "https://wnsp.io")]
    .filter(Boolean).join("\n");
}
