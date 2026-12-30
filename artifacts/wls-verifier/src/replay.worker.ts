import { executePortableBuild } from "../../../shared/wls-portable-replay";
import type { BuildProfile } from "../../../shared/wls-build-contract";
import { portableDigest } from "../../../shared/wls-portable-proof";

self.onmessage = async ({data}: MessageEvent<{program: string; profile: BuildProfile; resultDigest: string; cycles: number}>) => {
  try {
    const execution = executePortableBuild(data.program, data.profile);
    const digest = await portableDigest(JSON.stringify(execution.result));
    self.postMessage(execution.cycles === data.cycles && digest === data.resultDigest ? "match" : "mismatch");
  } catch { self.postMessage("rejected"); }
};
