// Standalone operator tooling: Node built-ins and GNU tar only. No NexusOS API,
// credentials, embedded approval key, trust-on-first-use or network access.
import assert from "node:assert/strict";
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { execFileSync } from "node:child_process";
import { closeSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const APPROVAL = "wls-verifier-release-approval/1";
const TRUST = "wls-verifier-release-operator-trust/1";
const DOMAIN = Buffer.from(`${APPROVAL}\0`, "utf8");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const hex = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);

// Fixed UTF-16 key ordering, UTF-8 encoding, JSON string escaping, no whitespace.
// Arrays retain order. Reject non-JSON values rather than silently dropping them.
export function canonical(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    assert(Number.isSafeInteger(value), "Only safe integer JSON numbers are supported");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  assert(object(value) && Object.getPrototypeOf(value) === Object.prototype, "Expected plain JSON");
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
}

function keys(value, expected) {
  assert(object(value), "Expected an object");
  assert.deepEqual(Object.keys(value).sort(), [...expected].sort(), "Unexpected or missing fields");
}

function origin(value) {
  assert(typeof value === "string", "Expected canonical HTTPS origin");
  const url = new URL(value);
  assert(url.protocol === "https:" && url.origin === value && !url.username && !url.password,
    "Expected canonical HTTPS origin without path, credentials or trailing slash");
  return value;
}

function revision(value) {
  assert(typeof value === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value),
    "Use the full reviewed Git commit ID");
}

function keyFromTrust(trust) {
  assert(typeof trust.approvalKeySpki === "string", "Missing approval public key");
  const der = Buffer.from(trust.approvalKeySpki, "base64");
  assert.equal(der.toString("base64"), trust.approvalKeySpki, "Noncanonical public key encoding");
  const key = createPublicKey({ key: der, format: "der", type: "spki" });
  assert.equal(key.asymmetricKeyType, "ed25519", "Approval key must be Ed25519");
  assert(key.export({ format: "der", type: "spki" }).equals(der), "Noncanonical SPKI");
  return key;
}

function validateTrust(trust) {
  keys(trust, ["schema", "canonicalOrigin", "approvalKeySpki", "pinPolicy", "currentApproval"]);
  assert.equal(trust.schema, TRUST);
  origin(trust.canonicalOrigin);
  keyFromTrust(trust);
  keys(trust.pinPolicy, ["id", "issuerPins", "liveIssuerPins"]);
  assert(typeof trust.pinPolicy.id === "string" && trust.pinPolicy.id.trim().length > 0, "Missing pin policy ID");
  assert(object(trust.pinPolicy.issuerPins) && Object.keys(trust.pinPolicy.issuerPins).length > 0,
    "Missing synthetic pin policy");
  assert(object(trust.pinPolicy.liveIssuerPins), "Missing explicit live pin policy");
  canonical(trust.pinPolicy);
  if (trust.currentApproval !== null) {
    keys(trust.currentApproval, ["sequence", "approvalSha256", "reviewedRevision"]);
    assert(Number.isSafeInteger(trust.currentApproval.sequence) && trust.currentApproval.sequence > 0,
      "Invalid current approval sequence");
    assert(hex(trust.currentApproval.approvalSha256), "Invalid current approval digest");
    revision(trust.currentApproval.reviewedRevision);
  }
}

function validateRecord(record) {
  keys(record, ["schema", "sequence", "previousApprovalSha256", "canonicalOrigin",
    "archiveSha256", "reviewedRevision", "pinPolicySha256"]);
  assert.equal(record.schema, APPROVAL);
  assert(Number.isSafeInteger(record.sequence) && record.sequence > 0, "Invalid approval sequence");
  assert(record.sequence === 1 ? record.previousApprovalSha256 === null : hex(record.previousApprovalSha256),
    "Invalid previous approval digest");
  origin(record.canonicalOrigin);
  assert(hex(record.archiveSha256) && hex(record.pinPolicySha256), "Invalid signed digest");
  revision(record.reviewedRevision);
}

