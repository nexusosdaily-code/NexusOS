import { compileWlsCore, WlsCoreExecution, type CoreValue } from "../../../shared/wls-core-runtime";

export const PROFILE = "WLS-CORE/1" as const;
export const CAPABILITY = "demo.request_file/1" as const;
export const RECORD_PREFIX = "NEXUS_FILE_DEMO_V1:";
export const MAX_FILE = 64 * 1024;
export const EXAMPLE = `// Synthetic, non-financial host capability; not general network access.
field send() {
  demo.request_file(operation, recipient, fileDigest, fileSize)
}
send()
`;
export type Selection = { id: string; recipient: string; name: string; size: number; digest: string };
export type Intent = { operation: string; recipient: string; fileDigest: string; fileSize: number };
export type Execution = { profile: typeof PROFILE; capability: typeof CAPABILITY; code: unknown[]; cycles: number; intent: Intent };
export function execute(source: string, selection: Selection): Execution {
  if (source.length > 8192) throw new Error("Demo source exceeds 8192 characters");
  const program = compileWlsCore(source);
  let intent: Intent | undefined;
  const vm = new WlsCoreExecution(program, {
    globals: { operation: selection.id, recipient: selection.recipient, fileDigest: selection.digest, fileSize: selection.size },
    capabilities: {
      "demo.request_file": (args: CoreValue[]) => {
        if (intent || args.length !== 4 || args[0] !== selection.id || args[1] !== selection.recipient ||
            args[2] !== selection.digest || args[3] !== selection.size) throw new Error("Capability binding rejected");
        intent = { operation: selection.id, recipient: selection.recipient, fileDigest: selection.digest, fileSize: selection.size };
        return null; // Stage only: the host admits nothing until successful halt.
      },
    },
  });
  vm.run();
  if (!vm.halted || vm.error || !intent) throw new Error(vm.error || "Program did not halt with exactly one transfer request");
  return { profile: PROFILE, capability: CAPABILITY, code: program.code, cycles: vm.cycleCount, intent };
}
export type PublicBlock = {
  id: string; number: number; hash: string; previousHash: string; commitment: string;
  kind: "synthetic_file_receipt"; version: 1;
  integrity: "checked_test_inclusion" | "tampered_or_unavailable";
};
/** Keep the non-financial schema distinct from the monetary explorer envelope. */
export function validatePublicBlocks(value: unknown): PublicBlock[] {
  if (!Array.isArray(value) || value.length > 50) throw new Error("Malformed synthetic explorer response");
  return value.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        Object.keys(item).sort().join(",") !== "commitment,hash,id,integrity,kind,number,previousHash,version" ||
        !(item.id === "unavailable" || /^[a-f0-9-]{36}$/i.test(item.id)) ||
        !Number.isSafeInteger(item.number) || item.number < 0 ||
        item.kind !== "synthetic_file_receipt" || item.version !== 1 ||
        !["checked_test_inclusion", "tampered_or_unavailable"].includes(item.integrity) ||
        ![item.hash, item.previousHash, item.commitment].every(x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x))) {
      throw new Error("Malformed synthetic explorer response");
    }
    return item as PublicBlock;
  });
}
export type Operation = Selection & {
  sender: string; source: string; programHash: string; profile: string; cycles: number;
  state: "admitted" | "verified" | "acknowledged" | "receipted" | "included" | "cancelled";
  acceptedAt: string | null;
  verifiedAt: string | null; acknowledgedAt: string | null; receiptId: string | null;
  block: PublicBlock | null; ackToken?: string;
};
