import { useState, type ReactNode } from "react";
import SharedSessionPanels from "./shared-session-panels";
import P2PFileExchange from "./p2p-file-exchange";
import { LearningLab } from "@/pages/learning-lab";

type Panel = "call" | "files" | "lab";

/**
 * Mount this owner once per authenticated account, not once per selected panel
 * or room. Media remains in its own module; accepted file transfers can outlive
 * leaving a room. Lab state is local to the current room and never sent to peers.
 */
export default function SharedSessionWorkspace({ sessionId, media, children }: {
  sessionId?: string;
  media?: ReactNode;
  children?: ReactNode;
}) {
  const [panel, setPanel] = useState<Panel>("call");
  const [filesOpened, setFilesOpened] = useState(false);
  const [labSession, setLabSession] = useState<{ sessionId?: string } | null>(null);
  const select = (next: Panel) => {
    if (next === "files") setFilesOpened(true);
    if (next === "lab") setLabSession({ sessionId });
    setPanel(next);
  };
  const active = !!sessionId;
  const labReady = labSession !== null && labSession.sessionId === sessionId;
  return <SharedSessionPanels
    active={active}
    panel={panel === "lab" && !labReady ? "call" : panel}
    onPanelChange={select}
    media={media}
    files={filesOpened ? <div>
      <p className="p-3 text-sm text-slate-200">
        File exchange stays open when you leave a call. Leaving this page, signing out,
        switching accounts or closing file exchange stops its transfers.
      </p>
      <button type="button" className="m-3 min-h-11 rounded border border-slate-500 px-4 text-white"
        onClick={() => {
          if (!window.confirm("Close file exchange? Any pending offers and accepted transfers here will stop. Your call will continue.")) return;
          setFilesOpened(false);
          setPanel("call");
        }}>Close file exchange</button>
      <P2PFileExchange />
    </div> : null}
    lab={labReady ? <LearningLab key={sessionId ?? "lobby"} embedded /> : null}
  >{children}</SharedSessionPanels>;
}
