import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import pins from "../shared/wls-stage1-conformance.json";
import { prepareBuild } from "../shared/wls-build-launch";
import { executePortableBuild } from "../shared/wls-portable-replay";
import { compileWlsCore, WlsCoreExecution } from "../shared/wls-core-runtime";
import { portableCanonical, portableDigest } from "../shared/wls-portable-proof";
import { type BuildProfile } from "../shared/wls-build-contract";
import { checkManifest, sha256 } from "./wls-stage1-manifest.mjs";

describe("Stage 1 pinned reference conformance", () => {
  it.each(pins.positive)("$id: exact compilation, execution, portable replay and digests", async v => {
    const prepared=prepareBuild(v.profile as BuildProfile,v.source);
    expect(sha256(v.source)).toBe(v.sourceDigest);
    expect(prepared.program).toBe(v.program);
    const actual=prepared.run();
    expect(actual).toEqual({cycles:v.cycles,result:v.result});
    expect(executePortableBuild(v.program,v.profile as BuildProfile)).toEqual(actual);
    expect(sha256(v.program)).toBe(v.programDigest);
    expect(sha256(JSON.stringify(actual.result))).toBe(v.resultDigest);
    expect(await portableDigest(JSON.stringify(actual.result))).toBe(v.resultDigest);
  });
  it.each(pins.negative)("$id: rejects in the specified phase", v => {
    if (v.phase==="prepare") expect(() => prepareBuild(v.profile as BuildProfile,v.source)).toThrow(v.error);
    else {
      const prepared=prepareBuild(v.profile as BuildProfile,v.source);
      if ("program" in v) {
        expect(prepared.program).toBe(v.program);
        expect(sha256(prepared.program)).toBe(v.programDigest);
      }
      expect(() => prepared.run()).toThrow(v.error);
    }
  });
  it("detects source drift and assertion changes without recapturing", () => {
    expect(() => checkManifest()).not.toThrow();
    for (const changed of ["shared/wls-core-runtime.ts","scripts/wls-stage1-specimens.mjs"]) {
      expect(() => checkManifest(p => readFileSync(p,"utf8")+(p===changed?"\n// changed":""))).toThrow(/drift/);
    }
    expect(readFileSync("docs/wls-stage1-semantics.md","utf8"))
      .toBe(readFileSync("client/public/wls-stage1-semantics.md","utf8"));
  });
  it.each(["WLS-CORE/1","WLS-CORE-LAUNCH/2"] as const)("%s: exact shared cycle boundary", profile => {
    // print(literal) costs EVAL + call + literal = 3, HALT = 1.
    // 681 calls (2043), EVAL literal (2), SET unary literal (3), HALT
    // exceeds the budget; two EVAL literals instead give exactly 2048.
    const source=profile+"\n"+"print(1)\n".repeat(681)+"1\nchannel x := -0";
    const prepared=prepareBuild(profile,source);
    expect(() => prepared.run()).toThrow("WLS build did not complete");
    const accepted=prepareBuild(profile,profile+"\n"+"print(1)\n".repeat(681)+"1\n1");
    expect(accepted.run().cycles).toBe(2048);
    expect(executePortableBuild(accepted.program,profile).cycles).toBe(2048);
    expect(() => prepareBuild(profile,profile+"\n"+"1\n".repeat(2048))).toThrow(/instruction/);
  });
  it.each(["WLS-CORE/1","WLS-CORE-LAUNCH/2"] as const)("%s: source byte limit, not code-point count", profile => {
    const limit=profile==="WLS-CORE/1"?65536:131072;
    const head=profile+"\nprint(1)\n#";
    const exact=head+"x".repeat(limit-Buffer.byteLength(head));
    expect(prepareBuild(profile,exact).run().cycles).toBe(4);
    expect(() => prepareBuild(profile,exact+"x")).toThrow(/source|limit/);
    const wide=head+"é".repeat(Math.floor((limit-Buffer.byteLength(head))/2)+1);
    expect(wide.length).toBeLessThan(limit);
    expect(() => prepareBuild(profile,wide)).toThrow(/source|budget/);
  });
  it("pins extended string/identifier/numeric limits", () => {
    const prefix="WLS-CORE-LAUNCH/2\n";
    expect(prepareBuild("WLS-CORE-LAUNCH/2",prefix+`print("${"x".repeat(4096)}")`).run().cycles).toBe(4);
    expect(() => prepareBuild("WLS-CORE-LAUNCH/2",prefix+`print("${"x".repeat(4097)}")`)).toThrow(/4,096/);
    expect(prepareBuild("WLS-CORE-LAUNCH/2",prefix+`channel ${"a".repeat(128)} := 1`).run().cycles).toBe(3);
    expect(() => prepareBuild("WLS-CORE-LAUNCH/2",prefix+`channel ${"a".repeat(129)} := 1`)).toThrow(/128/);
    expect(() => prepareBuild("WLS-CORE-LAUNCH/2",prefix+`print(${"0".repeat(129)})`)).toThrow(/128/);
  });
  it("pins output boundary and low-level diagnostics, without treating partial output as success", () => {
    // JSON quotes count: 16 prints of 4094+2 units = 65536.
    const source="WLS-CORE-LAUNCH/2\n"+`print("${"x".repeat(4094)}")\n`.repeat(16);
    expect(prepareBuild("WLS-CORE-LAUNCH/2",source).run().cycles).toBe(49);
    expect(() => prepareBuild("WLS-CORE-LAUNCH/2",source+"print(0)").run()).toThrow(/did not complete/);
    const vm=new WlsCoreExecution(compileWlsCore("WLS-CORE/1\nprint(1/0)")).run();
    expect(vm.error).toBe("Line 2: WLS division by zero");
    expect(vm.cycleCount).toBe(5);
  });
  it("preserves the existing source/replay word-operator incompatibility", () => {
    const prepared=prepareBuild("WLS-CORE/1","WLS-CORE/1\nprint(false and missing)");
    expect(prepared.run()).toEqual({cycles:5,result:{output:["false"],returned:null}});
    expect(() => executePortableBuild(prepared.program,"WLS-CORE/1")).toThrow(/invalid portable/);
  });
  it("pins canonical encoding boundaries and rejects profile substitution", () => {
    const v=pins.positive[0];
    expect(() => executePortableBuild(" "+v.program,v.profile as BuildProfile)).toThrow();
    expect(() => executePortableBuild(v.program,"WLS-PY/1")).toThrow();
    expect(portableCanonical({z:1,a:{b:2,a:1}})).toBe('{"a":{"a":1,"b":2},"z":1}');
    expect(portableCanonical({"10":"ten","2":"two",a:0})).toBe('{"2":"two","10":"ten","a":0}');
    expect(JSON.stringify({n:-0,s:"\ud800"})).toBe('{"n":0,"s":"\\ud800"}');
    expect(sha256("é")).not.toBe(sha256("é"));
    expect(() => prepareBuild("WLS-NOT/1" as BuildProfile,"print(1)")).toThrow(/Unsupported/);
  });
  it("pins Python imported instruction and cycle boundaries independently of assembly source limits", () => {
    const instructions=Array.from({length:1023},() => [
      {op:"CONST",nm:576.6,line:1,args:[1]},
      {op:"DROP",nm:572.55,line:1,args:[]}
    ]).flat();
    instructions.push({op:"CONST",nm:576.6,line:1,args:[1]},{op:"HALT",nm:559.79,line:1,args:[]});
    const program=JSON.stringify({profile:"WLS-PY/1",instructions});
    expect(executePortableBuild(program,"WLS-PY/1")).toEqual({cycles:2048,result:{output:[]}});
    instructions.splice(-1,0,{op:"DROP",nm:572.55,line:1,args:[]});
    expect(() => executePortableBuild(JSON.stringify({profile:"WLS-PY/1",instructions}),"WLS-PY/1")).toThrow(/instruction/);
    const recursive=prepareBuild("WLS-PY/1","def f():\n    return f()\nf()");
    expect(() => recursive.run()).toThrow(/call depth safety/);
  });
});
