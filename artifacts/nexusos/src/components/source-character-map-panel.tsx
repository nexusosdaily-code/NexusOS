import { useEffect, useMemo, useRef, useState } from "react";
import {
  mapSourceCharacters, renderSourceCharacterWLS, parseSourceCharacterWLS,
  SOURCE_CHAR_PROFILE, SOURCE_CHAR_BASE_PROFILE,
} from "@shared/wls-source-characters";

const TABLE_LIMIT = 200;
const CONTROL_NAMES: Record<number, string> = { 9: "tab", 10: "new line", 13: "carriage return", 32: "space" };

/** Visible label for characters that would otherwise be invisible. */
function showChar(char: string, codePoint: number): string {
  if (CONTROL_NAMES[codePoint]) return CONTROL_NAMES[codePoint];
  if (codePoint < 32 || codePoint === 127 || (codePoint >= 0x80 && codePoint < 0xA0)) return "control";
  return char;
}

function nmColour(nm: number): string {
  // Display swatch only: hue sweeps violet → red across 380–780 nm.
  const hue = Math.max(0, Math.min(270, 270 - ((nm - 380) / 400) * 270));
  return `hsl(${hue.toFixed(0)} 85% 55%)`;
}

export interface SourceCharacterMapPanelProps {
  /** The program or text being built or encoded on this page. */
  source: string;
  /** Short name of the source shown in labels, e.g. "Python source". */
  label?: string;
  /** Used for the download file name. */
  fileStem?: string;
  testId?: string;
}

/**
 * Exact character-to-wavelength map (WLS-SRC-CHAR/1) of the page's source.
 * Computed only while open; nothing is sent anywhere.
 */
