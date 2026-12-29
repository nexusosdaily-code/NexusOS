import { generateKeyPairSync, sign } from "node:crypto";
import { BUILD_PROFILES, encodeBuildProgram, type BuildProfile } from "../../shared/wls-build-contract";
import {
  FILE_PROOF_DOMAIN, PORTABLE_PROGRAM_BYTES, PORTABLE_PROOF_BYTES, fileBlockBytes,
  portableCanonical, portableDigest, portableSigningBytes,
  type FileProofBlock, type PortablePins, type UnsignedPortableProof,
} from "../../shared/wls-portable-proof";
import { executePortableBuild } from "../../shared/wls-portable-replay";
import { prepareReviewedBuild } from "../../shared/wls-build-preparation";

export type ResourceCase = {
  name: string; text: string; expected: "verified" | RegExp;
  replay?: "match" | "mismatch" | "rejected"; blocks?: number;
};

/** Disposable synthetic authority only; no application keys, files, database or network. */
export async function resourceFixtures() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ format: "der", type: "spki" }).toString("hex");
  const keyId = await portableDigest(spki);
  const issuedAt = "2026-01-01T12:00:00.000Z";
  const now = Date.parse(issuedAt);
  const pins: PortablePins = { [keyId]: { spki, kind: "synthetic", notBefore: issuedAt } };
  const seal = (proof: UnsignedPortableProof) => portableCanonical({
    ...proof,
    signature: sign("sha256", portableSigningBytes(proof),
      { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("hex"),
  });
  const cases: ResourceCase[] = [];
  async function build(name: string, profile: BuildProfile, program: string) {
    const run = executePortableBuild(program, profile);
    const proof: UnsignedPortableProof = {
      version: 1, kind: "build", keyId, issuedAt, payload: { program },
      claim: { profile, inputs: [], programDigest: await portableDigest(program),
        resultDigest: await portableDigest(JSON.stringify(run.result)), cycles: run.cycles, recordedAt: issuedAt },
    };
    cases.push({ name, text: seal(proof), expected: "verified", replay: "match" });
    return proof;
  }
  for (const profile of BUILD_PROFILES) {
    const source = profile === "WLS-PY/1" ? "print(6 * 7)" : `${profile}\nemit 6 * 7\n`;
    await build(`small-${profile}`, profile, prepareReviewedBuild(profile, source).program);
  }
  // Exact parser byte boundary, with independently bounded literal values and no output/effects.
  const code = Array.from({ length: 5 }, () => ({
    op: "EVAL", line: 1, value: { kind: "literal", value: "x".repeat(50_000) },
  }));
  const instructions = [...code, { op: "HALT", line: 1 }];
  const shortfall = PORTABLE_PROGRAM_BYTES - Buffer.byteLength(encodeBuildProgram("WLS-CORE/1", instructions));
  code[0].value.value += "x".repeat(shortfall);
  const boundary = await build("program-256KiB", "WLS-CORE/1", encodeBuildProgram("WLS-CORE/1", instructions));
  // VM cycles charge expressions as well as instructions: 1023 * 2 + RETURN * 2.
  const cycles = Array.from({ length: 1023 }, () => ({
    op: "EVAL", line: 1, value: { kind: "literal", value: 1 },
  }));
  const maximum = await build("replay-2048-cycles", "WLS-CORE/1",
    encodeBuildProgram("WLS-CORE/1", [...cycles,
      { op: "RETURN", line: 1, value: { kind: "literal", value: 1 } }, { op: "HALT", line: 1 }]));
  cases.push({ name: "signed-result-mismatch", text: seal({
    ...maximum, claim: { ...maximum.claim, resultDigest: "f".repeat(64) },
  }), expected: "verified", replay: "mismatch" });
  cases.push({ name: "program-over-limit", text: seal({
    ...boundary, payload: { program: boundary.payload.program + " " },
  }), expected: /Invalid or altered/ });
  cases.push({ name: "cycles-over-limit", text: seal({
    ...maximum, claim: { ...maximum.claim, cycles: 2049 },
  }), expected: /Invalid or altered/ });
  // An authentic assertion is not permission to execute unsupported instructions.
  const forbiddenProgram = JSON.stringify({ profile: "WLS-CORE/1", instructions: [{ op: "FETCH", line: 1 }] });
  cases.push({ name: "signed-forbidden-instruction", text: seal({
    ...maximum, payload: { program: forbiddenProgram },
    claim: { ...maximum.claim, programDigest: await portableDigest(forbiddenProgram) },
  }), expected: "verified", replay: "rejected" });

  const chain: FileProofBlock[] = [];
  for (let i = 0; i < 1001; i++) {
    const block = { version: 1 as const, number: i,
      receiptId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      previousHash: chain.at(-1)?.hash ?? "0".repeat(64), commitment: "a".repeat(64) };
    chain.push({ ...block, hash: await portableDigest(fileBlockBytes({ domain: FILE_PROOF_DOMAIN, ...block })) });
    if ([1, 100, 1000, 1001].includes(chain.length)) {
      const count = chain.length;
      const proof: UnsignedPortableProof = { version: 1, kind: "file", keyId, issuedAt,
        claim: { domain: FILE_PROOF_DOMAIN, targetHash: chain[0].hash,
          checkpointHash: chain.at(-1)!.hash, checkpointNumber: i },
        payload: { chain: [...chain] } };
      cases.push({ name: `file-${count}-blocks`, text: seal(proof), blocks: count,
        expected: count <= 1000 ? "verified" : /Invalid or altered/ });
    }
  }
  const tampered = JSON.parse(cases[0].text);
  tampered.claim.resultDigest = "0".repeat(64);
  cases.push({ name: "altered-signature", text: portableCanonical(tampered), expected: /signature does not match/ });
  cases.push({ name: "proof-over-768KiB", text: "x".repeat(PORTABLE_PROOF_BYTES + 1), expected: /size/ });
  return { cases, pins, now };
}
