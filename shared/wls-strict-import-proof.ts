import {
  BUILD_LINK_MAX_BYTES,
  BUILD_LINK_SCHEMA,
  buildBlockHashInput,
  hasBuildBlockShape,
  type LinkedBuildBlock,
} from "./wls-build-link";
import {
  PORTABLE_PROGRAM_BYTES,
  PORTABLE_PROOF_BYTES,
  PortableProofError,
  portableCanonical,
  portableDigest,
  type PortablePin,
  type PortablePinResolver,
  type PortablePins,
} from "./wls-portable-proof";
import { WlsCoreExecution } from "./wls-core-runtime";
import { STRICT_CORE_IMPORT, validateStrictPortableCoreBuild } from "./wls-strict-core-import";
import { STRICT_CORE_IMPORT_V2, validateStrictPortableCoreBuildV2 } from "./wls-strict-core-import-v2";

/**
 * Prospective authenticated binding between a portable build proof (version 3)
 * and its selected strict core import contract, plus the prospective
 * `wls-build-block-link/2` block-link commitment schema.
 *
 * This module is a standalone candidate specification/implementation. It does
 * not modify Stage 1-pinned portable proof, replay, or v1 block-link files,
 * does not enable a service/editor/verifier default, and does not reinterpret
 * historical v1/v2 proofs, historical v1 block links, or local
 * source-preparation compatibility labels.
 */
export const STRICT_IMPORT_PROOF_VERSION = 3 as const;
export const STRICT_IMPORT_PROOF_DOMAIN = "NEXUS-WLS-PORTABLE-PROOF" as const;
export const STRICT_BUILD_LINK_SCHEMA = "wls-build-block-link/2" as const;
export const STRICT_BUILD_LINK_COMMITMENT_DOMAIN = "NEXUS_WLS_BUILD_LINK_V2" as const;
export const STRICT_BUILD_LINK_MAX_BYTES = BUILD_LINK_MAX_BYTES;
export const STRICT_IMPORT_CORE_PROFILES = ["WLS-CORE/1", "WLS-CORE-LAUNCH/2"] as const;
export const STRICT_IMPORT_CONTRACTS = [STRICT_CORE_IMPORT, STRICT_CORE_IMPORT_V2] as const;

export type StrictImportCoreProfile = (typeof STRICT_IMPORT_CORE_PROFILES)[number];
export type StrictImportContract = (typeof STRICT_IMPORT_CONTRACTS)[number];

export type StrictBuildProofClaim = {
  profile: StrictImportCoreProfile;
  importContract: StrictImportContract;
  inputs: [];
  programDigest: string;
  resultDigest: string;
  cycles: number;
  recordedAt: string;
  receiptTag: string;
};

export type UnsignedStrictBuildProof = {
  version: typeof STRICT_IMPORT_PROOF_VERSION;
  kind: "build";
  keyId: string;
  issuedAt: string;
  claim: StrictBuildProofClaim;
  payload: { program: string };
};

export type StrictBuildProof = UnsignedStrictBuildProof & { signature: string };

/**
 * Exact receipt fields committed by a prospective `wls-build-block-link/2`
 * block link. Binds `importContract` alongside the v1 build-link fields so a
 * block commitment cannot be substituted across strict import contracts.
 */
export type StrictBuildLinkClaim = {
  receiptTag: string;
  profile: StrictImportCoreProfile;
  importContract: StrictImportContract;
  programDigest: string;
  resultDigest: string;
  cycles: number;
  recordedAt: string;
};

export type StrictBuildBlockLink = {
  schema: typeof STRICT_BUILD_LINK_SCHEMA;
  opening: string;
  block: LinkedBuildBlock;
};

export type StrictBuildBlockLinkMatch = {
  schema: typeof STRICT_BUILD_LINK_SCHEMA;
  number: number;
  hash: string;
  commitment: string;
  importContract: StrictImportContract;
};

