import { describe, expect, it } from "vitest";
import { compileWlsCore } from "../shared/wls-core-runtime";
import { BuildProfileCapabilityError, prepareBuild } from "../shared/wls-build-launch";
import { EXTENDED_BUILD_PROFILE, EXTENDED_BUILD_SOURCE_BYTES, extendedBuildSample } from "../shared/wls-build-contract";
import { maximumBuildSource } from "../tests/browser/wls-build-input-fixture";
import { assertLegacyExecutionSource } from "../shared/vm-security";

describe("versioned extended build source budget", () => {
  it("actually compiles above 64 KiB, accepts exactly 128 KiB and charges independent VM cycles", () => {
    const source = maximumBuildSource();
    expect(Buffer.byteLength(source)).toBe(EXTENDED_BUILD_SOURCE_BYTES);
    const planned = prepareBuild(EXTENDED_BUILD_PROFILE,source);
    expect(planned.core?.code.length).toBe(482);
    expect(planned.run()).toEqual({ cycles:965, result:{ output:["42"], returned:null } });
    expect(() => prepareBuild(EXTENDED_BUILD_PROFILE,source+"x")).toThrow(/source budget/);
    expect(() => prepareBuild(EXTENDED_BUILD_PROFILE,source.slice(0,-1)+"λ")).toThrow(/source budget/);
    expect(() => compileWlsCore(source.replace(EXTENDED_BUILD_PROFILE,"WLS-CORE/1"))).toThrow(/source|size/i);
    expect(() => prepareBuild("WLS-CORE/1",extendedBuildSample)).toThrow();
    expect(() => assertLegacyExecutionSource(extendedBuildSample)).toThrow(/explicit/);
    expect(() => prepareBuild(EXTENDED_BUILD_PROFILE,extendedBuildSample.replace(EXTENDED_BUILD_PROFILE,"WLS-CORE/1"))).toThrow(/explicit/);
  });
  it("keeps token, instruction, expression, value/output and execution limits independent of UTF-8 size", () => {
    const source = (s:string) => `${EXTENDED_BUILD_PROFILE}\n${s}`;
    expect(() => prepareBuild(EXTENDED_BUILD_PROFILE,source("\n".repeat(16_384)+"emit 1"))).toThrow(/token/);
    expect(() => prepareBuild(EXTENDED_BUILD_PROFILE,source("emit 1\n".repeat(2_048)))).toThrow(/instruction/);
    expect(() => prepareBuild(EXTENDED_BUILD_PROFILE,source("emit "+"1+".repeat(90)+"1"))).toThrow(/expression/);
    expect(() => prepareBuild(EXTENDED_BUILD_PROFILE,source("emit "+"@".repeat(90)+"1"))).toThrow(/nesting/);
    expect(() => prepareBuild(EXTENDED_BUILD_PROFILE,source(`emit "${"x".repeat(4_097)}"`))).toThrow(/literal/);
    expect(() => prepareBuild(EXTENDED_BUILD_PROFILE,source("emit 1\n".repeat(1_100))).run()).toThrow(/did not complete/);
    expect(() => prepareBuild(EXTENDED_BUILD_PROFILE,source(
      `v := "${"λ".repeat(3_000)}"\n${"emit v\n".repeat(23)}`)).run()).toThrow(/did not complete/);
    expect(() => prepareBuild(EXTENDED_BUILD_PROFILE,source("field unused() { broadcast(42) }\nemit 1"))).toThrow(BuildProfileCapabilityError);
  });
});
