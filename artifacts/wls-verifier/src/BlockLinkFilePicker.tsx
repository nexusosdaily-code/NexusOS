import { useId } from "react";

/**
 * File picker for step 04 block-link files. The native input is visually hidden
 * because its value is cleared after each choice (so the same file can be chosen
 * again); the browser would otherwise show "No file chosen" beside a selected file.
 */
export function BlockLinkFilePicker({ label, testId, file, onChoose }: {
  label: string;
  testId: string;
  file: File | null;
  onChoose: (file: File) => void;
}) {
  const id = useId();
  return <div className="mt-3 text-sm">
    <label htmlFor={id} className="block">{label}</label>
    <div className="mt-2 flex flex-wrap items-center gap-3">
      <input id={id} className="peer sr-only" type="file" data-testid={testId} onChange={event => {
        const chosen = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (chosen) onChoose(chosen);
      }} />
      <label htmlFor={id} aria-hidden="true"
        className="inline-flex min-h-11 cursor-pointer items-center border border-card-border bg-card px-4 font-medium hover:bg-muted peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary">
        {file ? "Choose a different file" : "Choose file"}
      </label>
      <span className="min-w-0 break-all text-xs" data-testid={`${testId}-selected`}>
        {file ? <>Selected: <strong>{file.name}</strong></> : "No file selected yet"}
      </span>
    </div>
  </div>;
}
