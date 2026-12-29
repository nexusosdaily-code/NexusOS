import { readFileSync } from "node:fs";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PORTABLE_PROOF_BYTES,
  portableCanonical,
  portableDigest,
  type PortablePin,
  type PortablePins,
} from "../shared/wls-portable-proof";
import { verifyAnyPortableProof, type AnyProofView } from "../shared/wls-contract-signature";
import { executePortableBuild } from "../shared/wls-portable-replay";
import type { BuildProfile } from "../shared/wls-build-contract";
import { STRICT_CORE_IMPORT } from "../shared/wls-strict-core-import";
import { STRICT_CORE_IMPORT_V2 } from "../shared/wls-strict-core-import-v2";
import {
  STRICT_IMPORT_PROOF_VERSION,
  executeStrictBoundBuild,
  strictImportProofSigningBytes,
  verifyStrictImportProof,
  type StrictBuildProofView,
  type StrictImportContract,
  type StrictImportCoreProfile,
  type UnsignedStrictBuildProof,
} from "../shared/wls-strict-import-proof";
import { verificationJob, type VerificationReply } from "../artifacts/wls-verifier/src/verification-job";
import { checkManifest } from "./wls-stage1-manifest.mjs";
import {
  fixtureExpected,
  fixtureNow,
  fixturePrograms,
  signedFixtures,
  syntheticPins,
} from "./fixtures/wls-strict-import-proof";

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

function makeProofFile(text: string, name = "proof.wlsproof"): File {
  return new File([text], name, { type: "application/json" });
}

function freezeProofView<T extends AnyProofView | StrictBuildProofView>(view: T): T {
  const rec = view as Record<string, unknown>;
  for (const key of [
    "buildLinkClaim",
    "fileBlock",
    "financeClaim",
    "financeRecord",
    "receiptClaim",
    "receiptRecord",
    "contractClaim",
    "contractRecord",
    "contractSigned",
  ]) {
    if (rec[key] && typeof rec[key] === "object") Object.freeze(rec[key]);
  }
  return Object.freeze(view);
}

/**
 * Loads and runs the actual released `artifacts/wls-verifier/src/verification.worker.ts`
 * inside a disposable worker harness wired through `verificationJob`.
 */
async function runCurrentVerificationWorker(
  file: File,
  resolvePin: (keyId: string) => PortablePin | undefined | Promise<PortablePin | undefined>,
  accept: (reply: Extract<VerificationReply, { type: "verified" }>) => Promise<AnyProofView> = async r =>
    freezeProofView(r.view),
) {
  vi.resetModules();
  const prevSelf = (globalThis as Record<string, unknown>).self;
  const prevPreview = (globalThis as Record<string, unknown>).__WLS_PREVIEW_TEST_TOOLS__;

  const workerHandle = {
    onmessage: null as ((event: MessageEvent<VerificationReply>) => void) | null,
    onerror: null as (() => void) | null,
    onmessageerror: null as (() => void) | null,
    terminated: false,
    terminate: vi.fn(() => {
      workerHandle.terminated = true;
    }),
    postMessage: vi.fn((data: unknown) => {
      if (workerHandle.terminated) return;
      queueMicrotask(() => {
        if (!workerHandle.terminated && workerSelf.onmessage) {
          void workerSelf.onmessage({ data } as MessageEvent);
        }
      });
    }),
  };

  const workerSelf: {
    onmessage: ((event: MessageEvent) => Promise<void> | void) | null;
    postMessage: (reply: VerificationReply) => void;
  } = {
    onmessage: null,
    postMessage(reply: VerificationReply) {
      if (workerHandle.terminated) return;
      const cloned = structuredClone(reply);
      queueMicrotask(() => {
        if (!workerHandle.terminated && workerHandle.onmessage) {
          workerHandle.onmessage({ data: cloned } as MessageEvent<VerificationReply>);
        }
      });
    },
  };

  (globalThis as Record<string, unknown>).self = workerSelf;
  (globalThis as Record<string, unknown>).__WLS_PREVIEW_TEST_TOOLS__ = false;

  try {
    await import("../artifacts/wls-verifier/src/verification.worker");
    return await verificationJob(
      () => workerHandle as unknown as Worker,
      file,
      resolvePin,
      accept,
    );
  } finally {
    if (prevSelf === undefined) delete (globalThis as Record<string, unknown>).self;
    else (globalThis as Record<string, unknown>).self = prevSelf;
    if (prevPreview === undefined) delete (globalThis as Record<string, unknown>).__WLS_PREVIEW_TEST_TOOLS__;
    else (globalThis as Record<string, unknown>).__WLS_PREVIEW_TEST_TOOLS__ = prevPreview;
  }
}

