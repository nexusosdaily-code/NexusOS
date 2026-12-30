import { Link } from "wouter";
import { ChevronLeft, ChevronRight, Home } from "lucide-react";
import { RESEARCH_EVIDENCE } from "@shared/research-evidence";

const ALL_ACTS = [
  { n: 1,  title: "Theory of Compression States", sub: "Λ=hf/c²",                href: "/oscillating-quanta" },
  { n: 9,  title: "The Cavity",                    sub: "WGM resonance, r_c",      href: "/resonance-cavity" },
];

interface Props { current: number }

export function ActSequenceNav({ current }: Props) {
  const prev = ALL_ACTS.filter(a => a.n < current).pop();
  const next = ALL_ACTS.find(a => a.n > current);
  const evidence = RESEARCH_EVIDENCE.find(a => a.act === current);

  return (
    <div className="rounded-xl border border-slate-700/50 bg-slate-900/40 p-4 space-y-2">
      <p className="text-[9px] font-mono text-slate-500 tracking-widest text-center">
        THE SEQUENCE — ACT {current} OF {RESEARCH_EVIDENCE.length}
      </p>
      <div className="grid grid-cols-3 gap-2">

        {/* ← Prev */}
        <div>
          {prev ? (
            <Link href={prev.href}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900
                         hover:border-slate-500 hover:bg-slate-800 transition-colors p-2.5 h-full group">
              <ChevronLeft className="w-3.5 h-3.5 text-slate-400 group-hover:text-white shrink-0" />
              <div className="min-w-0">
                <p className="text-[7px] font-mono text-slate-500 tracking-widest">ACT {prev.n}</p>
                <p className="text-[9px] text-slate-300 font-medium leading-tight line-clamp-2">{prev.title}</p>
                <p className="text-[7px] text-slate-500 font-mono truncate">{prev.sub}</p>
              </div>
            </Link>
          ) : (
            <div className="rounded-lg border border-slate-800 bg-slate-900/20 p-2.5 h-full
                            flex items-center justify-center">
              <p className="text-[7px] text-slate-700 font-mono tracking-widest">ORIGIN</p>
            </div>
          )}
        </div>

        {/* ⌂ Hub */}
        <div className="flex">
          <Link href="/wnsp"
            aria-label="WNSP research hub"
            className="flex flex-col items-center justify-center gap-1 rounded-lg border border-slate-700
                       bg-slate-900 hover:border-slate-500 hover:bg-slate-800 transition-colors p-2.5 w-full group">
            <Home className="w-4 h-4 text-slate-400 group-hover:text-white" />
            <p className="text-[7px] font-mono text-slate-500 group-hover:text-slate-300 tracking-widest">HUB</p>
          </Link>
        </div>

        {/* Next → */}
        <div>
          {next ? (
            <Link href={next.href}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900
                         hover:border-slate-500 hover:bg-slate-800 transition-colors p-2.5 h-full group">
              <div className="min-w-0 flex-1 text-right">
                <p className="text-[7px] font-mono text-slate-500 tracking-widest">ACT {next.n}</p>
                <p className="text-[9px] text-slate-300 font-medium leading-tight line-clamp-2">{next.title}</p>
                <p className="text-[7px] text-slate-500 font-mono truncate">{next.sub}</p>
              </div>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white shrink-0" />
            </Link>
          ) : (
            <div className="rounded-lg border border-slate-800 bg-slate-900/20 p-2.5 h-full
                            flex items-center justify-center">
              <p className="text-[7px] text-slate-600 font-mono tracking-widest">FRONTIER</p>
            </div>
          )}
        </div>

      </div>
      {evidence && (
        <aside aria-label={`Act ${current} evidence status`} className="border-t border-slate-700 pt-3 space-y-2 text-xs leading-relaxed text-slate-300">
          <p className="font-semibold text-amber-300">Current scientific interpretation — research is not hardware validation</p>
          <p><strong>Established basis:</strong> {evidence.established}</p>
          <p><strong>NexusOS proposal:</strong> {evidence.proposal}</p>
          <p><strong>Evidence limit:</strong> {evidence.limitation}</p>
          <p className="text-slate-400">Original numbered disclosures and proposed deductions remain research claims, not independent experimental proof. Our working VM is software, not a photonic chip.</p>
        </aside>
      )}
    </div>
  );
}
