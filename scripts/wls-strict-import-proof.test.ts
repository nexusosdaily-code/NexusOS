import { readFileSync } from "node:fs";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { BUILD_PROFILES } from "../shared/wls-build-contract";
import { BUILD_LINK_SCHEMA, checkBuildBlockLink } from "../shared/wls-build-link";
import { prepareBuild } from "../shared/wls-build-launch";
import { verifyAnyPortableProof } from "../shared/wls-contract-signature";
import {
  PORTABLE_PROGRAM_BYTES,
  PORTABLE_PROOF_BYTES,
  portableCanonical,
  portableDigest,
  verifyPortableProof,
  type PortablePins,
} from "../shared/wls-portable-proof";
import { executePortableBuild } from "../shared/wls-portable-replay";
import { STRICT_CORE_IMPORT, prepareStrictPortableCoreBuild } from "../shared/wls-strict-core-import";
import { STRICT_CORE_IMPORT_V2 } from "../shared/wls-strict-core-import-v2";
import {
  STRICT_BUILD_LINK_COMMITMENT_DOMAIN,
  STRICT_BUILD_LINK_MAX_BYTES,
  STRICT_BUILD_LINK_SCHEMA,
  STRICT_IMPORT_CONTRACTS,
  STRICT_IMPORT_CORE_PROFILES,
  STRICT_IMPORT_PROOF_VERSION,
  checkStrictBuildBlockLink,
  executeStrictBoundBuild,
  strictBuildLinkCommitmentInput,
  strictImportProofSigningBytes,
  validateStrictBoundProgram,
  verifyStrictImportProof,
  type StrictBuildLinkClaim,
  type StrictImportContract,
  type UnsignedStrictBuildProof,
} from "../shared/wls-strict-import-proof";
import { checkManifest } from "./wls-stage1-manifest.mjs";
import {
  blockLinkFixtures,
  fixtureExpected,
  fixtureNow,
  fixturePrograms,
  signedFixtures,
  syntheticKeyId,
  syntheticPins,
} from "./fixtures/wls-strict-import-proof";

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const modified = (text: string, change: (proof: any) => void) => {
  const proof = JSON.parse(text);
  change(proof);
  return portableCanonical(proof);
};

async function reachesIssuerLookup(text: string) {
  let lookup = false;
  let message = "";
  try {
    await verifyStrictImportProof(
      text,
      async () => {
        lookup = true;
        return undefined;
      },
      fixtureNow,
    );
  } catch (error) {
    message = (error as Error).message;
  }
  if (lookup) expect(message).toContain("issuer is not trusted");
  return { lookup, message };
}