/**
 * Loads and runs the actual released `artifacts/wls-verifier/src/replay.worker.ts`
 * inside a disposable worker harness.
 */
async function runCurrentReplayWorker(payload: {
  program: string;
  profile: BuildProfile;
  resultDigest: string;
  cycles: number;
}): Promise<string> {
  vi.resetModules();
  const prevSelf = (globalThis as Record<string, unknown>).self;

  let resolveReply!: (reply: string) => void;
  const replyPromise = new Promise<string>(resolve => {
    resolveReply = resolve;
  });

  const workerSelf: {
    onmessage: ((event: MessageEvent) => Promise<void> | void) | null;
    postMessage: (reply: string) => void;
  } = {
    onmessage: null,
    postMessage(reply: string) {
      resolveReply(reply);
    },
  };

  (globalThis as Record<string, unknown>).self = workerSelf;
  try {
    await import("../artifacts/wls-verifier/src/replay.worker");
    await workerSelf.onmessage!({ data: structuredClone(payload) } as MessageEvent);
    return await replyPromise;
  } finally {
    if (prevSelf === undefined) delete (globalThis as Record<string, unknown>).self;
    else (globalThis as Record<string, unknown>).self = prevSelf;
  }
}

/**
 * Loads the actual `LIVE_ISSUER_KINDS` export from `verifier-trust-client.ts`
 * with preview/rehearsal build globals stubbed to neutral values.
 */
async function loadVerifierLiveIssuerKinds(): Promise<ReadonlySet<string>> {
  vi.resetModules();
  const prevPin = (globalThis as Record<string, unknown>).__WLS_PREVIEW_PIN__;
  const prevRehearsal = (globalThis as Record<string, unknown>).__WLS_TRUST_REHEARSAL__;
  (globalThis as Record<string, unknown>).__WLS_PREVIEW_PIN__ = {};
  (globalThis as Record<string, unknown>).__WLS_TRUST_REHEARSAL__ = null;
  try {
    const mod = await import("../artifacts/wls-verifier/src/verifier-trust-client");
    return mod.LIVE_ISSUER_KINDS;
  } finally {
    if (prevPin === undefined) delete (globalThis as Record<string, unknown>).__WLS_PREVIEW_PIN__;
    else (globalThis as Record<string, unknown>).__WLS_PREVIEW_PIN__ = prevPin;
    if (prevRehearsal === undefined) delete (globalThis as Record<string, unknown>).__WLS_TRUST_REHEARSAL__;
    else (globalThis as Record<string, unknown>).__WLS_TRUST_REHEARSAL__ = prevRehearsal;
  }
}

/**
 * Prospective version 3 worker dispatch contract documented in
 * `docs/wls-strict-import-proof-binding.md` ("Prospective verifier-reader integration gate").
 *
 * Kept test-local until founder approval enables v3 in `artifacts/wls-verifier/src/*`
 * and updates Stage 0/Stage 1 release-boundary fingerprints.
 */
type ProspectiveProofView = AnyProofView | StrictBuildProofView;

function isStrictV3BuildEnvelope(text: string): boolean {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown> | null;
    return !!parsed && typeof parsed === "object" && !Array.isArray(parsed) &&
      parsed.version === STRICT_IMPORT_PROOF_VERSION && parsed.kind === "build";
  } catch {
    return false;
  }
}

