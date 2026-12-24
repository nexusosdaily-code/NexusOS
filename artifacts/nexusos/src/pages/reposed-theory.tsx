import { useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, ChevronDown, ChevronUp } from "lucide-react";

const nmToColor = (nm: number) => {
  if (nm < 450) return "#8b00ff";
  if (nm < 495) return "#2563eb";
  if (nm < 570) return "#16a34a";
  if (nm < 590) return "#ca8a04";
  if (nm < 625) return "#ea580c";
  return "#dc2626";
};

const SECTIONS = [
  {
    id: "abstract",
    number: "§0",
    title: "Abstract",
    math: `We define the Reposed State as our idealised
starting point:

  |Ω_R⟩ := lim_{f→0⁺} |f, Λ⟩

where Λ = hf/c² is the compression mass.

As f → 0⁺:  E = hf → 0⁺  and  Λ → 0⁺

Hypothesis: rest comes first, and oscillation
is an expression of it.

What is established:
  · A quantum oscillator's lowest state still
    has a spread and an energy of ½ħω.

What is not established:
  · That the universe began in |Ω_R⟩.
  · Why anything oscillates at all.`,
    plain: `We start with an idea of rest: the frequency falling towards zero, with nothing expressed yet. We call this the Reposed State.\n\nOur hypothesis is that rest comes first and oscillation grows out of it. We have not proven this.\n\nPhysics does tell us that anything quantum is never perfectly still. It does not tell us why there is something quantum in the first place.`,
    nm: 737,
  },
  {
    id: "the-field",
    number: "§1",
    title: "The Field",
    math: `A quantum field assigns an operator to every
point in spacetime. The vacuum state |0⟩ satisfies:

  â_k |0⟩ = 0   ∀k

where â_k is the annihilation operator for mode k.

Each mode k still carries zero-point energy:

  E_k = ½ħω_k

The vacuum is the lowest state of the fields.
It contains no particles, but it is not nothing:
the fields are still there.`,
    plain: `A quantum field exists everywhere and has a value at every point. A particle is a ripple in it.\n\nThe vacuum is what the fields are like when there are no ripples to count. Even then they cannot be perfectly still.\n\nThat is different from absolute nothing, which would have no fields, no space and no physical laws to apply.`,
    nm: 650,
  },
  {
    id: "repose",
    number: "§2",
    title: "The Reposed State",
    math: `  Λ = hf/c²

As f → 0⁺:
  · Energy       E = hf     → 0⁺
  · Wavelength   λ = c/f    → ∞
  · Compression  Λ = hf/c²  → 0⁺

In our model the Reposed State has:
  · Minimum frequency
  · Minimum compression
  · Channels defined, none yet occupied

This is a limit we reason with. No experiment
has observed it.`,
    plain: `Repose is our picture of the moment before the first note: an instrument that is tuned but has not been struck.\n\nAs the frequency falls, the energy and the compression both fall towards zero, and the wavelength grows without limit.\n\nThe idea owes something to Walter Russell, who wrote of a still source behind all motion. His work is philosophy, not experimental evidence.`,
    nm: 590,
  },
  {
    id: "impossibility",
    number: "§3",
    title: "Is Perfect Stillness Possible?",
    math: `For position and momentum:

  Δx · Δp ≥ ħ/2

So a quantum oscillator cannot sit exactly at
one point with exactly zero momentum.

A lowest-energy state can still last forever
unchanged. The energy-time relation does NOT
force it to branch or to start oscillating.`,
    plain: `Heisenberg rules out perfect stillness in one sense: a quantum thing cannot have an exact position and an exact momentum of zero together.\n\nIt does not say that rest must break. An earlier version of this page argued that it must, splitting into two branches. That argument does not hold, and we have withdrawn it.\n\nSo what began the oscillation, if anything had to begin it, is still an open question.`,
    nm: 540,
  },
  {
    id: "wavefunction",
    number: "§4",
    title: "The Simplest Wave",
    math: `Ground state of the quantum harmonic oscillator:

  ψ₀(x) = (mω/πħ)^(1/4) · exp(−mωx²/2ħ)

  · Δx·Δp = ħ/2   (minimum uncertainty)
  · No nodes
  · E₀ = ½ħω > 0

ψ₀ is stationary: it does not need a first push.

NexusOS naming convention (chosen, not derived):
  Genesis channel Ψ(228,45,H), λ ≈ 737.6 nm`,
    plain: `The simplest quantum wave is a smooth bell shape. It already has some energy and nothing has to strike it.\n\nThat suggests restlessness need not have started at a particular moment. It does not explain why the oscillator exists.\n\nWe name a deep red channel, Ψ(228,45,H), as our genesis channel. That is our choice for the system, not something physics requires.`,
    nm: 490,
  },
  {
    id: "transition",
    number: "§5",
    title: "Two Starting Points",
    math: `Reference channel on this page:

  f = c / 737.6 nm ≈ 4.06 × 10¹⁴ Hz
  Λ = hf/c² ≈ 2.99 × 10⁻³⁶ kg

Act 2 uses a different seed: f₀ = 555 THz

Since Λ = hf/c²:
  higher f  →  MORE compression mass
  lower f   →  LESS compression mass

Observed: cosmic expansion redshifts light,
moving it to LOWER frequency over time.

Open: how f → 0 leads to 555 THz.`,
    plain: `This page starts near zero frequency. Act 2, The Universal One, starts from 555 THz. We have not yet shown how one leads to the other.\n\nRaising the frequency raises the compression mass. An earlier version of this page said the opposite.\n\nIt also said the universe is shifting towards blue. Observations show the reverse: as space expands, light from long ago is stretched towards red.`,
    nm: 440,
  },
  {
    id: "whole-and-parts",
    number: "§6",
    title: "The Whole and the Parts",
    math: `One approach to quantum gravity writes a
wavefunction for the whole universe:

  Ĥ |Ψ⟩ = 0    (Wheeler–DeWitt equation)

|Ψ⟩ does not change in an outside time.
Change appears when one part is compared with
another, such as a clock.

Status: unconfirmed. Speculative.`,
    plain: `What would the universe look like observed as a whole? There is nothing outside it to do the observing. Observation happens from within, one part looking at another.\n\nIn the Wheeler–DeWitt picture the whole does not change, while the parts see motion. Speaking speculatively: from the whole, rest; from the parts, motion.\n\nThis sits close to our idea of rest first, but it does not prove it. We are some of the ways the universe observes itself.`,
    nm: 480,
  },
  {
    id: "kardashev",
    number: "§7",
    title: "The Civilisational Idea",
    math: `A Kardashev Type I civilisation harnesses the
energy available on its planet (~10¹⁶ W).

NexusOS channel space:

  D = N_λ · N_OAM · N_Pol · N_Dir
    = 256 · 50 · 2 · 2
    = 51,200 channels

These are addresses in our software model,
borrowed from quantum notation. They are not
51,200 demonstrated physical channels.`,
    plain: `Our vision is a civilisation that understands the energy it uses and chooses how to use it.\n\nNexusOS borrows the language of wavelengths and quantum states to organise addresses. The software does not show that the universe works this way.\n\nTo turn this into physics, the theory needs to predict something measurable that current physics does not.`,
    nm: 420,
  },
];

