import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile, readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Browser, Page } from "playwright-core";
import { prepareReviewedBuild } from "../shared/wls-build-preparation";
import { BUILD_PROFILES, WLS_BUILD_SAMPLE, extendedBuildSample, type BuildProfile } from "../shared/wls-build-contract";
import { verifierTrustFixtures } from "../tests/wls-verifier-trust-fixtures";
import { openVerifierBrowser, verifierEngines, type VerifierEngine } from "./wls-verifier-browser-engine";
import { armTrustCommit, readStoredTrust, trustRaceConfig, waitForTrustCommit } from "./wls-verifier-trust-commit-gate";
import { portableCanonical, portableDigest, type PortableProof } from "../shared/wls-portable-proof";
import { BUILD_LINK_SCHEMA, buildBlockHashInput, buildLinkCommitmentInput } from "../shared/wls-build-link";
import { sealPortableProof } from "../server/wls-portable-issuer";

const mount = "/wls-verifier/";
const fixture = verifierTrustFixtures();
const checkpoints = {
  initial: fixture.text(fixture.initial),
  rotated: fixture.text(fixture.rotated),
  revoked: fixture.text(fixture.compromised),
};
type Name = keyof typeof fixture.savedProofs;
const old: Name[] = ["old-build", "old-file", "at-cutoff"];
const rotated: Name[] = ["old-build", "old-file", "new-build", "new-file"];
const revoked: Name[] = ["new-build", "new-file"];
const temp = mkdtempSync(join(tmpdir(), "wls-trust-rehearsal-"));

function buildShell(name: string, baseline: string, race = false) {
  const config = join(temp, `${name}.json`), directory = join(temp, name);
  // Only public test data goes to disk. All disposable private keys stay in this process.
  writeFileSync(config, JSON.stringify({anchor: fixture.anchor, baseline}));
  const env = Object.fromEntries(["HOME", "PATH", "TMPDIR", "XDG_CACHE_HOME", "LANG"].filter(key => process.env[key])
    .map(key => [key, process.env[key]!]));
  const args = ["--filter", "@workspace/wls-verifier", "run", "build:preview", "--mode", "trust-rehearsal", "--outDir", directory];
  if (race) args.push("--config", trustRaceConfig(temp, resolve("artifacts/wls-verifier")));
  execFileSync("pnpm", args,
    {env: {...env, BASE_PATH: mount, PORT: "19549", WLS_TRUST_REHEARSAL_FILE: config}, timeout: 45_000, stdio: "inherit"});
  return directory;
}

function status(page: Page, label: string, value: string) {
  return page.getByTestId(`status-${label}`).getByText(value, {exact: true}).waitFor();
}

async function checkProof(page: Page, name: Name, denied?: RegExp) {
  await page.getByTestId("input-proof").setInputFiles({name: `${name}.wlsproof`, mimeType: "application/json",
    buffer: Buffer.from(fixture.savedProofs[name])});
  assert.equal(await page.getByTestId("button-replay").isDisabled(), true);
  await page.getByTestId("button-verify").click();
  if (denied) {
    await page.getByTestId("text-error").filter({hasText: denied}).waitFor();
    await status(page, "authenticity", "not verified");
    assert.equal(await page.getByTestId("button-replay").isDisabled(), true);
    assert.equal(await page.getByTestId("button-audit").isDisabled(), true);
  } else {
    await status(page, "authenticity", "verified");
    await status(page, "integrity", "verified");
    if (name.endsWith("file")) {
      await status(page, "inclusion", "verified");
      assert.equal(await page.getByTestId("button-replay").count(), 0, "File acknowledgements cannot be replayed");
    }
  }
}

async function checkProofs(page: Page, accepted: Name[], denied: RegExp) {
  for (const name of Object.keys(fixture.savedProofs) as Name[]) {
    await checkProof(page, name, accepted.includes(name) ? undefined : denied);
  }
}

async function importTrust(page: Page, text: string) {
  const payload = {name: "checkpoint.wlstrust", mimeType: "application/json", buffer: Buffer.from(text)};
  const fileChooser = page.waitForEvent("filechooser");
  await page.getByTestId("button-import-trust").click();
  await (await fileChooser).setFiles(payload);
}

