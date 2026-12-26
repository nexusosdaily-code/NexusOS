import { Link } from "wouter";
import report from "../../../../reports/shared-workspace-audit.html?raw";

/** Read-only report; reuse the canonical audit rather than maintaining a second copy. */
export default function SharedWorkspaceAuditPage() {
  return (
    <main className="flex h-[100dvh] flex-col bg-slate-950 text-slate-100">
      <header className="flex flex-wrap items-center gap-3 border-b border-slate-800 px-4 py-3">
        <Link href="/hub" className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300">
          Back to Hub
        </Link>
        <h1 className="text-sm font-semibold sm:text-base">Shared workspace audit</h1>
        <Link href="/learning-lab" className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300">
          Open WLS Learning Lab
        </Link>
      </header>
      <iframe
        title="Shared workspace audit report"
        srcDoc={report}
        sandbox=""
        className="min-h-0 w-full flex-1 border-0 bg-white"
      />
    </main>
  );
}
