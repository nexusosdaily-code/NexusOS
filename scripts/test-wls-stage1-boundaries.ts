// Shared test-only boundary runner, also executable by native browsers.
import { prepareBuild } from "../shared/wls-build-launch";
import { validatePortableCoreBuild, executePortableBuild } from "../shared/wls-portable-replay";
import { parseExtendedBuildCore } from "../shared/wls-core-parser";
import { compilePythonWavelength } from "../shared/wavelength-python";
import { boundaryRules } from "./wls-stage1-boundary-specimens.mjs";
import type { BuildProfile } from "../shared/wls-build-contract";
export function runStage1BoundaryChecks() {
  const passed: string[]=[];
  for(const rule of boundaryRules()) {
    let accepted=false;
    let reason="";
    try {
      const profile=rule.profile as BuildProfile;
      if(rule.kind==="core-import") validatePortableCoreBuild(rule.input,profile);
      else if(rule.kind==="replay") executePortableBuild(rule.input,profile);
      else if(rule.kind==="extended-parse") parseExtendedBuildCore(rule.input);
      else if(rule.kind==="python-assembly") compilePythonWavelength(rule.input);
      else if(rule.kind==="source-run") prepareBuild(profile,rule.input).run();
      else prepareBuild(profile,rule.input);
      accepted=true;
    } catch(error) { reason=(error as Error).message; }
    if(accepted!==rule.accepted)
      throw Error(`Stage 1 boundary ${rule.id}: expected ${rule.accepted?"accept":"reject"}, actual ${accepted?"accept":reason}`);
    passed.push(rule.id);
  }
  return {passed};
}
