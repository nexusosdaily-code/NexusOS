import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import {
  Activity, ArrowUpRight, BookOpen, Check, ChevronRight,
  CircleAlert, Code2, Cpu, FlaskConical, Play, RotateCcw, Scale, Square,
} from "lucide-react";
import { usePageMeta } from "@/hooks/use-page-meta";
import { useSuppressFloatingTools } from "@/lib/floating-tools-visibility";
import {
  DEFAULT_LAB_INPUT, createLabJob, createSourceJob,
  type LabInput, type LabResult,
} from "@/lib/learning-lab";

const EXAMPLE_TRAINING = `[
  { "x1": "2.000", "x2": "1.000", "label": 1 },
  { "x1": "-2.000", "x2": "-1.000", "label": 0 },
  { "x1": "1.000", "x2": "-1.000", "label": 1 },
  { "x1": "-1.000", "x2": "1.000", "label": 0 }
]`;
const EXAMPLE_EVALUATION = `[
  { "x1": "3.000", "x2": "2.000", "label": 1 },
  { "x1": "-3.000", "x2": "-2.000", "label": 0 },
  { "x1": "0.500", "x2": "1.500", "label": 1 }
]`;

const panel = "rounded-2xl border border-[#d5ded8] bg-[#fbfcf8]";
const labelClass = "mb-2 block text-[11px] font-semibold uppercase tracking-[0.16em] text-[#5c7168]";
const inputClass = "w-full rounded-lg border border-[#cbd7d0] bg-[#f5f8f3] px-3 py-2.5 font-mono text-[13px] text-[#19342d] outline-none transition focus:border-[#327b63] focus:ring-2 focus:ring-[#327b63]/15";
const buttonClass = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#39795f] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

function Metric({ label, value, detail }: { label: string; value: string | number; detail?: string }) {
  return <div className="border-l border-[#d5ded8] pl-4 first:border-0 first:pl-0">
    <div className="text-[10px] font-semibold uppercase tracking-[.15em] text-[#71847b]">{label}</div>
    <div className="mt-1 font-mono text-2xl font-medium tracking-tight text-[#19342d]">{value}</div>
    {detail && <div className="mt-1 text-xs text-[#71847b]">{detail}</div>}
  </div>;
}

function DataEditor({ id, label, value, onChange, description }: {
  id: string; label: string; value: string; onChange: (value: string) => void; description: string;
}) {
  return <div>
    <label htmlFor={id} className={labelClass}>{label}</label>
    <p className="mb-2 text-xs leading-5 text-[#71847b]">{description}</p>
    <textarea id={id} aria-label={label} spellCheck={false} value={value} onChange={e => onChange(e.target.value)}
      className={`${inputClass} min-h-[190px] resize-y leading-[1.7]`} />
  </div>;
}

export default function LearningLabPage() {
  useSuppressFloatingTools();
  usePageMeta({ title: "WLS Learning Lab — NexusOS", description: "Inspect a small, bounded synthetic learning experiment in your browser." });
  return <LearningLab />;
}

