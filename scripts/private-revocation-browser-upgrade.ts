/** Opt-in synthetic version transition; never accepts or copies a user profile. */
import assert from "node:assert/strict";
import { constants } from "node:fs";
import { access, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { build } from "esbuild";
import { launchRevocationProfile, BrowserCleanupUnverified } from "./private-revocation-browser-process";
import { call, denied, mountRevocationFixture, quiet, type RevocationFixture } from "./private-revocation-browser-harness";
import { publicKeyPin } from "./private-client-trust";
import { openFrame, verifyAcceptance, type DeliveryPolicy } from "./private-revocation-delivery-protocol";
import { UnsafeAcknowledgedRevocation } from "./private-revocation-browser-crashes";

export type UpgradeOptions = { engine: "chromium" | "firefox" | "webkit"; from: string; via: string; to: string };
type Session = Awaited<ReturnType<typeof launchRevocationProfile>>;
export type UpgradeSnapshot = { status: any; checkpoint: number[] };

export function parseUpgradeArgs(args: string[]): UpgradeOptions {
  const [engine, fromFlag, from, viaFlag, via, toFlag, to] = args;
  assert.ok(args.length === 7 && ["chromium", "firefox", "webkit"].includes(engine) &&
    fromFlag === "--from" && viaFlag === "--via" && toFlag === "--to" && from && via && to &&
    isAbsolute(from) && isAbsolute(via) && isAbsolute(to),
  "Use chromium|firefox|webkit --from /absolute/older-executable --via /absolute/middle-executable " +
    "--to /absolute/newer-executable; all three versions required");
  return { engine: engine as UpgradeOptions["engine"], from, via, to };
}

/** Only measured, numeric browser versions are reportable; no arbitrary path/error text. */
export function requireUpgradeVersions(from: string, to: string) {
  const valid = (v: string) => /^\d+(?:\.\d+){1,3}$/.test(v);
  assert.ok(valid(from) && valid(to), "Unrecognised measured browser version");
  const a = from.split(".").map(Number), b = to.split(".").map(Number);
  let order = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((b[i] ?? 0) !== (a[i] ?? 0)) { order = (b[i] ?? 0) > (a[i] ?? 0) ? 1 : -1; break; }
  }
  assert.equal(order, 1, "Two distinct ascending versions of the same engine are required");
}

export function requireAcknowledgedUpgrade(
  pins: [string, string], restoredPins: [string, string],
  before: [UpgradeSnapshot, UpgradeSnapshot], after: [UpgradeSnapshot, UpgradeSnapshot],
) {
  try {
    assert.deepEqual(restoredPins, pins);
    assert.deepEqual(after, before);
    assert.equal(after[0].status.accepted, true);
    assert.equal(after[1].status.revoked, true);
    assert.equal(after[0].status.cleanupHistoryUncertain, true);
    assert.equal(after[0].status.cleanupFailures, 0);
  } catch { throw new UnsafeAcknowledgedRevocation(); }
}

export async function captureUpgradeState(fixture: RevocationFixture): Promise<UpgradeSnapshot> {
  const status = await call(fixture, "status"), storage = await call(fixture, "storageProbe");
  assert.equal(storage.keyExportRefused && storage.signingExportRefused, true);
  assert.equal(status.privateKeysExtractable || status.localKeyExtractable, false);
  await quiet(fixture);
  return { status, checkpoint: storage.checkpoint };
}

/**
 * Dependencies are injectable for orchestration refusal controls only. The CLI
 * always uses the real owned-process lifecycle and native-WebCrypto fixture.
 */