export default function ReposedTheoryPage() {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    abstract: true,
  });
  const [view, setView] = useState<"both" | "math" | "plain">("both");

  const toggle = (id: string) =>
    setExpanded(prev => ({ ...prev, [id]: !prev[id] }));

  return (
    <div className="min-h-screen text-white" style={{ background: "#050508", fontFamily: "'JetBrains Mono', 'Fira Code', monospace" }}>

      {/* Header */}
      <div className="border-b border-white/5 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link href="/wnsp">
            <button className="flex items-center gap-2 text-white/30 hover:text-white/60 transition-colors text-[10px]" data-testid="button-back-home">
              <ArrowLeft size={12} /> NexusOS
            </button>
          </Link>
          <div className="w-px h-4 bg-white/10" />
          <div className="text-[10px] text-white/20 uppercase tracking-widest">Theoretical Foundation</div>
        </div>
        <div className="flex items-center gap-2">
          {(["both", "math", "plain"] as const).map(v => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={`px-3 py-1 rounded text-[9px] uppercase tracking-widest font-bold transition-all ${view === v ? "bg-white/10 text-white border border-white/20" : "text-white/20 hover:text-white/40"}`}
              data-testid={`button-view-${v}`}
            >
              {v === "both" ? "Both Layers" : v === "math" ? "Mathematical" : "Plain Language"}
            </button>
          ))}
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-6 py-12 space-y-12">

        {/* Title block */}
        <div className="space-y-4">
          <div className="h-px w-full" style={{ background: "linear-gradient(to right, #8b00ff, #2563eb, #06b6d4, #16a34a, #ca8a04, #ea580c, #dc2626)" }} />
          <div className="text-[9px] text-white/25 uppercase tracking-[0.3em]">NexusOS · Theory of Compression States · April 2026 · Revised December 2026</div>
          <h1 className="text-3xl md:text-4xl font-bold text-white leading-tight">
            The Reposed State
          </h1>
          <h2 className="text-lg text-white/40 font-normal leading-relaxed max-w-2xl">
            A hypothesis about first oscillation: rest comes first, and motion grows out of it
          </h2>
          <div className="flex flex-wrap gap-4 pt-2">
            {[
              { label: "Λ = hf/c²", desc: "Compression mass" },
              { label: "Δx·Δp ≥ ħ/2", desc: "Uncertainty principle" },
              { label: "ψ₀ = Ae^(-x²/2)", desc: "Simplest wave" },
              { label: "Ψ(228,45,H)", desc: "Genesis channel" },
            ].map(({ label, desc }) => (
              <div key={label} className="border border-white/5 rounded px-3 py-1.5" style={{ background: "rgba(255,255,255,0.02)" }}>
                <code className="text-[9px] text-violet-300">{label}</code>
                <div className="text-[8px] text-white/25 mt-0.5">{desc}</div>
              </div>
            ))}
          </div>
          <div className="h-px w-full bg-white/5" />
        </div>

        {/* Layer guide */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="border border-violet-500/20 rounded-lg p-4" style={{ background: "rgba(139,0,255,0.04)" }}>
            <div className="text-[9px] text-violet-400/60 uppercase tracking-widest mb-2 font-bold">Mathematical Layer</div>
            <div className="text-[10px] text-white/35 leading-relaxed">
              Established equations from Planck, Einstein and Heisenberg, set beside our own model. Using them does not make the model proven.
            </div>
          </div>
          <div className="border border-cyan-500/20 rounded-lg p-4" style={{ background: "rgba(6,182,212,0.04)" }}>
            <div className="text-[9px] text-cyan-400/60 uppercase tracking-widest mb-2 font-bold">Plain Language Layer</div>
            <div className="text-[10px] text-white/35 leading-relaxed">
              The same ideas in everyday language, including what we do not know.
            </div>
          </div>
        </div>

        {/* Sections */}
        <div className="space-y-4">
          {SECTIONS.map((section) => {
            const color = nmToColor(section.nm);
            const isOpen = !!expanded[section.id];

            return (
              <div
                key={section.id}
                className="border rounded-xl overflow-hidden"
                style={{ borderColor: color + "25" }}
                data-testid={`section-${section.id}`}
              >
                {/* Section header */}
                <button
                  className="w-full flex items-center justify-between px-6 py-4 text-left transition-all hover:bg-white/[0.02]"
                  style={{ background: color + "08" }}
                  onClick={() => toggle(section.id)}
                  data-testid={`button-toggle-${section.id}`}
                >
                  <div className="flex items-center gap-4">
                    <div className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: color, boxShadow: `0 0 8px ${color}` }} />
                    <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: color + "aa" }}>{section.number}</span>
                    <span className="text-sm font-bold text-white">{section.title}</span>
                    <span className="text-[9px] text-white/20">{section.nm}nm</span>
                  </div>
                  {isOpen ? <ChevronUp size={14} className="text-white/20" /> : <ChevronDown size={14} className="text-white/20" />}
                </button>

                {/* Section content */}
                {isOpen && (
                  <div className={`grid gap-0 ${view === "both" ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"}`}>

                    {/* Math layer */}
                    {(view === "both" || view === "math") && (
                      <div className="p-6 border-r border-white/5" style={{ background: "rgba(139,0,255,0.02)" }}>
                        <div className="text-[8px] text-violet-400/50 uppercase tracking-widest mb-4 font-bold">Mathematical</div>
                        <pre className="text-[10px] text-violet-200/70 leading-relaxed whitespace-pre-wrap font-mono">
                          {section.math}
                        </pre>
                      </div>
                    )}

                    {/* Plain language layer */}
                    {(view === "both" || view === "plain") && (
                      <div className="p-6" style={{ background: "rgba(6,182,212,0.015)" }}>
                        <div className="text-[8px] text-cyan-400/50 uppercase tracking-widest mb-4 font-bold">Plain Language</div>
                        <div className="space-y-3">
                          {section.plain.split("\n\n").map((para, i) => (
                            <p key={i} className="text-[11px] text-white/45 leading-relaxed">
                              {para}
                            </p>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Conclusion */}
        <div className="border border-white/5 rounded-xl p-8" style={{ background: "rgba(255,255,255,0.01)" }}>
          <div className="h-px w-full mb-8" style={{ background: "linear-gradient(to right, transparent, #8b00ff, #2563eb, #06b6d4, #16a34a, transparent)" }} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <div>
              <div className="text-[9px] text-white/20 uppercase tracking-widest mb-4">Conclusion — Mathematical</div>
              <pre className="text-[10px] text-violet-200/60 leading-relaxed font-mono whitespace-pre-wrap">{`Hypothesis: rest first, oscillation from it.

  Established: anything quantum is never
  perfectly still.
  Speculative: from the whole, rest;
  from the parts, motion.
  Open: why anything oscillates, and how
  f → 0 leads to 555 THz.

  Not proven.`}</pre>
            </div>
            <div>
              <div className="text-[9px] text-white/20 uppercase tracking-widest mb-4">Conclusion — Plain Language</div>
              <div className="space-y-3 text-[11px] text-white/40 leading-relaxed">
                <p>We propose that rest comes first and that motion is its expression.</p>
                <p>Physics supports part of the picture: nothing quantum is ever perfectly still. It does not yet say why there is anything quantum at all.</p>
                <p>We hold this as a hypothesis. It earns more only if it predicts something that can be tested.</p>
              </div>
            </div>
          </div>
          <div className="h-px w-full mt-8 mb-6 bg-white/5" />
          <div className="flex flex-wrap gap-6 justify-between items-end">
            <div className="space-y-1">
              <div className="text-[8px] text-white/15 uppercase tracking-widest">Authored within NexusOS</div>
              <div className="text-[8px] text-white/10">AGPL-3.0 · Open science · April 2026</div>
              <div className="text-[8px] text-white/10">Built on Einstein · Planck · Heisenberg · Maxwell</div>
            </div>
            <div className="flex gap-3">
              <Link href="/compression-explorer">
                <button className="px-4 py-2 rounded-lg border border-violet-400/20 text-violet-400/60 hover:border-violet-400/40 hover:text-violet-400 text-[9px] font-bold uppercase tracking-wider transition-all" data-testid="button-goto-compression">
                  Compression Explorer
                </button>
              </Link>
              <Link href="/wavelength-lang">
                <button className="px-4 py-2 rounded-lg border border-cyan-400/20 text-cyan-400/60 hover:border-cyan-400/40 hover:text-cyan-400 text-[9px] font-bold uppercase tracking-wider transition-all" data-testid="button-goto-wls">
                  WavelengthScript
                </button>
              </Link>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}
