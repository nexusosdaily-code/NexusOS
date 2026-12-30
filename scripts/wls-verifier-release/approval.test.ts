import { describe, it, expect } from "vitest";
import { generateKeyPairSync, createHash, sign } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
// Standalone tool intentionally remains dependency-free JavaScript.
// @ts-ignore No declarations needed for the standalone operator CLI.
import { canonical, createApproval, rehearseRecovery, verifyApproval } from "./approval.mjs";

const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const revision = "a".repeat(40);
const canonicalOrigin = "https://verifier.example.org";

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "wls-approval-test-"));
  // Disposable keys only, never read environment variables or project secrets.
  const key = generateKeyPairSync("ed25519");
  const privateKey = key.privateKey.export({ type: "pkcs8", format: "pem" });
  const trust = {
    schema: "wls-verifier-release-operator-trust/1",
    canonicalOrigin,
    approvalKeySpki: key.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    pinPolicy: { id: "disposable-synthetic-only", issuerPins: { fixture: { kind: "synthetic", spki: "test-only" } }, liveIssuerPins: {} },
    currentApproval: null as null | { sequence: number; approvalSha256: string; reviewedRevision: string },
  };
  writeFileSync(join(directory, "release.json"), JSON.stringify({
    profile: "wls-verifier-release/2", issuerPins: trust.pinPolicy.issuerPins, liveIssuerPins: {},
  }));
  const archive = execFileSync("tar", ["--create", "--file=-", "-C", directory, "release.json"]);
  const approval = createApproval(archive, revision, trust, privateKey);
  trust.currentApproval = { sequence: 1, approvalSha256: sha(approval), reviewedRevision: revision };
  return { directory, trust, archive, approval, privateKey };
}

function run(check: (f: ReturnType<typeof fixture>) => void) {
  const f = fixture();
  try { check(f); } finally { rmSync(f.directory, { recursive: true, force: true }); }
}

