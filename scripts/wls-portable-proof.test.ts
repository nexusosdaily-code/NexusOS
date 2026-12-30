import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { portableCanonical, portableDigest, verifyPortableProof, type PortablePins } from "../shared/wls-portable-proof";
import { executeCompiledPythonWls } from "../shared/wavelength-python-vm";
import { prepareBuild } from "../shared/wls-build-launch";
import { portableKeyId, sealPortableProof } from "../server/wls-portable-issuer";

const read = (file: string) => readFileSync(`artifacts/wls-verifier/src/samples/${file}`, "utf8");
const pins: PortablePins = JSON.parse(read("pins.json"));
const build = read("build.wlsproof");
const file = read("file.wlsproof");
const at = Date.parse("2026-01-02T00:00:00.000Z");
const modified = (text: string, change: (proof: any) => void) => {
  const proof = JSON.parse(text);
  change(proof);
  return portableCanonical(proof);
};
describe("local portable WLS evidence", () => {
  it("authenticates build and file samples and replays the exact compiled build", async () => {
    const view = await verifyPortableProof(build, pins, at);
    expect(view).toMatchObject({kind:"build", issuer:"synthetic", authenticity:"verified", inclusion:"not-claimed"});
    const replay = executeCompiledPythonWls(view.program!);
    expect(await portableDigest(JSON.stringify(replay.result))).toBe(view.resultDigest);
    expect(replay.cycles).toBe(view.cycles);
    expect(await verifyPortableProof(file, pins, at)).toMatchObject({kind:"file", inclusion:"verified", blockNumber:11});
    expect(replay.result.output).toEqual(["42 Ψ -3"]);
  });
  it.each([
    ["changed compiled program", build, (p:any) => {p.payload.program += " ";}, /program/],
    ["changed inputs", build, (p:any) => {p.claim.inputs = [1];}, /altered/],
    ["different result", build, (p:any) => {p.claim.resultDigest = "a".repeat(64);}, /signature/],
    ["different signature", build, (p:any) => {p.signature = "0".repeat(128);}, /signature/],
    ["wrong runtime", build, (p:any) => {p.claim.profile = "WLS-PY/999";}, /profile/],
    ["wrong build version", build, (p:any) => {p.version = 3;}, /version/],
    ["build-only version on a file proof", file, (p:any) => {p.version = 2;}, /version/],
    ["version 2 build missing its exact receipt tag", build, (p:any) => {p.version = 2;}, /altered/],
    ["wrong domain", file, (p:any) => {p.claim.domain = "WLS-BUILD:";}, /altered/],
    ["changed commitment", file, (p:any) => {p.payload.chain[0].commitment = "a".repeat(64);}, /hash/],
    ["changed checkpoint", file, (p:any) => {p.claim.checkpointHash = "a".repeat(64);}, /signature/],
    ["missing link", file, (p:any) => {p.payload.chain.pop();}, /checkpoint/],
    ["reordered links", file, (p:any) => {p.payload.chain.reverse();}, /target/],
  ] as const)("rejects %s", async (_label,text,change,reason) => {
    await expect(verifyPortableProof(modified(text,change), pins, at)).rejects.toThrow(reason);
  });
  it("does not trust an otherwise valid signature from an unknown key or trust data supplied by the package", async () => {
    const {privateKey,publicKey} = generateKeyPairSync("ec", {namedCurve:"prime256v1"});
    const spki = publicKey.export({format:"der",type:"spki"}).toString("hex");
    const {signature, ...known} = JSON.parse(build);
    const keyId = portableKeyId(spki);
    await expect(verifyPortableProof(sealPortableProof({...known, keyId},privateKey), pins, at)).rejects.toThrow(/not trusted/);
    await expect(verifyPortableProof(modified(build, p => {p.publicKey = spki;}), pins, at)).rejects.toThrow(/altered/);
  });
  it("reports historical staleness separately and fails closed for a revoked or too-early pin", async () => {
    const [id, pin] = Object.entries(pins)[0];
    expect((await verifyPortableProof(file, pins, at + 8 * 86400_000)).freshness).toBe("stale");
    await expect(verifyPortableProof(file, {[id]: {...pin, revoked:true}}, at)).rejects.toThrow(/not trusted/);
    await expect(verifyPortableProof(file, {[id]: {...pin, notBefore:new Date(at).toISOString()}}, at)).rejects.toThrow(/time window/);
    const issuedAt = JSON.parse(file).issuedAt as string;
    await expect(verifyPortableProof(file, {[id]: {...pin, retiredAt:issuedAt}}, at)).rejects.toThrow(/time window/);
    await expect(verifyPortableProof(file, pins, at - 86400_000)).rejects.toThrow(/time window/);
  });
  it("separates an authentic issuer signature from a claimed result that fails local replay", async () => {
    const {privateKey,publicKey} = generateKeyPairSync("ec", {namedCurve:"prime256v1"});
    const spki = publicKey.export({format:"der",type:"spki"}).toString("hex");
    const keyId = portableKeyId(spki);
    const {signature, ...original} = JSON.parse(build);
    const alteredResult = {...original, keyId, claim:{...original.claim, resultDigest:"a".repeat(64)}};
    const view = await verifyPortableProof(sealPortableProof(alteredResult,privateKey),
      {[keyId]: {spki,kind:"pilot",notBefore:"2025-01-01T00:00:00.000Z"}},at);
    expect(view.authenticity).toBe("verified");
    expect(await portableDigest(JSON.stringify(executeCompiledPythonWls(view.program!).result))).not.toBe(view.resultDigest);
  });
  it("rejects alternate encodings, duplicates, oversize and malformed proof bytes", async () => {
    for (const bad of [build + " ", build.replace('{"claim"', '{"version":1,"claim"')]) {
      await expect(verifyPortableProof(bad,pins,at)).rejects.toThrow(/canonical/);
    }
    await expect(verifyPortableProof("x".repeat(800_000),pins,at)).rejects.toThrow(/size/);
    await expect(verifyPortableProof("{",pins,at)).rejects.toThrow(/readable/);
  });
  it("matches the engine and rejects invalid or unbounded compiled instructions", () => {
    const expected = prepareBuild("WLS-PY/1", "def f(n):\n    return n + 2\nprint(f(40))");
    expect(executeCompiledPythonWls(expected.program)).toEqual(expected.run());
    for (const bad of [
      expected.program.replace('"op":"FUNC"', '"op":"EFFECT"'),
      expected.program.replace('"op":"FUNC"', '"op":"FETCH"'),
      expected.program.replace('"nm":', '"other":'),
      expected.program + "\n",
    ]) expect(() => executeCompiledPythonWls(bad)).toThrow();
    const recursion = prepareBuild("WLS-PY/1", "def f():\n    return f()\nf()");
    expect(() => executeCompiledPythonWls(recursion.program)).toThrow(/call depth safety limit/);
  });
});