function createProspectiveVerificationWorker(now: number): Worker {
  let started = false;
  let terminated = false;
  let pendingPin: ((pin: PortablePin | undefined) => void) | undefined;

  const worker = {
    onmessage: null as ((event: MessageEvent<VerificationReply>) => void) | null,
    onerror: null as (() => void) | null,
    onmessageerror: null as (() => void) | null,
    terminate: vi.fn(() => {
      terminated = true;
    }),
    postMessage: vi.fn((data: { type: string; file?: File; pin?: PortablePin }) => {
      if (terminated) return;
      const send = (reply: VerificationReply) => {
        if (terminated) return;
        const cloned = structuredClone(reply);
        queueMicrotask(() => {
          if (!terminated && worker.onmessage) {
            worker.onmessage({ data: cloned } as MessageEvent<VerificationReply>);
          }
        });
      };

      queueMicrotask(async () => {
        if (terminated) return;
        if (data?.type === "pin" && pendingPin) {
          const resolve = pendingPin;
          pendingPin = undefined;
          resolve(data.pin);
          return;
        }
        if (started || data?.type !== "verify") return;
        started = true;
        try {
          const file = data.file;
          if (!(file instanceof Blob) || file.size > PORTABLE_PROOF_BYTES) {
            throw new Error("This proof exceeds the supported size.");
          }
          let text: string;
          try {
            text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
          } catch {
            throw new Error("Could not read a UTF-8 proof file.");
          }
          const resolvePin = (keyId: string) =>
            new Promise<PortablePin | undefined>(resolve => {
              pendingPin = resolve;
              send({ type: "pin", keyId });
            });
          const view = isStrictV3BuildEnvelope(text)
            ? await verifyStrictImportProof(text, resolvePin, now)
            : await verifyAnyPortableProof(text, resolvePin, now);
          send({ type: "verified", view: view as AnyProofView });
        } catch (error) {
          send({
            type: "error",
            message: error instanceof Error ? error.message : "This proof could not be verified.",
          });
        }
      });
    }),
  };

  return worker as unknown as Worker;
}

type ProspectiveReplayRequest = {
  program: string;
  profile: BuildProfile;
  importContract?: StrictImportContract;
  resultDigest: string;
  cycles: number;
};

async function runProspectiveReplayWorker(
  data: ProspectiveReplayRequest,
  executors: {
    strict: typeof executeStrictBoundBuild;
    legacy: typeof executePortableBuild;
  },
): Promise<"match" | "mismatch" | "rejected"> {
  const cloned = structuredClone(data);
  try {
    const execution =
      cloned.importContract !== undefined
        ? executors.strict(
            cloned.program,
            cloned.profile as StrictImportCoreProfile,
            cloned.importContract,
          )
        : executors.legacy(cloned.program, cloned.profile);
    const digest = await portableDigest(JSON.stringify(execution.result));
    return execution.cycles === cloned.cycles && digest === cloned.resultDigest ? "match" : "mismatch";
  } catch {
    return "rejected";
  }
}

function describeBuildDisclosure(view: ProspectiveProofView) {
  if (view.kind !== "build") return null;
  const strictContract = "importContract" in view ? view.importContract : undefined;
  return {
    executionProfile: view.profile,
    signedImportContract: strictContract ?? null,
    strictImportVerified: strictContract !== undefined,
    disclosureLabel: strictContract
      ? `Signed strict import contract: ${strictContract}`
      : "No signed strict import contract (historical v1/v2 build receipt)",
  };
}