describe("prospective strict-import receipt binding (version 3)", () => {
  it("keeps the hand-authored proof fixtures independent of production code", () => {
    const fixturesSource = readFileSync(new URL("./fixtures/wls-strict-import-proof.ts", import.meta.url), "utf8");
    expect(fixturesSource).not.toMatch(/^\s*import\b/m);
    expect(STRICT_IMPORT_PROOF_VERSION).toBe(3);
    expect(STRICT_IMPORT_CONTRACTS).toEqual([STRICT_CORE_IMPORT, STRICT_CORE_IMPORT_V2]);
    expect(STRICT_IMPORT_CORE_PROFILES).toEqual(["WLS-CORE/1", "WLS-CORE-LAUNCH/2"]);
  });

  it("authenticates hand-authored v3 strict-bound fixtures and replays them under their signed contract", async () => {
    const cases = [
      {
        proof: signedFixtures.signedV3Strict1Core1Proof,
        profile: "WLS-CORE/1" as const,
        contract: STRICT_CORE_IMPORT,
        expected: fixtureExpected.coreV1,
      },
      {
        proof: signedFixtures.signedV3Strict2Core1Proof,
        profile: "WLS-CORE/1" as const,
        contract: STRICT_CORE_IMPORT_V2,
        expected: fixtureExpected.coreV1,
      },
      {
        proof: signedFixtures.signedV3Strict2Launch2Proof,
        profile: "WLS-CORE-LAUNCH/2" as const,
        contract: STRICT_CORE_IMPORT_V2,
        expected: fixtureExpected.launchV2,
      },
      {
        proof: signedFixtures.signedV3Strict1CoercedOpProof,
        profile: "WLS-CORE/1" as const,
        contract: STRICT_CORE_IMPORT,
        expected: fixtureExpected.emptyBranch,
      },
    ];

    for (const c of cases) {
      const view = await verifyStrictImportProof(c.proof, syntheticPins, fixtureNow);
      expect(Object.isFrozen(view)).toBe(true);
      expect(view).toMatchObject({
        version: 3,
        kind: "build",
        issuer: "synthetic",
        authenticity: "verified",
        integrity: "verified",
        inclusion: "not-claimed",
        freshness: "historical",
        profile: c.profile,
        importContract: c.contract,
        cycles: c.expected.cycles,
        resultDigest: c.expected.resultDigest,
      });
      // v1 block links do not bind importContract and must not be exposed on v3 views.
      expect("buildLinkClaim" in view).toBe(false);

      const replay = executeStrictBoundBuild(view.program, view.profile, view.importContract);
      expect(replay).toEqual({ cycles: c.expected.cycles, result: c.expected.result });
      expect(await portableDigest(JSON.stringify(replay.result))).toBe(view.resultDigest);
    }
  });

  it("rejects authentically signed v3 proofs whose program violates the signed strict contract (no fallback)", async () => {
    await expect(
      verifyStrictImportProof(signedFixtures.signedV3Strict2CoercedOpProof, syntheticPins, fixtureNow),
    ).rejects.toThrow(/does not satisfy the signed strict import contract/);

    await expect(
      verifyStrictImportProof(signedFixtures.signedV3Strict2CoercedBinaryOpProof, syntheticPins, fixtureNow),
    ).rejects.toThrow(/does not satisfy the signed strict import contract/);

    await expect(
      verifyStrictImportProof(signedFixtures.signedV3Strict1LegacyOnlyProof, syntheticPins, fixtureNow),
    ).rejects.toThrow(/does not satisfy the signed strict import contract/);

    await expect(
      verifyStrictImportProof(signedFixtures.signedV3Strict2ForbiddenCapabilityProof, syntheticPins, fixtureNow),
    ).rejects.toThrow(/does not satisfy the signed strict import contract/);
  });

  it("does not execute during strict admission, while replay still observes runtime failure", async () => {
    const view = await verifyStrictImportProof(signedFixtures.signedV3Strict2DivByZeroProof, syntheticPins, fixtureNow);
    expect(view.importContract).toBe(STRICT_CORE_IMPORT_V2);
    expect(() => executeStrictBoundBuild(view.program, view.profile, view.importContract)).toThrow();
  });

  it("preserves historical readers, Stage 1 bytes, committed verifier samples, and local preparation separation", async () => {
    expect(() => checkManifest()).not.toThrow();
    expect(BUILD_PROFILES).toEqual(["WLS-PY/1", "WLS-CORE/1", "WLS-CORE-LAUNCH/2", "WLS-CORE-TEXT/1"]);

    // Historical v1 and v2 proofs remain valid in historical readers.
    const v1View = await verifyPortableProof(signedFixtures.signedV1BuildProof, syntheticPins, fixtureNow);
    const v2View = await verifyPortableProof(signedFixtures.signedV2BuildProof, syntheticPins, fixtureNow);
    expect(v1View).toMatchObject({ kind: "build", profile: "WLS-CORE/1", authenticity: "verified" });
    expect(v2View).toMatchObject({ kind: "build", profile: "WLS-CORE/1", authenticity: "verified" });
    expect(v2View.buildLinkClaim?.profile).toBe("WLS-CORE/1");
    expect(await verifyAnyPortableProof(signedFixtures.signedV2BuildProof, syntheticPins, fixtureNow)).toMatchObject({
      kind: "build",
      authenticity: "verified",
    });

    // Committed verifier samples remain untouched and valid.
    const samplePins: PortablePins = JSON.parse(readFileSync("artifacts/wls-verifier/src/samples/pins.json", "utf8"));
    const sampleBuild = readFileSync("artifacts/wls-verifier/src/samples/build.wlsproof", "utf8");
    const sampleFile = readFileSync("artifacts/wls-verifier/src/samples/file.wlsproof", "utf8");
    const sampleAt = Date.parse("2026-01-02T00:00:00.000Z");
    expect(await verifyPortableProof(sampleBuild, samplePins, sampleAt)).toMatchObject({ kind: "build", authenticity: "verified" });
    expect(await verifyPortableProof(sampleFile, samplePins, sampleAt)).toMatchObject({ kind: "file", inclusion: "verified" });

    // Historical readers MUST reject v3 proofs.
    for (const v3 of [
      signedFixtures.signedV3Strict1Core1Proof,
      signedFixtures.signedV3Strict2Core1Proof,
      signedFixtures.signedV3Strict2Launch2Proof,
    ]) {
      await expect(verifyPortableProof(v3, syntheticPins, fixtureNow)).rejects.toThrow(/version/);
      await expect(verifyAnyPortableProof(v3, syntheticPins, fixtureNow)).rejects.toThrow(/version/);
    }

    // Strict reader MUST reject historical v1 and v2 proofs before issuer lookup.
    for (const historical of [signedFixtures.signedV1BuildProof, signedFixtures.signedV2BuildProof, sampleBuild]) {
      const probe = await reachesIssuerLookup(historical);
      expect(probe.lookup).toBe(false);
      expect(probe.message).toMatch(/versions 1 and 2 do not authenticate a strict import contract/);
    }

    // Local preparation returns metadata only; legacy prepareBuild is unchanged.
    const source = "WLS-CORE/1\nprint(42)";
    const localStrict = prepareStrictPortableCoreBuild("WLS-CORE/1", source, STRICT_CORE_IMPORT);
    expect(localStrict.importCompatibility).toBe(STRICT_CORE_IMPORT);
    expect("signature" in localStrict).toBe(false);
    expect(prepareBuild("WLS-CORE/1", source).program).toBe(localStrict.program);
  });

  it("rejects unknown versions, unknown contracts, source-prep labels, unsupported profiles, and unsigned metadata before issuer lookup", async () => {
    const base = signedFixtures.signedV3Strict2Core1Proof;

    // Unknown proof versions
    for (const version of [0, 4, "3", null, 2.5]) {
      const probe = await reachesIssuerLookup(modified(base, p => { p.version = version; }));
      expect(probe.lookup).toBe(false);
      expect(probe.message).toMatch(/version/);
    }

    // Non-build kinds with version 3
    for (const kind of ["file", "finance", "receipt", "contract"]) {
      const probe = await reachesIssuerLookup(modified(base, p => { p.kind = kind; }));
      expect(probe.lookup).toBe(false);
      expect(probe.message).toMatch(/build proofs only/);
    }

    // Source compatibility label is distinct from strict import contract
    const sourceCompatProbe = await reachesIssuerLookup(
      modified(base, p => { p.claim.importContract = "WLS-CORE-PORTABLE-SOURCE/1"; }),
    );
    expect(sourceCompatProbe.lookup).toBe(false);
    expect(sourceCompatProbe.message).toMatch(/Source preparation compatibility is not a strict import contract/);

    // Unknown import contract values
    for (const contract of ["", "WLS-CORE-STRICT-IMPORT/0", "WLS-CORE-STRICT-IMPORT/3", "legacy", [STRICT_CORE_IMPORT_V2], null]) {
      const probe = await reachesIssuerLookup(modified(base, p => { p.claim.importContract = contract; }));
      expect(probe.lookup).toBe(false);
      expect(probe.message).toMatch(/strict import contract version is unsupported/);
    }

    // Missing importContract
    const missingContractProbe = await reachesIssuerLookup(modified(base, p => { delete p.claim.importContract; }));
    expect(missingContractProbe.lookup).toBe(false);
    expect(missingContractProbe.message).toMatch(/Invalid or altered/);

    // Unsupported profiles
    for (const profile of ["WLS-PY/1", "WLS-CORE-TEXT/1", "WLS-CORE/99"]) {
      const probe = await reachesIssuerLookup(modified(base, p => { p.claim.profile = profile; }));
      expect(probe.lookup).toBe(false);
      expect(probe.message).toMatch(/profile is not supported/);
    }

    // Unsigned metadata injection on v3 or historical v1/v2
    for (const injected of [
      modified(base, p => { p.importContract = STRICT_CORE_IMPORT_V2; }),
      modified(base, p => { p.importCompatibility = STRICT_CORE_IMPORT_V2; }),
      modified(base, p => { p.payload.importContract = STRICT_CORE_IMPORT_V2; }),
      modified(base, p => { p.claim.importCompatibility = STRICT_CORE_IMPORT_V2; }),
    ]) {
      const probe = await reachesIssuerLookup(injected);
      expect(probe.lookup).toBe(false);
    }
    for (const historicalInjected of [
      modified(signedFixtures.signedV1BuildProof, p => { p.importContract = STRICT_CORE_IMPORT; }),
      modified(signedFixtures.signedV2BuildProof, p => { p.claim.importContract = STRICT_CORE_IMPORT; }),
    ]) {
      await expect(verifyPortableProof(historicalInjected, syntheticPins, fixtureNow)).rejects.toThrow(/Invalid or altered/);
    }

    // Non-canonical encoding, audit summary, and size bounds
    await expect(verifyStrictImportProof(base + " ", syntheticPins, fixtureNow)).rejects.toThrow(/canonical/);
    await expect(
      verifyStrictImportProof(base.replace('{"claim"', '{"version":3,"claim"'), syntheticPins, fixtureNow),
    ).rejects.toThrow(/canonical/);
    await expect(
      verifyStrictImportProof(JSON.stringify({ schema: "wls-verifier-audit/1" }), syntheticPins, fixtureNow),
    ).rejects.toThrow(/audit summary/);
    await expect(
      verifyStrictImportProof("x".repeat(PORTABLE_PROOF_BYTES + 1), syntheticPins, fixtureNow),
    ).rejects.toThrow(/size/);
    const oversizeProgram = modified(base, p => { p.payload.program = "x".repeat(PORTABLE_PROGRAM_BYTES + 1); });
    expect((await reachesIssuerLookup(oversizeProgram)).lookup).toBe(false);
  });

  it("rejects cross-version re-labelling, intra-v3 contract downgrade, and policy violations", async () => {
    // 1. Envelope downgrade: v3 re-labelled as v2 (with or without stripping importContract)
    const v3AsV2WithField = modified(signedFixtures.signedV3Strict2Core1Proof, p => { p.version = 2; });
    const v3AsV2Stripped = modified(signedFixtures.signedV3Strict2Core1Proof, p => {
      p.version = 2;
      delete p.claim.importContract;
    });
    await expect(verifyPortableProof(v3AsV2WithField, syntheticPins, fixtureNow)).rejects.toThrow(/Invalid or altered/);
    await expect(verifyPortableProof(v3AsV2Stripped, syntheticPins, fixtureNow)).rejects.toThrow(/signature/);
    await expect(verifyStrictImportProof(v3AsV2Stripped, syntheticPins, fixtureNow)).rejects.toThrow(/versions 1 and 2/);

    // 2. Envelope upgrade: v2 re-labelled as v3 with injected importContract
    const v2AsV3 = modified(signedFixtures.signedV2BuildProof, p => {
      p.version = 3;
      p.claim.importContract = STRICT_CORE_IMPORT_V2;
    });
    await expect(verifyStrictImportProof(v2AsV3, syntheticPins, fixtureNow)).rejects.toThrow(/signature/);

    // 3. Intra-v3 contract downgrade: signed /2 proof mutated to /1 (and /1 mutated to /2)
    const downgradedToV1 = modified(signedFixtures.signedV3Strict2Core1Proof, p => {
      p.claim.importContract = STRICT_CORE_IMPORT;
    });
    const upgradedToV2 = modified(signedFixtures.signedV3Strict1Core1Proof, p => {
      p.claim.importContract = STRICT_CORE_IMPORT_V2;
    });
    await expect(verifyStrictImportProof(downgradedToV1, syntheticPins, fixtureNow)).rejects.toThrow(/signature/);
    await expect(verifyStrictImportProof(upgradedToV2, syntheticPins, fixtureNow)).rejects.toThrow(/signature/);

    // 4. Local minimum-contract policy: /2-only rejects genuine /1 receipts and genuine v1/v2 receipts
    const v2OnlyPolicy = { allowedContracts: [STRICT_CORE_IMPORT_V2] as const };
    await expect(
      verifyStrictImportProof(signedFixtures.signedV3Strict2Core1Proof, syntheticPins, fixtureNow, v2OnlyPolicy),
    ).resolves.toMatchObject({ importContract: STRICT_CORE_IMPORT_V2 });
    await expect(
      verifyStrictImportProof(signedFixtures.signedV3Strict2Launch2Proof, syntheticPins, fixtureNow, v2OnlyPolicy),
    ).resolves.toMatchObject({ importContract: STRICT_CORE_IMPORT_V2 });
    await expect(
      verifyStrictImportProof(signedFixtures.signedV3Strict1Core1Proof, syntheticPins, fixtureNow, v2OnlyPolicy),
    ).rejects.toThrow(/rejected by the local policy/);
    await expect(
      verifyStrictImportProof(signedFixtures.signedV3Strict1CoercedOpProof, syntheticPins, fixtureNow, v2OnlyPolicy),
    ).rejects.toThrow(/rejected by the local policy/);
    await expect(
      verifyStrictImportProof(signedFixtures.signedV2BuildProof, syntheticPins, fixtureNow, v2OnlyPolicy),
    ).rejects.toThrow(/versions 1 and 2/);

    // 5. Fail-closed policy config
    await expect(
      verifyStrictImportProof(signedFixtures.signedV3Strict2Core1Proof, syntheticPins, fixtureNow, { allowedContracts: [] }),
    ).rejects.toThrow(/at least one supported contract/);
    await expect(
      verifyStrictImportProof(signedFixtures.signedV3Strict2Core1Proof, syntheticPins, fixtureNow, {
        allowedContracts: ["WLS-CORE-STRICT-IMPORT/99" as StrictImportContract],
      }),
    ).rejects.toThrow(/unsupported contract/);
  });

  it("preserves issuer pin trust, revocation, retirement, and clock window checks", async () => {
    const pin = syntheticPins[syntheticKeyId];
    // Stale (> 7 days) is reported distinctly without failing authenticity
    const stale = await verifyStrictImportProof(
      signedFixtures.signedV3Strict2Core1Proof,
      syntheticPins,
      fixtureNow + 8 * 86_400_000,
    );
    expect(stale.freshness).toBe("stale");

    // Revoked, untrusted, mismatched SPKI, pre-notBefore, retired, and future-clock reject
    await expect(
      verifyStrictImportProof(signedFixtures.signedV3Strict2Core1Proof, { [syntheticKeyId]: { ...pin, revoked: true } }, fixtureNow),
    ).rejects.toThrow(/not trusted/);
    await expect(
      verifyStrictImportProof(signedFixtures.signedV3Strict2Core1Proof, {}, fixtureNow),
    ).rejects.toThrow(/not trusted/);
    await expect(
      verifyStrictImportProof(
        signedFixtures.signedV3Strict2Core1Proof,
        { [syntheticKeyId]: { ...pin, notBefore: new Date(fixtureNow).toISOString() } },
        fixtureNow,
      ),
    ).rejects.toThrow(/time window/);
    const issuedAt = JSON.parse(signedFixtures.signedV3Strict2Core1Proof).issuedAt as string;
    await expect(
      verifyStrictImportProof(
        signedFixtures.signedV3Strict2Core1Proof,
        { [syntheticKeyId]: { ...pin, retiredAt: issuedAt } },
        fixtureNow,
      ),
    ).rejects.toThrow(/time window/);
    await expect(
      verifyStrictImportProof(signedFixtures.signedV3Strict2Core1Proof, syntheticPins, fixtureNow - 2 * 86_400_000),
    ).rejects.toThrow(/time window/);

    // Dynamically signed proof from an unpinned key must reject
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const spki = publicKey.export({ format: "der", type: "spki" }).toString("hex");
    const keyId = sha256(spki);
    const { signature: _sig, ...base } = JSON.parse(signedFixtures.signedV3Strict2Core1Proof);
    const unsigned: UnsignedStrictBuildProof = { ...base, keyId };
    const sig = sign("sha256", Buffer.from(strictImportProofSigningBytes(unsigned)), {
      key: privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("hex");
    await expect(
      verifyStrictImportProof(portableCanonical({ ...unsigned, signature: sig }), syntheticPins, fixtureNow),
    ).rejects.toThrow(/not trusted/);
  });

  it("enforces strict-bound replay without fallback and preserves authority denials", () => {
    // /1-only coerced array opcodes/operators run under /1 and reject under /2
    expect(
      executeStrictBoundBuild(fixturePrograms.v1OnlyCoercedOpProgram, "WLS-CORE/1", STRICT_CORE_IMPORT),
    ).toEqual({ cycles: 3, result: { output: [], returned: null } });
    expect(() =>
      executeStrictBoundBuild(fixturePrograms.v1OnlyCoercedOpProgram, "WLS-CORE/1", STRICT_CORE_IMPORT_V2),
    ).toThrow();
    expect(() =>
      executeStrictBoundBuild(fixturePrograms.v1OnlyCoercedBinaryOpProgram, "WLS-CORE/1", STRICT_CORE_IMPORT_V2),
    ).toThrow();

    // Legacy-only programs still run under historical executePortableBuild, but reject under both /1 and /2
    for (const legacyProgram of [
      fixturePrograms.legacyOnlyDeadUnsafeIntProgram,
      fixturePrograms.legacyOnlyReorderedKeysProgram,
    ]) {
      expect(executePortableBuild(legacyProgram, "WLS-CORE/1")).toEqual({ cycles: 3, result: { output: [], returned: null } });
      expect(() => executeStrictBoundBuild(legacyProgram, "WLS-CORE/1", STRICT_CORE_IMPORT)).toThrow();
      expect(() => executeStrictBoundBuild(legacyProgram, "WLS-CORE/1", STRICT_CORE_IMPORT_V2)).toThrow();
    }

    // Forbidden capabilities and EFFECT instructions reject everywhere
    for (const forbidden of [fixturePrograms.forbiddenCapabilityProgram, fixturePrograms.forbiddenEffectProgram]) {
      expect(() => executePortableBuild(forbidden, "WLS-CORE/1")).toThrow();
      expect(() => executeStrictBoundBuild(forbidden, "WLS-CORE/1", STRICT_CORE_IMPORT)).toThrow();
      expect(() => executeStrictBoundBuild(forbidden, "WLS-CORE/1", STRICT_CORE_IMPORT_V2)).toThrow();
    }

    // Unknown contract or unsupported profile rejects before parsing
    expect(() => validateStrictBoundProgram("not JSON", "WLS-PY/1" as never, STRICT_CORE_IMPORT_V2)).toThrow(/profile/);
    expect(() => validateStrictBoundProgram("not JSON", "WLS-CORE/1", "WLS-CORE-STRICT-IMPORT/3" as never)).toThrow(/contract/);
  });

  it("verifies hand-authored wls-build-block-link/2 fixtures, rejects cross-contract substitution, and preserves wls-build-block-link/1 unchanged", async () => {
    expect(BUILD_LINK_SCHEMA).toBe("wls-build-block-link/1");
    expect(STRICT_BUILD_LINK_SCHEMA).toBe("wls-build-block-link/2");
    expect(STRICT_BUILD_LINK_COMMITMENT_DOMAIN).toBe("NEXUS_WLS_BUILD_LINK_V2");

    const v2ProofView = await verifyPortableProof(signedFixtures.signedV2BuildProof, syntheticPins, fixtureNow);
    const strict1Core1View = await verifyStrictImportProof(signedFixtures.signedV3Strict1Core1Proof, syntheticPins, fixtureNow);
    const strict2Core1View = await verifyStrictImportProof(signedFixtures.signedV3Strict2Core1Proof, syntheticPins, fixtureNow);
    const strict2Launch2View = await verifyStrictImportProof(signedFixtures.signedV3Strict2Launch2Proof, syntheticPins, fixtureNow);

    // v3 views still omit v1 buildLinkClaim and expose frozen strictBuildLinkClaim
    expect("buildLinkClaim" in strict1Core1View).toBe(false);
    expect("buildLinkClaim" in strict2Core1View).toBe(false);
    expect(Object.isFrozen(strict1Core1View.strictBuildLinkClaim)).toBe(true);
    expect(Object.isFrozen(strict2Core1View.strictBuildLinkClaim)).toBe(true);

    // Confirm the two CORE/1 strict claims differ ONLY in importContract
    expect({ ...strict1Core1View.strictBuildLinkClaim, importContract: STRICT_CORE_IMPORT_V2 }).toEqual(
      strict2Core1View.strictBuildLinkClaim,
    );

    // 1. Historical wls-build-block-link/1 remains valid in checkBuildBlockLink
    const v1Match = await checkBuildBlockLink(blockLinkFixtures.v1LinkForV2BuildProof, v2ProofView.buildLinkClaim!);
    expect(v1Match).toEqual({
      number: 101,
      hash: JSON.parse(blockLinkFixtures.v1LinkForV2BuildProof).block.hash,
      commitment: JSON.parse(blockLinkFixtures.v1LinkForV2BuildProof).block.proofCommitment,
    });

    // 2. Prospective wls-build-block-link/2 verifies matching strict receipts
    const m1 = await checkStrictBuildBlockLink(
      blockLinkFixtures.v2LinkForStrict1Core1Proof,
      strict1Core1View.strictBuildLinkClaim,
    );
    expect(Object.isFrozen(m1)).toBe(true);
    expect(m1).toEqual({
      schema: STRICT_BUILD_LINK_SCHEMA,
      number: 102,
      hash: JSON.parse(blockLinkFixtures.v2LinkForStrict1Core1Proof).block.hash,
      commitment: JSON.parse(blockLinkFixtures.v2LinkForStrict1Core1Proof).block.proofCommitment,
      importContract: STRICT_CORE_IMPORT,
    });

    const m2 = await checkStrictBuildBlockLink(
      blockLinkFixtures.v2LinkForStrict2Core1Proof,
      strict2Core1View.strictBuildLinkClaim,
    );
    expect(m2).toEqual({
      schema: STRICT_BUILD_LINK_SCHEMA,
      number: 103,
      hash: JSON.parse(blockLinkFixtures.v2LinkForStrict2Core1Proof).block.hash,
      commitment: JSON.parse(blockLinkFixtures.v2LinkForStrict2Core1Proof).block.proofCommitment,
      importContract: STRICT_CORE_IMPORT_V2,
    });

    const m3 = await checkStrictBuildBlockLink(
      blockLinkFixtures.v2LinkForStrict2Launch2Proof,
      strict2Launch2View.strictBuildLinkClaim,
    );
    expect(m3).toEqual({
      schema: STRICT_BUILD_LINK_SCHEMA,
      number: 104,
      hash: JSON.parse(blockLinkFixtures.v2LinkForStrict2Launch2Proof).block.hash,
      commitment: JSON.parse(blockLinkFixtures.v2LinkForStrict2Launch2Proof).block.proofCommitment,
      importContract: STRICT_CORE_IMPORT_V2,
    });

    // 3. Cross-contract substitution MUST reject even when every other field and opening match
    await expect(
      checkStrictBuildBlockLink(blockLinkFixtures.v2LinkForStrict1Core1Proof, strict2Core1View.strictBuildLinkClaim),
    ).rejects.toThrow(/does not commit to the imported strict build proof/);
    await expect(
      checkStrictBuildBlockLink(blockLinkFixtures.v2LinkForStrict2Core1Proof, strict1Core1View.strictBuildLinkClaim),
    ).rejects.toThrow(/does not commit to the imported strict build proof/);
    await expect(
      checkStrictBuildBlockLink(blockLinkFixtures.v2LinkForStrict2Launch2Proof, strict2Core1View.strictBuildLinkClaim),
    ).rejects.toThrow(/does not commit to the imported strict build proof/);

    // 4. Cross-schema separation: v1 rejects in v2 validator, v2 rejects in v1 validator
    await expect(
      checkStrictBuildBlockLink(blockLinkFixtures.v1LinkForV2BuildProof, strict1Core1View.strictBuildLinkClaim),
    ).rejects.toThrow(/wls-build-block-link\/1 files do not bind a strict import contract/);
    await expect(
      checkBuildBlockLink(blockLinkFixtures.v2LinkForStrict1Core1Proof, v2ProofView.buildLinkClaim!),
    ).rejects.toThrow(/not a supported WLS block-link file/);
    await expect(
      checkBuildBlockLink(blockLinkFixtures.v2LinkForStrict2Core1Proof, v2ProofView.buildLinkClaim!),
    ).rejects.toThrow(/not a supported WLS block-link file/);

    // 5. Cross-schema relabelling fails domain-separated commitment check
    const v1RelabelledAsV2 = modified(blockLinkFixtures.v1LinkForV2BuildProof, l => {
      l.schema = STRICT_BUILD_LINK_SCHEMA;
    });
    const v2RelabelledAsV1 = modified(blockLinkFixtures.v2LinkForStrict2Core1Proof, l => {
      l.schema = BUILD_LINK_SCHEMA;
    });
    await expect(
      checkStrictBuildBlockLink(v1RelabelledAsV2, strict1Core1View.strictBuildLinkClaim),
    ).rejects.toThrow(/does not commit to the imported strict build proof/);
    await expect(
      checkBuildBlockLink(v2RelabelledAsV1, v2ProofView.buildLinkClaim!),
    ).rejects.toThrow(/does not commit to the imported build proof/);
  });

  it("rejects tampered, unknown-schema, policy-disallowed, or malformed wls-build-block-link/2 inputs and keeps defaults off", async () => {
    const strict1View = await verifyStrictImportProof(signedFixtures.signedV3Strict1Core1Proof, syntheticPins, fixtureNow);
    const strict2View = await verifyStrictImportProof(signedFixtures.signedV3Strict2Core1Proof, syntheticPins, fixtureNow);
    const base = blockLinkFixtures.v2LinkForStrict2Core1Proof;

    // Local policy enforcement
    const v2Only = { allowedContracts: [STRICT_CORE_IMPORT_V2] as const };
    await expect(
      checkStrictBuildBlockLink(base, strict2View.strictBuildLinkClaim, v2Only),
    ).resolves.toMatchObject({ number: 103, importContract: STRICT_CORE_IMPORT_V2 });
    await expect(
      checkStrictBuildBlockLink(blockLinkFixtures.v2LinkForStrict1Core1Proof, strict1View.strictBuildLinkClaim, v2Only),
    ).rejects.toThrow(/rejected by the local policy/);
    await expect(
      checkStrictBuildBlockLink(base, strict2View.strictBuildLinkClaim, { allowedContracts: [] }),
    ).rejects.toThrow(/at least one supported contract/);

    // Unknown schema versions
    for (const schema of ["wls-build-block-link/0", "wls-build-block-link/3", "", null, 2]) {
      await expect(
        checkStrictBuildBlockLink(modified(base, l => { l.schema = schema; }), strict2View.strictBuildLinkClaim),
      ).rejects.toThrow(/schema version is unsupported/);
    }

    // Unsigned metadata injection, tampering, version 1 block, non-canonical JSON, oversize
    await expect(
      checkStrictBuildBlockLink(
        modified(base, l => { l.importContract = STRICT_CORE_IMPORT_V2; }),
        strict2View.strictBuildLinkClaim,
      ),
    ).rejects.toThrow(/not a supported WLS block-link file/);
    await expect(
      checkStrictBuildBlockLink(
        modified(base, l => { l.block.importContract = STRICT_CORE_IMPORT_V2; }),
        strict2View.strictBuildLinkClaim,
      ),
    ).rejects.toThrow(/not a supported WLS block-link file/);
    await expect(
      checkStrictBuildBlockLink(
        modified(base, l => { l.opening = "3".repeat(64); }),
        strict2View.strictBuildLinkClaim,
      ),
    ).rejects.toThrow(/does not commit to the imported strict build proof/);
    await expect(
      checkStrictBuildBlockLink(
        modified(base, l => { l.block.hash = "0".repeat(64); }),
        strict2View.strictBuildLinkClaim,
      ),
    ).rejects.toThrow(/does not match its recorded hash/);
    await expect(
      checkStrictBuildBlockLink(
        modified(base, l => { l.block.version = 1; delete l.block.proofCommitment; }),
        strict2View.strictBuildLinkClaim,
      ),
    ).rejects.toThrow(/not a supported WLS block-link file/);
    await expect(
      checkStrictBuildBlockLink(base + " ", strict2View.strictBuildLinkClaim),
    ).rejects.toThrow(/unexpected encoding/);
    await expect(
      checkStrictBuildBlockLink("not json", strict2View.strictBuildLinkClaim),
    ).rejects.toThrow(/not a readable WLS block-link file/);
    await expect(
      checkStrictBuildBlockLink("x".repeat(STRICT_BUILD_LINK_MAX_BYTES + 1), strict2View.strictBuildLinkClaim),
    ).rejects.toThrow(/too large/);

    // Invalid strict build-link claims fail closed before link parsing
    await expect(
      checkStrictBuildBlockLink("not json", {
        ...strict2View.strictBuildLinkClaim,
        importContract: "WLS-CORE-PORTABLE-SOURCE/1" as StrictImportContract,
      }),
    ).rejects.toThrow(/Source preparation compatibility is not a strict import contract/);
    await expect(
      checkStrictBuildBlockLink("not json", {
        ...strict2View.strictBuildLinkClaim,
        importContract: "WLS-CORE-STRICT-IMPORT/3" as StrictImportContract,
      }),
    ).rejects.toThrow(/strict import contract version is unsupported/);
    await expect(
      checkStrictBuildBlockLink("not json", {
        ...strict2View.strictBuildLinkClaim,
        profile: "WLS-PY/1" as StrictBuildLinkClaim["profile"],
      }),
    ).rejects.toThrow(/profile is not supported/);
    expect(() =>
      strictBuildLinkCommitmentInput(strict2View.strictBuildLinkClaim, "not-hex"),
    ).toThrow(/not a supported WLS block-link file/);

    // No service or verifier default is enabled yet
    expect(readFileSync("artifacts/wls-verifier/src/verifier-client.ts", "utf8")).not.toContain("wls-build-block-link/2");
    expect(readFileSync("artifacts/api-server/server/wls-build-records.ts", "utf8")).not.toContain("wls-build-block-link/2");
  });
});
