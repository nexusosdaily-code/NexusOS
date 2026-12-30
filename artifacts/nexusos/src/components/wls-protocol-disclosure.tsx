import { Link } from "wouter";
import { WLS_PROTOCOL_DISCLOSURE as disclosure } from "@shared/wls-protocol-disclosure";

export function WlsProtocolDisclosure() {
  return (
    <section id="wls-protocol-evidence" aria-labelledby="wls-protocol-heading" className="my-8 min-w-0 space-y-4 rounded-xl border border-cyan-900 bg-slate-950 p-5 text-sm leading-6 text-slate-300 [overflow-wrap:anywhere] sm:p-6">
      <h2 id="wls-protocol-heading" className="text-xl font-semibold text-cyan-100">{disclosure.title}</h2>
      <p>{disclosure.description}</p>
      <h3 className="font-semibold text-slate-100">What runs and what does not</h3>
      <p>{disclosure.workflow}</p>
      <p>{disclosure.dependencies}</p>
      <p>{disclosure.limits}</p>
      <h3 className="font-semibold text-slate-100">Recorded verification and remaining limits</h3>
      <p>{disclosure.evidence}</p>
      <p>{disclosure.release}</p>
      <p>{disclosure.scans}</p>
      <h3 className="font-semibold text-slate-100">Host-configuration correction and release boundary</h3>
      <p>{disclosure.correction}</p>
      <p>{disclosure.publication}</p>
      <nav aria-label="WLS evidence links" className="flex flex-wrap gap-x-5 gap-y-2">
        <Link className="inline-flex min-h-11 items-center text-cyan-200 underline" href="/wavelength-lang">Language tools</Link>
        <Link className="inline-flex min-h-11 items-center text-cyan-200 underline" href="/wnsp-vm">Browser VM</Link>
        <a className="inline-flex min-h-11 items-center text-cyan-200 underline" href="https://github.com/nexusosdaily-code/NexusOS">Repository and reviewed export</a>
      </nav>
    </section>
  );
}