function signSyntheticV3BuildProof(options: {
  program: string;
  profile: StrictImportCoreProfile;
  importContract: StrictImportContract;
  cycles: number;
  resultDigest: string;
  issuedAt: string;
  recordedAt: string;
  pinKind?: "pilot" | "synthetic";
}) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ format: "der", type: "spki" }).toString("hex");
  const keyId = sha256(spki);
  const unsigned: UnsignedStrictBuildProof = {
    version: 3,
    kind: "build",
    keyId,
    issuedAt: options.issuedAt,
    claim: {
      profile: options.profile,
      importContract: options.importContract,
      inputs: [],
      programDigest: sha256(options.program),
      resultDigest: options.resultDigest,
      cycles: options.cycles,
      recordedAt: options.recordedAt,
      receiptTag: "d".repeat(64),
    },
    payload: { program: options.program },
  };
  const signature = sign("sha256", Buffer.from(strictImportProofSigningBytes(unsigned)), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("hex");
  const proofText = portableCanonical({ ...unsigned, signature });
  const pin: PortablePin = Object.freeze({
    spki,
    kind: options.pinKind ?? "pilot",
    notBefore: "2026-12-01T12:00:00.000Z",
  });
  return { keyId, pin, proofText };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("current WLS Verifier workers preserve release boundaries and Stage 1 fingerprints", () => {
  it("keeps Stage 1 replay.worker.ts manifest byte-identical while v3 remains unenabled", () => {
    expect(() => checkManifest()).not.toThrow();
  });

  it("verifies historical v1/v2 and committed sample proofs in the real verification.worker.ts", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(fixtureNow);

    for (const proofText of [signedFixtures.signedV1BuildProof, signedFixtures.signedV2BuildProof]) {
      const lookups: string[] = [];
      const view = await runCurrentVerificationWorker(
        makeProofFile(proofText),
        keyId => {
          lookups.push(keyId);
          return syntheticPins[keyId as keyof typeof syntheticPins];
        },
      );
      expect(lookups).toHaveLength(1);
      expect(Object.isFrozen(view)).toBe(true);
      expect(view).toMatchObject({
        kind: "build",
        issuer: "synthetic",
        authenticity: "verified",
        integrity: "verified",
        profile: "WLS-CORE/1",
        cycles: fixtureExpected.coreV1.cycles,
        resultDigest: fixtureExpected.coreV1.resultDigest,
      });
      expect("importContract" in view).toBe(false);
    }

    // Committed sample proofs remain valid in the real worker.
    const samplePins: PortablePins = JSON.parse(
      readFileSync("artifacts/wls-verifier/src/samples/pins.json", "utf8"),
    );
    const sampleBuild = readFileSync("artifacts/wls-verifier/src/samples/build.wlsproof", "utf8");
    const sampleFile = readFileSync("artifacts/wls-verifier/src/samples/file.wlsproof", "utf8");
    vi.setSystemTime(Date.parse("2026-01-02T00:00:00.000Z"));

    const buildView = await runCurrentVerificationWorker(
      makeProofFile(sampleBuild, "build.wlsproof"),
      keyId => samplePins[keyId],
    );
    expect(buildView).toMatchObject({ kind: "build", authenticity: "verified" });

    const fileView = await runCurrentVerificationWorker(
      makeProofFile(sampleFile, "file.wlsproof"),
      keyId => samplePins[keyId],
    );
    expect(fileView).toMatchObject({ kind: "file", inclusion: "verified" });
  });

  it("rejects version 3 strict build proofs in the current verification.worker.ts before issuer lookup", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(fixtureNow);

    for (const v3Text of [
      signedFixtures.signedV3Strict1Core1Proof,
      signedFixtures.signedV3Strict2Core1Proof,
      signedFixtures.signedV3Strict2Launch2Proof,
    ]) {
      const lookup = vi.fn(() => undefined);
      await expect(
        runCurrentVerificationWorker(makeProofFile(v3Text), lookup),
      ).rejects.toThrow(/version/);
      expect(lookup).not.toHaveBeenCalled();
    }
  });

  it("replays historical build programs in the real replay.worker.ts with match, mismatch, and rejected verdicts", async () => {
    expect(
      await runCurrentReplayWorker({
        program: fixturePrograms.strictCoreV1Program,
        profile: "WLS-CORE/1",
        cycles: fixtureExpected.coreV1.cycles,
        resultDigest: fixtureExpected.coreV1.resultDigest,
      }),
    ).toBe("match");

    expect(
      await runCurrentReplayWorker({
        program: fixturePrograms.strictCoreV1Program,
        profile: "WLS-CORE/1",
        cycles: fixtureExpected.coreV1.cycles,
        resultDigest: "0".repeat(64),
      }),
    ).toBe("mismatch");

    expect(
      await runCurrentReplayWorker({
        program: fixturePrograms.forbiddenCapabilityProgram,
        profile: "WLS-CORE/1",
        cycles: 3,
        resultDigest: fixtureExpected.emptyBranch.resultDigest,
      }),
    ).toBe("rejected");
  });
});