async function checkConcurrentImports(
  browser: Browser, url: string, first: "rotated" | "revoked", serverRequests: string[],
  disconnect: (value: boolean) => void,
) {
  const context = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: "allow"});
  context.setDefaultTimeout(7_000);
  try {
    const rotation = await context.newPage();
    await rotation.goto(url);
    await status(rotation, "trust", "Rehearsal 1 · current");
    await rotation.getByTestId("button-offline").click();
    await status(rotation, "offline", "ready offline");
    const revocation = await context.newPage();
    await revocation.goto(url);
    await status(revocation, "trust", "Rehearsal 1 · current");
    const tabs = [rotation, revocation];
    disconnect(true);
    await context.setOffline(true);
    const before = serverRequests.length;
    const network: string[] = [];
    context.on("request", request => { if (/^https?:/.test(request.url())) network.push(request.url()); });

    for (const tab of tabs) {
      await checkProof(tab, "old-build");
      assert.equal(await tab.getByTestId("button-audit").isEnabled(), true);
    }
    const rotationGate = await armTrustCommit(rotation);
    const revocationGate = await armTrustCommit(revocation);
    await Promise.all([importTrust(rotation, checkpoints.rotated), importTrust(revocation, checkpoints.revoked)]);
    const firstRotation = {previous: checkpoints.initial, next: checkpoints.rotated};
    const firstRevocation = {previous: checkpoints.initial, next: checkpoints.revoked};
    const stored = () => readStoredTrust(rotation, `wls-verifier-trust:${mount}`, fixture.anchor.channel);
    await Promise.all([
      waitForTrustCommit(rotation, firstRotation),
      waitForTrustCommit(revocation, firstRevocation),
    ]);
    assert.equal(await stored(), checkpoints.initial, `${first} first: both imports must be paused at the same stored floor`);

    // Observe the native first commit while the competing tab is still paused.
    const [winner, loser] = first === "rotated" ? [rotationGate, revocationGate] : [revocationGate, rotationGate];
    await winner.release();
    await status(first === "rotated" ? rotation : revocation, "trust", `Rehearsal ${first === "rotated" ? 2 : 3} · current`);
    assert.equal(await stored(), checkpoints[first], `${first} first: wrong first checkpoint committed`);
    await loser.release();
    if (first === "revoked")
      await rotation.getByTestId("text-trust-error").filter({hasText: /roll back/}).waitFor();
    for (const tab of tabs) await status(tab, "trust", "Rehearsal 3 · current");

    assert.deepEqual(await rotationGate.attempts(), [{...firstRotation, saved: first === "rotated"}]);
    assert.deepEqual(await revocationGate.attempts(), first === "rotated" ? [
      {...firstRevocation, saved: false},
      {previous: checkpoints.rotated, next: checkpoints.revoked, saved: true},
    ] : [{...firstRevocation, saved: true}]);
    assert.equal(await stored(), checkpoints.revoked, `${first} first: revocation must be the final stored checkpoint`);

    for (const tab of tabs) {
      await status(tab, "authenticity", "pending");
      assert.equal(await tab.getByTestId("button-replay").isDisabled(), true);
      assert.equal(await tab.getByTestId("button-audit").isDisabled(), true);
      await checkProofs(tab, revoked, /revoked/);
    }
    assert.deepEqual(network, [], `${first} first: competing imports or proof checks attempted network access`);
    for (const tab of tabs) {
      await tab.reload();
      await status(tab, "offline", "ready offline");
      await status(tab, "trust", "Rehearsal 3 · current");
    }
    network.length = 0; // Reloads request only the cached app shell.
    for (const tab of tabs) await checkProofs(tab, revoked, /revoked/);
    assert.equal(await stored(), checkpoints.revoked, `${first} first: offline reload restored stale trust`);
    assert.deepEqual(network, [], `${first} first: reloaded proof checks attempted network access`);
    // Chromium can check for a service worker update on reload even while
    // Playwright is offline. The disconnected server serves none of these requests.
    assert.deepEqual(serverRequests.slice(before).filter(request => request !== `GET ${mount}offline-sw.js`), [],
      `${first} first: offline activity reached the server`);
  } finally {
    await context.close();
    disconnect(false);
  }
}

const trustDb = {name: `wls-verifier-trust:${mount}`, channel: fixture.anchor.channel};
const unreadable = /The local trust checkpoint cannot be read or saved/;

function abortRevocationWrite({name, channel, revocation}: typeof trustDb & {revocation: string}) {
  const put = IDBObjectStore.prototype.put;
  Object.defineProperty(IDBObjectStore.prototype, "put", {
    configurable: true, writable: true,
    value(this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      const request = put.call(this, value, key);
      const transaction = this.transaction;
      if (transaction.db.name === name && this.name === "checkpoints" && transaction.mode === "readwrite" &&
          key === channel && value === revocation) {
        // A successful put is not a commit. Abort while the native transaction
        // is still active, and only report the fault once its abort is delivered.
        request.addEventListener("success", () => {
          transaction.addEventListener("abort", () => {
            document.documentElement.dataset.trustWriteAborted = "yes";
          }, {once: true});
          transaction.abort();
        }, {once: true});
      }
      return request;
    },
  });
}

