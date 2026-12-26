// Preview handoff carries only public block selectors. Private build proof
// material and commitment openings must never be passed in a URL or storage.
export type ExplorerProofTarget = { number: number; hash: string } & (
  | { kind: "file"; receiptId: string }
  | { kind: "build"; commitment: string }
);
export type FileExplorerTarget = Extract<ExplorerProofTarget, { kind: "file" }>;
export const FILE_REFERENCE_BYTES = 224;
export const FILE_HANDOFF_SLOT = "nexus-wls-verifier:file-handoff/1";
export const FILE_HANDOFF_TTL_MS = 5 * 60_000;
const hash = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function verifierHandoffPath(target: ExplorerProofTarget, ticket?: string) {
  const selector = target.kind === "file" ? target.receiptId : target.commitment;
  // An already-prepared older shell may use cache-first for the bare path.
  // Start the online handoff from the current shell, then remove this query.
  return `/wls-verifier/?from=explorer#explorer=${target.kind}.${target.number}.${target.hash}.${selector}${ticket ? `.${ticket}` : ""}`;
}

export function readVerifierTarget(fragment: string): { target: ExplorerProofTarget; ticket?: string } | null {
  if (!fragment.startsWith("#explorer=") || fragment.length > 224) return null;
  const [kind, index, blockHash, selector, ticket, ...rest] = fragment.slice("#explorer=".length).split(".");
  const number = Number(index);
  if (rest.length || !/^(0|[1-9][0-9]{0,9})$/.test(index ?? "") || number > 2147483647 ||
      !hash.test(blockHash ?? "")) return null;
  if (kind === "file" && uuid.test(selector ?? "") && (ticket === undefined || uuid.test(ticket))) {
    return { target: { kind, number, hash: blockHash, receiptId: selector }, ticket };
  }
  if (kind === "build" && hash.test(selector ?? "") && ticket === undefined) {
    return { target: { kind, number, hash: blockHash, commitment: selector } };
  }
  return null;
}

export function fileReferenceText(target: FileExplorerTarget): string {
  return `#explorer=file.${target.number}.${target.hash}.${target.receiptId}`;
}

export function readFileReference(text: string): FileExplorerTarget {
  const parsed = readVerifierTarget(text);
  if (parsed?.target.kind !== "file" || parsed.ticket || fileReferenceText(parsed.target) !== text)
    throw new Error("Choose the public WLS block reference saved from the selected Explorer block.");
  return parsed.target;
}

export function requireExplorerMatch(expected: ExplorerProofTarget, observed: ExplorerProofTarget) {
  if (expected.kind !== observed.kind || expected.number !== observed.number || expected.hash !== observed.hash ||
      (expected.kind === "file" && observed.kind === "file" && expected.receiptId !== observed.receiptId) ||
      (expected.kind === "build" && observed.kind === "build" && expected.commitment !== observed.commitment)) {
    throw new Error(`This proof belongs to a different record than the selected Explorer block #${expected.number}.`);
  }
}