/**
 * Verified view of a version 3 strict-bound build proof.
 * Deliberately omits v1 `buildLinkClaim` because `wls-build-block-link/1` does
 * not commit to `importContract`; exposes `strictBuildLinkClaim` for the
 * prospective `wls-build-block-link/2` schema instead.
 */
export type StrictBuildProofView = {
  version: typeof STRICT_IMPORT_PROOF_VERSION;
  kind: "build";
  issuer: "pilot" | "synthetic";
  issuedAt: string;
  authenticity: "verified";
  integrity: "verified";
  inclusion: "not-claimed";
  freshness: "historical" | "stale";
  profile: StrictImportCoreProfile;
  importContract: StrictImportContract;
  program: string;
  resultDigest: string;
  cycles: number;
  recordedAt: string;
  receiptTag: string;
  strictBuildLinkClaim: Readonly<StrictBuildLinkClaim>;
};

export type StrictImportPolicy = {
  allowedContracts: readonly StrictImportContract[];
};

const DAY = 86_400_000;
const HEX = /^[a-f0-9]{64}$/;
const SIG_HEX = /^[a-f0-9]{128}$/;
const SPKI_HEX = /^[a-f0-9]{182}$/;
const SOURCE_COMPAT_LABEL = "WLS-CORE-PORTABLE-SOURCE/1";
const utf8 = new TextEncoder();