function checkArchivePins(archive, pinPolicy) {
  // Read just the manifest to stdout, never extract attacker-controlled paths.
  // The very same Buffer is hashed, authenticated and inspected (no path re-open).
  const manifest = JSON.parse(execFileSync("tar", ["--extract", "--to-stdout", "--file=-", "release.json"],
    { input: archive, maxBuffer: 2 * 1024 * 1024, timeout: 10_000, stdio: ["pipe", "pipe", "pipe"],
      env: { PATH: process.env.PATH, LANG: "C", LC_ALL: "C" } }).toString("utf8"));
  assert.equal(manifest.profile, "wls-verifier-release/2", "Unexpected archive profile");
  assert.equal(canonical(manifest.issuerPins), canonical(pinPolicy.issuerPins), "Archive synthetic pins differ from policy");
  assert.equal(canonical(manifest.liveIssuerPins), canonical(pinPolicy.liveIssuerPins), "Archive live pins differ from policy");
}

export function createApproval(archive, reviewedRevision, trust, privateKeyPem) {
  validateTrust(trust);
  revision(reviewedRevision);
  checkArchivePins(archive, trust.pinPolicy);
  const privateKey = createPrivateKey(privateKeyPem);
  assert.equal(privateKey.asymmetricKeyType, "ed25519", "Approval key must be Ed25519");
  assert.equal(createPublicKey(privateKey).export({ type: "spki", format: "der" }).toString("base64"),
    trust.approvalKeySpki, "Signing key does not match the operator trust file");
  const record = {
    schema: APPROVAL,
    sequence: (trust.currentApproval?.sequence ?? 0) + 1,
    previousApprovalSha256: trust.currentApproval?.approvalSha256 ?? null,
    canonicalOrigin: trust.canonicalOrigin,
    archiveSha256: hash(archive),
    reviewedRevision,
    pinPolicySha256: hash(canonical(trust.pinPolicy)),
  };
  validateRecord(record);
  const signature = sign(null, Buffer.concat([DOMAIN, Buffer.from(canonical(record))]), privateKey).toString("base64");
  return Buffer.from(JSON.stringify({ record, signature }, null, 2) + "\n");
}

export function verifyApproval(approvalBytes, archive, trust, actualOrigin) {
  validateTrust(trust);
  assert(trust.currentApproval !== null, "No externally authenticated current approval");
  assert.equal(origin(actualOrigin), trust.canonicalOrigin, "Requested origin differs from operator trust");
  const envelope = JSON.parse(approvalBytes.toString("utf8"));
  keys(envelope, ["record", "signature"]);
  validateRecord(envelope.record);
  assert(typeof envelope.signature === "string", "Missing signature");
  const signature = Buffer.from(envelope.signature, "base64");
  assert(signature.length === 64 && signature.toString("base64") === envelope.signature, "Invalid signature encoding");
  assert(verify(null, Buffer.concat([DOMAIN, Buffer.from(canonical(envelope.record))]),
    keyFromTrust(trust), signature), "Invalid operator approval signature");
  const record = envelope.record;
  assert.equal(record.sequence, trust.currentApproval.sequence, "Superseded or unapproved sequence");
  assert.equal(hash(approvalBytes), trust.currentApproval.approvalSha256, "Not the current externally approved record");
  assert.equal(record.reviewedRevision, trust.currentApproval.reviewedRevision, "Reviewed revision differs");
  assert.equal(record.canonicalOrigin, actualOrigin, "Signed origin differs");
  assert.equal(record.pinPolicySha256, hash(canonical(trust.pinPolicy)), "Signed pin policy differs");
  assert.equal(record.archiveSha256, hash(archive), "Substituted archive bytes");
  checkArchivePins(archive, trust.pinPolicy);
  return record;
}

function readBounded(path, limit) {
  const fd = openSync(path, "r");
  try {
    const stat = fstatSync(fd);
    assert(stat.isFile() && stat.size <= limit, "Input is not a regular file or exceeds the size limit");
    const bytes = readFileSync(fd);
    assert(bytes.length <= limit, "Input exceeds the size limit");
    return bytes;
  } finally { closeSync(fd); }
}

function expectRefused(fn, expectedPattern, label) {
  let message = null;
  try {
    fn();
  } catch (error) {
    message = error instanceof Error ? error.message.split("\n")[0] : String(error);
  }
  assert(message !== null, `Expected refusal for ${label}`);
  assert(expectedPattern.test(message), `Unexpected refusal for ${label}: ${message}`);
  return message;
}

function disposableArchive(stageDir, name, pinPolicy, marker) {
  const dir = join(stageDir, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "release.json"), JSON.stringify({
    profile: "wls-verifier-release/2",
    issuerPins: pinPolicy.issuerPins,
    liveIssuerPins: pinPolicy.liveIssuerPins,
    rehearsalMarker: marker,
  }));
  return execFileSync("tar", ["--create", "--file=-", "-C", dir, "release.json"], {
    maxBuffer: 2 * 1024 * 1024,
    timeout: 10_000,
    env: { PATH: process.env.PATH, LANG: "C", LC_ALL: "C" },
  });
}

