import { Link } from "wouter";
import {
  SPECTRAL_GAP_BOUNDARIES,
  SPECTRAL_GAP_DIRECTIONS,
  SPECTRAL_GAP_ESTABLISHED_LAYERS,
  SPECTRAL_GAP_PREPRINT,
  SPECTRAL_GAP_PRIOR_WORK,
} from "@shared/wls-spectral-gap-research-record";
import { trackEvent } from "@/lib/analytics";

interface SpectralGapResearchRecordProps {
  variant?: "full" | "compact";
  surface?: string;
}

export function SpectralGapResearchRecord({
  variant = "full",
  surface = "research_transparency",
}: SpectralGapResearchRecordProps) {
  if (variant === "compact") {
    return (
      <section
        id={SPECTRAL_GAP_PREPRINT.id}
        aria-labelledby="spectral-gap-compact-heading"
        className="my-8 min-w-0 space-y-4 rounded-xl border border-cyan-900/70 bg-slate-950/90 p-5 text-sm leading-6 text-slate-300 [overflow-wrap:anywhere] sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-cyan-200">
            Zenodo Preprint · {SPECTRAL_GAP_PREPRINT.date} · DOI {SPECTRAL_GAP_PREPRINT.doi}
          </p>
          <a
            href={SPECTRAL_GAP_PREPRINT.doiUrl}
            onClick={() =>
              trackEvent("research_link_opened", {
                surface,
                destination: "zenodo_preprint",
              })
            }
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center rounded-md border border-cyan-800/80 bg-cyan-950/40 px-3 text-xs font-medium text-cyan-200 hover:border-cyan-500 hover:text-cyan-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
          >
            Read preprint on Zenodo
          </a>
        </div>

        <h2
          id="spectral-gap-compact-heading"
          className="text-xl font-semibold text-slate-50"
        >
          {SPECTRAL_GAP_PREPRINT.title}
        </h2>
        <p className="text-slate-300">{SPECTRAL_GAP_PREPRINT.summary}</p>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-cyan-200">
              Established in verified software (5 layers)
            </h3>
            <ul className="mt-2 space-y-1.5 text-xs leading-5 text-slate-300">
              {SPECTRAL_GAP_ESTABLISHED_LAYERS.map((item) => (
                <li key={item.profile}>
                  <strong className="text-slate-100">{item.profile}:</strong>{" "}
                  {item.layer.replace(/^Layer \d+ · /, "")}
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-lg border border-amber-900/60 bg-amber-950/15 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-amber-200">
              Direction we are pursuing next
            </h3>
            <ul className="mt-2 space-y-1.5 text-xs leading-5 text-slate-300">
              {SPECTRAL_GAP_DIRECTIONS.slice(0, 4).map((dir) => (
                <li key={dir.number}>
                  <strong className="text-slate-100">{dir.number}. {dir.title}</strong>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-amber-200/90">
              Encoding is never cryptography and not physical 2^-43 nm laser resolution; preprint is not externally peer-reviewed.
            </p>
          </div>
        </div>

        <nav
          aria-label="Spectral-gap preprint links"
          className="flex flex-wrap gap-x-5 gap-y-2 text-xs"
        >
          <Link
            href="/research-transparency#spectral-gap-record"
            className="inline-flex min-h-11 items-center text-cyan-200 underline underline-offset-4 hover:text-cyan-100"
          >
            Full established record & 6-track roadmap
          </Link>
          <a
            href={SPECTRAL_GAP_PREPRINT.githubPaperUrl}
            onClick={() =>
              trackEvent("research_link_opened", {
                surface,
                destination: "spectral_gap_github_paper",
              })
            }
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center text-cyan-200 underline underline-offset-4 hover:text-cyan-100"
          >
            Source manuscript on GitHub
          </a>
          <Link
            href="/development-record#wls-spectral-gap-zenodo-preprint"
            className="inline-flex min-h-11 items-center text-cyan-200 underline underline-offset-4 hover:text-cyan-100"
          >
            Development record entry
          </Link>
        </nav>
      </section>
    );
  }

  return (
    <section
      id={SPECTRAL_GAP_PREPRINT.id}
      aria-labelledby="spectral-gap-record-heading"
      className="my-10 scroll-mt-6 min-w-0 space-y-6 rounded-xl border border-cyan-800/70 bg-slate-900/50 p-5 text-sm leading-6 text-slate-300 [overflow-wrap:anywhere] sm:p-6"
    >
      <header className="space-y-3 border-b border-slate-800 pb-5">
        <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-cyan-200">
          Zenodo Comparative Preprint · {SPECTRAL_GAP_PREPRINT.date} · DOI {SPECTRAL_GAP_PREPRINT.doi}
        </p>
        <h2
          id="spectral-gap-record-heading"
          className="text-2xl font-semibold text-slate-50"
        >
          {SPECTRAL_GAP_PREPRINT.title}
        </h2>
        <p className="text-sm leading-6 text-slate-200">
          <strong>Manuscript:</strong> {SPECTRAL_GAP_PREPRINT.paperTitle}
        </p>
        <p className="text-sm leading-6 text-slate-300">
          {SPECTRAL_GAP_PREPRINT.origin}
        </p>
        <p className="text-xs font-medium text-amber-200">
          Status: {SPECTRAL_GAP_PREPRINT.status}.
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <a
            href={SPECTRAL_GAP_PREPRINT.doiUrl}
            onClick={() =>
              trackEvent("research_link_opened", {
                surface,
                destination: "zenodo_preprint",
              })
            }
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center rounded-md border border-cyan-700 bg-cyan-950/40 px-4 text-xs font-medium text-cyan-100 hover:border-cyan-500 hover:bg-cyan-950/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
          >
            Open Zenodo Preprint (DOI {SPECTRAL_GAP_PREPRINT.doi})
          </a>
          <a
            href={SPECTRAL_GAP_PREPRINT.githubPaperUrl}
            onClick={() =>
              trackEvent("research_link_opened", {
                surface,
                destination: "spectral_gap_github_paper",
              })
            }
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center rounded-md border border-slate-700 bg-slate-900 px-4 text-xs font-medium text-slate-200 hover:border-slate-500 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300"
          >
            Read manuscript in GitHub repository
          </a>
          <a
            href={SPECTRAL_GAP_PREPRINT.scientificAttributionUrl}
            onClick={() =>
              trackEvent("research_link_opened", {
                surface,
                destination: "scientific_attribution_disclosure",
              })
            }
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center rounded-md border border-emerald-700/70 bg-emerald-950/30 px-4 text-xs font-medium text-emerald-100 hover:border-emerald-500 hover:bg-emerald-950/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300"
          >
            Scientific Attribution &amp; Prior Art Disclosure
          </a>
        </div>
      </header>

      {/* 1. What is established */}
      <div className="space-y-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-emerald-300">
            Implemented & verified software
          </p>
          <h3 className="mt-1 text-lg font-semibold text-slate-50">
            What is established across the five spectral-gap layers
          </h3>
        </div>
        <div className="space-y-3">
          {SPECTRAL_GAP_ESTABLISHED_LAYERS.map((item) => (
            <article
              key={item.profile}
              className="rounded-lg border border-slate-800 bg-slate-950/60 p-4"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="font-semibold text-slate-100">{item.layer}</h4>
                <span className="font-mono text-xs text-cyan-300">{item.profile}</span>
              </div>
              <p className="mt-2 text-sm leading-6 text-slate-300">{item.established}</p>
              <p className="mt-1.5 text-xs leading-5 text-emerald-200/90">
                <strong>Verified:</strong> {item.verification}
              </p>
            </article>
          ))}
        </div>
      </div>

      {/* 2. Prior work credited & where we differ */}
      <div className="space-y-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-indigo-200">
            Literature cross-reference
          </p>
          <h3 className="mt-1 text-lg font-semibold text-slate-50">
            Prior work credited and where our software synthesis differs
          </h3>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {SPECTRAL_GAP_PRIOR_WORK.map((entry) => (
            <article
              key={entry.domain}
              className="rounded-lg border border-slate-800 bg-slate-950/50 p-4"
            >
              <h4 className="font-semibold text-slate-100">{entry.domain}</h4>
              <p className="mt-2 text-xs leading-5 text-slate-400">
                <strong className="text-slate-200">Prior work:</strong> {entry.researchers}
              </p>
              <p className="mt-2 text-xs leading-5 text-slate-300">
                <strong className="text-cyan-200">Our differentiation:</strong>{" "}
                {entry.differentiation}
              </p>
            </article>
          ))}
        </div>
      </div>

      {/* 3. What remains untested / explicit boundaries */}
      <div className="space-y-3 rounded-xl border border-amber-800/60 bg-amber-950/20 p-4 sm:p-5">
        <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-amber-300">
          Explicit engineering & scientific boundaries
        </p>
        <h3 className="text-lg font-semibold text-amber-100">
          What this preprint does not claim and what remains untested
        </h3>
        <ul className="list-disc space-y-2 pl-5 text-sm leading-6 text-slate-200">
          {SPECTRAL_GAP_BOUNDARIES.map((boundary) => (
            <li key={boundary}>{boundary}</li>
          ))}
        </ul>
      </div>

      {/* 4. Direction we should pursue next */}
      <div className="space-y-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-cyan-200">
            Post-Zenodo roadmap
          </p>
          <h3 className="mt-1 text-lg font-semibold text-slate-50">
            Six directions to pursue next from this frozen foundation
          </h3>
          <p className="mt-1 text-sm leading-6 text-slate-400">
            These are proposed engineering and research tracks building on the verified five-layer stack—not completed features or promised delivery dates.
          </p>
        </div>
        <ol className="grid gap-3 sm:grid-cols-2">
          {SPECTRAL_GAP_DIRECTIONS.map((dir) => (
            <li
              key={dir.number}
              className="rounded-lg border border-slate-800 bg-slate-950/60 p-4"
            >
              <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-cyan-300">
                Direction 0{dir.number} · {dir.status}
              </p>
              <h4 className="mt-1 font-semibold text-slate-100">{dir.title}</h4>
              <p className="mt-2 text-xs leading-5 text-slate-300">{dir.detail}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