describe("LIVE_ISSUER_KINDS restriction for version 3 strict build proofs", () => {
  it("keeps LIVE_ISSUER_KINDS restricted to contract, finance, and receipt only, and rejects live-signed v3 build proofs at the client acceptance gate", async () => {
    const LIVE_ISSUER_KINDS = await loadVerifierLiveIssuerKinds();
    expect(Array.from(LIVE_ISSUER_KINDS).sort()).toEqual(["contract", "finance", "receipt"]);
    expect(LIVE_ISSUER_KINDS.has("build")).toBe(false);
    expect(LIVE_ISSUER_KINDS.has("file")).toBe(false);
    expect(LIVE_ISSUER_KINDS.has("receipt")).toBe(true);

    // Confirm verifier-client.ts enforces the LIVE_ISSUER_KINDS gate in source.
    const clientSource = readFileSync("artifacts/wls-verifier/src/verifier-client.ts", "utf8");
    expect(clientSource).toContain(
      'if (live && !LIVE_ISSUER_KINDS.has(reply.view.kind)) throw new Error("The issuer is not trusted for this proof type.");',
    );

    // Generate a disposable keypair modelling a live issuer pin (never uses any real secret).
    const liveSigned = signSyntheticV3BuildProof({
      program: fixturePrograms.strictCoreV1Program,
      profile: "WLS-CORE/1",
      importContract: STRICT_CORE_IMPORT_V2,
      cycles: fixtureExpected.coreV1.cycles,
      resultDigest: fixtureExpected.coreV1.resultDigest,
      recordedAt: "2026-12-01T12:00:00.000Z",
      issuedAt: "2026-12-01T12:01:00.000Z",
      pinKind: "pilot",
    });
    const liveIssuerIds = new Set([liveSigned.keyId]);

    let sawLiveKey = false;
    await expect(
      verificationJob(
        () => createProspectiveVerificationWorker(fixtureNow),
        makeProofFile(liveSigned.proofText, "live-v3-build.wlsproof"),
        keyId => {
          sawLiveKey = liveIssuerIds.has(keyId);
          return keyId === liveSigned.keyId ? liveSigned.pin : undefined;
        },
        async reply => {
          // Exact verifier-client acceptance rule: live keys remain rejected for v3 build proofs.
          if (sawLiveKey && !LIVE_ISSUER_KINDS.has(reply.view.kind)) {
            throw new Error("The issuer is not trusted for this proof type.");
          }
          return freezeProofView(reply.view);
        },
      ),
    ).rejects.toThrow("The issuer is not trusted for this proof type.");
    expect(sawLiveKey).toBe(true);
  });
});