export function SourceCharacterMapPanel({ source, label = "source", fileStem = "source", testId = "source-character-map" }: SourceCharacterMapPanelProps) {
  const [open, setOpen] = useState(false);
  const [pasted, setPasted] = useState("");
  const [rebuilt, setRebuilt] = useState<{ ok: boolean; text: string } | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "done" | "error">("idle");
  const copyAttempt = useRef(0);
  useEffect(() => { copyAttempt.current++; setCopyState("idle"); }, [source]);

  const result = useMemo(() => {
    if (!open) return null;
    try {
      const map = mapSourceCharacters(source);
      const wls = renderSourceCharacterWLS(source);
      return { map, wls, exact: parseSourceCharacterWLS(wls) === source, error: "" };
    } catch (error) {
      return { map: null, wls: "", exact: false, error: (error as Error).message };
    }
  }, [open, source]);

  const copy = async () => {
    if (!result?.wls) return;
    const attempt = ++copyAttempt.current;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(result.wls);
      if (attempt === copyAttempt.current) setCopyState("done");
    } catch { if (attempt === copyAttempt.current) setCopyState("error"); }
  };
  const download = () => {
    if (!result?.wls) return;
    const url = URL.createObjectURL(new Blob([result.wls + "\n"], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = `${fileStem.replace(/[^a-z0-9-]+/gi, "-") || "source"}.wlschars`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  const rebuild = () => {
    try { setRebuilt({ ok: true, text: parseSourceCharacterWLS(pasted.replace(/\r\n/g, "\n").replace(/\n$/, "")) }); }
    catch (error) { setRebuilt({ ok: false, text: (error as Error).message }); }
  };

  return (
    <section data-testid={testId} className="rounded-xl border border-violet-500/30 bg-slate-950/70 p-3 text-left">
      <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)}
        className="flex w-full items-center justify-between gap-3 text-left text-sm font-semibold text-violet-200 focus:outline-none focus:ring-2 focus:ring-violet-500">
        <span>Character → wavelength map ({label})</span>
        <span aria-hidden="true" className="font-mono text-xs text-violet-300">{open ? "−" : "+"}</span>
      </button>
      <p className="mt-1 text-xs text-slate-400">
        Every character gets its own wavelength, so the exact {label} can be rebuilt from the map.
        Profile <code>{SOURCE_CHAR_PROFILE}</code> on <code>{SOURCE_CHAR_BASE_PROFILE}</code>. Made on this device; nothing is sent.
      </p>
      {open && result && (
        <div className="mt-3 space-y-3">
          {result.error ? (
            <p role="alert" data-testid={`${testId}-error`} className="text-xs text-red-300">Cannot map this {label}: {result.error}</p>
          ) : (
            <>
              <p data-testid={`${testId}-summary`} className="text-xs text-slate-200">
                {result.map!.characterCount} characters · {result.map!.byteCount} coordinates · {result.map!.lineCount} lines ·{" "}
                <strong data-testid={`${testId}-exact`} className={result.exact ? "text-emerald-300" : "text-red-300"}>
                  {result.exact ? "Exact rebuild check passed" : "Exact rebuild check failed"}
                </strong>
              </p>
              <div className="max-h-64 overflow-auto rounded border border-slate-700">
                <table className="w-full text-left text-xs text-slate-200">
                  <caption className="sr-only">Characters and their wavelengths</caption>
                  <thead className="sticky top-0 bg-slate-900 text-slate-400">
                    <tr><th className="px-2 py-1">Line:col</th><th className="px-2 py-1">Char</th><th className="px-2 py-1">Code</th><th className="px-2 py-1">Coordinates (wdm, oam)</th><th className="px-2 py-1">Wavelength</th></tr>
                  </thead>
                  <tbody>
                    {result.map!.characters.slice(0, TABLE_LIMIT).map(c => (
                      <tr key={c.index} className="border-t border-slate-800">
                        <td className="px-2 py-1 font-mono text-slate-400">{c.line}:{c.column}</td>
                        <td className="px-2 py-1 font-mono" dir="auto">{showChar(c.char, c.codePoint)}</td>
                        <td className="px-2 py-1 font-mono">U+{c.codePoint.toString(16).toUpperCase().padStart(4, "0")}</td>
                        <td className="px-2 py-1 font-mono">{c.bytes.map(b => `(${b.wdm},${b.oam})`).join(" ")}</td>
                        <td className="px-2 py-1 font-mono">
                          {c.bytes.map((b, i) => (
                            <span key={i} className="mr-2 inline-flex items-center gap-1">
                              <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full" style={{ background: nmColour(b.nm) }} />
                              {b.nm.toFixed(3)} nm
                            </span>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {result.map!.characterCount > TABLE_LIMIT && (
                <p className="text-xs text-slate-400">Table shows the first {TABLE_LIMIT} characters; the WLS map below covers all of them.</p>
              )}
              <label className="block space-y-1 text-xs text-slate-300">
                <span>WLS character map (comment lines, not executed)</span>
                <textarea readOnly value={result.wls} rows={6} data-testid={`${testId}-wls`}
                  className="w-full rounded border border-slate-600 bg-slate-900 p-2 font-mono text-xs text-white" />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={copy} className="rounded border border-violet-500/50 px-2 py-1 text-xs text-violet-100">Copy map</button>
                <button type="button" onClick={download} className="rounded border border-violet-500/50 px-2 py-1 text-xs text-violet-100">Download .wlschars</button>
                <span role="status" className="text-xs text-slate-400">{copyState === "done" ? "Copied" : copyState === "error" ? "Copy failed" : ""}</span>
              </div>
            </>
          )}
          <div className="space-y-1 rounded border border-slate-700/80 p-2">
            <label className="block space-y-1 text-xs text-slate-300">
              <span>Rebuild source from a map</span>
              <textarea value={pasted} rows={3} data-testid={`${testId}-paste`} onChange={e => { setPasted(e.target.value); setRebuilt(null); }}
                className="w-full rounded border border-slate-600 bg-slate-900 p-2 font-mono text-xs text-white" />
            </label>
            <button type="button" onClick={rebuild} disabled={!pasted} className="rounded border border-slate-500 px-2 py-1 text-xs text-slate-100 disabled:opacity-40">Rebuild</button>
            {rebuilt && (rebuilt.ok
              ? <pre data-testid={`${testId}-rebuilt`} className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-slate-900 p-2 text-xs text-emerald-200">{rebuilt.text}</pre>
              : <p role="alert" data-testid={`${testId}-rebuild-error`} className="text-xs text-red-300">Refused: {rebuilt.text}</p>)}
          </div>
        </div>
      )}
    </section>
  );
}