// Read the previously committed row and, when requested, damage it through a
// real committed IndexedDB transaction. Opening v2 preserves the v1 store and
// row but causes the application's subsequent v1 open request to fail.
function savedCheckpoint(page: Page, version = 1, replacement?: unknown) {
  return page.evaluate(({name, channel, version, replacement}) => new Promise<unknown>((resolve, reject) => {
    const open = indexedDB.open(name, version);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error("Fixture database upgrade was blocked"));
    open.onsuccess = () => {
      const db = open.result;
      try {
        // Readwrite here so this probe can inspect the row even when the
        // application's readonly lookup is being aborted.
        const transaction = db.transaction("checkpoints", "readwrite");
        const store = transaction.objectStore("checkpoints");
        const get = store.get(channel);
        get.onsuccess = () => { if (replacement !== undefined) store.put(replacement, channel); };
        transaction.oncomplete = () => { db.close(); resolve(get.result); };
        transaction.onabort = () => { db.close(); reject(transaction.error ?? new Error("Fixture transaction aborted")); };
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  }), {...trustDb, version, replacement});
}

async function checkAbortedRevocationSave(browser: Browser, url: string) {
  const rotation = fixture.text(fixture.rotated);
  const revocation = fixture.text(fixture.compromised);
  const previous = "Rehearsal 2 · current";
  const updated = "Rehearsal 3 · current";
  const context = await browser.newContext({
    viewport: {width: 390, height: 844}, serviceWorkers: "block",
  });
  try {
    context.setDefaultTimeout(7_000);
    const writer = await context.newPage();
    await writer.clock.setFixedTime(fixture.now);
    await writer.goto(url);
    await status(writer, "trust", "Rehearsal 1 · current");
    await importTrust(writer, rotation);
    await status(writer, "trust", previous);
    assert.equal(await savedCheckpoint(writer), rotation, "Starting checkpoint was not committed");

    const peer = await context.newPage();
    await peer.clock.install({time: fixture.now});
    // Periodic polling must not stand in for the cross-tab notification.
    await peer.clock.pauseAt(fixture.now + 1_000);
    await peer.goto(url);
    await status(peer, "trust", previous);
    await checkProof(peer, "old-build");
    const notifications = await peer.evaluateHandle(channel => {
      const messages: unknown[] = [];
      const listener = new BroadcastChannel(channel);
      listener.addEventListener("message", event => messages.push(event.data));
      return messages;
    }, `wls-trust:${mount}:${trustDb.channel}`);

    await writer.evaluate(abortRevocationWrite, {...trustDb, revocation});
    await importTrust(writer, revocation);
    await writer.getByTestId("text-trust-error").filter({hasText: unreadable}).waitFor();
    assert.equal(await writer.locator("html").getAttribute("data-trust-write-aborted"), "yes",
      "The native revocation put did not succeed and then abort");
    await status(writer, "trust", previous);
    assert.equal(await savedCheckpoint(writer), rotation, "Aborted revocation replaced the saved checkpoint");

    // A fresh writer document also removes the document-local put hook.
    await writer.reload();
    await status(writer, "trust", previous);
    assert.equal(await savedCheckpoint(writer), rotation, "The saved checkpoint changed after reload");
    await checkProof(writer, "old-build");
    await status(peer, "trust", previous);
    await status(peer, "authenticity", "verified");
    assert.equal(await peer.getByTestId("button-replay").isEnabled(), true);
    assert.equal(await peer.getByTestId("button-audit").isEnabled(), true);
    assert.deepEqual(await notifications.jsonValue(), [], "Aborted revocation notified the other tab");
    await checkProof(peer, "old-build");

    await importTrust(writer, revocation);
    await status(writer, "trust", updated);
    assert.equal(await writer.getByTestId("text-trust-error").count(), 0);
    assert.equal(await savedCheckpoint(writer), revocation, "Retried revocation was not committed");
    await status(peer, "trust", updated);
    await status(peer, "authenticity", "pending");
    assert.deepEqual(await notifications.jsonValue(), ["trust-checkpoint-changed"],
      "The peer should only be notified of the committed revocation");
    assert.equal(await peer.getByTestId("button-replay").isDisabled(), true);
    assert.equal(await peer.getByTestId("button-audit").isDisabled(), true);
    await checkProof(peer, "old-build", /revoked/);
    await checkProof(peer, "new-build");
  } finally {
    await context.close();
  }
}

// Intercept only the targeted get, letting the browser perform the actual
// lookup and deliver the real transaction abort instead of faking a rejection.
function abortCheckpointReads({name, channel}: typeof trustDb) {
  const get = IDBObjectStore.prototype.get;
  Object.defineProperty(IDBObjectStore.prototype, "get", {
    configurable: true, writable: true,
    value(this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
      const request = get.call(this, key);
      const transaction = this.transaction;
      if (transaction.db.name === name && this.name === "checkpoints" && transaction.mode === "readonly" && key === channel) {
        transaction.addEventListener("abort", () => { document.documentElement.dataset.trustReadAborted = "yes"; }, {once: true});
        request.addEventListener("success", () => transaction.abort(), {once: true});
      }
      return request;
    },
  });
}

type ReplayGateWindow = Window & {releaseReplayResult?: () => void};

function holdNativeReplayResult() {
  window.Worker = new Proxy(window.Worker, {
    construct(target, args, newTarget) {
      const worker = Reflect.construct(target, args, newTarget) as Worker;
      // Register ahead of the verifier's onmessage handler, but leave the real
      // worker script, input, and computation alone.
      worker.addEventListener("message", event => {
        event.stopImmediatePropagation();
        const receive = worker.onmessage;
        document.documentElement.dataset.heldReplayResult = typeof event.data === "string" ? event.data : "<non-string>";
        document.documentElement.dataset.heldReplayTrusted = String(event.isTrusted);
        (window as ReplayGateWindow).releaseReplayResult = () => {
          delete (window as ReplayGateWindow).releaseReplayResult;
          if (!receive) throw new Error("The verifier did not register a worker result handler");
          // Deliver the original native event, not a synthetic replacement.
          receive.call(worker, event);
        };
      }, {capture: true, once: true});
      return worker;
    },
  });
}

async function checkTrustDuringReplay(browser: Browser, url: string, serverRequests: string[]) {
  const rotation = fixture.text(fixture.rotated);
  for (const breakStorage of [false, true]) {
    const name = breakStorage ? "unreadable checkpoint" : "unchanged checkpoint";
    const context = await browser.newContext({acceptDownloads: true, serviceWorkers: "block"});
    try {
      context.setDefaultTimeout(7_000);
      const page = await context.newPage();
      // Freeze the page's replay deadline and trust refresh, not the worker.
      await page.clock.install({time: fixture.now});
      await page.clock.pauseAt(fixture.now + 1_000);
      await page.goto(url);
      await status(page, "trust", "Rehearsal 1 · current");
      await checkProof(page, "new-build", /not trusted/);
      await importTrust(page, rotation);
      await status(page, "trust", "Rehearsal 2 · current");
      await checkProof(page, "new-build");
      assert.equal(await savedCheckpoint(page), rotation);

      const network: string[] = [];
      const downloads: string[] = [];
      page.on("request", request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
      page.on("download", download => downloads.push(download.suggestedFilename()));
      const before = serverRequests.length;
      await page.evaluate(holdNativeReplayResult);
      const audit = page.getByTestId("button-audit");
      await page.getByTestId("button-replay").click();
      const held = page.locator("html[data-held-replay-result]");
      await held.waitFor({state: "attached"});
      assert.equal(await held.getAttribute("data-held-replay-trusted"), "true", "Replay result must originate in the native worker");
      assert.equal(await held.getAttribute("data-held-replay-result"), "match", "The real worker must compute a match in both cases");
      await status(page, "replay", "running");
      assert.equal(await audit.isDisabled(), true);

      const version = breakStorage ? 2 : 1;
      assert.equal(await savedCheckpoint(page, version), rotation, "The saved rotation must survive the database open");
      if (breakStorage) await assert.rejects(savedCheckpoint(page), /VersionError/);
      await status(page, "replay", "running");
      await page.evaluate(() => {
        const gate = window as ReplayGateWindow;
        if (!gate.releaseReplayResult) throw new Error("No held worker result to deliver");
        gate.releaseReplayResult();
      });

      await status(page, "replay", breakStorage ? "rejected" : "match");
      // The periodic refresh must not be what rejected the result. The approved
      // view is still selected, so exercise its actual export handler as well.
      await status(page, "trust", "Rehearsal 2 · current");
      await status(page, "authenticity", "verified");
      assert.equal(await audit.isEnabled(), true);
      if (breakStorage) {
        await audit.click();
        await page.getByTestId("text-error").filter({hasText: unreadable}).waitFor();
        await status(page, "authenticity", "not verified");
        assert.equal(await audit.isDisabled(), true);
        assert.deepEqual(downloads, [], "An audit escaped after trust became unreadable during replay");
      } else {
        const download = page.waitForEvent("download");
        await audit.click();
        const output = JSON.parse(readFileSync((await (await download).path())!, "utf8"));
        assert.deepEqual(downloads, ["wls-verifier-local-audit.json"]);
        // The managed issuer is labeled synthetic in this disposable rehearsal.
        assert.equal(output.schema, "wls-verifier-audit/1");
        assert.equal(output.issuer, "synthetic");
        assert.equal(output.replay, "match");
      }
      assert.equal(await savedCheckpoint(page, version), rotation);
      assert.deepEqual(network, [], "Replay or audit attempted network access");
      assert.equal(serverRequests.length, before, "Replay or audit reached the server");
    } catch (cause) {
      throw new Error(`Trust during managed replay failed: ${name}`, {cause});
    } finally {
      await context.close();
    }
  }
}

async function checkTrustDuringVerification(browser: Browser, url: string, serverRequests: string[]) {
  for (const fault of ["unchanged", "expired", "replaced", "unreadable"] as const) {
    const context = await browser.newContext({serviceWorkers:"block"});
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(7_000);
      // Suppress periodic UI refresh only. The real final checkpoint read must reject the result.
      await page.clock.install({time:fixture.now});
      await page.clock.pauseAt(fixture.now + 1_000);
      await page.goto(url);
      await status(page, "trust", "Rehearsal 1 · current");
      await page.evaluate(() => {
        window.Worker = new Proxy(window.Worker, {
          construct(target, args, newTarget) {
            const worker = Reflect.construct(target, args, newTarget) as Worker;
            worker.addEventListener("message", event => {
              if (event.data?.type !== "verified") return;
              event.stopImmediatePropagation();
              const receive = worker.onmessage;
              document.documentElement.dataset.heldVerificationTrusted = String(event.isTrusted);
              (window as ReplayGateWindow).releaseReplayResult = () => {
                delete (window as ReplayGateWindow).releaseReplayResult;
                if (!receive) throw new Error("Missing verification handler");
                receive.call(worker, event);
              };
            }, {capture:true});
            return worker;
          },
        });
      });
      const before = serverRequests.length;
      await page.getByTestId("input-proof").setInputFiles({name:"synthetic.wlsproof", mimeType:"application/json",
        buffer:Buffer.from(fixture.savedProofs["old-file"])});
      await page.getByTestId("button-verify").click();
      await page.locator('html[data-held-verification-trusted="true"]').waitFor({state:"attached"});
      if (fault === "expired") await page.clock.setSystemTime(Date.parse(fixture.initial.expiresAt) + 1);
      if (fault === "unreadable") await savedCheckpoint(page, 2);
      if (fault === "replaced") {
        // Commit an authentic newer checkpoint without a notification, isolating final readback.
        await page.evaluate(({database, text}) => new Promise<void>((resolve, reject) => {
          const request = indexedDB.open(database, 1);
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result, tx = db.transaction("checkpoints", "readwrite");
            tx.objectStore("checkpoints").put(text, "rehearsal");
            tx.oncomplete = () => {db.close(); resolve();};
            tx.onabort = () => {db.close(); reject(tx.error);};
          };
        }), {database:`wls-verifier-trust:${mount}`, text:checkpoints.revoked});
      }
      await page.evaluate(() => {
        const release = (window as ReplayGateWindow).releaseReplayResult;
        if (!release) throw new Error("Missing held native verification result");
        release();
      });
      await status(page, "authenticity", fault === "unchanged" ? "verified" : "not verified");
      if (fault !== "unchanged") {
        await page.getByTestId("text-error").filter({hasText:fault === "unreadable" ? unreadable : /trust changed or expired/}).waitFor();
        assert.equal(await page.getByTestId("button-audit").isDisabled(), true);
      }
      assert.equal(serverRequests.length, before, "Verification/trust readback reached the server");
    } catch (cause) {
      throw new Error(`Trust during whole-proof verification failed: ${fault}`, {cause});
    } finally {await context.close();}
  }
}

