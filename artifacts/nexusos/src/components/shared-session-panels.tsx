import type { ReactNode } from "react";
import { BookOpen, FolderOpen, Video } from "lucide-react";

type SessionPanel = "call" | "files" | "lab";

interface SharedSessionPanelsProps {
  panel: SessionPanel;
  onPanelChange: (panel: SessionPanel) => void;
  media: ReactNode;
  files: ReactNode;
  lab: ReactNode;
  active: boolean;
  children?: ReactNode;
}

const panelButton =
  "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#39795f] focus-visible:ring-offset-2 sm:flex-none sm:px-4";

export default function SharedSessionPanels({
  panel,
  onPanelChange,
  media,
  files,
  lab,
  active,
  children,
}: SharedSessionPanelsProps) {
  const buttonState = (selected: boolean) =>
    selected
      ? "border-[#245b49] bg-[#245b49] text-[#f4f7f2]"
      : "border-[#cbd7d0] bg-[#f7f9f5] text-[#456356] hover:bg-[#e9f0e8]";

  return (
    <section className="min-h-[100dvh] w-full overflow-x-hidden bg-[#edf2ec] px-3 py-4 text-[#19342d] sm:px-6 sm:py-6">
      <div className="mx-auto w-full max-w-6xl min-w-0">
        <nav
          aria-label="Shared session panels"
          className="mb-4 flex flex-wrap gap-2 rounded-xl border border-[#cbd7d0] bg-[#f5f8f3] p-2"
        >
          <button
            type="button"
            className={`${panelButton} ${buttonState(panel === "call")}`}
            aria-pressed={panel === "call"}
            onClick={() => onPanelChange("call")}
          >
            <Video size={16} aria-hidden="true" />
            Call
          </button>
          <button
            type="button"
            className={`${panelButton} ${buttonState(panel === "files")}`}
            aria-label="Files"
            aria-pressed={panel === "files"}
            onClick={() => onPanelChange("files")}
          >
            <FolderOpen size={16} aria-hidden="true" />
            Files
          </button>
          <button
            type="button"
            className={`${panelButton} ${buttonState(panel === "lab")}`}
            aria-pressed={panel === "lab"}
            onClick={() => onPanelChange("lab")}
          >
            <BookOpen size={16} aria-hidden="true" />
            Learning Lab
          </button>
        </nav>

        {!active && children != null && (
          <div className="mb-4 w-full min-w-0 overflow-x-hidden" aria-label="Session lobby" hidden={panel !== "call"}>
            {children}
          </div>
        )}

        <div
          className="relative mb-4 flex h-[min(75dvh,760px)] min-h-[260px] max-h-[760px] w-full min-w-0 flex-col overflow-x-hidden overflow-y-auto rounded-xl border border-[#cbd7d0] bg-[#19342d] sm:min-h-[360px]"
          hidden={!active}
          aria-label="Call media"
        >
          {media}
        </div>

        <section
          aria-label="Shared files"
          hidden={panel !== "files"}
          className="mb-4 rounded-xl border border-[#cbd7d0] bg-[#f7f9f5] p-4 sm:p-6"
        >
          <div className="mb-4 border-b border-[#d5ded8] pb-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-[#39795f]">
              <FolderOpen size={15} aria-hidden="true" />
              Consent-based file transfer
            </div>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-[#586f64]">
              Files are addressed separately. Joining a room does not add you to a file transfer; each transfer requires its own acceptance.
            </p>
          </div>
          {files}
        </section>

        <section
          aria-label="Learning Lab"
          hidden={panel !== "lab"}
          className="w-full rounded-xl border border-[#cbd7d0] bg-[#f7f9f5] p-4 sm:p-6"
        >
          <div className="mb-4 border-b border-[#d5ded8] pb-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-[#39795f]">
              <BookOpen size={15} aria-hidden="true" />
              Local synthetic learning
            </div>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-[#586f64]">
              Inspect or run synthetic learning data in this browser. This workspace does not send Lab inputs or results to participants.
              An existing screen share can still show anything visible: stop screen sharing or share another window before editing.
            </p>
          </div>
          {lab}
        </section>
      </div>
    </section>
  );
}
