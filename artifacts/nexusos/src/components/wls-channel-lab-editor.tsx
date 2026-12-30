import type { Ref } from "react";
import { Download, Play } from "lucide-react";
import { VM_MAX_CYCLES } from "@shared/vm-security";
import { channelScenarios } from "@shared/wls-channel-lab";
import {
  CHANNEL_LINE_LIMIT, CHANNEL_SOURCE_LIMIT, CHANNEL_TRACE_LIMIT,
  createChannelLabFile,
  type ChannelLabDraft, type ChannelLabFile, type ChannelRole,
} from "@/lib/wls-channel-lab-custom";
import { ChannelLabFileFeedback, ChannelLabFilePicker, useChannelLabFileImport } from "./wls-channel-lab-file-picker";

const field = "w-full min-w-0 rounded-md border border-slate-600 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100";

export function ChannelLabEditor({ draft, scenario, basename, preferredInput, initiallyImported, onChange, onImport, onExport, onRun, error, runClassName, fileClassName }: ChannelLabFile & {
  basename: string | null;
  preferredInput: Ref<HTMLInputElement>;
  initiallyImported: boolean;
  onChange: (draft: ChannelLabDraft) => void;
  onImport: (data: ChannelLabFile, basename: string) => void;
  onExport: () => void;
  onRun: () => void;
  error: string | null;
  runClassName: string;
  fileClassName: string;
}) {
  const { order } = channelScenarios[scenario];
  const { reading, notice, setNotice, select } = useChannelLabFileImport(onImport, initiallyImported);

  function changeChannel(role: ChannelRole, input: "coordinate" | "occupation", value: string) {
    onChange({ ...draft, channels: { ...draft.channels, [role]: { ...draft.channels[role], [input]: value } } });
  }

  function exportFile() {
    setNotice(null);
    try {
      const url = URL.createObjectURL(createChannelLabFile({ draft, scenario }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "wls-channel-scenario.json";
      try {
        document.body.appendChild(link);
        link.click();
      } finally {
        link.remove();
        // Give the browser time to start the download before releasing the URL.
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      onExport();
    } catch (error) {
      setNotice({ kind: "alert", text: `Could not export the scenario. ${error instanceof Error ? error.message : "The browser could not create the download."}` });
    }
  }

  return (
    <form className="rounded-md border border-slate-700 bg-slate-900/60 p-3 sm:p-4"
      noValidate onSubmit={event => { event.preventDefault(); if (!reading) onRun(); }}>
      <fieldset className="min-w-0 space-y-4" disabled={reading}>
        <div className="space-y-1">
          <h3 className="font-semibold text-slate-100">Custom scenario</h3>
          <p className="text-sm text-slate-300">
            Runs in this browser only. Your inputs are not sent to the server. No host capabilities are connected.
            {" "}Program {order[0]} runs first, then Program {order[1]} sees the updated occupations of the two channels below.
          </p>
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={fileClassName} onClick={exportFile}>
              <Download size={15} aria-hidden="true" /> Export scenario
            </button>
            <ChannelLabFilePicker label="Import scenario" className={fileClassName} reading={reading} onSelect={select} />
          </div>
          <p className="text-sm text-slate-300">
            Edits are not saved automatically. Export a JSON file to keep them, or import a local file to replace the draft after validation.
          </p>
          {basename !== null && <p className="break-words text-sm text-slate-300">
            Opened file: <bdi className="font-medium text-slate-100">{basename}</bdi>
          </p>}
          <ChannelLabFileFeedback reading={reading} notice={notice} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {(["preferred", "fallback"] as const).map(role => {
            const label = role === "preferred" ? "Preferred" : "Fallback";
            return <div key={role} className="min-w-0 space-y-2">
              <label className="grid gap-1 text-sm text-slate-200">{label} coordinate
                <input ref={role === "preferred" ? preferredInput : undefined}
                  className={`${field} min-h-11`} value={draft.channels[role].coordinate}
                  spellCheck={false} onChange={event => changeChannel(role, "coordinate", event.target.value)} />
              </label>
              <label className="grid gap-1 text-sm text-slate-200">{label} starting occupation
                <input className={`${field} min-h-11`} value={draft.channels[role].occupation}
                  inputMode="numeric" onChange={event => changeChannel(role, "occupation", event.target.value)} />
              </label>
            </div>;
          })}
        </div>
        <p className="text-sm text-slate-300">
          In WLS-CORE/1, use <code className="break-words">preferred_coordinate</code> and <code className="break-words">fallback_coordinate</code> to refer to
          these inputs. Try changing a <code>resonate when</code> condition to see which lines run.
        </p>
        <div className="grid gap-3 lg:grid-cols-2">
          {order.map(program => (
            <label key={program} className="grid min-w-0 gap-1 text-sm text-slate-200">Program {program} WLS source
              <textarea className={`${field} resize-y`} spellCheck={false} rows={10} maxLength={CHANNEL_SOURCE_LIMIT + 1}
                value={draft.sources[program]}
                onChange={event => onChange({ ...draft, sources: { ...draft.sources, [program]: event.target.value } })} />
            </label>
          ))}
        </div>
        <p className="text-xs text-slate-300">
          Each program can use up to {CHANNEL_SOURCE_LIMIT.toLocaleString("en-US")} characters, {CHANNEL_LINE_LIMIT} lines and {VM_MAX_CYCLES.toLocaleString("en-US")} VM cycles. The combined trace is limited to {CHANNEL_TRACE_LIMIT} steps.
        </p>
        <button type="submit" className={runClassName}><Play size={15} aria-hidden="true" /> Run custom scenario</button>
        {error && <p role="alert" className="break-words text-sm text-amber-200">Could not run the custom scenario. {error}</p>}
      </fieldset>
    </form>
  );
}
