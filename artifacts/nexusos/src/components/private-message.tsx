import { useEffect, useState } from "react";
import { isLockedMessage, openPrivateMessage } from "@shared/locked-private-message";
import { LANE_TAG_LANES, passesLane } from "@shared/wls-lane-hardening";
import { myMessageIdentity } from "@/lib/private-messages";

type Opened = { content: string; text?: string; fromAddress?: string; problem?: string };

/** One private message: opens locked text on this device and labels older readable text. */
export function PrivateMessageText({ content, laneTag, expectedFrom }: {
  content: string; laneTag?: string | null;
  /** The sender's published key address, when known. */
  expectedFrom?: string;
}) {
  const locked = isLockedMessage(content);
  const [opened, setOpened] = useState<Opened>();

  useEffect(() => {
    if (!locked) return;
    let current = true;
    void (async () => {
      let result: Opened;
      try {
        const me = await myMessageIdentity();
        result = me
          ? { content, ...await openPrivateMessage(content, me) }
          : { content, problem: "Locked. There is no key on this device; copy yours here from Wave Vault." };
      } catch {
        result = { content, problem: "Locked. The key on this device cannot open this message." };
      }
      if (current) setOpened(result);
    })();
    return () => { current = false; };
  }, [content, locked]);

  if (!passesLane(LANE_TAG_LANES.MESSAGING, "message", content, laneTag)) {
    return <span>This message failed its lane check and is not shown.</span>;
  }
  if (!locked) {
    return <span className="block whitespace-pre-wrap break-words">{content}
      <span className="mt-1 block text-[10px] opacity-70">Not encrypted</span></span>;
  }
  if (opened?.content !== content) return <span className="italic opacity-70">Unlocking…</span>;
  if (opened.problem) return <span className="italic opacity-80">{opened.problem}</span>;
  return <span className="block whitespace-pre-wrap break-words">{opened.text}
    {expectedFrom && opened.fromAddress !== expectedFrom && (
      <span className="mt-1 block text-[10px] text-amber-300">Sent with a different key from the one this person publishes now.</span>
    )}</span>;
}

export function PrivateMessageNotice({ className = "" }: { className?: string }) {
  return <p className={className} data-testid="private-message-notice">
    New messages are locked on your device, so our server stores no readable text. It can still see who messages whom,
    when, and the size. If you lose your key, locked messages cannot be opened, and we cannot recover them.
    You rely on us to deliver the app and keys honestly. <a href="/wave-vault" className="underline">Your key is in Wave Vault</a>.
  </p>;
}
