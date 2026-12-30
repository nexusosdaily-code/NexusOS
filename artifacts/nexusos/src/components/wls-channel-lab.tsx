import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, ReactNode, Ref, SetStateAction } from "react";
import { ArrowRight, GitCompareArrows, Play, RotateCcw, StepBack, StepForward } from "lucide-react";
import {
  CHANNEL_LAB_API, CHANNEL_LAB_VERSION, FALLBACK, PRIMARY, channelScenarios, channelSources,
  isChannelScenario, runChannelLab, type ChannelScenario, type ChannelStep, type ProgramName,
} from "@shared/wls-channel-lab";
import {
  createChannelLabDraft, runCustomChannelLab, type ChannelLabFile, type CustomChannelStep, type CustomChannelTrace,
} from "@/lib/wls-channel-lab-custom";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "./ui/alert-dialog";
import { ChannelLabEditor } from "./wls-channel-lab-editor";
import { ChannelLabFileFeedback, ChannelLabFilePicker, useChannelLabFileImport } from "./wls-channel-lab-file-picker";

const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:opacity-40";
const secondary = `${button} border-slate-600 text-slate-200 hover:bg-slate-800`;
const primaryButton = `${button} border-cyan-400/60 bg-cyan-400/15 text-cyan-100 hover:bg-cyan-400/25`;
type Comparison = "idle" | "checking" | "match" | "mismatch" | "unavailable";
type EditorExit = "built-in" | "close";
type PendingExit = { action: EditorExit; focusAfterDiscard: () => void };
type EditorSession = { data: ChannelLabFile; saved: ChannelLabFile; basename: string | null; initiallyImported: boolean };
type SetEditor = Dispatch<SetStateAction<EditorSession | null>>;

function hasUnsavedEdits({ data, saved }: EditorSession) {
  return data.scenario !== saved.scenario ||
    data.draft.sources.A !== saved.draft.sources.A ||
    data.draft.sources.B !== saved.draft.sources.B ||
    (["preferred", "fallback"] as const).some(role => {
      const channel = data.draft.channels[role];
      const savedChannel = saved.draft.channels[role];
      return channel.coordinate !== savedChannel.coordinate || channel.occupation !== savedChannel.occupation;
    });
}

function stepSummary(step: ChannelStep | CustomChannelStep) {
  if ("changes" in step) {
    const decision = step.operation !== "JFALSE" ? ""
      : step.condition === null ? "Both branch paths continue at the same line."
      : step.condition ? "Condition passed; enter the branch." : "Condition failed; skip the branch.";
    const details = [
      decision,
      ...step.changes.map(describeChange),
      step.observed ? `Observe returned a reference to ${step.observed}.` : "",
      step.returned !== null ? `Returned: ${step.returned}` : "",
      step.output ? `VM output: ${step.output}` : "",
    ].filter(Boolean);
    return details.join(" ") || "No change to either tracked channel.";
  }
  if (step.branch) {
    const { coordinate, occupation, taken } = step.branch;
    return `${coordinate} has occupation ${occupation}. ${taken ? "The empty-channel test passed; run the claim." : "The empty-channel test failed; skip the claim."}`;
  }
  if (step.change) return describeChange(step.change);
  if (step.outcome) return step.outcome.coordinate
    ? `Program ${step.program} claimed the ${step.outcome.choice}: ${step.outcome.coordinate}.`
    : `Program ${step.program} found no empty channel.`;
  if (step.observed) return `Read occupation ${step.occupations[step.observed]} at ${step.observed} into a WLS variable.`;
  return "Set the coordinate reference. No occupation changed.";
}

function describeChange({ coordinate, from, to }: NonNullable<ChannelStep["change"]>) {
  return `${coordinate} changed from ${from} to ${to}.`;
}