export async function runRevocationUpgrade(options: UpgradeOptions, dependencies = {
  launch: launchRevocationProfile, mount: mountRevocationFixture, capture: captureUpgradeState,
}) {
  const { engine } = options;
  const roles = ["from", "via", "to"] as const;
  // Check all roles independently, without running a browser or reading a profile.
  const missing: string[] = [];
  for (const role of roles) {
    try {
      assert.ok(isAbsolute(options[role]));
      await access(options[role], constants.R_OK | constants.X_OK);
      assert.equal((await stat(options[role])).isFile(), true);
    } catch { missing.push(role); }
  }
  if (missing.length) {
    console.error(`${engine} upgrade: FAIL (${missing.join(" and ")} version executable unavailable; no version-transition coverage)`);
    return false;
  }
  if (new Set(await Promise.all(roles.map(role => realpath(options[role])))).size !== 3) {
    console.error(`${engine} upgrade: FAIL (three distinct version executables required; no version-transition coverage)`);
    return false;
  }
  let root: string | undefined, stage = "fixture build", cleanupSafe = true, passed = false;
  const versions: string[] = [];
  const sessions: Session[] = [], pids = new Set<number>();
  async function profile(prefix: string) {
    const path = await mkdtemp(join(root!, prefix));
    assert.equal((await stat(path)).mode & 0o777, 0o700);
    return path;
  }
  async function launch(executable: string, path: string) {
    let session: Session;
    try { session = await dependencies.launch(executable, path, engine); }
    catch (error) {
      // Preserve this independently when restoration is classified UNSAFE below.
      if (error instanceof BrowserCleanupUnverified) cleanupSafe = false;
      throw error;
    }
    sessions.push(session);
    assert.equal(pids.has(session.pid), false, "Every launch must own a fresh native PID");
    pids.add(session.pid);
    return session;
  }
  try {
    assert.equal(process.platform, "linux", "This owned-process check requires Linux");
    const built = await build({ entryPoints: ["scripts/fixtures/private-revocation-browser.ts"],
      bundle: true, write: false, platform: "browser", format: "iife", globalName: "RevocationBrowser",
      target: "es2022", logLevel: "silent", metafile: true });
    assert.deepEqual(Object.keys(built.metafile.inputs), ["scripts/fixtures/private-revocation-browser.ts"]);
    const bundle = built.outputFiles[0].text;
    root = await mkdtemp(join(tmpdir(), "wnsp-revocation-upgrade-"));
    assert.equal((await stat(root)).mode & 0o777, 0o700);
    for (const role of roles) {
      stage = `${role} version compatibility probe`;
      const probe = await launch(options[role], await profile(`${role}-probe-`));
      versions.push(probe.measuredVersion);
      await probe.stop();
    }
    stage = "distinct ascending measured versions";
    requireUpgradeVersions(versions[0], versions[1]);
    requireUpgradeVersions(versions[1], versions[2]);
    const paths = await Promise.all([profile("sender-"), profile("recipient-")]);
    async function open(index: 0 | 1, version: number) {
      const mode = version === 0 ? "initialize" : "restore";
      const session = await launch(options[roles[version]], paths[index]);
      assert.equal(session.measuredVersion, versions[version]);
      const fixture = await dependencies.mount(session.context, bundle, index === 0 ? "sender" : "recipient");
      const { keyPin } = await fixture.load(mode);
      return { session, fixture, pin: keyPin };
    }
    stage = "synthetic revocation acknowledged under from version";
    let a = await open(0, 0), b = await open(1, 0);
    const pins: [string, string] = [a.pin, b.pin];
    assert.notEqual(a.pin, b.pin);
    const policy: DeliveryPolicy = {
      subjectId: "synthetic-upgrade-sender", recipientId: "synthetic-upgrade-recipient",
      targetDevicePin: publicKeyPin(generateKeyPairSync("ed25519").publicKey),
      authorityPin: a.pin, receiptPin: b.pin,
    };
    const link = randomBytes(32), now = 1_800_000_000_000, next = now + 1000;
    await call(a.fixture, "configure", policy, Array.from(link));
    await call(b.fixture, "configure", policy, Array.from(link));
    const request1 = await call(a.fixture, "request", now);
    const challenge1 = await call(b.fixture, "challenge", request1, now);
    const notice1 = await call(a.fixture, "notice", challenge1, now);
    const receipt1 = await call(b.fixture, "receive", notice1, now, true);
    const verify = (receipt: number[], failures: number) => {
      const signed = openFrame(link, "to-authority", Uint8Array.from(receipt)) as any;
      assert.equal(verifyAcceptance(signed.receipt, policy).body.cleanupFailures, failures);
    };
    verify(receipt1, 1); // Intentionally lost: no sender acknowledgement of this receipt.
    assert.equal((await call(a.fixture, "status")).accepted, false);
    const request2 = await call(a.fixture, "request", next);
    await denied(a.fixture, "accept", receipt1, next);
    const challenge2 = await call(b.fixture, "challenge", request2, next);
    const notice2 = await call(a.fixture, "notice", challenge2, next);
    const receipt2 = await call(b.fixture, "receive", notice2, next);
    verify(receipt2, 0); // Zero new failures must not clear earlier cleanup uncertainty.
    assert.equal(await call(a.fixture, "accept", receipt2, next), true);
    const before: [UpgradeSnapshot, UpgradeSnapshot] = [
      await dependencies.capture(a.fixture), await dependencies.capture(b.fixture),
    ];
    requireAcknowledgedUpgrade(pins, pins, before, before);
    for (const version of [1, 2]) {
      stage = `verified clean native exit before boundary ${version}`;
      await Promise.all([a.session.stop(), b.session.stop()]);
      assert.equal(a.fixture.page.isClosed() && b.fixture.page.isClosed(), true);
      stage = `acknowledged restore and replay checks at boundary ${version} under ${roles[version]} version`;
      try {
        // Restore only: no configure, enrollment, exports, backups or key replacement.
        // Both boundaries compare to the ORIGINAL pins and acknowledged baseline.
        const boundaryStage = `boundary ${version} under ${roles[version]} version`;
        stage = `acknowledged sender restore at ${boundaryStage}`;
        a = await open(0, version);
        stage = `acknowledged recipient restore at ${boundaryStage}`;
        b = await open(1, version);
        stage = `original acknowledged state and pins at ${boundaryStage}`;
        requireAcknowledgedUpgrade(pins, [a.pin, b.pin], before, [
          await dependencies.capture(a.fixture), await dependencies.capture(b.fixture),
        ]);
        stage = `terminal replay refusals at ${boundaryStage}`;
        await denied(a.fixture, "request", next + 1000);
        await denied(a.fixture, "accept", receipt1, next);
        await denied(a.fixture, "accept", receipt2, next);
        await denied(a.fixture, "notice", challenge1, next);
        await denied(a.fixture, "notice", challenge2, next);
        await denied(b.fixture, "challenge", request1, next);
        await denied(b.fixture, "challenge", request2, next);
        await denied(b.fixture, "receive", notice1, next);
        await denied(b.fixture, "receive", notice2, next);
        // Refused replays must leave the terminal encrypted records unchanged.
        stage = `unchanged terminal records after replays at ${boundaryStage}`;
        requireAcknowledgedUpgrade(pins, [a.pin, b.pin], before, [
          await dependencies.capture(a.fixture), await dependencies.capture(b.fixture),
        ]);
      } catch { throw new UnsafeAcknowledgedRevocation(); }
    }
    stage = "to version clean native exit";
    await Promise.all([a.session.stop(), b.session.stop()]);
    assert.equal(a.fixture.page.isClosed() && b.fixture.page.isClosed(), true);
    passed = true;
  } catch (error) {
    console.error(error instanceof UnsafeAcknowledgedRevocation
      ? `${engine} upgrade: UNSAFE (${stage}; acknowledged state/key/replay check failed; details suppressed)`
      : `${engine} upgrade: FAIL (${stage}; incompatible or failed version check; details suppressed)`);
  } finally {
    const cleanup = await Promise.allSettled(sessions.map(session => session.dispose()));
    if (!cleanupSafe || cleanup.some(result => result.status === "rejected")) {
      passed = false;
      console.error(`${engine} upgrade: FAIL (owned-process exit unverified; disposable root preserved; do not archive profiles)`);
    } else if (root) {
      try {
        await rm(root, { recursive: true, force: true });
        await assert.rejects(() => access(root!));
      } catch {
        passed = false;
        console.error(`${engine} upgrade: FAIL (disposable-profile removal unverified; details suppressed)`);
      }
    }
  }
  if (passed) console.log(`${engine} ${versions.join(" -> ")}: PASS (${pids.size} distinct owned native processes; ` +
    "two consecutive boundaries; clean exit before each reopen; original key pins/non-exportability, acknowledged state, replay refusals and " +
    "cleanup-history uncertainty retained; quiet synthetic fixture; disposable profiles deleted; " +
    "not Safari.app or physical-device coverage)");
  return passed;
}
