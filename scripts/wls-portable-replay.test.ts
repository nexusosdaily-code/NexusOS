import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { prepareBuild } from "../shared/wls-build-launch";
import { prepareReviewedBuild } from "../shared/wls-build-preparation";
import { BUILD_PROFILES, WLS_BUILD_SAMPLE, extendedBuildSample } from "../shared/wls-build-contract";
import { executePortableBuild } from "../shared/wls-portable-replay";
import { portableDigest, verifyPortableProof } from "../shared/wls-portable-proof";
import { portableKeyId, sealPortableProof } from "../server/wls-portable-issuer";

const sources = {
  "WLS-PY/1": "def double(n):\n    return n * 2\nprint(double(21))",
  "WLS-CORE/1": WLS_BUILD_SAMPLE,
  "WLS-CORE-LAUNCH/2": extendedBuildSample,
  "WLS-CORE-TEXT/1": 'WLS-CORE-TEXT/1\ns := "Kia ora 🌊"\nprint(text_code_sum(s, 0, text_length(s), 128))',
};
describe("shared effect-free portable replay", () => {
  it.each(BUILD_PROFILES)("reproduces the server execution and signed proof for %s", async profile => {
    const prepared = prepareReviewedBuild(profile, sources[profile]);
    const expected = prepared.run();
    expect(executePortableBuild(prepared.program, profile)).toEqual(expected);
    const keys = generateKeyPairSync("ec", {namedCurve: "prime256v1"});
    const spki = keys.publicKey.export({type: "spki", format: "der"}).toString("hex");
    const keyId = portableKeyId(spki), issuedAt = "2026-11-26T00:00:00.000Z";
    const proof = sealPortableProof({
      version: 2, kind: "build", keyId, issuedAt,
      claim: {profile, inputs: [], programDigest: await portableDigest(prepared.program),
        resultDigest: await portableDigest(JSON.stringify(expected.result)), cycles: expected.cycles,
        recordedAt: issuedAt, receiptTag: "a".repeat(64)},
      payload: {program: prepared.program},
    }, keys.privateKey);
    const view = await verifyPortableProof(proof, {[keyId]: {spki, kind: "pilot", notBefore: issuedAt}}, Date.parse(issuedAt));
    expect(view.profile).toBe(profile);
    expect(view.buildLinkClaim?.receiptTag).toBe("a".repeat(64));
    expect(executePortableBuild(view.program!, view.profile!)).toEqual(expected);
    for (const other of BUILD_PROFILES.filter(p => p !== profile))
      expect(() => executePortableBuild(view.program!, other)).toThrow();
  });

  it.each(["EFFECT", "FETCH", "XFER_SATS", "eval"])("rejects injected native instruction %s", op => {
    const program = JSON.parse(prepareBuild("WLS-CORE/1", WLS_BUILD_SAMPLE).program);
    program.instructions[0].op = op;
    expect(() => executePortableBuild(JSON.stringify(program), "WLS-CORE/1")).toThrow();
  });

  it.each(["transfer_sats", "fetch", "agent.register", "effect.transfer", "constructor"])("rejects native external call %s", target => {
    const program = JSON.parse(prepareBuild("WLS-CORE/1", "WLS-CORE/1\nprint(42)").program);
    program.instructions[0].value = {kind: "call", target: {kind: "name", name: target}, args: []};
    expect(() => executePortableBuild(JSON.stringify(program), "WLS-CORE/1")).toThrow();
  });

  it("rejects programs that exceed the native cycle limit", () => {
    const program = JSON.parse(prepareBuild("WLS-CORE/1", "WLS-CORE/1\nprint(42)").program);
    program.instructions[0] = {op: "ITER", value: {kind: "literal", value: true}, target: 2, line: 1};
    program.instructions.splice(1, 0, {op: "NEXT", target: 0, line: 1});
    expect(() => executePortableBuild(JSON.stringify(program), "WLS-CORE/1")).toThrow();
  });
});