function requireStrictProof(value: unknown, message = "Invalid or altered portable proof."): asserts value {
  if (!value) throw new PortableProofError(message);
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const hasExactKeys = (v: unknown, keys: string): v is Record<string, unknown> =>
  isRecord(v) && Object.keys(v).sort().join(",") === keys;
const isHex = (v: unknown, regex = HEX): v is string => typeof v === "string" && regex.test(v);
const isSafeRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
const isCanonicalDate = (v: unknown): v is string =>
  typeof v === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString() === v;
const bytesFromHex = (s: string) => Uint8Array.from(s.match(/../g)!, pair => Number.parseInt(pair, 16));

export function isStrictImportCoreProfile(value: unknown): value is StrictImportCoreProfile {
  return typeof value === "string" && (STRICT_IMPORT_CORE_PROFILES as readonly string[]).includes(value);
}

export function isStrictImportContract(value: unknown): value is StrictImportContract {
  return typeof value === "string" && (STRICT_IMPORT_CONTRACTS as readonly string[]).includes(value);
}

/**
 * Exact bytes signed by the issuer P-256 key for version 3 strict-bound build proofs.
 * Both `version` (3) and `claim.importContract` are inside the signed tuple.
 */
export const strictImportProofSigningBytes = (proof: UnsignedStrictBuildProof) =>
  utf8.encode(
    portableCanonical([
      STRICT_IMPORT_PROOF_DOMAIN,
      proof.version,
      proof.kind,
      proof.keyId,
      proof.issuedAt,
      proof.claim,
    ]),
  );

function validatePolicy(policy: StrictImportPolicy): Set<StrictImportContract> {
  requireStrictProof(
    isRecord(policy) && Array.isArray(policy.allowedContracts) && policy.allowedContracts.length > 0,
    "The local strict import policy must allow at least one supported contract.",
  );
  const allowed = new Set<StrictImportContract>();
  for (const entry of policy.allowedContracts) {
    requireStrictProof(
      isStrictImportContract(entry),
      "The local strict import policy references an unsupported contract.",
    );
    allowed.add(entry);
  }
  return allowed;
}

/**
 * Explicit strict admission dispatch. Never falls back to legacy admission or
 * to an earlier strict contract version, and never executes instructions.
 */
export function validateStrictBoundProgram(
  program: string,
  profile: StrictImportCoreProfile,
  importContract: StrictImportContract,
) {
  requireStrictProof(
    isStrictImportCoreProfile(profile),
    "This WLS runtime profile is not supported for strict import binding.",
  );
  if (importContract === STRICT_CORE_IMPORT) {
    return validateStrictPortableCoreBuild(program, profile, STRICT_CORE_IMPORT);
  }
  if (importContract === STRICT_CORE_IMPORT_V2) {
    return validateStrictPortableCoreBuildV2(program, profile, STRICT_CORE_IMPORT_V2);
  }
  throw new PortableProofError("This strict import contract version is unsupported.");
}

export function parseStrictImportProof(text: string): StrictBuildProof {
  requireStrictProof(
    typeof text === "string" && text.length <= PORTABLE_PROOF_BYTES && utf8.encode(text).length <= PORTABLE_PROOF_BYTES,
    "This proof exceeds the supported size.",
  );
  let envelope: unknown;
  try {
    envelope = JSON.parse(text);
  } catch {
    throw new PortableProofError("This is not a readable portable proof.");
  }
  requireStrictProof(isRecord(envelope), "This is not a readable portable proof.");
  requireStrictProof(
    envelope.schema !== "wls-verifier-audit/1",
    "This is an audit summary, not a signed proof. Choose the .wlsproof export instead.",
  );
  if (envelope.version === 1 || envelope.version === 2) {
    throw new PortableProofError("Historical portable proof versions 1 and 2 do not authenticate a strict import contract.");
  }
  requireStrictProof(envelope.version === STRICT_IMPORT_PROOF_VERSION, "This portable proof version is unsupported.");
  requireStrictProof(envelope.kind === "build", "Strict import binding is supported for build proofs only.");
  requireStrictProof(hasExactKeys(envelope, "claim,issuedAt,keyId,kind,payload,signature,version"));

  const { claim, issuedAt, keyId, payload, signature } = envelope;
  requireStrictProof(isHex(keyId) && isCanonicalDate(issuedAt) && isHex(signature, SIG_HEX));
  requireStrictProof(
    hasExactKeys(claim, "cycles,importContract,inputs,profile,programDigest,receiptTag,recordedAt,resultDigest"),
  );
  if (claim.importContract === SOURCE_COMPAT_LABEL) {
    throw new PortableProofError("Source preparation compatibility is not a strict import contract.");
  }
  requireStrictProof(
    isStrictImportContract(claim.importContract),
    "This strict import contract version is unsupported.",
  );
  requireStrictProof(
    isStrictImportCoreProfile(claim.profile),
    "This WLS runtime profile is not supported for strict import binding.",
  );
  requireStrictProof(
    Array.isArray(claim.inputs) &&
      claim.inputs.length === 0 &&
      isSafeRange(claim.cycles, 1, 2048) &&
      isHex(claim.programDigest) &&
      isHex(claim.resultDigest) &&
      isHex(claim.receiptTag) &&
      isCanonicalDate(claim.recordedAt) &&
      claim.recordedAt <= issuedAt,
  );
  requireStrictProof(
    hasExactKeys(payload, "program") &&
      typeof payload.program === "string" &&
      payload.program.length > 0 &&
      utf8.encode(payload.program).length <= PORTABLE_PROGRAM_BYTES,
  );
  requireStrictProof(portableCanonical(envelope) === text, "Proof encoding is not canonical.");
  return envelope as StrictBuildProof;
}

/**
 * Offline verification of a version 3 strict-bound build proof against
 * already-trusted issuer pins and an optional local contract policy.
 * Enforces strict import admission without executing the program.
 */
export async function verifyStrictImportProof(
  text: string,
  pins: PortablePins | PortablePinResolver,
  now = Date.now(),
  policy?: StrictImportPolicy,
): Promise<StrictBuildProofView> {
  const allowedContracts = policy ? validatePolicy(policy) : undefined;
  const proof = parseStrictImportProof(text);

  const pin: PortablePin | undefined =
    typeof pins === "function"
      ? await pins(proof.keyId)
      : Object.prototype.hasOwnProperty.call(pins, proof.keyId)
        ? pins[proof.keyId]
        : undefined;
  requireStrictProof(pin && !pin.revoked && isHex(pin.spki, SPKI_HEX), "The issuer is not trusted by this verifier.");
  requireStrictProof(
    (await portableDigest(pin.spki)) === proof.keyId,
    "The installed trust material does not match this issuer.",
  );

  const key = await crypto.subtle.importKey(
    "spki",
    bytesFromHex(pin.spki),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const { signature, ...unsigned } = proof;
  requireStrictProof(
    await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      bytesFromHex(signature),
      strictImportProofSigningBytes(unsigned),
    ),
    "The issuer signature does not match this proof.",
  );
  requireStrictProof(
    Number.isFinite(now) &&
      isCanonicalDate(pin.notBefore) &&
      proof.issuedAt >= pin.notBefore &&
      (!pin.retiredAt || (isCanonicalDate(pin.retiredAt) && proof.issuedAt < pin.retiredAt)) &&
      Date.parse(proof.issuedAt) <= now + 300_000,
    "The proof is outside the trusted time window.",
  );
  if (allowedContracts) {
    requireStrictProof(
      allowedContracts.has(proof.claim.importContract),
      "This strict import contract is rejected by the local policy.",
    );
  }

  requireStrictProof(
    (await portableDigest(proof.payload.program)) === proof.claim.programDigest,
    "The compiled program does not match the receipt.",
  );
  let encoded: unknown;
  try {
    encoded = JSON.parse(proof.payload.program);
  } catch {
    throw new PortableProofError("The compiled program is not readable.");
  }
  requireStrictProof(
    isRecord(encoded) && encoded.profile === proof.claim.profile,
    "The compiled program profile does not match the receipt.",
  );

  try {
    validateStrictBoundProgram(proof.payload.program, proof.claim.profile, proof.claim.importContract);
  } catch {
    throw new PortableProofError("The compiled program does not satisfy the signed strict import contract.");
  }

  const strictBuildLinkClaim: Readonly<StrictBuildLinkClaim> = Object.freeze({
    receiptTag: proof.claim.receiptTag,
    profile: proof.claim.profile,
    importContract: proof.claim.importContract,
    programDigest: proof.claim.programDigest,
    resultDigest: proof.claim.resultDigest,
    cycles: proof.claim.cycles,
    recordedAt: proof.claim.recordedAt,
  });

  return Object.freeze({
    version: STRICT_IMPORT_PROOF_VERSION,
    kind: "build",
    issuer: pin.kind,
    issuedAt: proof.issuedAt,
    authenticity: "verified",
    integrity: "verified",
    inclusion: "not-claimed",
    freshness: now - Date.parse(proof.issuedAt) > 7 * DAY ? "stale" : "historical",
    profile: proof.claim.profile,
    importContract: proof.claim.importContract,
    program: proof.payload.program,
    resultDigest: proof.claim.resultDigest,
    cycles: proof.claim.cycles,
    recordedAt: proof.claim.recordedAt,
    receiptTag: proof.claim.receiptTag,
    strictBuildLinkClaim,
  });
}

function validateStrictBuildLinkClaim(claim: StrictBuildLinkClaim): void {
  requireStrictProof(
    hasExactKeys(claim, "cycles,importContract,profile,programDigest,receiptTag,recordedAt,resultDigest"),
    "Invalid strict build-link claim.",
  );
  if ((claim.importContract as string) === SOURCE_COMPAT_LABEL) {
    throw new PortableProofError("Source preparation compatibility is not a strict import contract.");
  }
  requireStrictProof(
    isStrictImportContract(claim.importContract),
    "This strict import contract version is unsupported.",
  );
  requireStrictProof(
    isStrictImportCoreProfile(claim.profile),
    "This WLS runtime profile is not supported for strict import binding.",
  );
  requireStrictProof(
    isHex(claim.receiptTag) &&
      isHex(claim.programDigest) &&
      isHex(claim.resultDigest) &&
      isSafeRange(claim.cycles, 1, 2048) &&
      isCanonicalDate(claim.recordedAt),
    "Invalid strict build-link claim.",
  );
}

/**
 * Domain-separated commitment input for `wls-build-block-link/2`.
 * Binds `importContract` alongside `receiptTag`, `opening`, `profile`,
 * `programDigest`, `resultDigest`, `cycles`, and `recordedAt` under the
 * `NEXUS_WLS_BUILD_LINK_V2` domain tag so historical v1 commitments cannot
 * collide with or substitute for strict-import commitments.
 */
export function strictBuildLinkCommitmentInput(claim: StrictBuildLinkClaim, opening: string): string {
  validateStrictBuildLinkClaim(claim);
  requireStrictProof(isHex(opening), "This is not a supported WLS block-link file.");
  return JSON.stringify([
    STRICT_BUILD_LINK_COMMITMENT_DOMAIN,
    claim.receiptTag,
    opening,
    claim.profile,
    claim.importContract,
    claim.programDigest,
    claim.resultDigest,
    claim.cycles,
    claim.recordedAt,
  ]);
}

/**
 * Candidate offline validator for `wls-build-block-link/2` files.
 * Rejects historical `wls-build-block-link/1` files, unknown schema versions,
 * non-canonical encodings, invalid block hashes, and cross-contract
 * substitutions. Not enabled in any service or verifier default.
 */
export async function checkStrictBuildBlockLink(
  text: string,
  claim: StrictBuildLinkClaim,
  policy?: StrictImportPolicy,
): Promise<StrictBuildBlockLinkMatch> {
  const allowedContracts = policy ? validatePolicy(policy) : undefined;
  validateStrictBuildLinkClaim(claim);
  if (allowedContracts) {
    requireStrictProof(
      allowedContracts.has(claim.importContract),
      "This strict import contract is rejected by the local policy.",
    );
  }
  requireStrictProof(
    typeof text === "string" &&
      text.length <= STRICT_BUILD_LINK_MAX_BYTES &&
      utf8.encode(text).length <= STRICT_BUILD_LINK_MAX_BYTES,
    "The block-link file is too large.",
  );
  let link: unknown;
  try {
    link = JSON.parse(text);
  } catch {
    throw new PortableProofError("This is not a readable WLS block-link file.");
  }
  requireStrictProof(isRecord(link), "This is not a readable WLS block-link file.");
  if (link.schema === BUILD_LINK_SCHEMA) {
    throw new PortableProofError("Historical wls-build-block-link/1 files do not bind a strict import contract.");
  }
  requireStrictProof(
    link.schema === STRICT_BUILD_LINK_SCHEMA,
    "This WLS block-link schema version is unsupported.",
  );
  requireStrictProof(
    hasExactKeys(link, "block,opening,schema") &&
      isHex(link.opening) &&
      hasBuildBlockShape(link.block) &&
      link.block.version === 2,
    "This is not a supported WLS block-link file.",
  );
  const parsed = link as StrictBuildBlockLink;
  requireStrictProof(portableCanonical(parsed) === text, "The block-link file has an unexpected encoding.");
  requireStrictProof(
    (await portableDigest(buildBlockHashInput(parsed.block))) === parsed.block.hash,
    "The block does not match its recorded hash.",
  );
  requireStrictProof(
    (await portableDigest(strictBuildLinkCommitmentInput(claim, parsed.opening))) === parsed.block.proofCommitment,
    "This block does not commit to the imported strict build proof.",
  );
  return Object.freeze({
    schema: STRICT_BUILD_LINK_SCHEMA,
    number: parsed.block.number,
    hash: parsed.block.hash,
    commitment: parsed.block.proofCommitment,
    importContract: claim.importContract,
  });
}

/**
 * Bounded pure replay for a strict-bound build proof.
 * Always re-validates the exact program against its signed `importContract`
 * before running `WlsCoreExecution`, with no fallback to legacy admission.
 */
export function executeStrictBoundBuild(
  program: string,
  profile: StrictImportCoreProfile,
  importContract: StrictImportContract,
) {
  const core = validateStrictBoundProgram(program, profile, importContract);
  const vm = new WlsCoreExecution(core).run();
  if (!vm.halted || vm.error) {
    throw new Error("Unsupported or invalid portable build instructions.");
  }
  return { cycles: vm.cycleCount, result: { output: vm.output, returned: vm.result } };
}