describe("prospective version 3 worker dispatch, strict replay forwarding, and UI disclosure contract", () => {
  it("dispatches v3 build proofs to verifyStrictImportProof while keeping v1/v2 proofs on verifyAnyPortableProof", async () => {
    const LIVE_ISSUER_KINDS = await loadVerifierLiveIssuerKinds();
    const cases: Array<{
      proof: string;
      profile: StrictImportCoreProfile;
      importContract: StrictImportContract;
      expectedCycles: number;
      expectedDigest: string;
    }> = [
      {
        proof: signedFixtures.signedV3Strict1Core1Proof,
        profile: "WLS-CORE/1",
        importContract: STRICT_CORE_IMPORT,
        expectedCycles: fixtureExpected.coreV1.cycles,
        expectedDigest: fixtureExpected.coreV1.resultDigest,
      },
      {
        proof: signedFixtures.signedV3Strict2Core1Proof,
        profile: "WLS-CORE/1",
        importContract: STRICT_CORE_IMPORT_V2,
        expectedCycles: fixtureExpected.coreV1.cycles,
        expectedDigest: fixtureExpected.coreV1.resultDigest,
      },
      {
        proof: signedFixtures.signedV3Strict2Launch2Proof,
        profile: "WLS-CORE-LAUNCH/2",
        importContract: STRICT_CORE_IMPORT_V2,
        expectedCycles: fixtureExpected.launchV2.cycles,
        expectedDigest: fixtureExpected.launchV2.resultDigest,
      },
      {
        proof: signedFixtures.signedV3Strict1CoercedOpProof,
        profile: "WLS-CORE/1",
        importContract: STRICT_CORE_IMPORT,
        expectedCycles: fixtureExpected.emptyBranch.cycles,
        expectedDigest: fixtureExpected.emptyBranch.resultDigest,
      },
    ];

    for (const c of cases) {
      const view = (await verificationJob(
        () => createProspectiveVerificationWorker(fixtureNow),
        makeProofFile(c.proof),
        keyId => syntheticPins[keyId as keyof typeof syntheticPins],
        async reply => {
          // Synthetic pin (live === false) is allowed for v3 build proofs.
          const live = false;
          if (live && !LIVE_ISSUER_KINDS.has(reply.view.kind)) {
            throw new Error("The issuer is not trusted for this proof type.");
          }
          return freezeProofView(reply.view);
        },
      )) as unknown as StrictBuildProofView;

      expect(Object.isFrozen(view)).toBe(true);
      expect(view).toMatchObject({
        version: 3,
        kind: "build",
        issuer: "synthetic",
        authenticity: "verified",
        integrity: "verified",
        inclusion: "not-claimed",
        profile: c.profile,
        importContract: c.importContract,
        cycles: c.expectedCycles,
        resultDigest: c.expectedDigest,
      });
      // v1 block links do not commit to importContract and must stay absent on v3 views.
      expect("buildLinkClaim" in view).toBe(false);

      // Forward the signed importContract into strict replay and verify executePortableBuild is never called.
      const strictSpy = vi.fn(executeStrictBoundBuild);
      const legacySpy = vi.fn(executePortableBuild);
      const replayVerdict = await runProspectiveReplayWorker(
        {
          program: view.program,
          profile: view.profile,
          importContract: view.importContract,
          resultDigest: view.resultDigest,
          cycles: view.cycles,
        },
        { strict: strictSpy, legacy: legacySpy },
      );
      expect(replayVerdict).toBe("match");
      expect(strictSpy).toHaveBeenCalledExactlyOnceWith(view.program, view.profile, view.importContract);
      expect(legacySpy).not.toHaveBeenCalled();
    }

    // Historical v1 and v2 build proofs stay on verifyAnyPortableProof and executePortableBuild.
    for (const historical of [signedFixtures.signedV1BuildProof, signedFixtures.signedV2BuildProof]) {
      const view = await verificationJob(
        () => createProspectiveVerificationWorker(fixtureNow),
        makeProofFile(historical),
        keyId => syntheticPins[keyId as keyof typeof syntheticPins],
        async reply => freezeProofView(reply.view),
      );
      expect(Object.isFrozen(view)).toBe(true);
      expect(view.kind).toBe("build");
      expect("importContract" in view).toBe(false);

      const strictSpy = vi.fn(executeStrictBoundBuild);
      const legacySpy = vi.fn(executePortableBuild);
      const replayVerdict = await runProspectiveReplayWorker(
        {
          program: view.program!,
          profile: view.profile!,
          resultDigest: view.resultDigest!,
          cycles: view.cycles!,
        },
        { strict: strictSpy, legacy: legacySpy },
      );
      expect(replayVerdict).toBe("match");
      expect(legacySpy).toHaveBeenCalledExactlyOnceWith(view.program, view.profile);
      expect(strictSpy).not.toHaveBeenCalled();
    }
  });

  it("rejects contract-violating v3 proofs at worker verification and never falls back to executePortableBuild in replay", async () => {
    for (const invalidV3 of [
      signedFixtures.signedV3Strict2CoercedOpProof,
      signedFixtures.signedV3Strict2CoercedBinaryOpProof,
      signedFixtures.signedV3Strict1LegacyOnlyProof,
      signedFixtures.signedV3Strict2ForbiddenCapabilityProof,
    ]) {
      await expect(
        verificationJob(
          () => createProspectiveVerificationWorker(fixtureNow),
          makeProofFile(invalidV3),
          keyId => syntheticPins[keyId as keyof typeof syntheticPins],
          async reply => freezeProofView(reply.view),
        ),
      ).rejects.toThrow(/does not satisfy the signed strict import contract/);
    }

    // Direct replay worker check: strict replay rejects /1-only and legacy-only programs without fallback.
    const strictSpy = vi.fn(executeStrictBoundBuild);
    const legacySpy = vi.fn(executePortableBuild);

    expect(
      await runProspectiveReplayWorker(
        {
          program: fixturePrograms.v1OnlyCoercedOpProgram,
          profile: "WLS-CORE/1",
          importContract: STRICT_CORE_IMPORT_V2,
          cycles: fixtureExpected.emptyBranch.cycles,
          resultDigest: fixtureExpected.emptyBranch.resultDigest,
        },
        { strict: strictSpy, legacy: legacySpy },
      ),
    ).toBe("rejected");

    for (const legacyProgram of [
      fixturePrograms.legacyOnlyDeadUnsafeIntProgram,
      fixturePrograms.legacyOnlyReorderedKeysProgram,
    ]) {
      expect(
        await runProspectiveReplayWorker(
          {
            program: legacyProgram,
            profile: "WLS-CORE/1",
            importContract: STRICT_CORE_IMPORT,
            cycles: fixtureExpected.emptyBranch.cycles,
            resultDigest: fixtureExpected.emptyBranch.resultDigest,
          },
          { strict: strictSpy, legacy: legacySpy },
        ),
      ).toBe("rejected");
      expect(
        await runProspectiveReplayWorker(
          {
            program: legacyProgram,
            profile: "WLS-CORE/1",
            importContract: STRICT_CORE_IMPORT_V2,
            cycles: fixtureExpected.emptyBranch.cycles,
            resultDigest: fixtureExpected.emptyBranch.resultDigest,
          },
          { strict: strictSpy, legacy: legacySpy },
        ),
      ).toBe("rejected");
    }

    expect(legacySpy).not.toHaveBeenCalled();

    // Non-executing verification admits a valid v3 div-by-zero proof, while strict replay rejects it.
    const divByZeroView = (await verificationJob(
      () => createProspectiveVerificationWorker(fixtureNow),
      makeProofFile(signedFixtures.signedV3Strict2DivByZeroProof),
      keyId => syntheticPins[keyId as keyof typeof syntheticPins],
      async reply => freezeProofView(reply.view),
    )) as unknown as StrictBuildProofView;
    expect(divByZeroView.importContract).toBe(STRICT_CORE_IMPORT_V2);

    const divReplay = await runProspectiveReplayWorker(
      {
        program: divByZeroView.program,
        profile: divByZeroView.profile,
        importContract: divByZeroView.importContract,
        cycles: divByZeroView.cycles,
        resultDigest: divByZeroView.resultDigest,
      },
      { strict: strictSpy, legacy: legacySpy },
    );
    expect(divReplay).toBe("rejected");
    expect(legacySpy).not.toHaveBeenCalled();
  });

  it("keeps signed importContract disclosure separate from execution profile and never labels historical v1/v2 receipts as strict-import verified", async () => {
    // Current verifier UI shows Execution profile and does not claim strict-import verification on v1/v2.
    const appSource = readFileSync("artifacts/wls-verifier/src/App.tsx", "utf8");
    expect(appSource).toContain("Execution profile");
    expect(appSource).not.toContain("WLS-CORE-STRICT-IMPORT");

    // Prospective disclosure separation: v3 carries a signed importContract distinct from profile;
    // historical v1/v2 views carry profile only and explicitly report no signed importContract.
    const v3View = (await verificationJob(
      () => createProspectiveVerificationWorker(fixtureNow),
      makeProofFile(signedFixtures.signedV3Strict2Launch2Proof),
      keyId => syntheticPins[keyId as keyof typeof syntheticPins],
      async reply => freezeProofView(reply.view),
    )) as unknown as StrictBuildProofView;
    const v2View = await verificationJob(
      () => createProspectiveVerificationWorker(fixtureNow),
      makeProofFile(signedFixtures.signedV2BuildProof),
      keyId => syntheticPins[keyId as keyof typeof syntheticPins],
      async reply => freezeProofView(reply.view),
    );

    const v3Disclosure = describeBuildDisclosure(v3View);
    const v2Disclosure = describeBuildDisclosure(v2View);

    expect(v3Disclosure).toEqual({
      executionProfile: "WLS-CORE-LAUNCH/2",
      signedImportContract: STRICT_CORE_IMPORT_V2,
      strictImportVerified: true,
      disclosureLabel: `Signed strict import contract: ${STRICT_CORE_IMPORT_V2}`,
    });
    expect(v3Disclosure?.signedImportContract).not.toBe(v3Disclosure?.executionProfile);

    expect(v2Disclosure).toEqual({
      executionProfile: "WLS-CORE/1",
      signedImportContract: null,
      strictImportVerified: false,
      disclosureLabel: "No signed strict import contract (historical v1/v2 build receipt)",
    });
  });
});
