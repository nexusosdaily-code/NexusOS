import { useLayoutEffect, useRef, useState, type Ref } from "react";
import { FolderOpen } from "lucide-react";
import { readChannelLabFile, type ChannelLabFile } from "@/lib/wls-channel-lab-custom";

type FileNotice = { kind: "status" | "alert"; text: string };
const importedNotice: FileNotice = { kind: "status", text: "Scenario imported. Review it, then run it when ready." };

export function useChannelLabFileImport(onImport: (data: ChannelLabFile, basename: string) => void, initiallyImported = false) {
  const attempt = useRef<symbol | null>(null);
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState<FileNotice | null>(initiallyImported ? importedNotice : null);
  useLayoutEffect(() => () => { attempt.current = null; }, []);

  function reset() {
    attempt.current = null;
    setReading(false);
    setNotice(null);
  }

  async function select(file: File) {
    if (attempt.current) return;
    const current = Symbol();
    attempt.current = current;
    setReading(true);
    setNotice(null);
    try {
      const data = await readChannelLabFile(file);
      if (attempt.current !== current) return;
      setNotice(importedNotice);
      onImport(data, file.name);
    } catch (error) {
      if (attempt.current === current) {
        setNotice({ kind: "alert", text: `Could not import the scenario. ${error instanceof Error ? error.message : "Try a WLS channel scenario file."}` });
      }
    } finally {
      if (attempt.current === current) {
        attempt.current = null;
        setReading(false);
      }
    }
  }

  return { reading, notice, setNotice, reset, select };
}

export function ChannelLabFilePicker({ label, className, buttonRef, reading, onSelect }: {
  label: string;
  className: string;
  buttonRef?: Ref<HTMLButtonElement>;
  reading: boolean;
  onSelect: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <button ref={buttonRef} type="button" className={className} aria-disabled={reading}
      onClick={() => { if (!reading) input.current?.click(); }}>
      <FolderOpen size={15} aria-hidden="true" /> {label}
    </button>
    <input ref={input} type="file" accept=".json,application/json" aria-label="Scenario file" hidden
      onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) onSelect(file);
      }} />
  </>;
}

export function ChannelLabFileFeedback({ reading, notice }: { reading: boolean; notice: FileNotice | null }) {
  if (reading) return <p role="status" className="text-sm text-slate-300">Reading scenario file…</p>;
  if (!notice) return null;
  return <p role={notice.kind} className={`break-words text-sm ${notice.kind === "alert" ? "text-amber-200" : "text-emerald-200"}`}>
    {notice.text}
  </p>;
}