describe("independent release operator approval (disposable credentials)", () => {
  it("authenticates the archive, full revision, origin and exact pin decision without a server", () => run(f => {
    const record = verifyApproval(f.approval, f.archive, f.trust, canonicalOrigin);
    expect(record.reviewedRevision).toBe(revision);
    expect(record.archiveSha256).toBe(sha(f.archive));
    expect(record.pinPolicySha256).toBe(sha(canonical(f.trust.pinPolicy)));
  }));

  it("rejects substituted archive bytes, including otherwise ignored tar padding", () => run(f => {
    const changed = Buffer.from(f.archive);
    changed[changed.length - 1] ^= 1;
    expect(() => verifyApproval(f.approval, changed, f.trust, canonicalOrigin)).toThrow("Substituted archive");
  }));

  it("rejects a different origin and noncanonical origin spellings", () => run(f => {
    for (const origin of ["https://other.example.org", canonicalOrigin + "/", canonicalOrigin + "/path",
      "http://verifier.example.org", "https://user@verifier.example.org", "https://VERIFIER.example.org"]) {
      expect(() => verifyApproval(f.approval, f.archive, f.trust, origin)).toThrow();
    }
    const otherTrust = { ...f.trust, canonicalOrigin: "https://other.example.org" };
    expect(() => verifyApproval(f.approval, f.archive, otherTrust, otherTrust.canonicalOrigin)).toThrow("Signed origin");
  }));

  it("rejects all modified signed fields even when an attacker replaces the external head digest", () => run(f => {
    for (const patch of [
      { canonicalOrigin: "https://other.example.org" }, { reviewedRevision: "b".repeat(40) },
      { archiveSha256: "b".repeat(64) }, { pinPolicySha256: "b".repeat(64) },
      { sequence: 2, previousApprovalSha256: sha(f.approval) },
    ]) {
      const envelope = JSON.parse(f.approval);
      Object.assign(envelope.record, patch);
      const changed = Buffer.from(JSON.stringify(envelope));
      const trust = structuredClone(f.trust);
      trust.currentApproval!.approvalSha256 = sha(changed);
      expect(() => verifyApproval(changed, f.archive, trust, canonicalOrigin)).toThrow("signature");
    }
  }));

  it("rejects old and same-sequence competing approvals after the operator advances the head", () => run(f => {
    const nextRevision = "b".repeat(40);
    const next = createApproval(f.archive, nextRevision, f.trust, f.privateKey);
    const record = JSON.parse(next).record;
    expect(record.sequence).toBe(2);
    expect(record.previousApprovalSha256).toBe(sha(f.approval));
    expect(() => verifyApproval(next, f.archive, f.trust, canonicalOrigin)).toThrow("sequence");
    f.trust.currentApproval = { sequence: 2, approvalSha256: sha(next), reviewedRevision: nextRevision };
    expect(verifyApproval(next, f.archive, f.trust, canonicalOrigin).sequence).toBe(2);
    expect(() => verifyApproval(f.approval, f.archive, f.trust, canonicalOrigin)).toThrow("sequence");
    const alternate = createApproval(f.archive, revision, { ...f.trust,
      currentApproval: { sequence: 1, approvalSha256: sha(f.approval), reviewedRevision: revision } }, f.privateKey);
    expect(() => verifyApproval(alternate, f.archive, f.trust, canonicalOrigin)).toThrow("current externally approved");
  }));

  it("refuses an unbootstrapped trust file, changed pin policy and wrong reviewed revision", () => run(f => {
    expect(() => verifyApproval(f.approval, f.archive, { ...f.trust, currentApproval: null }, canonicalOrigin)).toThrow("No externally");
    const changed = structuredClone(f.trust);
    changed.pinPolicy.id = "unreviewed-policy";
    expect(() => verifyApproval(f.approval, f.archive, changed, canonicalOrigin)).toThrow("pin policy");
    changed.pinPolicy = f.trust.pinPolicy;
    changed.currentApproval!.reviewedRevision = "b".repeat(40);
    expect(() => verifyApproval(f.approval, f.archive, changed, canonicalOrigin)).toThrow("revision");
  }));

  it("rejects a new approval whose declared policy does not match the archive pins", () => run(f => {
    const changed = structuredClone(f.trust);
    changed.pinPolicy.liveIssuerPins = { unauthorized: {} } as never;
    expect(() => createApproval(f.archive, revision, changed, f.privateKey)).toThrow("live pins");
    changed.pinPolicy = { ...f.trust.pinPolicy, issuerPins: { other: {} } } as never;
    expect(() => createApproval(f.archive, revision, changed, f.privateKey)).toThrow("synthetic pins");
  }));

  it("checks archive pins during verification even for a signed but inconsistent policy", () => run(f => {
    // Model an authorised signer making an inconsistent decision outside the CLI.
    // Verification must still reject it, not rely solely on signing-time checks.
    const trust = structuredClone(f.trust);
    trust.pinPolicy.liveIssuerPins = { unauthorized: {} } as never;
    const envelope = JSON.parse(f.approval.toString("utf8"));
    envelope.record.pinPolicySha256 = sha(canonical(trust.pinPolicy));
    envelope.signature = sign(null, Buffer.concat([
      Buffer.from("wls-verifier-release-approval/1\0"),
      Buffer.from(canonical(envelope.record)),
    ]), f.privateKey).toString("base64");
    const approval = Buffer.from(JSON.stringify(envelope));
    trust.currentApproval!.approvalSha256 = sha(approval);
    expect(() => verifyApproval(approval, f.archive, trust, canonicalOrigin)).toThrow("live pins");
  }));

  it("rejects an untrusted signer, malformed records and unknown fields", () => run(f => {
    const other = generateKeyPairSync("ed25519");
    expect(() => createApproval(f.archive, revision, f.trust,
      other.privateKey.export({ type: "pkcs8", format: "pem" }))).toThrow("Signing key");
    const changed = { ...f.trust,
      approvalKeySpki: other.publicKey.export({ type: "spki", format: "der" }).toString("base64") };
    expect(() => verifyApproval(f.approval, f.archive, changed, canonicalOrigin)).toThrow("signature");
    for (const content of ["{}", "{", JSON.stringify({ ...JSON.parse(f.approval), key: "in-band-key" })]) {
      expect(() => verifyApproval(Buffer.from(content), f.archive, f.trust, canonicalOrigin)).toThrow();
    }
    expect(() => createApproval(f.archive, "main", f.trust, f.privateKey)).toThrow("full reviewed");
  }));

  it("runs the standalone CLI with only operator-local files and refuses overwriting approvals", () => run(f => {
    const cli = join(f.directory, "operator-approval.mjs");
    copyFileSync(resolve("scripts/wls-verifier-release/approval.mjs"), cli);
    const archive = join(f.directory, "candidate.tar"), policy = join(f.directory, "trust.json");
    const key = join(f.directory, "disposable.pem"), output = join(f.directory, "approval.json");
    writeFileSync(archive, f.archive);
    writeFileSync(key, f.privateKey, { mode: 0o600 });
    writeFileSync(policy, JSON.stringify({ ...f.trust, currentApproval: null }));
    const env = { PATH: process.env.PATH }; // No inherited NexusOS credentials.
    const signArgs = [cli, "sign", archive, revision, policy, key, output];
    expect(spawnSync(process.execPath, signArgs, { env }).status).toBe(0);
    const signed = readFileSync(output);
    writeFileSync(policy, JSON.stringify({ ...f.trust,
      currentApproval: { sequence: 1, approvalSha256: sha(signed), reviewedRevision: revision } }));
    const args = [cli, "verify", output, archive, policy, canonicalOrigin];
    expect(spawnSync(process.execPath, args, { env }).status).toBe(0);
    expect(spawnSync(process.execPath, [...args.slice(0, -1), "https://wrong.example.org"], { env }).status).toBe(1);
    expect(spawnSync(process.execPath, signArgs, { env }).status).toBe(1);
    expect(readFileSync(output)).toEqual(signed);
    mkdirSync(join(f.directory, "not-a-file"));
    expect(spawnSync(process.execPath, [cli, "verify", join(f.directory, "not-a-file"),
      archive, policy, canonicalOrigin], { env }).status).toBe(1);
  }));

  it("rehearses out-of-band compromised-key recovery with disposable credentials only", () => {
    const report = rehearseRecovery();
    expect(report.mode).toBe("disposable-rehearsal-only");
    expect(report.productionCredentialsUsed).toBe(false);
    expect(report.governanceEnacted).toBe(false);
    expect(report.published).toBe(false);
    expect(report.compromisedKeyCannotSelfReplace).toEqual({
      inBandRecordRejected: expect.stringContaining("Unexpected or missing fields"),
      inBandEnvelopeRejected: expect.stringContaining("Unexpected or missing fields"),
      unapprovedNextSequenceRejected: expect.stringContaining("Superseded or unapproved sequence"),
      competingSameSequenceRejected: expect.stringContaining("Not the current externally approved record"),
      oldKeyRejectedForNewTrust: expect.stringContaining("Signing key does not match"),
    });
    expect(report.outOfBandRecoveryAuthenticated).toEqual({
      unbootstrappedNewTrustRejected: expect.stringContaining("No externally authenticated current approval"),
      recoveryApprovalVerified: true,
      recoverySequence: 1,
      recoveryPreviousApprovalSha256: null,
      recoveryRevision: "2".repeat(40),
      oldApprovalRejectedUnderNewTrust: expect.stringContaining("Invalid operator approval signature"),
      forgedApprovalRejectedUnderNewTrust: expect.stringContaining("Invalid operator approval signature"),
      inBandRecordRejectedUnderNewTrust: expect.stringContaining("Unexpected or missing fields"),
      substitutedArchiveRejectedUnderNewTrust: expect.stringContaining("Substituted archive bytes"),
    });
    expect(report.oldTrustSnapshotRemainsExplicitlyStale).toEqual({
      staleSnapshotRejectsRecovery: expect.stringContaining("Invalid operator approval signature"),
      trustFileBytesUnchanged: true,
      approvalKeyChanged: true,
      headDigestChanged: true,
      offlineSnapshotStillMatchesPreCompromiseApproval: true,
    });
  });

  it("runs standalone CLI rehearse-recovery and keeps old trust snapshots explicitly stale", () => run(f => {
    const cli = join(f.directory, "operator-approval.mjs");
    copyFileSync(resolve("scripts/wls-verifier-release/approval.mjs"), cli);
    const env = { PATH: process.env.PATH }; // No inherited NexusOS credentials.

    const rehearsal = spawnSync(process.execPath, [cli, "rehearse-recovery"], { env, encoding: "utf8" });
    expect(rehearsal.status).toBe(0);
    expect(rehearsal.stdout).toContain("Disposable out-of-band recovery rehearsal passed.");
    const parsedReport = JSON.parse(rehearsal.stdout.slice(0, rehearsal.stdout.lastIndexOf("\nDisposable")));
    expect(parsedReport.mode).toBe("disposable-rehearsal-only");
    expect(parsedReport.oldTrustSnapshotRemainsExplicitlyStale.trustFileBytesUnchanged).toBe(true);
    expect(spawnSync(process.execPath, [cli, "rehearse-recovery", "unexpected"], { env }).status).toBe(1);

    // End-to-end CLI check: separate reader old snapshot vs operator out-of-band channel.
    const readerOldDir = join(f.directory, "reader-old");
    const operatorChannelDir = join(f.directory, "operator-channel");
    const downloadsDir = join(f.directory, "downloads");
    mkdirSync(readerOldDir);
    mkdirSync(operatorChannelDir);
    mkdirSync(downloadsDir);

    const archiveV1Path = join(downloadsDir, "v1.tar");
    const approvalV1Path = join(downloadsDir, "approval-v1.json");
    const oldTrustPath = join(readerOldDir, "operator-trust.json");
    writeFileSync(archiveV1Path, f.archive);
    writeFileSync(approvalV1Path, f.approval);
    writeFileSync(oldTrustPath, JSON.stringify(f.trust, null, 2) + "\n");
    const oldTrustBytesBefore = readFileSync(oldTrustPath);

    // Operator generates a fresh disposable replacement key and signs a recovery approval.
    const newKey = generateKeyPairSync("ed25519");
    const newKeyPath = join(operatorChannelDir, "new-disposable.pem");
    const newTrustDraftPath = join(operatorChannelDir, "operator-trust-draft.json");
    const newTrustPath = join(operatorChannelDir, "operator-trust.json");
    const recoveryApprovalPath = join(downloadsDir, "approval-recovery.json");
    const recoveryRevision = "c".repeat(40);
    writeFileSync(newKeyPath, newKey.privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    const newTrustBase = {
      ...f.trust,
      approvalKeySpki: newKey.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
      currentApproval: null,
    };
    writeFileSync(newTrustDraftPath, JSON.stringify(newTrustBase, null, 2) + "\n");

    // Compromised old key cannot sign against the new recovery trust file.
    const oldKeyPath = join(f.directory, "old-disposable.pem");
    writeFileSync(oldKeyPath, f.privateKey, { mode: 0o600 });
    expect(spawnSync(process.execPath, [
      cli, "sign", archiveV1Path, recoveryRevision, newTrustDraftPath, oldKeyPath, recoveryApprovalPath,
    ], { env }).status).toBe(1);

    // Fresh new key signs the recovery approval, but draft trust (null head) still fails verify.
    expect(spawnSync(process.execPath, [
      cli, "sign", archiveV1Path, recoveryRevision, newTrustDraftPath, newKeyPath, recoveryApprovalPath,
    ], { env }).status).toBe(0);
    expect(spawnSync(process.execPath, [
      cli, "verify", recoveryApprovalPath, archiveV1Path, newTrustDraftPath, canonicalOrigin,
    ], { env }).status).toBe(1);

    // Operator publishes authenticated new trust snapshot through the separately controlled channel.
    const recoveryBytes = readFileSync(recoveryApprovalPath);
    writeFileSync(newTrustPath, JSON.stringify({
      ...newTrustBase,
      currentApproval: { sequence: 1, approvalSha256: sha(recoveryBytes), reviewedRevision: recoveryRevision },
    }, null, 2) + "\n");

    // Reader using separately authenticated trust accepts recovery approval and rejects old approval.
    expect(spawnSync(process.execPath, [
      cli, "verify", recoveryApprovalPath, archiveV1Path, newTrustPath, canonicalOrigin,
    ], { env }).status).toBe(0);
    expect(spawnSync(process.execPath, [
      cli, "verify", approvalV1Path, archiveV1Path, newTrustPath, canonicalOrigin,
    ], { env }).status).toBe(1);

    // Reader still holding old trust snapshot rejects recovery approval without mutating the file,
    // and remains explicitly stale (still matching only the pre-compromise approval offline).
    expect(spawnSync(process.execPath, [
      cli, "verify", recoveryApprovalPath, archiveV1Path, oldTrustPath, canonicalOrigin,
    ], { env }).status).toBe(1);
    expect(readFileSync(oldTrustPath)).toEqual(oldTrustBytesBefore);
    expect(spawnSync(process.execPath, [
      cli, "verify", approvalV1Path, archiveV1Path, oldTrustPath, canonicalOrigin,
    ], { env }).status).toBe(0);
  }));
});

const CANARY_SECRETS = {
  SESSION_SECRET: "disposable-canary-session-secret",
  WLS_LIVE_ISSUER_SEED: "disposable-canary-live-issuer-seed",
  DATABASE_URL: "postgresql://canary:canary@127.0.0.1:1/disposable",
  BTCPay: "disposable-canary-btcpay-token",
  COINOS_TOKEN: "disposable-canary-coinos-token",
  GITHUB_PERSONAL_ACCESS_TOKEN: "disposable-canary-github-token",
};

function ustarHeader(name: string, size: number, typeflag = "0", linkname = ""): Buffer {
  const buf = Buffer.alloc(512, 0);
  buf.write(name, 0, 100, "utf8");
  buf.write("0000644\0", 100, 8, "ascii");
  buf.write("0000000\0", 108, 8, "ascii");
  buf.write("0000000\0", 116, 8, "ascii");
  buf.write(size.toString(8).padStart(11, "0") + "\0", 124, 12, "ascii");
  buf.write("00000000000\0", 136, 12, "ascii");
  buf.write("        ", 148, 8, "ascii");
  buf.write(typeflag, 156, 1, "ascii");
  buf.write(linkname, 157, 100, "utf8");
  buf.write("ustar\0", 257, 6, "ascii");
  buf.write("00", 263, 2, "ascii");
  let checksum = 0;
  for (let i = 0; i < 512; i++) checksum += buf[i];
  buf.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
  return buf;
}

function tarEntry(name: string, content: string | Buffer = Buffer.alloc(0), typeflag = "0", linkname = ""): Buffer {
  const data = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  const header = ustarHeader(name, typeflag === "0" ? data.length : 0, typeflag, linkname);
  if (typeflag !== "0" || data.length === 0) return header;
  const pad = (512 - (data.length % 512)) % 512;
  return Buffer.concat([header, data, Buffer.alloc(pad, 0)]);
}

function tarArchive(entries: Buffer[]): Buffer {
  return Buffer.concat([...entries, Buffer.alloc(1024, 0)]);
}

function validManifestJson(pinPolicy: { issuerPins: Record<string, unknown>; liveIssuerPins: Record<string, unknown> }): string {
  return JSON.stringify({
    profile: "wls-verifier-release/2",
    issuerPins: pinPolicy.issuerPins,
    liveIssuerPins: pinPolicy.liveIssuerPins,
  });
}

// Forge a syntactically and cryptographically valid approval envelope for a hostile archive
// so verifyApproval reaches checkArchivePins rather than stopping at archiveSha256 mismatch.
function signRawApprovalForHostileArchive(
  hostileArchive: Buffer,
  baseTrust: ReturnType<typeof fixture>["trust"],
  privateKey: string | Buffer,
) {
  const record = {
    schema: "wls-verifier-release-approval/1",
    sequence: 1,
    previousApprovalSha256: null,
    canonicalOrigin,
    archiveSha256: sha(hostileArchive),
    reviewedRevision: revision,
    pinPolicySha256: sha(canonical(baseTrust.pinPolicy)),
  };
  const signature = sign(
    null,
    Buffer.concat([Buffer.from("wls-verifier-release-approval/1\0"), Buffer.from(canonical(record))]),
    privateKey,
  ).toString("base64");
  const approval = Buffer.from(JSON.stringify({ record, signature }, null, 2) + "\n");
  const trust = {
    ...structuredClone(baseTrust),
    currentApproval: { sequence: 1, approvalSha256: sha(approval), reviewedRevision: revision },
  };
  return { approval, trust };
}

function installFakeTar(binDir: string, scriptBody: string) {
  mkdirSync(binDir, { recursive: true });
  const tarPath = join(binDir, "tar");
  writeFileSync(tarPath, `#!${process.execPath}\n${scriptBody}\n`, { mode: 0o755 });
  chmodSync(tarPath, 0o755);
  return tarPath;
}

function runHostileCliCheck(
  f: ReturnType<typeof fixture>,
  hostileArchive: Buffer,
  options: { extraPathPrefix?: string } = {},
) {
  const caseDir = mkdtempSync(join(f.directory, "hostile-case-"));
  const workDir = join(caseDir, "work");
  mkdirSync(workDir, { recursive: true });

  const cli = join(caseDir, "operator-approval.mjs");
  copyFileSync(resolve("scripts/wls-verifier-release/approval.mjs"), cli);

  const archivePath = join(caseDir, "hostile.tar");
  const draftTrustPath = join(caseDir, "trust-draft.json");
  const keyPath = join(caseDir, "disposable.pem");
  const outApprovalPath = join(caseDir, "new-approval.json");
  const forgedApprovalPath = join(caseDir, "forged-approval.json");
  const verifyTrustPath = join(caseDir, "trust-verify.json");

  writeFileSync(archivePath, hostileArchive);
  writeFileSync(draftTrustPath, JSON.stringify({ ...f.trust, currentApproval: null }));
  writeFileSync(keyPath, f.privateKey, { mode: 0o600 });

  const forged = signRawApprovalForHostileArchive(hostileArchive, f.trust, f.privateKey);
  writeFileSync(forgedApprovalPath, forged.approval);
  writeFileSync(verifyTrustPath, JSON.stringify(forged.trust));

  const envPath = options.extraPathPrefix
    ? `${options.extraPathPrefix}:${process.env.PATH}`
    : process.env.PATH;
  const env = { PATH: envPath, ...CANARY_SECRETS };

  const signRun = spawnSync(
    process.execPath,
    [cli, "sign", archivePath, revision, draftTrustPath, keyPath, outApprovalPath],
    { cwd: workDir, env, encoding: "utf8" },
  );
  const verifyRun = spawnSync(
    process.execPath,
    [cli, "verify", forgedApprovalPath, archivePath, verifyTrustPath, canonicalOrigin],
    { cwd: workDir, env, encoding: "utf8" },
  );

  return {
    caseDir,
    workDir,
    outApprovalPath,
    signRun,
    verifyRun,
    forged,
    extractedEntries: readdirSync(workDir),
    caseEntriesAfter: readdirSync(caseDir).sort(),
  };
}

describe("hostile archive resilience for verifier approval checks (fast suite)", () => {
  it("rejects duplicate release.json entries without extracting files", () => run(f => {
    const manifest = validManifestJson(f.trust.pinPolicy);
    const conflictingManifest = JSON.stringify({
      profile: "wls-verifier-release/2",
      issuerPins: { attacker: { kind: "synthetic", spki: "forged" } },
      liveIssuerPins: {},
    });

    for (const hostile of [
      tarArchive([tarEntry("release.json", manifest), tarEntry("release.json", manifest)]),
      tarArchive([tarEntry("release.json", manifest), tarEntry("release.json", conflictingManifest)]),
    ]) {
      const draftTrust = { ...f.trust, currentApproval: null };
      expect(() => createApproval(hostile, revision, draftTrust, f.privateKey)).toThrow();
      const forged = signRawApprovalForHostileArchive(hostile, f.trust, f.privateKey);
      expect(() => verifyApproval(forged.approval, hostile, forged.trust, canonicalOrigin)).toThrow();

      const cli = runHostileCliCheck(f, hostile);
      expect(cli.signRun.status).toBe(1);
      expect(cli.verifyRun.status).toBe(1);
      expect(cli.signRun.stderr).toContain("Approval refused:");
      expect(cli.verifyRun.stderr).toContain("Approval refused:");
      expect(existsSync(cli.outApprovalPath)).toBe(false);
      expect(cli.extractedEntries).toEqual([]);
    }
  }));

  it("rejects symlink, hardlink and traversal members without reading targets or extracting files", () => run(f => {
    const manifest = validManifestJson(f.trust.pinPolicy);
    const localTarget = join(f.directory, "local-valid-manifest.json");
    writeFileSync(localTarget, manifest);
    const absoluteEscapePath = join(f.directory, "should-not-be-extracted.txt");

    const hostileArchives = [
      // Symlink release.json pointing to an existing readable local file with a valid manifest
      tarArchive([tarEntry("release.json", "", "2", localTarget)]),
      // Hardlink release.json pointing to another regular member containing a valid manifest
      tarArchive([tarEntry("other.json", manifest), tarEntry("release.json", "", "1", "other.json")]),
      // Traversal paths instead of release.json
      tarArchive([tarEntry("../release.json", manifest)]),
      tarArchive([tarEntry("/release.json", manifest)]),
      tarArchive([tarEntry("nested/../../release.json", manifest)]),
      // Traversal + symlink payload members alongside a symlinked release.json
      tarArchive([
        tarEntry("../escaped-from-tar.txt", "hostile-payload"),
        tarEntry(absoluteEscapePath, "hostile-absolute-payload"),
        tarEntry("evil-link", "", "2", "/etc/passwd"),
        tarEntry("release.json", "", "2", localTarget),
      ]),
    ];

    for (const hostile of hostileArchives) {
      const draftTrust = { ...f.trust, currentApproval: null };
      expect(() => createApproval(hostile, revision, draftTrust, f.privateKey)).toThrow();
      const forged = signRawApprovalForHostileArchive(hostile, f.trust, f.privateKey);
      expect(() => verifyApproval(forged.approval, hostile, forged.trust, canonicalOrigin)).toThrow();

      const cli = runHostileCliCheck(f, hostile);
      expect(cli.signRun.status).toBe(1);
      expect(cli.verifyRun.status).toBe(1);
      expect(existsSync(cli.outApprovalPath)).toBe(false);
      expect(cli.extractedEntries).toEqual([]);
      expect(existsSync(join(cli.caseDir, "escaped-from-tar.txt"))).toBe(false);
      expect(existsSync(join(cli.caseDir, "release.json"))).toBe(false);
      expect(existsSync(absoluteEscapePath)).toBe(false);
    }
  }));

  it("rejects malformed and truncated tar streams, including truncated streams after a complete release.json", () => run(f => {
    const manifest = validManifestJson(f.trust.pinPolicy);

    // Corrupted header checksum
    const badChecksum = tarArchive([tarEntry("release.json", manifest)]);
    badChecksum[150] ^= 0xff;

    // Truncated release.json payload (header declares 4096 bytes, only 32 bytes present)
    const truncatedPayload = Buffer.concat([
      ustarHeader("release.json", 4096, "0"),
      Buffer.from(manifest.slice(0, 32), "utf8"),
    ]);

    // Complete valid release.json followed by a truncated second member (partial manifest output on EOF)
    const truncatedAfterValidManifest = Buffer.concat([
      tarEntry("release.json", manifest),
      tarEntry("site/index.html", "<!doctype html><html></html>").subarray(0, 520),
    ]);

    // Truncated gzip stream
    const truncatedGzip = gzipSync(tarArchive([tarEntry("release.json", manifest)])).subarray(0, 24);

    const malformedStreams = [
      Buffer.alloc(0),
      Buffer.from("not a tar archive at all\n", "utf8"),
      badChecksum,
      ustarHeader("release.json", 128).subarray(0, 200),
      truncatedPayload,
      truncatedAfterValidManifest,
      truncatedGzip,
    ];

    for (const hostile of malformedStreams) {
      const draftTrust = { ...f.trust, currentApproval: null };
      expect(() => createApproval(hostile, revision, draftTrust, f.privateKey)).toThrow();
      const forged = signRawApprovalForHostileArchive(hostile, f.trust, f.privateKey);
      expect(() => verifyApproval(forged.approval, hostile, forged.trust, canonicalOrigin)).toThrow();

      const cli = runHostileCliCheck(f, hostile);
      expect(cli.signRun.status).toBe(1);
      expect(cli.verifyRun.status).toBe(1);
      expect(existsSync(cli.outApprovalPath)).toBe(false);
      expect(cli.extractedEntries).toEqual([]);
    }
  }));

  it("rejects an oversized release.json entry exceeding the 2 MiB output limit without extracting files", () => run(f => {
    const oversizedManifest = JSON.stringify({
      profile: "wls-verifier-release/2",
      issuerPins: f.trust.pinPolicy.issuerPins,
      liveIssuerPins: f.trust.pinPolicy.liveIssuerPins,
      padding: "x".repeat(2 * 1024 * 1024 + 64 * 1024),
    });
    const hostile = tarArchive([tarEntry("release.json", oversizedManifest)]);
    const draftTrust = { ...f.trust, currentApproval: null };
    expect(() => createApproval(hostile, revision, draftTrust, f.privateKey)).toThrow();
    const forged = signRawApprovalForHostileArchive(hostile, f.trust, f.privateKey);
    expect(() => verifyApproval(forged.approval, hostile, forged.trust, canonicalOrigin)).toThrow();

    const cli = runHostileCliCheck(f, hostile);
    expect(cli.signRun.status).toBe(1);
    expect(cli.verifyRun.status).toBe(1);
    expect(existsSync(cli.outApprovalPath)).toBe(false);
    expect(cli.extractedEntries).toEqual([]);
  }));

  it("rejects partial manifest output on tar output-limit or nonzero exit and strips inherited credentials", () => run(f => {
    const manifest = validManifestJson(f.trust.pinPolicy);

    // 1. Tar writes complete valid manifest JSON then exits nonzero (2).
    const exitBinDir = join(f.directory, "fake-tar-exit");
    const exitRecordPath = join(f.directory, "tar-exit-env.json");
    installFakeTar(
      exitBinDir,
      `
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(exitRecordPath)}, JSON.stringify({ env: process.env, argv: process.argv.slice(2) }));
process.stdout.write(${JSON.stringify(manifest)});
process.exit(2);
      `,
    );
    const exitCli = runHostileCliCheck(f, f.archive, { extraPathPrefix: exitBinDir });
    expect(exitCli.signRun.status).toBe(1);
    expect(exitCli.verifyRun.status).toBe(1);
    expect(existsSync(exitCli.outApprovalPath)).toBe(false);
    expect(exitCli.extractedEntries).toEqual([]);
    const exitCapture = JSON.parse(readFileSync(exitRecordPath, "utf8"));
    expect(exitCapture.env.LANG).toBe("C");
    expect(exitCapture.env.LC_ALL).toBe("C");
    for (const secretKey of Object.keys(CANARY_SECRETS)) {
      expect(exitCapture.env).not.toHaveProperty(secretKey);
    }

    // 2. Tar writes complete valid manifest JSON followed by > 2 MiB whitespace (output-limit).
    const overflowBinDir = join(f.directory, "fake-tar-overflow");
    const overflowRecordPath = join(f.directory, "tar-overflow-env.json");
    installFakeTar(
      overflowBinDir,
      `
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(overflowRecordPath)}, JSON.stringify({ env: process.env }));
process.stdout.write(${JSON.stringify(manifest)});
const chunk = Buffer.alloc(256 * 1024, 0x20);
for (let i = 0; i < 12; i++) process.stdout.write(chunk);
      `,
    );
    const overflowCli = runHostileCliCheck(f, f.archive, { extraPathPrefix: overflowBinDir });
    expect(overflowCli.signRun.status).toBe(1);
    expect(overflowCli.verifyRun.status).toBe(1);
    expect(existsSync(overflowCli.outApprovalPath)).toBe(false);
    expect(overflowCli.extractedEntries).toEqual([]);
    const overflowCapture = JSON.parse(readFileSync(overflowRecordPath, "utf8"));
    expect(overflowCapture.env.LANG).toBe("C");
    expect(overflowCapture.env.LC_ALL).toBe("C");
    for (const secretKey of Object.keys(CANARY_SECRETS)) {
      expect(overflowCapture.env).not.toHaveProperty(secretKey);
    }
  }));
});

// Resource-heavy and real-deadline probes are isolated from ordinary fast tests.
// Run explicitly with: WLS_APPROVAL_HOSTILE_PROBES=1 npx vitest run scripts/wls-verifier-release/approval.test.ts
describe.runIf(process.env.WLS_APPROVAL_HOSTILE_PROBES === "1")(
  "hostile archive resilience: isolated resource-heavy & timeout probes",
  () => {
    it("aborts stalled tar checks at the 10s time limit without accepting flushed manifest output or leaking credentials", () => run(f => {
      const manifest = validManifestJson(f.trust.pinPolicy);
      const stallBinDir = join(f.directory, "fake-tar-stall");
      const recordPath = join(f.directory, "tar-stall-record.json");
      installFakeTar(
        stallBinDir,
        `
import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(recordPath)}, JSON.stringify({ pid: process.pid, env: process.env }) + "\\n");
process.stdout.write(${JSON.stringify(manifest)});
setTimeout(() => {}, 30_000);
        `,
      );

      const started = Date.now();
      const cli = runHostileCliCheck(f, f.archive, { extraPathPrefix: stallBinDir });
      const elapsedMs = Date.now() - started;

      expect(cli.signRun.status).toBe(1);
      expect(cli.verifyRun.status).toBe(1);
      expect(cli.signRun.stderr).toContain("Approval refused:");
      expect(cli.verifyRun.stderr).toContain("Approval refused:");
      expect(existsSync(cli.outApprovalPath)).toBe(false);
      expect(cli.extractedEntries).toEqual([]);

      // Two 10s timeouts (sign + verify) must fire well before two 30s sleeps.
      expect(elapsedMs).toBeGreaterThanOrEqual(18_000);
      expect(elapsedMs).toBeLessThan(35_000);

      const records = readFileSync(recordPath, "utf8").trim().split("\n").map(line => JSON.parse(line));
      expect(records).toHaveLength(2);
      for (const rec of records) {
        expect(rec.env.LANG).toBe("C");
        expect(rec.env.LC_ALL).toBe("C");
        for (const secretKey of Object.keys(CANARY_SECRETS)) {
          expect(rec.env).not.toHaveProperty(secretKey);
        }
        // Confirm the stalled tar child was actually terminated and not left running.
        expect(() => process.kill(rec.pid, 0)).toThrow();
      }
    }), 45_000);

    it("rejects a tiny gzip-compressed tar bomb whose release.json expands past 2 MiB", () => run(f => {
      const bombManifest = JSON.stringify({
        profile: "wls-verifier-release/2",
        issuerPins: f.trust.pinPolicy.issuerPins,
        liveIssuerPins: f.trust.pinPolicy.liveIssuerPins,
        bomb: "A".repeat(4 * 1024 * 1024),
      });
      const compressedBomb = gzipSync(tarArchive([tarEntry("release.json", bombManifest)]));
      expect(compressedBomb.length).toBeLessThan(32 * 1024);

      const draftTrust = { ...f.trust, currentApproval: null };
      expect(() => createApproval(compressedBomb, revision, draftTrust, f.privateKey)).toThrow();
      const forged = signRawApprovalForHostileArchive(compressedBomb, f.trust, f.privateKey);
      expect(() => verifyApproval(forged.approval, compressedBomb, forged.trust, canonicalOrigin)).toThrow();

      const cli = runHostileCliCheck(f, compressedBomb);
      expect(cli.signRun.status).toBe(1);
      expect(cli.verifyRun.status).toBe(1);
      expect(existsSync(cli.outApprovalPath)).toBe(false);
      expect(cli.extractedEntries).toEqual([]);
    }), 20_000);

    it("rejects an archive file exceeding the 64 MiB CLI readBounded limit before invoking tar", () => run(f => {
      const caseDir = mkdtempSync(join(f.directory, "oversized-file-"));
      const workDir = join(caseDir, "work");
      mkdirSync(workDir, { recursive: true });

      const cli = join(caseDir, "operator-approval.mjs");
      copyFileSync(resolve("scripts/wls-verifier-release/approval.mjs"), cli);

      const tarInvokedMarker = join(caseDir, "tar-was-invoked");
      const binDir = join(caseDir, "bin");
      installFakeTar(
        binDir,
        `
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(tarInvokedMarker)}, "invoked");
process.exit(0);
        `,
      );

      const hugeArchivePath = join(caseDir, "huge.tar");
      writeFileSync(hugeArchivePath, Buffer.alloc(0));
      truncateSync(hugeArchivePath, 64 * 1024 * 1024 + 512);

      const draftTrustPath = join(caseDir, "trust-draft.json");
      const verifyTrustPath = join(caseDir, "trust-verify.json");
      const keyPath = join(caseDir, "disposable.pem");
      const approvalPath = join(caseDir, "approval.json");
      const outApprovalPath = join(caseDir, "new-approval.json");
      writeFileSync(draftTrustPath, JSON.stringify({ ...f.trust, currentApproval: null }));
      writeFileSync(verifyTrustPath, JSON.stringify(f.trust));
      writeFileSync(keyPath, f.privateKey, { mode: 0o600 });
      writeFileSync(approvalPath, f.approval);

      const env = { PATH: `${binDir}:${process.env.PATH}`, ...CANARY_SECRETS };
      const signRun = spawnSync(
        process.execPath,
        [cli, "sign", hugeArchivePath, revision, draftTrustPath, keyPath, outApprovalPath],
        { cwd: workDir, env, encoding: "utf8" },
      );
      const verifyRun = spawnSync(
        process.execPath,
        [cli, "verify", approvalPath, hugeArchivePath, verifyTrustPath, canonicalOrigin],
        { cwd: workDir, env, encoding: "utf8" },
      );

      expect(signRun.status).toBe(1);
      expect(verifyRun.status).toBe(1);
      expect(existsSync(outApprovalPath)).toBe(false);
      expect(existsSync(tarInvokedMarker)).toBe(false);
      expect(readdirSync(workDir)).toEqual([]);
    }), 20_000);
  },
);