// Disposable-only out-of-band compromise recovery rehearsal. Generates fresh
// throwaway Ed25519 keys in memory, cleans up its temporary directory, never
// reads production credentials, never touches the network, and does not enact
// governance or authorise publication.
export function rehearseRecovery() {
  const workspace = mkdtempSync(join(tmpdir(), "wls-approval-recovery-rehearsal-"));
  try {
    const stageDir = join(workspace, "disposable-archives");
    const operatorChannelDir = join(workspace, "operator-authenticated-channel");
    const readerOldDir = join(workspace, "reader-old-snapshot");
    mkdirSync(stageDir, { recursive: true });
    mkdirSync(operatorChannelDir, { recursive: true });
    mkdirSync(readerOldDir, { recursive: true });

    const canonicalOrigin = "https://verifier.example.org";
    const pinPolicy = {
      id: "disposable-rehearsal-synthetic-only",
      issuerPins: { "disposable-synthetic-1": { kind: "synthetic", spki: "disposable-rehearsal-only" } },
      liveIssuerPins: {},
    };

    const oldKey = generateKeyPairSync("ed25519");
    const attackerKey = generateKeyPairSync("ed25519");
    const newKey = generateKeyPairSync("ed25519");

    const oldSpki = oldKey.publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const attackerSpki = attackerKey.publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const newSpki = newKey.publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const oldPrivatePem = oldKey.privateKey.export({ type: "pkcs8", format: "pem" });
    const newPrivatePem = newKey.privateKey.export({ type: "pkcs8", format: "pem" });

    const rev1 = "1".repeat(40);
    const revEvil = "e".repeat(40);
    const revRecovery = "2".repeat(40);

    const archiveV1 = disposableArchive(stageDir, "v1", pinPolicy, "pre-compromise-v1");
    const archiveEvil = disposableArchive(stageDir, "evil", pinPolicy, "attacker-payload");
    const archiveRecovery = disposableArchive(stageDir, "recovery", pinPolicy, "post-recovery-v2");

    // 1. Pre-compromise baseline authenticated under oldKey.
    const trustOldDraft = {
      schema: TRUST,
      canonicalOrigin,
      approvalKeySpki: oldSpki,
      pinPolicy,
      currentApproval: null,
    };
    const approval1 = createApproval(archiveV1, rev1, trustOldDraft, oldPrivatePem);
    const trustOld = {
      ...trustOldDraft,
      currentApproval: { sequence: 1, approvalSha256: hash(approval1), reviewedRevision: rev1 },
    };
    const readerOldTrustPath = join(readerOldDir, "operator-trust.json");
    writeFileSync(readerOldTrustPath, JSON.stringify(trustOld, null, 2) + "\n", { mode: 0o600 });
    const baseline = verifyApproval(approval1, archiveV1, trustOld, canonicalOrigin);
    assert.equal(baseline.sequence, 1);

    // 2. Compromised oldKey attempts to authorise its own replacement or push a release.
    const inBandRecordPayload = {
      ...JSON.parse(approval1.toString("utf8")).record,
      sequence: 2,
      previousApprovalSha256: hash(approval1),
      replacementApprovalKeySpki: attackerSpki,
    };
    const inBandRecordApproval = Buffer.from(JSON.stringify({
      record: inBandRecordPayload,
      signature: sign(null, Buffer.concat([DOMAIN, Buffer.from(canonical(inBandRecordPayload))]),
        oldKey.privateKey).toString("base64"),
    }, null, 2) + "\n");
    const inBandRecordRejected = expectRefused(
      () => verifyApproval(inBandRecordApproval, archiveV1, trustOld, canonicalOrigin),
      /Unexpected or missing fields/,
      "in-band key replacement in record",
    );

    const inBandEnvelopeApproval = Buffer.from(JSON.stringify({
      ...JSON.parse(approval1.toString("utf8")),
      replacementApprovalKeySpki: attackerSpki,
    }, null, 2) + "\n");
    const inBandEnvelopeRejected = expectRefused(
      () => verifyApproval(inBandEnvelopeApproval, archiveV1, trustOld, canonicalOrigin),
      /Unexpected or missing fields/,
      "in-band key replacement in envelope",
    );

    const evilSeq2 = createApproval(archiveEvil, revEvil, trustOld, oldPrivatePem);
    const unapprovedNextSequenceRejected = expectRefused(
      () => verifyApproval(evilSeq2, archiveEvil, trustOld, canonicalOrigin),
      /Superseded or unapproved sequence/,
      "compromised key advancing sequence without out-of-band head update",
    );

    const evilSeq1 = createApproval(archiveEvil, revEvil, trustOldDraft, oldPrivatePem);
    const competingSameSequenceRejected = expectRefused(
      () => verifyApproval(evilSeq1, archiveEvil, trustOld, canonicalOrigin),
      /Not the current externally approved record/,
      "compromised key competing at same sequence",
    );

    // 3. Out-of-band recovery: operator creates fresh trust root with newKey (sequence 1).
    const trustNewDraft = {
      schema: TRUST,
      canonicalOrigin,
      approvalKeySpki: newSpki,
      pinPolicy,
      currentApproval: null,
    };
    const oldKeyRejectedForNewTrust = expectRefused(
      () => createApproval(archiveRecovery, revRecovery, trustNewDraft, oldPrivatePem),
      /Signing key does not match/,
      "compromised old key signing under new recovery trust file",
    );

    const approvalRecovery = createApproval(archiveRecovery, revRecovery, trustNewDraft, newPrivatePem);
    const unbootstrappedNewTrustRejected = expectRefused(
      () => verifyApproval(approvalRecovery, archiveRecovery, trustNewDraft, canonicalOrigin),
      /No externally authenticated current approval/,
      "verifying recovery approval before out-of-band head activation",
    );

    const trustNew = {
      ...trustNewDraft,
      currentApproval: { sequence: 1, approvalSha256: hash(approvalRecovery), reviewedRevision: revRecovery },
    };
    const operatorChannelTrustPath = join(operatorChannelDir, "operator-trust.json");
    writeFileSync(operatorChannelTrustPath, JSON.stringify(trustNew, null, 2) + "\n", { mode: 0o600 });

    const readerAuthenticatedTrust = JSON.parse(readBounded(operatorChannelTrustPath, 1024 * 1024).toString("utf8"));
    const verifiedRecovery = verifyApproval(approvalRecovery, archiveRecovery, readerAuthenticatedTrust, canonicalOrigin);
    assert.equal(verifiedRecovery.sequence, 1);
    assert.equal(verifiedRecovery.previousApprovalSha256, null);
    assert.equal(verifiedRecovery.reviewedRevision, revRecovery);
    assert.equal(verifiedRecovery.archiveSha256, hash(archiveRecovery));

    const oldApprovalRejectedUnderNewTrust = expectRefused(
      () => verifyApproval(approval1, archiveV1, readerAuthenticatedTrust, canonicalOrigin),
      /Invalid operator approval signature/,
      "pre-compromise approval under recovered trust",
    );
    const forgedApprovalRejectedUnderNewTrust = expectRefused(
      () => verifyApproval(evilSeq1, archiveEvil, readerAuthenticatedTrust, canonicalOrigin),
      /Invalid operator approval signature/,
      "compromised-key forgery under recovered trust",
    );
    const inBandRecordRejectedUnderNewTrust = expectRefused(
      () => verifyApproval(inBandRecordApproval, archiveV1, readerAuthenticatedTrust, canonicalOrigin),
      /Unexpected or missing fields/,
      "in-band replacement record under recovered trust",
    );
    const substitutedArchiveRejectedUnderNewTrust = expectRefused(
      () => verifyApproval(approvalRecovery, archiveV1, readerAuthenticatedTrust, canonicalOrigin),
      /Substituted archive bytes/,
      "old archive substituted for recovery archive",
    );

    // 4. Old trust snapshot remains explicitly stale rather than silently upgraded.
    const staleTrustBytesBefore = readBounded(readerOldTrustPath, 1024 * 1024);
    const staleTrustShaBefore = hash(staleTrustBytesBefore);
    const staleTrustParsed = JSON.parse(staleTrustBytesBefore.toString("utf8"));

    const staleSnapshotRejectsRecovery = expectRefused(
      () => verifyApproval(approvalRecovery, archiveRecovery, staleTrustParsed, canonicalOrigin),
      /Invalid operator approval signature/,
      "old trust snapshot verifying recovery approval",
    );
    const staleTrustShaAfter = hash(readBounded(readerOldTrustPath, 1024 * 1024));
    assert.equal(staleTrustShaAfter, staleTrustShaBefore, "Old trust snapshot must not be modified");

    // Explicitly show why an un-updated offline snapshot is stale: it still accepts the
    // pre-compromise approval locally until replaced out of band.
    const offlineStaleMatch = verifyApproval(approval1, archiveV1, staleTrustParsed, canonicalOrigin);
    assert.equal(offlineStaleMatch.sequence, 1);
    assert.notEqual(staleTrustParsed.approvalKeySpki, readerAuthenticatedTrust.approvalKeySpki);
    assert.notEqual(
      staleTrustParsed.currentApproval.approvalSha256,
      readerAuthenticatedTrust.currentApproval.approvalSha256,
    );

    return {
      mode: "disposable-rehearsal-only",
      productionCredentialsUsed: false,
      governanceEnacted: false,
      published: false,
      canonicalOrigin,
      compromisedKeyCannotSelfReplace: {
        inBandRecordRejected,
        inBandEnvelopeRejected,
        unapprovedNextSequenceRejected,
        competingSameSequenceRejected,
        oldKeyRejectedForNewTrust,
      },
      outOfBandRecoveryAuthenticated: {
        unbootstrappedNewTrustRejected,
        recoveryApprovalVerified: true,
        recoverySequence: verifiedRecovery.sequence,
        recoveryPreviousApprovalSha256: verifiedRecovery.previousApprovalSha256,
        recoveryRevision: verifiedRecovery.reviewedRevision,
        oldApprovalRejectedUnderNewTrust,
        forgedApprovalRejectedUnderNewTrust,
        inBandRecordRejectedUnderNewTrust,
        substitutedArchiveRejectedUnderNewTrust,
      },
      oldTrustSnapshotRemainsExplicitlyStale: {
        staleSnapshotRejectsRecovery,
        trustFileBytesUnchanged: staleTrustShaAfter === staleTrustShaBefore,
        approvalKeyChanged: staleTrustParsed.approvalKeySpki !== readerAuthenticatedTrust.approvalKeySpki,
        headDigestChanged:
          staleTrustParsed.currentApproval.approvalSha256 !== readerAuthenticatedTrust.currentApproval.approvalSha256,
        offlineSnapshotStillMatchesPreCompromiseApproval: offlineStaleMatch.reviewedRevision === rev1,
      },
    };
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [command, ...args] = process.argv.slice(2);
    if (command === "sign" && args.length === 5) {
      const [archivePath, reviewedRevision, trustPath, keyPath, output] = args;
      const bytes = createApproval(readBounded(archivePath, 64 * 1024 * 1024), reviewedRevision,
        JSON.parse(readBounded(trustPath, 1024 * 1024)), readBounded(keyPath, 16 * 1024));
      writeFileSync(output, bytes, { flag: "wx", mode: 0o600 });
      console.log(JSON.stringify({ ...JSON.parse(bytes).record, approvalSha256: hash(bytes) }, null, 2));
      console.log("Signed only. Authenticate the new head outside NexusOS before verification or distribution.");
    } else if (command === "verify" && args.length === 4) {
      const [approvalPath, archivePath, trustPath, actualOrigin] = args;
      const record = verifyApproval(readBounded(approvalPath, 64 * 1024),
        readBounded(archivePath, 64 * 1024 * 1024), JSON.parse(readBounded(trustPath, 1024 * 1024)), actualOrigin);
      console.log(`Operator approval authenticated: sequence ${record.sequence}, revision ${record.reviewedRevision}.`);
      console.log("This does not attest host ownership, hosted bytes, live freshness or independent review quality.");
    } else if (command === "rehearse-recovery" && args.length === 0) {
      const report = rehearseRecovery();
      console.log(JSON.stringify(report, null, 2));
      console.log("Disposable out-of-band recovery rehearsal passed. No production credentials provisioned, governance enacted or release published.");
    } else {
      throw new Error("Usage: approval.mjs sign <archive.tar> <full-revision> <operator-trust.json> <private-key.pem> <new-approval.json>\n"
        + "   or: approval.mjs verify <approval.json> <archive.tar> <operator-trust.json> <canonical-https-origin>\n"
        + "   or: approval.mjs rehearse-recovery");
    }
  } catch (error) {
    // Never print input objects or private key parsing diagnostics.
    console.error(`Approval refused: ${error instanceof assert.AssertionError ? error.message.split("\n")[0] : "invalid input or operation failed"}`);
    process.exitCode = 1;
  }
}
