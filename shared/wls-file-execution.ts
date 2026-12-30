import { compileWlsCore, WlsCoreExecution, type CoreValue } from "./wls-core-runtime";

export const WLS_FILE_PROFILE = "WLS-CORE/1" as const;
export const WLS_FILE_CAPABILITY = "files.request_transfer/1" as const;
export const WLS_FILE_MAX_BYTES = 64 * 1024;
export const WLS_FILE_SOURCE = `// A request only: the host authorises; the recipient must accept.
field send() {
  files.request_transfer(operation, recipient, fileDigest, fileSize)
}
send()
`;
export type WlsFileSelection = {
  id: string; recipient: string; name: string; size: number; digest: string;
};
export type WlsFileBlock = {
  id: string; number: number; hash: string; previousHash: string; commitment: string;
  receiptId: string; integrity: "linkage_checked" | "unavailable";
};
export type WlsFileOperation = WlsFileSelection & {
  senderId: string; recipientId: string; source: string; programHash: string;
  profile: typeof WLS_FILE_PROFILE; cycles: number;
  state: "requested" | "accepted" | "verified" | "acknowledged" | "receipted" | "included" | "cancelled";
  acceptedAt: string | null; verifiedAt: string | null; acknowledgedAt: string | null;
  receiptId: string | null; block: WlsFileBlock | null; ackToken?: string;
};
export function executeWlsFile(source: string, selection: WlsFileSelection) {
  if (typeof source !== "string" || source.length > 8000) throw new Error("WLS source exceeds the file capability limit");
  const program = compileWlsCore(source);
  let requests = 0;
  const vm = new WlsCoreExecution(program, {
    globals: { operation: selection.id, recipient: selection.recipient, fileDigest: selection.digest, fileSize: selection.size },
    capabilities: {
      "files.request_transfer": (args: CoreValue[]) => {
        if (++requests !== 1 || args.length !== 4 || args[0] !== selection.id ||
            args[1] !== selection.recipient || args[2] !== selection.digest || args[3] !== selection.size)
          throw new Error("File capability binding rejected");
        return null;
      },
    },
  });
  vm.run();
  if (!vm.halted || vm.error || requests !== 1)
    throw new Error(vm.error || "WLS must halt with exactly one bound file request");
  return { code: program.code, cycles: vm.cycleCount, profile: WLS_FILE_PROFILE, capability: WLS_FILE_CAPABILITY };
}