export function WlsChannelLab() {
  const [open, setOpen] = useState(() => typeof window !== "undefined" && window.location.hash === "#channel-lab");
  const [editor, setEditor] = useState<EditorSession | null>(null);
  const [pendingExit, setPendingExit] = useState<PendingExit | null>(null);
  const restoreFocus = useRef<(() => void) | null>(null);
  const hasUnexportedChanges = editor !== null && hasUnsavedEdits(editor);

  useEffect(() => {
    if (!hasUnexportedChanges) return;
    function warnBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      // Older browsers also need a truthy returnValue to show their native prompt.
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [hasUnexportedChanges]);

  function leaveEditor(exit: EditorExit) {
    setPendingExit(null);
    setEditor(null);
    if (exit === "close") setOpen(false);
  }

  function requestExit(action: EditorExit, trigger: HTMLButtonElement, focusAfterDiscard = () => trigger.focus()) {
    if (hasUnexportedChanges) {
      restoreFocus.current = () => trigger.focus();
      setPendingExit({ action, focusAfterDiscard });
    } else {
      leaveEditor(action);
    }
  }

  function discardEdits() {
    if (!pendingExit) return;
    restoreFocus.current = pendingExit.focusAfterDiscard;
    leaveEditor(pendingExit.action);
  }

  return (
    <section id="channel-lab" aria-labelledby="channel-lab-heading"
      className="min-w-0 scroll-mt-20 rounded-xl border border-cyan-400/30 bg-slate-950 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-semibold tracking-widest text-cyan-300">{CHANNEL_LAB_VERSION}</p>
          <h2 id="channel-lab-heading" className="text-xl font-semibold text-slate-100">WLS Channel Simulator</h2>
          {!open && <p className="text-sm text-slate-300">Step through two WLS programs competing for the same coordinate.</p>}
        </div>
        <button type="button" className={secondary} aria-expanded={open} aria-controls="channel-lab-controls"
          onClick={event => open ? requestExit("close", event.currentTarget) : setOpen(true)}>
          {open ? "Close simulator" : "Open simulator"}
        </button>
      </div>
      <div id="channel-lab-controls" hidden={!open}>
        {open && <ChannelLabControls editor={editor} setEditor={setEditor}
          onBack={(trigger, focusAfterDiscard) => requestExit("built-in", trigger, focusAfterDiscard)} />}
      </div>
      <AlertDialog open={pendingExit !== null} onOpenChange={show => { if (!show) setPendingExit(null); }}>
        <AlertDialogContent className="w-[calc(100%-2rem)] rounded-lg border-slate-700 bg-slate-950 text-slate-100"
          onCloseAutoFocus={event => {
            event.preventDefault();
            restoreFocus.current?.();
            restoreFocus.current = null;
          }}>
          <AlertDialogHeader>
            <AlertDialogTitle>Unsaved scenario edits</AlertDialogTitle>
            <AlertDialogDescription className="text-slate-300">
              {pendingExit?.action === "close" ? "Closing the simulator" : "Returning to built-in scenarios"} will discard edits
              you haven't exported. Keep editing to return to your draft and export it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11 border-slate-600 bg-slate-950 text-slate-100 hover:bg-slate-800 hover:text-white">Keep editing</AlertDialogCancel>
            <AlertDialogAction className="min-h-11 bg-red-700 text-white hover:bg-red-800" onClick={discardEdits}>Discard edits</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function ChannelLabControls({ editor, setEditor, onBack }: {
  editor: EditorSession | null;
  setEditor: SetEditor;
  onBack: (trigger: HTMLButtonElement, focusAfterDiscard: () => void) => void;
}) {
  const [scenario, setScenario] = useState<ChannelScenario>("a-first");
  const [comparison, setComparison] = useState<Comparison>("idle");
  const request = useRef<AbortController | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const openFileButton = useRef<HTMLButtonElement>(null);
  const preferredInput = useRef<HTMLInputElement>(null);
  const returnFocus = useRef<"edit" | "open-file" | null>(null);
  const fileImport = useChannelLabFileImport(openEditor);
  const editing = editor !== null;
  useEffect(() => () => request.current?.abort(), []);
  useLayoutEffect(() => {
    if (editing) {
      preferredInput.current?.focus();
    } else {
      if (returnFocus.current === "edit") editButton.current?.focus();
      if (returnFocus.current === "open-file") openFileButton.current?.focus();
      returnFocus.current = null;
    }
  }, [editing]);
  const trace = useMemo(() => runChannelLab(scenario), [scenario]);
  const { order } = channelScenarios[scenario];

  function openEditor(data: ChannelLabFile, basename: string | null) {
    fileImport.reset();
    request.current?.abort();
    setComparison("idle");
    const initiallyImported = basename !== null;
    returnFocus.current = initiallyImported ? "open-file" : "edit";
    setEditor({ data, saved: data, basename, initiallyImported });
  }

  function changeScenario(value: string) {
    if (!isChannelScenario(value)) return;
    request.current?.abort();
    setScenario(value);
    setComparison("idle");
  }

  async function compare() {
    if (editor) return;
    request.current?.abort();
    const attempt = new AbortController();
    request.current = attempt;
    setComparison("checking");
    const timer = setTimeout(() => {
      if (request.current === attempt && !attempt.signal.aborted) setComparison("unavailable");
      attempt.abort();
    }, 8000);
    try {
      const response = await fetch(`${CHANNEL_LAB_API}/${scenario}`, { cache: "no-store", signal: attempt.signal });
      if (!response.ok) throw new Error("Server comparison unavailable.");
      const result: unknown = await response.json();
      if (!attempt.signal.aborted)
        setComparison(JSON.stringify(result) === JSON.stringify(trace) ? "match" : "mismatch");
    } catch {
      if (!attempt.signal.aborted) setComparison("unavailable");
    } finally {
      clearTimeout(timer);
      if (request.current === attempt) request.current = null;
    }
  }

  if (editor) return (
    <div className="mt-4 min-w-0 space-y-4">
      <button type="button" className={secondary} onClick={event => onBack(event.currentTarget, () => {
        (editor.initiallyImported ? openFileButton : editButton).current?.focus();
      })}>Back to built-in scenarios</button>
      <CustomChannelLab editor={editor} setEditor={setEditor} preferredInput={preferredInput} />
    </div>
  );

  return (
    <div className="mt-4 min-w-0 space-y-4">
      <p className="max-w-3xl text-sm text-slate-300">
        Two WLS programs run in sequence. Each uses <code>observe</code> to check the preferred coordinate,
        then <code>resonate when</code> to decide whether to claim it or try the fallback.
        This is software simulation only: no optical hardware, network reservation, or ledger write.
      </p>
      <ChannelTraceControls key={scenario} trace={trace} coordinates={[PRIMARY, FALLBACK]} order={order} sources={channelSources}
        toolbarStatus={<ChannelLabFileFeedback reading={fileImport.reading} notice={fileImport.notice} />}>
        <label className="grid gap-1 text-xs text-slate-300">Scenario
          <select value={scenario} onChange={event => changeScenario(event.target.value)}
            className="min-h-11 max-w-full rounded-md border border-slate-600 bg-slate-900 px-2 text-sm text-slate-100">
            {Object.entries(channelScenarios).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <button ref={editButton} type="button" className={secondary}
          onClick={() => openEditor({ draft: createChannelLabDraft(scenario), scenario }, null)}>Edit this scenario</button>
        <ChannelLabFilePicker label="Open saved scenario" className={secondary} buttonRef={openFileButton}
          reading={fileImport.reading} onSelect={fileImport.select} />
      </ChannelTraceControls>
      <div className="flex flex-wrap items-center gap-3 border-t border-slate-700 pt-3">
        <button type="button" className={secondary} disabled={comparison === "checking"} onClick={() => void compare()}>
          <GitCompareArrows size={15} aria-hidden="true" /> Compare browser &amp; server
        </button>
        <p role="status" aria-label="Browser and server comparison" className={`text-sm ${comparison === "match" ? "text-emerald-200" : comparison === "mismatch" || comparison === "unavailable" ? "text-amber-200" : "text-slate-300"}`}>
          {comparison === "idle" && "Run the same built-in scenario on the server and compare the entire trace."}
          {comparison === "checking" && "Running the server comparison…"}
          {comparison === "match" && "Match: browser and server produced the same steps, occupations and outcomes."}
          {comparison === "mismatch" && "Mismatch: the server returned a different trace."}
          {comparison === "unavailable" && "Server comparison unavailable. You can still step through the browser run."}
        </p>
      </div>
    </div>
  );
}

function CustomChannelLab({ editor: { data, basename, initiallyImported }, setEditor, preferredInput }: {
  editor: EditorSession;
  setEditor: SetEditor;
  preferredInput: Ref<HTMLInputElement>;
}) {
  const { draft, scenario } = data;
  const [error, setError] = useState<string | null>(null);
  const [trace, setTrace] = useState<CustomChannelTrace | null>(null);
  const [runNumber, setRunNumber] = useState(0);
  const { order } = channelScenarios[scenario];

  function run() {
    try {
      setTrace(runCustomChannelLab(draft, scenario));
      setError(null);
      setRunNumber(number => number + 1);
    } catch (error) {
      setTrace(null);
      setError(error instanceof Error ? error.message : "WLS execution failed.");
    }
  }

  function replaceDraft(next: ChannelLabFile, importedBasename?: string) {
    setEditor(session => session && {
      ...session,
      data: next,
      saved: importedBasename === undefined ? session.saved : next,
      basename: importedBasename ?? session.basename,
    });
    setError(null);
    setTrace(null);
  }

  return <>
    <ChannelLabEditor draft={draft} scenario={scenario} basename={basename} preferredInput={preferredInput}
      initiallyImported={initiallyImported}
      runClassName={primaryButton} fileClassName={secondary} error={error} onRun={run}
      onChange={draft => replaceDraft({ draft, scenario })} onImport={replaceDraft}
      onExport={() => setEditor(session => session && { ...session, saved: data })} />
    {trace && <ChannelTraceControls key={runNumber} trace={trace} coordinates={trace.coordinates}
      order={order} sources={draft.sources} initialCursor={trace.steps.length} />}
  </>;
}

function ChannelTraceControls({ trace, coordinates, order, sources, initialCursor = 0, children, toolbarStatus }: {
  trace: { initial: Record<string, number>; steps: readonly (ChannelStep | CustomChannelStep)[] };
  coordinates: readonly [string, string];
  order: readonly ProgramName[];
  sources: Record<ProgramName, string>;
  initialCursor?: number;
  children?: ReactNode;
  toolbarStatus?: ReactNode;
}) {
  const [cursor, setCursor] = useState(initialCursor);
  const current = trace.steps[cursor - 1];
  const next = trace.steps[cursor];
  const highlighted = current ?? next;
  const activeProgram = highlighted.program;
  const occupations = current?.occupations ?? trace.initial;
  const seenSteps = trace.steps.slice(0, cursor);

  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        {children}
        <button type="button" className={primaryButton}
          disabled={!next} onClick={() => setCursor(value => Math.min(value + 1, trace.steps.length))}>
          <StepForward size={15} aria-hidden="true" /> Step
        </button>
        <button type="button" className={secondary} disabled={cursor === 0} onClick={() => setCursor(value => Math.max(value - 1, 0))}>
          <StepBack size={15} aria-hidden="true" /> Previous step
        </button>
        <button type="button" className={secondary} disabled={!next} onClick={() => setCursor(trace.steps.length)}>
          <Play size={15} aria-hidden="true" /> Run to end
        </button>
        <button type="button" className={secondary} disabled={cursor === 0} onClick={() => setCursor(0)}>
          <RotateCcw size={15} aria-hidden="true" /> Reset trace
        </button>
      </div>
      {toolbarStatus}
      <dl aria-label="Simulated channel state" className="grid gap-2 sm:grid-cols-2">
        {coordinates.map((coordinate, index) => (
          <div key={coordinate} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-700 bg-slate-900/60 p-3">
            <dt className="text-sm text-slate-200">{index === 0 ? "Preferred" : "Fallback"} · <code>{coordinate}</code></dt>
            <dd className={`text-sm ${occupations[coordinate] ? "text-amber-200" : "text-emerald-200"}`}>
              {occupations[coordinate] ? "Occupied" : "Empty"} ({occupations[coordinate]})
            </dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="order-2 min-w-0 rounded-md border border-slate-700 bg-black/60 p-3 lg:order-1">
          <h3 className="mb-2 text-sm font-semibold text-slate-200">Program {activeProgram} · WLS source</h3>
          <ol aria-label={`Program ${activeProgram} source lines`} className="space-y-0.5 text-xs leading-5">
            {sources[activeProgram].split("\n").map((source, index) => {
              const selected = highlighted.line === index + 1;
              return <li key={index} aria-current={selected ? "step" : undefined}
                className={`grid grid-cols-[1.8rem_minmax(0,1fr)] rounded-sm px-1 ${selected ? "bg-cyan-950 text-cyan-100" : "text-slate-300"}`}>
                <span aria-hidden="true" className="text-slate-400">{index + 1}</span>
                <code className="whitespace-pre-wrap break-words">{source}</code>
              </li>;
            })}
          </ol>
        </div>
        <div className="order-1 space-y-3 rounded-md border border-slate-700 bg-slate-900/65 p-3 lg:order-2">
          <div role="status" aria-label="Current VM step" className="space-y-2">
            <p className="text-xs font-semibold tracking-wide text-cyan-300">TRACE · {cursor} / {trace.steps.length}</p>
            <p className="text-sm text-slate-100">{current ? `Program ${current.program} · line ${current.line} · ${current.operation}` : "Ready to run. Both programs see the same simulated channel state."}</p>
            {current && <p className="break-words text-sm text-slate-300">{stepSummary(current)}</p>}
            <p className="flex items-center gap-2 text-xs text-slate-300"><ArrowRight size={13} aria-hidden="true" />
              {next ? `Next: program ${next.program}, line ${next.line}` : "Simulation complete"}
            </p>
          </div>
          <div className="space-y-2 border-t border-slate-700 pt-3 text-sm" aria-label="Program outcomes">
            {order.map(program => {
              const finished = seenSteps.find(step => step.program === program &&
                ("returned" in step ? step.returned !== null : step.outcome !== null));
              const outcome = finished && ("returned" in finished ? `returned ${finished.returned}` :
                finished.outcome?.coordinate ? `claimed ${finished.outcome.coordinate} (${finished.outcome.choice})` : "no channel available");
              return <p key={program} className="break-words text-slate-200">Program {program}:{" "}
                {outcome ?? "decision pending"}
              </p>;
            })}
          </div>
        </div>
      </div>
    </>
  );
}
