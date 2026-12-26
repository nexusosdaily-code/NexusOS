import disclosure from "@shared/nexusos-verifier-disclosure.json";
import { Link } from "wouter";
import { WlsCapabilityInventory } from "./wls-capability-inventory";

export function NexusosVerifierDisclosure() {
  return (
    <article id="nexusos-wls-verifier" aria-labelledby="nexusos-wls-verifier-title"
      className="scroll-mt-24 rounded-xl border border-cyan-800/60 bg-slate-900/60 p-5 sm:p-7">
      <header>
        <p className="text-xs font-medium uppercase tracking-widest text-cyan-300">Software disclosure · {disclosure.date}</p>
        <p className="mt-2 text-xs text-slate-400">Revision {disclosure.revision}</p>
        <h2 id="nexusos-wls-verifier-title" className="mt-3 text-2xl font-semibold text-slate-50">{disclosure.title}</h2>
        <p className="mt-3 text-sm leading-7 text-slate-200">{disclosure.summary}</p>
      </header>
      <nav aria-label="Disclosure sections" className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-sm text-cyan-300 underline underline-offset-4">
        {disclosure.sections.map(section => <a key={section.id} href={`#disclosure-${section.id}`}>{section.title}</a>)}
      </nav>
      {disclosure.sections.map(section => (
        <section id={`disclosure-${section.id}`} key={section.id} className="mt-6 scroll-mt-24 space-y-3 border-t border-slate-700/70 pt-5">
          <h3 className="text-lg font-semibold text-cyan-100">{section.title}</h3>
          {section.id === "roadmap-inventory" && <a href="#wls-capability-inventory"
            className="inline-block text-sm text-cyan-300 underline underline-offset-4">Read the initial inventory and its coverage gaps</a>}
          {section.steps && <ol className="list-decimal space-y-2 pl-5 text-sm leading-7">{section.steps.map(step => <li key={step}>{step}</li>)}</ol>}
          {section.paragraphs.map(paragraph => <p key={paragraph} className="break-words text-sm leading-7 text-slate-300">{paragraph}</p>)}
          {section.id === "roadmap-inventory" && <WlsCapabilityInventory />}
          {section.id === "roadmap-semantics" && <nav aria-label="Stage 1 reference downloads"
            className="flex flex-wrap gap-4 text-sm text-cyan-300 underline underline-offset-4">
            <a href="/wls-stage1-semantics.md" download>Download reference semantics</a>
            <a href="/wls-stage1-conformance.json" download>Download conformance vectors and fingerprints</a>
          </nav>}
        </section>
      ))}
      <nav aria-label="Tools and evidence" className="mt-5 flex flex-wrap gap-4 text-sm text-cyan-300 underline underline-offset-4">
        <Link href="/ce-se-pipeline">CE→SE Pipeline</Link>
        <Link href="/wavelength-lang">WavelengthScript Compiler</Link>
        <Link href="/wnsp-vm">WNSP Virtual Machine</Link>
        <Link href="/workspace/wls-files">WLS Files</Link>
        <Link href="/p2p-terminal">Bluetooth stopped · retained guidance</Link>
        <Link href="/nexus-explorer">Nexus Explorer</Link>
        <a href="/wls-verifier/">WLS Verifier release status</a>
      </nav>
    </article>
  );
}