/** Owns only local experiment state and workers, never session media or files. */
export function LearningLab({ embedded = false }: { embedded?: boolean }) {
  const [trainingText, setTrainingText] = useState(DEFAULT_LAB_INPUT.trainingText || EXAMPLE_TRAINING);
  const [evaluationText, setEvaluationText] = useState(DEFAULT_LAB_INPUT.evaluationText || EXAMPLE_EVALUATION);
  const [epochs, setEpochs] = useState(DEFAULT_LAB_INPUT.epochs);
  const [learningRate, setLearningRate] = useState(DEFAULT_LAB_INPUT.learningRate);
  const [scaled, setScaled] = useState(DEFAULT_LAB_INPUT.scaled);
  const [result, setResult] = useState<LabResult | null>(null);
  const [labPending, setLabPending] = useState(false);
  const [source, setSource] = useState("");
  const [sourcePending, setSourcePending] = useState(false);
  const [sourceOutput, setSourceOutput] = useState<{ output: string[]; cycles: number } | null>(null);
  const [error, setError] = useState("");
  const [sourceError, setSourceError] = useState("");
  const [activeSource, setActiveSource] = useState(0);
  const generation = useRef(0);
  const cancelLab = useRef<(() => void) | null>(null);
  const cancelSource = useRef<(() => void) | null>(null);

  const invalidate = () => {
    generation.current++;
    cancelLab.current?.(); cancelSource.current?.();
    cancelLab.current = null; cancelSource.current = null;
    setLabPending(false); setSourcePending(false);
    setResult(null); setSourceOutput(null);
    setError(""); setSourceError("");
  };
  useEffect(() => () => {
    generation.current++;
    cancelLab.current?.(); cancelSource.current?.();
  }, []);

  const changeInput = <K extends keyof LabInput>(key: K, value: LabInput[K]) => {
    invalidate();
    if (key === "trainingText") setTrainingText(value as string);
    if (key === "evaluationText") setEvaluationText(value as string);
    if (key === "epochs") setEpochs(value as number);
    if (key === "learningRate") setLearningRate(value as string);
    if (key === "scaled") setScaled(value as boolean);
  };

  const train = () => {
    invalidate();
    const id = generation.current;
    setLabPending(true);
    try {
      const job = createLabJob({ trainingText, evaluationText, epochs, learningRate, scaled });
      cancelLab.current = job.cancel;
      void job.promise.then(value => {
        if (generation.current !== id) return;
        setResult(value); setLabPending(false); cancelLab.current = null;
        setActiveSource(0);
        const first = value.sources[0];
        if (first) setSource(first.source);
      }).catch(reason => {
        if (generation.current !== id) return;
        setError(reason instanceof Error ? reason.message : "The local learning run could not be completed.");
        setLabPending(false); cancelLab.current = null;
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Check the sample data and try again.");
      setLabPending(false);
    }
  };

  const stop = () => {
    generation.current++;
    cancelLab.current?.(); cancelSource.current?.();
    cancelLab.current = null; cancelSource.current = null;
    setLabPending(false); setSourcePending(false);
  };

  const editSource = (value: string) => {
    invalidate();
    setSource(value);
  };
  const runSource = () => {
    generation.current++;
    cancelLab.current?.(); cancelSource.current?.();
    cancelLab.current = null; cancelSource.current = null;
    setLabPending(false); setSourcePending(false);
    setSourceOutput(null); setSourceError(""); setError("");
    const id = generation.current;
    setSourcePending(true);
    try {
      const job = createSourceJob(source);
      cancelSource.current = job.cancel;
      void job.promise.then(value => {
        if (generation.current !== id) return;
        setSourceOutput(value); setSourcePending(false); cancelSource.current = null;
      }).catch(reason => {
        if (generation.current !== id) return;
        setSourceError(reason instanceof Error ? reason.message : "This source could not be executed in the bounded runtime.");
        setSourcePending(false); cancelSource.current = null;
      });
    } catch (reason) {
      setSourceError(reason instanceof Error ? reason.message : "This source could not be executed.");
      setSourcePending(false);
    }
  };
  const resetExample = () => {
    invalidate();
    setTrainingText(EXAMPLE_TRAINING); setEvaluationText(EXAMPLE_EVALUATION);
    setEpochs(2); setLearningRate("0.500"); setScaled(false);
    setSource(""); setActiveSource(0);
  };
  const loadSource = (index: number) => {
    if (!result?.sources[index]) return;
    // Selecting the generated view does not modify the experiment inputs.
    generation.current++;
    cancelLab.current?.(); cancelSource.current?.();
    cancelLab.current = null; cancelSource.current = null;
    setLabPending(false); setSourcePending(false);
    setSourceOutput(null); setSourceError(""); setError("");
    setActiveSource(index); setSource(result.sources[index].source);
  };

  const changeRate = (value: string) => {
    if (/^\d{0,1}(?:\.\d{0,3})?$/.test(value)) changeInput("learningRate", value);
  };
  const updateRows = result?.parameterUpdates ?? [];

  return <main className={`${embedded ? "relative" : "min-h-[100dvh]"} bg-[#edf2ec] text-[#19342d]`}>
    <div className={`pointer-events-none ${embedded ? "absolute" : "fixed"} inset-0 opacity-[.22]`} aria-hidden="true"
      style={{ backgroundImage: "radial-gradient(#769486 0.55px, transparent 0.55px)", backgroundSize: "15px 15px" }} />
    <div className="relative mx-auto max-w-[1320px] px-4 pb-16 pt-5 sm:px-7 lg:px-10">
      {!embedded && <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#cbd7d0] pb-5">
        <Link href="/" className="inline-flex items-center gap-2 rounded-md text-sm font-semibold tracking-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#39795f]">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#245b49] text-[#e8f0e9]"><Cpu size={17} /></span>
          <span>NEXUSOS <span className="font-normal text-[#71847b]">/ WLS</span></span>
        </Link>
        <nav aria-label="Related tools" className="flex items-center gap-2 text-xs font-semibold text-[#536c61]">
           <Link href="/spectral-ide" className="rounded-md px-3 py-2 hover:bg-[#dfe9e0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#39795f]">IDE <ArrowUpRight size={13} className="ml-1 inline" /></Link>
           <Link href="/ce-se-pipeline" className="rounded-md px-3 py-2 hover:bg-[#dfe9e0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#39795f]">Translator <ArrowUpRight size={13} className="ml-1 inline" /></Link>
        </nav>
      </header>}

      <section className="grid gap-8 py-9 md:grid-cols-[1fr_auto] md:items-end md:py-14">
        <div className="max-w-3xl">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#b6c9bd] bg-[#e4ede5] px-3 py-1.5 text-[10px] font-bold uppercase tracking-[.17em] text-[#39795f]">
             <FlaskConical size={13} /> WLS Learning Lab · synthetic data
          </div>
          <h1 className="font-[var(--font-display)] text-4xl font-semibold leading-[1.02] tracking-[-.045em] sm:text-6xl">
            Small models.<br /><span className="text-[#6c8b79]">Open workings.</span>
          </h1>
          <p className="mt-5 max-w-xl text-sm leading-6 text-[#586f64] sm:text-base">
            Watch a bounded WLS learning run update a tiny linear classifier, then inspect the exact source and evaluation output. No mystery claims; just a local experiment with hard limits.
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-[#cbd7d0] bg-[#f8faf6] px-4 py-3 text-xs text-[#536c61]">
          <Check size={15} className="text-[#39795f]" /> Runs in this browser · nothing uploaded
        </div>
      </section>

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["04", "training rows max"], ["16", "evaluation rows max"], ["02", "features per row"], ["03", "epochs max"],
        ].map(([value, caption]) => <div key={caption} className="flex items-baseline gap-3 border-t-2 border-[#85a28e] bg-[#e4ece4] px-4 py-3">
          <span className="font-mono text-xl text-[#245b49]">{value}</span><span className="text-xs text-[#5c7168]">{caption}</span>
        </div>)}
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(390px,.9fr)]">
        <section className={`${panel} p-4 sm:p-6`} aria-labelledby="data-heading">
          <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="mb-2 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.16em] text-[#73907f]"><BookOpen size={14} /> Experiment setup</div>
              <h2 id="data-heading" className="text-xl font-semibold tracking-tight">Bring two small datasets</h2>
              <p className="mt-1 text-xs leading-5 text-[#71847b]">Synthetic JSON records only. Labels are numeric 0 or 1.</p>
            </div>
            <button type="button" onClick={resetExample} className={`${buttonClass} border border-[#cbd7d0] bg-[#f4f7f2] text-[#456356] hover:bg-[#e9f0e8]`}>
              <RotateCcw size={14} /> Reset example
            </button>
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <DataEditor id="training-data" label="Training data" value={trainingText} onChange={v => changeInput("trainingText", v)} description="1–4 rows · used to fit parameters." />
            <DataEditor id="evaluation-data" label="Held-out evaluation" value={evaluationText} onChange={v => changeInput("evaluationText", v)} description="1–16 rows · never used to update the model." />
          </div>
          <div className="mt-6 grid gap-4 border-t border-[#d5ded8] pt-5 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <div>
              <label htmlFor="epochs" className={labelClass}>Epochs <span className="normal-case tracking-normal">(1–3)</span></label>
              <select id="epochs" value={epochs} onChange={e => changeInput("epochs", Number(e.target.value))} className={inputClass}>
                {[1, 2, 3].map(n => <option key={n} value={n}>{n} {n === 1 ? "epoch" : "epochs"}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="learning-rate" className={labelClass}>Learning rate <span className="normal-case tracking-normal">(.001–1.000)</span></label>
              <input id="learning-rate" className={inputClass} inputMode="decimal" value={learningRate} onChange={e => changeRate(e.target.value)} aria-describedby="rate-help" />
              <span id="rate-help" className="sr-only">Use a decimal from 0.001 through 1.000.</span>
            </div>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm text-[#536c61]">
              <input type="checkbox" checked={scaled} onChange={e => changeInput("scaled", e.target.checked)} className="h-4 w-4 accent-[#39795f]" />
              Fit feature scaling
            </label>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-[#d5ded8] pt-5">
            <button type="button" onClick={train} disabled={labPending} className={`${buttonClass} bg-[#245b49] text-[#f4f7f2] hover:bg-[#194a39]`}>
              <Play size={15} fill="currentColor" /> {labPending ? "Training locally…" : "Train and evaluate"}
            </button>
            {labPending && <button type="button" onClick={stop} className={`${buttonClass} border border-[#cbd7d0] text-[#536c61] hover:bg-[#eef3ed]`}><Square size={13} /> Cancel run</button>}
            <span className="text-xs text-[#71847b]">No automatic sharing. Results clear when inputs change.</span>
          </div>
          {error && <div role="alert" className="mt-4 flex gap-2 rounded-lg border border-[#dbb8a6] bg-[#fff3eb] p-3 text-sm text-[#8b4934]"><CircleAlert size={17} className="mt-0.5 shrink-0" />{error}</div>}
        </section>

        <section className={`${panel} p-4 sm:p-6`} aria-labelledby="limits-heading">
          <div className="mb-5 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.16em] text-[#73907f]"><Scale size={14} /> Guardrails</div>
          <h2 id="limits-heading" className="text-xl font-semibold tracking-tight">A deliberately narrow sandbox</h2>
          <div className="mt-5 divide-y divide-[#d5ded8] text-sm">
            <div className="flex justify-between gap-4 py-3"><span className="text-[#5c7168]">Input range, unscaled</span><code className="font-mono text-[#245b49]">±8.000</code></div>
            <div className="flex justify-between gap-4 py-3"><span className="text-[#5c7168]">Scaled feature range</span><code className="font-mono text-[#245b49]">±1000.000</code></div>
            <div className="flex justify-between gap-4 py-3"><span className="text-[#5c7168]">Execution budget</span><code className="font-mono text-[#245b49]">2048 cycles</code></div>
          </div>
          <p className="mt-4 rounded-lg bg-[#e9f0e8] p-3 text-xs leading-5 text-[#5c7168]">
            Each invocation has its own budget. With scaling enabled, maxima are fitted on training rows; those same bounds also restrict held-out rows. Evaluation never refits or clamps.
          </p>
          <p className="mt-3 text-xs leading-5 text-[#71847b]">
            This is a constrained linear classifier, not general Python and not evidence of general intelligence. Inputs stay in this browser; there is no upload or automatic sharing.
          </p>
        </section>
      </div>

      {result ? <section className={`${panel} mt-5 overflow-hidden`} aria-labelledby="results-heading">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#d5ded8] px-4 py-5 sm:px-6">
          <div>
            <div className="mb-1 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.16em] text-[#73907f]"><Activity size={14} /> Run complete</div>
            <h2 id="results-heading" className="text-xl font-semibold tracking-tight">What the model learned</h2>
          </div>
          <span className="rounded-full bg-[#e4ede5] px-3 py-1.5 text-xs font-medium text-[#39795f]">Synthetic · local only</span>
        </div>
        <div className="grid gap-6 px-4 py-5 sm:grid-cols-[1fr_1.2fr] sm:px-6">
          <div className="grid grid-cols-2 gap-y-5">
            <Metric label="Training mistakes" value={`${result.initialMistakes} → ${result.finalMistakes}`} detail="before → after" />
            <Metric label="Evaluation mistakes" value={result.evaluationMistakes} detail={`${result.predictions.length} held-out rows`} />
            <Metric label="Training epochs" value={result.mistakesByEpoch.length} detail={`mistakes: ${result.mistakesByEpoch.join(" · ")}`} />
            <Metric label="Features" value={scaled ? "scaled" : "raw"} detail={scaled ? "bounds fit on training" : "unscaled inputs"} />
          </div>
          <div className="rounded-xl bg-[#e9f0e8] p-4">
            <div className="mb-3 text-[10px] font-bold uppercase tracking-[.15em] text-[#73907f]">Final model · canonical decimals</div>
            <div className="grid grid-cols-3 gap-3">
              {Object.entries(result.model).map(([key, value]) => <div key={key}><div className="text-xs text-[#71847b]">{key}</div><code className="mt-1 block break-all font-mono text-sm text-[#245b49]">{value}</code></div>)}
            </div>
            {result.scaler && <div className="mt-4 border-t border-[#cfddd1] pt-3">
              <div className="mb-2 text-[10px] font-bold uppercase tracking-[.15em] text-[#73907f]">Fitted training bounds</div>
              <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-xs text-[#456356]"><span>x1 max abs {result.scaler.maxAbsX1}</span><span>x2 max abs {result.scaler.maxAbsX2}</span></div>
            </div>}
          </div>
        </div>
        <div className="overflow-x-auto border-t border-[#d5ded8]">
          <table className="w-full min-w-[640px] text-left text-xs">
            <caption className="px-4 py-3 text-left text-[10px] font-bold uppercase tracking-[.15em] text-[#73907f]">Held-out predictions · score is signed margin</caption>
            <thead className="bg-[#f1f5ef] text-[#71847b]"><tr>{["Row", "Prediction", "Score", "Expected", "Result"].map(h => <th key={h} className="px-4 py-2 font-semibold">{h}</th>)}</tr></thead>
            <tbody>{result.predictions.map((prediction, i) => {
              let expected = "?";
              try { expected = String(JSON.parse(evaluationText)[i]?.label ?? "?"); } catch { /* input error is reported by the job */ }
              return <tr key={i} className="border-t border-[#e1e8e1]">
                <td className="px-4 py-2.5 font-mono text-[#71847b]">{String(i + 1).padStart(2, "0")}</td>
                <td className="px-4 py-2.5 font-mono font-semibold">{prediction}</td>
                <td className="px-4 py-2.5 font-mono">{result.scores[i]}</td>
                <td className="px-4 py-2.5 font-mono">{expected}</td>
                <td className="px-4 py-2.5">{String(prediction) === expected ? <span className="text-[#39795f]">match</span> : <span className="text-[#a2573e]">miss</span>}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <details className="group border-t border-[#d5ded8]">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-4 text-sm font-semibold text-[#456356] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#39795f] sm:px-6"><ChevronRight size={15} className="transition-transform group-open:rotate-90" /> Parameter visits <span className="font-normal text-[#71847b]">· thousandths</span></summary>
          <div className="overflow-x-auto px-4 pb-5 sm:px-6">
            <table className="w-full min-w-[440px] text-left text-xs">
              <thead className="text-[#71847b]"><tr>{["Visit", "w1", "w2", "bias"].map(h => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
              <tbody>{updateRows.map((row, i) => <tr key={i} className="border-t border-[#e1e8e1] font-mono"><td className="px-3 py-2 text-[#71847b]">{i + 1}</td><td className="px-3 py-2">{row.w1}</td><td className="px-3 py-2">{row.w2}</td><td className="px-3 py-2">{row.bias}</td></tr>)}</tbody>
            </table>
            <p className="mt-2 text-[11px] text-[#71847b]">Intermediate parameter updates are integer thousandths, not canonical decimal model strings.</p>
          </div>
        </details>
      </section> : <section className={`${panel} mt-5 flex min-h-40 flex-col items-center justify-center px-6 py-8 text-center`}>
        <div className="grid h-10 w-10 place-items-center rounded-full bg-[#e4ede5] text-[#39795f]"><Activity size={18} /></div>
        <h2 className="mt-3 text-sm font-semibold">The result panel is waiting</h2>
        <p className="mt-1 max-w-sm text-xs leading-5 text-[#71847b]">Run the experiment to reveal model parameters, held-out predictions, errors, and each update.</p>
      </section>}

      <section className={`${panel} mt-5 overflow-hidden`} aria-labelledby="source-heading">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#d5ded8] px-4 py-5 sm:px-6">
          <div>
            <div className="mb-1 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.16em] text-[#73907f]"><Code2 size={14} /> Inspect the mechanism</div>
            <h2 id="source-heading" className="text-xl font-semibold tracking-tight">WLS source, in full view</h2>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-[#71847b]">Generated stages are readable and editable. Running edited source is a separate bounded execution; it does not retrain or alter the model above.</p>
          </div>
          {result?.sources?.length ? <label className="min-w-[210px]">
            <span className={labelClass}>Generated stage</span>
            <select aria-label="Generated source stage" value={activeSource} onChange={e => loadSource(Number(e.target.value))} className={inputClass}>
              {result.sources.map((item, i) => <option key={`${i}-${item.label}`} value={i}>{item.label}</option>)}
            </select>
          </label> : null}
        </div>
        <div className="p-4 sm:p-6">
          <label htmlFor="wls-source" className={labelClass}>Editable WLS source</label>
          <textarea id="wls-source" aria-label="Editable WLS source" spellCheck={false} value={source} onChange={e => editSource(e.target.value)}
            placeholder="Run a training experiment to load its generated WLS stage, or paste a small supported source snippet."
            className={`${inputClass} min-h-[230px] resize-y bg-[#19342d] text-[#d9e9dc] placeholder:text-[#87a394] focus:border-[#79a98c]`} />
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="button" onClick={runSource} disabled={!source.trim() || sourcePending} className={`${buttonClass} bg-[#d8e6d9] text-[#245b49] hover:bg-[#c8ddca]`}>
              <Play size={14} fill="currentColor" /> {sourcePending ? "Executing source…" : "Run source separately"}
            </button>
            {sourcePending && <button type="button" onClick={stop} className={`${buttonClass} border border-[#cbd7d0] text-[#536c61] hover:bg-[#eef3ed]`}><Square size={13} /> Cancel execution</button>}
            <span className="text-xs text-[#71847b]">Separate 2048-cycle invocation</span>
          </div>
          {sourceError && <div role="alert" className="mt-4 flex gap-2 rounded-lg border border-[#dbb8a6] bg-[#fff3eb] p-3 text-sm text-[#8b4934]"><CircleAlert size={17} className="mt-0.5 shrink-0" />{sourceError}</div>}
          {sourceOutput && <div className="mt-4 rounded-xl border border-[#cfddd1] bg-[#f1f5ef] p-4" aria-live="polite">
            <div className="mb-3 flex items-center justify-between gap-3 text-[10px] font-bold uppercase tracking-[.15em] text-[#73907f]"><span>Local execution output</span><span>{sourceOutput.cycles} cycles</span></div>
            {sourceOutput.output.length ? <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-6 text-[#315c4a]">{sourceOutput.output.join("\n")}</pre> : <p className="text-xs text-[#71847b]">Execution completed with no emitted output.</p>}
          </div>}
        </div>
      </section>

      <footer className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-[#cbd7d0] pt-5 text-xs text-[#71847b]">
        <span>NexusOS WLS Learning Lab · Public, local, synthetic-data only.</span>
        <span>No general Python runtime. No AI claims. No automatic sharing.</span>
      </footer>
    </div>
  </main>;
}