async function checkUnreadableStorage(browser: Browser, url: string, serverRequests: string[]) {
  const revocation = fixture.text(fixture.compromised);
  const faults = [
    {name: "open-version-error", version: 2, error: unreadable},
    {name: "read-transaction-abort", abortReads: true, error: unreadable},
    {name: "non-string-row", replacement: {checkpoint: revocation}, error: unreadable},
    {name: "truncated-row", replacement: revocation.slice(0, -1), error: /trust update has an invalid format/},
    {name: "invalid-signature-row", replacement: revocation.replace(/("signature":")([0-9a-f])/, (_, prefix, hex) =>
      prefix + (hex === "0" ? "1" : "0")), error: /lacks valid approvals from the independent trust signers/},
  ];

  for (const {name, version, abortReads, replacement, error} of faults) {
    // Each fault starts with its own clean profile and the older bundled shell.
    const context = await browser.newContext({
      viewport: {width: 390, height: 844}, acceptDownloads: true, serviceWorkers: "block",
    });
    try {
      context.setDefaultTimeout(7_000);
      const page = await context.newPage();
      // Keep the periodic refresh from clearing the approved view before the
      // replay and export handlers can demonstrate their own trust rechecks.
      await page.clock.install({time: fixture.now});
      await page.clock.pauseAt(fixture.now + 1_000);
      await page.goto(url);
      await status(page, "trust", "Rehearsal 1 · current");
      await checkProof(page, "old-build");
      await checkProof(page, "old-file");
      await importTrust(page, fixture.text(fixture.rotated));
      await status(page, "trust", "Rehearsal 2 · current");
      await importTrust(page, revocation);
      await status(page, "trust", "Rehearsal 3 · current");
      await checkProof(page, "old-build", /revoked/);
      await checkProof(page, "new-build");
      const replay = page.getByTestId("button-replay");
      const audit = page.getByTestId("button-audit");
      assert.equal(await replay.isEnabled(), true);
      assert.equal(await audit.isEnabled(), true);

      const network: string[] = [];
      const downloads: string[] = [];
      page.on("request", request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
      page.on("download", download => downloads.push(download.suggestedFilename()));
      const before = serverRequests.length;
      assert.deepEqual(await savedCheckpoint(page, version, replacement), revocation, `${name}: revocation was not persisted`);
      if (version) {
        await assert.rejects(savedCheckpoint(page), /VersionError/, `${name}: v1 must fail to open`);
      }
      if (abortReads) {
        await page.addInitScript(abortCheckpointReads, trustDb);
        await page.evaluate(abortCheckpointReads, trustDb);
      }
      const expectedRow = replacement ?? revocation;
      assert.deepEqual(await savedCheckpoint(page, version), expectedRow, `${name}: storage fault was not installed`);
      await replay.click();
      await status(page, "replay", "rejected");
      await audit.click();
      await page.getByTestId("text-error").filter({hasText: error}).waitFor();
      await status(page, "authenticity", "not verified");
      assert.equal(await replay.isDisabled(), true);
      assert.equal(await audit.isDisabled(), true);
      if (abortReads) assert.equal(await page.locator("html").getAttribute("data-trust-read-aborted"), "yes");
      await checkProof(page, "old-build", error);
      assert.deepEqual(network, [], `${name}: proof operations attempted network access`);
      assert.equal(serverRequests.length, before, `${name}: proof operations reached the server`);

      // A fresh document cannot rely on the previous tab's in-memory floor.
      await page.reload();
      await status(page, "trust", "Unavailable");
      if (abortReads) assert.equal(await page.locator("html").getAttribute("data-trust-read-aborted"), "yes");
      network.length = 0;
      const reloadedBefore = serverRequests.length;
      await checkProofs(page, [], error);
      assert.deepEqual(downloads, [], `${name}: a managed audit escaped after the fault`);
      assert.deepEqual(await savedCheckpoint(page, version), expectedRow, `${name}: verifier overwrote the saved row`);

      await page.getByTestId("button-sample-build").click();
      await page.getByTestId("button-verify").click();
      await status(page, "authenticity", "verified");
      await status(page, "integrity", "verified");
      await replay.click();
      await status(page, "replay", "match");
      const download = page.waitForEvent("download");
      await audit.click();
      const output = JSON.parse(readFileSync((await (await download).path())!, "utf8"));
      assert.deepEqual(downloads, ["wls-verifier-local-audit.json"], `${name}: only the synthetic audit may download`);
      assert.equal(output.schema, "wls-verifier-audit/1");
      assert.equal(output.issuer, "synthetic");
      assert.equal(output.authenticity, "verified");
      assert.equal(output.replay, "match");
      await status(page, "trust", "Unavailable");
      assert.deepEqual(network, [], `${name}: reloaded proof operations attempted network access`);
      assert.equal(serverRequests.length, reloadedBefore, `${name}: reloaded proof operations reached the server`);
    } catch (cause) {
      throw new Error(`Trust storage fault case failed: ${name}`, {cause});
    } finally {
      await context.close();
    }
  }
  return faults.map(fault => fault.name);
}

async function checkOfflineBlockLink(page: Page, network: string[], profile: BuildProfile = "WLS-PY/1") {
  const panel = page.getByRole("region",{name:"Check NexusOS block link"});
  const help = panel.getByTestId("text-block-link-help");
  await help.getByText(/First, verify/).waitFor();
  await page.getByTestId("button-sample-build").click();
  await page.getByTestId("button-verify").click();
  await status(page,"authenticity","verified");
  await help.getByText(/Bundled samples and older proofs cannot match/).waitFor();
  assert.equal(await panel.getByTestId("input-block-link").count(),1,"Keep the offline block-link picker accessible");
  assert.equal(await panel.getByTestId("button-check-block-link").isDisabled(),true,"Samples cannot authorize a block-link check");
  await panel.getByTestId("link-block-link-evidence").click();
  await page.waitForURL(url => url.hash === "#wls-proof-evidence");

  const {signature: _signature, ...sample} = JSON.parse(fixture.savedProofs["old-build"]) as PortableProof;
  if (sample.kind !== "build") throw new Error("Expected a build fixture");
  const prepared = profile === "WLS-PY/1" ? null :
    prepareReviewedBuild(profile, profile === "WLS-CORE/1" ? WLS_BUILD_SAMPLE : profile === "WLS-CORE-TEXT/1" ?
      'WLS-CORE-TEXT/1\nprint(text_code_sum("Kia ora", 0, text_length("Kia ora"), 128))' : extendedBuildSample);
  const execution = prepared?.run();
  const claim = {...sample.claim, ...(prepared && execution ? {profile,
    programDigest: await portableDigest(prepared.program), resultDigest: await portableDigest(JSON.stringify(execution.result)),
    cycles: execution.cycles} : {}), receiptTag:"d".repeat(64)};
  const proof = sealPortableProof({...sample, version:2, claim,
    payload: prepared ? {program: prepared.program} : sample.payload},fixture.issuer.privateKey);
  const opening = "a".repeat(64);
  const unsigned = {version:2 as const,number:25,previousHash:"c".repeat(64),receiptId:randomUUID(),commitment:"b".repeat(64),
    proofCommitment:await portableDigest(buildLinkCommitmentInput(claim,opening))};
  const hash = await portableDigest(buildBlockHashInput(unsigned));
  const block = {...unsigned,hash};
  const link = {schema:BUILD_LINK_SCHEMA,block,opening};
  const evidence = (name: string, text: string) => ({name,mimeType:"application/json",buffer:Buffer.from(text)});
  // Recover after a cached offline reload: users can pick the second file
  // before reopening the original proof, without losing that selection.
  await page.getByTestId("input-block-link").setInputFiles(evidence("test.wlslink.json",portableCanonical(link)));
  assert.equal(await page.getByTestId("button-check-block-link").isDisabled(),true);
  await page.getByTestId("input-proof").setInputFiles(evidence("test.wlsproof.json",proof));
  await page.getByTestId("button-verify").click();
  await status(page,"authenticity","verified");
  await panel.getByText("test.wlslink.json",{exact:true}).waitFor();
  assert.equal(await page.getByTestId("button-check-block-link").isEnabled(),true);
  await page.getByTestId("button-replay").click();
  await status(page,"replay","match");
  const select = async (value: typeof link) => {
    await page.getByTestId("input-block-link").setInputFiles(evidence("test.wlslink.json",portableCanonical(value)));
    await page.getByTestId("button-check-block-link").click();
  };
  await select(link);
  const result = page.getByTestId("result-block-link");
  await result.getByText("Commitment matches",{exact:true}).waitFor();
  await result.getByText(hash,{exact:true}).waitFor();
  await result.getByText(block.proofCommitment,{exact:true}).waitFor();
  await result.getByText("Block link confirmed against the verified WLS proof.",{exact:true}).waitFor();
  // Connection changes alone must not reset either verification.
  await page.context().setOffline(false);
  await page.getByTestId("status-connection").getByText(/Browser reports a network connection/).waitFor();
  await page.context().setOffline(true);
  await page.getByTestId("status-connection").getByText(/Browser reports offline/).waitFor();
  await result.getByText(hash,{exact:true}).waitFor();
  await status(page,"replay","match");
  // A true offline reload forgets private inputs, but keeps both steps
  // accessible. Neither a former match nor a disabled/hidden picker is restored.
  const reloadStart = network.length;
  const cachedResponses: {url: string; cached: boolean}[] = [];
  const recordResponse = (response: import("playwright-core").Response) => {
    cachedResponses.push({url:response.url(),cached:response.fromServiceWorker()});
  };
  page.on("response",recordResponse);
  await page.reload();
  await status(page,"offline","ready offline");
  page.off("response",recordResponse);
  const reloadRequests = network.splice(reloadStart);
  assert(reloadRequests.length > 0,"The offline reload must really navigate");
  for (const url of reloadRequests) {
    assert(/^\/wls-verifier\/(?:assets\/[\w.-]+\.(?:js|css)|favicon\.svg)?$/.test(new URL(url).pathname),
      `Only cached app shell resources may be requested during reload: ${url}`);
    assert(cachedResponses.some(response => response.url === url && response.cached),
      `Offline reload resource was not served by the service worker: ${url}`);
  }
  assert.equal(await result.count(),0);
  assert.equal(await page.getByTestId("input-block-link").count(),1);
  assert.equal(await page.getByTestId("button-check-block-link").isDisabled(),true);
  await page.getByTestId("input-block-link").setInputFiles(evidence("test.wlslink.json",portableCanonical(link)));
  await page.getByTestId("input-proof").setInputFiles(evidence("test.wlsproof.json",proof));
  await page.getByTestId("button-verify").click();
  await status(page,"authenticity","verified");
  await page.getByTestId("button-replay").click();
  await status(page,"replay","match");
  await page.getByTestId("button-check-block-link").click();
  await result.getByText(hash,{exact:true}).waitFor();
  await select({...link, opening:"0".repeat(64)});
  await page.getByTestId("error-block-link").getByText(/does not commit/).waitFor();
  assert.equal(await result.count(),0,"Rejected evidence must clear the previous match");
  await checkProof(page,"old-build");
  await help.getByText(/This proof does not contain a build link/).waitFor();
  assert.equal(await page.getByTestId("input-block-link").count(),1,"Legacy evidence must not hide the offline picker");
  assert.equal(await page.getByTestId("button-check-block-link").isDisabled(),true,"Legacy proofs must not claim link verification");
  assert.equal(await result.count(),0,"Changing the proof must clear a previous block-link match");
}

async function run(engine: VerifierEngine, initialDir: string, freshDir: string, onlyBlockLink: boolean) {
  let directory = initialDir;
  let disconnected = false;
  const serverRequests: string[] = [];
  const server = createServer((req, res) => {
    serverRequests.push(`${req.method} ${req.url}`);
    if (disconnected) { res.destroy(); return; }
    const url = new URL(req.url!, "http://localhost");
    const asset = url.pathname.slice(mount.length) || "index.html";
    if (req.method !== "GET" || url.search || !url.pathname.startsWith(mount) ||
        !/^(?:index\.html|offline-sw\.js|favicon\.svg|assets\/[a-zA-Z0-9._-]+\.(?:js|css))$/.test(asset)) {
      res.writeHead(404).end(); return;
    }
    const type = asset.endsWith(".js") ? "text/javascript" : asset.endsWith(".css") ? "text/css" :
      asset.endsWith(".svg") ? "image/svg+xml" : "text/html";
    readFile(join(directory, asset), (error, data) =>
      error ? res.writeHead(404).end() : res.writeHead(200, {"Content-Type": type, "Cache-Control": "no-store"}).end(data));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as {port: number}).port}${mount}`;
  let browser;
  try {
    browser = await openVerifierBrowser(engine);
    const context = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: "allow"});
    context.setDefaultTimeout(7_000);
    const page = await context.newPage();
    await page.goto(url);
    await status(page, "trust", "Rehearsal 1 · current");
    const network: string[] = [];
    page.on("request", request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
    const before = serverRequests.length;
    await checkProofs(page, old, /not trusted/);
    await importTrust(page, fixture.text(fixture.rotated, [fixture.roots[0], fixture.issuer]));
    await page.getByTestId("text-trust-error").filter({hasText: /independent trust signers/}).waitFor();
    await status(page, "trust", "Rehearsal 1 · current");
    assert.deepEqual(network, [], "Proof operations or trust import attempted network access");
    assert.equal(serverRequests.length, before, "Proof operations or trust import reached the server");

    await page.getByTestId("button-offline").click();
    await status(page, "offline", "ready offline");
    const peer = await context.newPage();
    await peer.goto(url);
    await status(peer, "trust", "Rehearsal 1 · current");
    disconnected = true;
    await context.setOffline(true);
    await page.reload();
    await status(page, "offline", "ready offline");
    await status(page, "trust", "Rehearsal 1 · current");
    if (onlyBlockLink) {
      // Close the host entirely: the service worker can still attempt its own
      // scheduled update near reload, independently of proof operations.
      const stopped = new Promise<void>(resolve => server.close(() => resolve()));
      server.closeAllConnections();
      await stopped;
      network.length = 0;
      const count = serverRequests.length;
      for (const profile of BUILD_PROFILES) {
        if (profile !== "WLS-PY/1") await page.getByTestId("button-clear").click();
        await checkOfflineBlockLink(page, network, profile);
        console.log(`${engine}: ${profile} offline replay and exact block-link checks passed.`);
      }
      // Chromium can request the public favicon when the user follows the in-page shortcut.
      assert.deepEqual(network.filter(request => request !== new URL("favicon.svg",url).href),[]);
      assert.equal(serverRequests.length,count);
      console.log(`${engine}: offline replay and block commitment matched; samples and older proofs show guidance; altered opening rejected; no proof traffic.`);
      return;
    }
    await checkProofs(page, old, /not trusted/);
    network.length = 0;
    const offlineBefore = serverRequests.length;
    // The old checkpoint has expired while disconnected; importing the signed
    // rotation must recover it without resetting storage or the device clock.
    await page.clock.setFixedTime(new Date(fixture.time(97)));
    await checkProof(page, "old-build", /expired/);

    await importTrust(page, fixture.text(fixture.rotated));
    await status(page, "trust", "Rehearsal 2 · current");
    await status(peer, "trust", "Rehearsal 2 · current");
    await checkProofs(page, rotated, /time window/);
    await checkProof(page, "new-build");
    await page.getByTestId("button-replay").click();
    await status(page, "replay", "match");
    await checkProof(peer, "old-build");
    assert.equal(await peer.getByTestId("button-audit").isEnabled(), true);

    await importTrust(page, fixture.text(fixture.compromised));
    await status(page, "trust", "Rehearsal 3 · current");
    await status(peer, "trust", "Rehearsal 3 · current");
    await status(peer, "authenticity", "pending");
    assert.equal(await peer.getByTestId("button-replay").isDisabled(), true);
    assert.equal(await peer.getByTestId("button-audit").isDisabled(), true);
    await checkProofs(page, revoked, /revoked/);
    await importTrust(peer, fixture.text(fixture.rotated));
    await peer.getByTestId("text-trust-error").filter({hasText: /roll back/}).waitFor();
    assert.deepEqual(network, [], "Offline proof operations or trust import attempted network access");
    assert.equal(serverRequests.length, offlineBefore);
    await page.reload();
    await status(page, "trust", "Rehearsal 3 · current");
    await checkProofs(page, revoked, /revoked/);
    await context.close();

    disconnected = false;
    for (const first of ["rotated", "revoked"] as const) {
      await checkConcurrentImports(browser, url, first, serverRequests, value => { disconnected = value; });
    }

    // A different browser profile knows the latest floor from its independently
    // distributed app shell, not from the existing profile or any trust endpoint.
    directory = freshDir;
    const freshContext = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: "allow"});
    freshContext.setDefaultTimeout(7_000);
    const fresh = await freshContext.newPage();
    await fresh.goto(url);
    await status(fresh, "trust", "Rehearsal 3 · current");
    const freshBefore = serverRequests.length;
    await checkProofs(fresh, revoked, /revoked/);
    await importTrust(fresh, fixture.text(fixture.initial));
    await fresh.getByTestId("text-trust-error").filter({hasText: /roll back/}).waitFor();
    assert.equal(serverRequests.length, freshBefore);
    await freshContext.close();

    directory = initialDir;
    await checkAbortedRevocationSave(browser, url);
    await checkTrustDuringReplay(browser, url, serverRequests);
    await checkTrustDuringVerification(browser, url, serverRequests);
    const storageFaults = await checkUnreadableStorage(browser, url, serverRequests);
    console.log(JSON.stringify({engine, version: browser.version(), proofTypes: "saved builds and file attestations",
      old: "cached shell verified offline; unknown replacement rejected; expired trust failed closed and recovered by signed import",
      rotated: "before-cutoff history kept; cutoff rejected; replacement accepted and replay matched",
      revoked: "all old-key proofs rejected; open tab result cleared; rollback rejected; policy persisted offline",
      concurrent: "both commit orders exercised from the same IndexedDB floor; revocation won and both offline tabs rejected old-key proofs before and after reload",
      fresh: "same saved proofs checked from newer embedded baseline; older checkpoint rejected; no proof or trust-import traffic",
       abortedRevocationSave: "native put succeeded then aborted; import reported failure; exact previous checkpoint survived reload; peer saw only committed retry",
      inFlightReplay: "native worker matched in both cases; unchanged trust published and exported the match; unreadable trust rejected replay and blocked export",
      inFlightVerification: "native verified event accepted only with unchanged trust; expiry, replacement and unreadable checkpoint blocked approval and audit",
      storageFaults,
      storageResult: "no bundled fallback, managed verification, replay or audit; independent synthetic verification, replay and audit still work"}));
  } finally {
    await browser?.close();
    if (server.listening) server.close();
    server.closeAllConnections();
  }
}

try {
  const requested = process.argv[2];
  assert(!requested || verifierEngines.some(engine => engine === requested), "Expected chromium or webkit");
  const onlyBlockLink = process.argv.includes("--block-link-only");
  const initial = buildShell("initial", checkpoints.initial, true);
  const latest = onlyBlockLink ? initial : buildShell("latest", checkpoints.revoked);
  for (const engine of verifierEngines) {
    if (!requested || requested === engine) await run(engine, initial, latest, onlyBlockLink);
  }
} finally {
  rmSync(temp, {recursive: true, force: true});
}
