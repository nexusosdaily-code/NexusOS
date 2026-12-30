import { useEffect, useRef, useState, type FormEvent } from "react";
import { codePointLabel } from "@shared/unicode-catalogue";
import { createUnicodeNameSearchClient } from "../lib/unicode-name-search-client";

export type UnicodeNames = typeof import("@shared/unicode-character-names");

export function UnicodeNameSearch({ names, onInspect }: {
  names: UnicodeNames; onInspect: (point: number) => void;
}) {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [page, setPage] = useState({ points: [] as number[], total: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const client = useRef<ReturnType<typeof createUnicodeNameSearchClient> | null>(null);
  const generation = useRef(0);
  useEffect(() => () => {
    generation.current++;
    client.current?.dispose();
    client.current = null;
  }, []);
  const search = (nextQuery: string, nextOffset: number) => {
    const current = ++generation.current;
    setQuery(nextQuery);
    setOffset(nextOffset);
    setPage({ points: [], total: 0 });
    setError("");
    setSubmitted(true);
    if (!nextQuery.trim()) {
      client.current?.cancel();
      setBusy(false);
      return;
    }
    setBusy(true);
    client.current ??= createUnicodeNameSearchClient(names.UNICODE_NAMES_VERSION);
    void client.current.search(nextQuery, nextOffset).then(result => {
      if (current !== generation.current) return;
      setPage(result);
      setBusy(false);
    }, reason => {
      if (current !== generation.current) return;
      setError(reason instanceof Error ? reason.message : "Unicode name search failed. Please retry.");
      setBusy(false);
    });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    search(input, 0);
  };
  return (
    <div className="space-y-2">
      <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <label className="block min-w-0 flex-1 space-y-1 text-xs text-slate-300">
          <span>Search official character names or aliases</span>
          <input type="search" value={input} maxLength={120} autoComplete="off" spellCheck={false}
            onChange={event => setInput(event.target.value)}
            placeholder="For example, SNOWMAN or CJK UNIFIED IDEOGRAPH-4E00"
            className="w-full min-w-0 rounded border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-cyan-700" />
        </label>
        <button type="submit" className="min-h-10 rounded bg-cyan-900 px-4 py-2 text-sm text-cyan-50 hover:bg-cyan-800 focus:outline-none focus:ring-2 focus:ring-cyan-400">Search names</button>
      </form>
      <p className="text-[10px] text-slate-400">Case-insensitive substring search across Unicode {names.UNICODE_NAMES_VERSION} single-scalar names and typed aliases. Named sequences are searched separately below. Not a translation or meaning search.</p>
      {submitted && (
        <div aria-busy={busy} className="space-y-2 rounded border border-slate-700 p-3">
          <p role="status" className="text-xs text-slate-300">
            {busy ? "Searching official names…" : error ? "Name search unavailable." : query.trim() ? `${page.total.toLocaleString()} name or alias results for “${query.trim()}”` : "Enter an official character name or alias."}
          </p>
          {error && <div role="alert" className="text-xs text-rose-300">{error} <button type="button" onClick={() => search(query, offset)} className="underline">Retry name search</button></div>}
          {busy && <button type="button" className="text-xs underline" onClick={() => {
            generation.current++;
            client.current?.cancel();
            setBusy(false);
            setSubmitted(false);
          }}>Cancel name search</button>}
          <ul data-testid="unicode-name-results" className="max-h-64 space-y-1 overflow-y-auto">
            {page.points.map(point => {
              const info = names.inspectUnicodeName(point);
              const label = codePointLabel(point);
              return (
                <li key={point}>
                  <button type="button" onClick={() => onInspect(point)}
                    aria-label={`Inspect ${label} — ${info.name ?? info.controlLabel}`}
                    className="w-full rounded bg-slate-950 px-2 py-2 text-left text-xs text-slate-200 hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-cyan-400">
                    <span className="break-words font-mono">{label} · {info.name ?? `${info.controlLabel} · no Unicode character name`}</span>
                    {info.aliases.map(alias => <span key={`${alias.type}:${alias.name}`} className="mt-1 block break-words text-slate-400">Alias ({alias.type}): {alias.name}</span>)}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
            <button type="button" disabled={busy || !!error || offset === 0} onClick={() => search(query, Math.max(0, offset - 64))}
              className="rounded border border-slate-600 px-2 py-1 disabled:opacity-40">Previous name results</button>
            <span>{page.total ? `${offset + 1}–${offset + page.points.length} of ${page.total.toLocaleString()}` : "0 results"}</span>
            <button type="button" disabled={busy || !!error || offset + 64 >= page.total} onClick={() => search(query, offset + 64)}
              className="rounded border border-slate-600 px-2 py-1 disabled:opacity-40">Next name results</button>
          </div>
        </div>
      )}
    </div>
  );
}
