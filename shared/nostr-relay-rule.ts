/**
 * Which notes our own Nostr relay accepts, authored in WavelengthScript.
 * The same rule runs in the server that forwards and in the browser that keeps
 * the notes. TypeScript only reads the event and checks its signature.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram } from "./wls-core-runtime";

export const RELAY_RULE_SOURCE = `WLS-CORE/1
field decide(author, owner, kind, size, created, now) {
resonate when author != owner { collapse 1 }
resonate when kind == 4 { collapse 2 }
resonate when kind == 13 { collapse 2 }
resonate when kind == 14 { collapse 2 }
resonate when kind == 1059 { collapse 2 }
resonate when size > 65536 { collapse 3 }
resonate when created > now + 900 { collapse 4 }
collapse 0
}
`;

const REASONS = [
  "",
  "blocked: only NexusOS notes are accepted",
  "blocked: private messages are not accepted",
  "invalid: note is too large",
  "invalid: note is dated in the future",
];

let program: CoreProgram | null = null;

/** Empty string when accepted, otherwise the reason sent to the Nostr app. */
export function relayRefusal(
  event: { pubkey: string; kind: number; created_at: number },
  size: number, owner: string, now = Math.floor(Date.now() / 1000),
): string {
  program ??= compileWlsCore(RELAY_RULE_SOURCE);
  const vm = new WlsCoreExecution(program, {
    invocation: { name: "decide", args: [event.pubkey, owner, event.kind, size, event.created_at, now] },
  });
  vm.run();
  const code = vm.result;
  if (vm.error || typeof code !== "number" || REASONS[code] === undefined) return "error: relay rule failed";
  return REASONS[code];
}
