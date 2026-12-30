import { Link } from "wouter";
import { useEffect } from "react";
import record from "@shared/development-record.json";
import { NexusosVerifierDisclosure } from "@/components/nexusos-verifier-disclosure";

const repository = "https://github.com/nexusosdaily-code/NexusOS/blob/main/";
const workspaceOnlySources = new Set(record.workspaceOnlySources);
export default function DevelopmentRecordPage() {
  useEffect(() => {
    if (window.location.hash === "#nexusos-wls-verifier" || window.location.hash === "#wls-capability-inventory" || window.location.hash.startsWith("#disclosure-")) {
      document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    }
  }, []);
  return <main className="min-h-screen bg-slate-950 px-4 py-10 text-slate-200">
    <div className="mx-auto max-w-4xl space-y-8">
      <header className="space-y-4">
        <p className="text-xs uppercase tracking-widest text-cyan-300">Evidence review · {record.reviewDate}</p>
        <h1 className="text-3xl font-semibold">{record.title}</h1>
        <p className="leading-7 text-slate-300">{record.position}</p>
        <p className="leading-7">{record.release}</p>
        <p className="rounded-lg border border-amber-800 bg-amber-950/30 p-4 text-sm leading-6 text-amber-100">{record.publication}</p>
        <nav aria-label="Evidence navigation" className="flex flex-wrap gap-4 text-sm text-cyan-300 underline underline-offset-4">
          <a href="#nexusos-wls-verifier">NexusOS and WLS Verifier disclosure</a>
          <Link href="/nexus-explorer">Inspect the explorer</Link>
          <Link href="/research-transparency">Research evidence boundaries</Link>
          <a href={`${repository}docs/release-coverage-20261119.md`}>Read the GitHub coverage review</a>
          <a href="/explorer-audit.html">Read the Explorer audit</a>
          <a href="/monetary-verification-audit.html">Financial rollout and holds</a>
        </nav>
      </header>
      <NexusosVerifierDisclosure />
      <section aria-labelledby="financial-boundary" className="rounded-xl border border-amber-800/70 p-5">
        <h2 id="financial-boundary" className="text-lg font-semibold text-amber-200">Current financial boundary</h2>
        <p className="mt-2 text-sm leading-7">{record.financialBoundary}</p>
      </section>
      <section aria-labelledby="development-index">
        <h2 id="development-index" className="text-2xl font-semibold">Current and previous development</h2>
        <p className="mt-3 text-sm leading-6 text-slate-400">A consolidated index of major development areas, not a claim that every historical statement remains valid today. Original dates and detailed evidence remain in the linked sources.</p>
        <ol className="mt-6 space-y-5">
          {record.records.map(entry => <li key={entry.id} id={entry.id} className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 sm:p-6">
            <h3 className="text-lg font-semibold text-cyan-100">{entry.title}</h3>
            <p className="mt-2 text-xs leading-6 text-slate-400">{entry.period}</p>
            <p className="mt-1 text-sm font-medium text-cyan-300">{entry.status}</p>
            <p className="mt-4 text-sm leading-7"><strong>Improvement:</strong> {entry.improvements}</p>
            <p className="mt-3 text-sm leading-7 text-amber-100/90"><strong>Limits:</strong> {entry.limits}</p>
            <ul aria-label={`Evidence for ${entry.title}`} className="mt-4 flex flex-col gap-2 text-xs">
              {entry.sources.map(source => <li key={source}>
                {workspaceOnlySources.has(source)
                  ? <span className="break-words text-slate-400">{source} (workspace reference)</span>
                  : <a className="break-all text-cyan-300 underline underline-offset-4" href={repository + source}>{source}</a>}
              </li>)}
            </ul>
          </li>)}
        </ol>
      </section>
      <footer className="border-t border-slate-800 pt-5 text-sm leading-7 text-slate-400">
        Source record: <code>shared/development-record.json</code>. The repository Markdown is generated from the same record.
        Run-specific results belong to the dated release audit; historical test counts, source publication and live deployment are not interchangeable.
      </footer>
    </div>
  </main>;
}
