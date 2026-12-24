import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { chromium, firefox, webkit } from "playwright-core";
import { existsSync } from "node:fs";

const engines = { chromium, firefox, webkit };
const requested = process.argv.slice(2);
const serve = requested.length === 1 && requested[0] === "--serve";
if (serve) requested.length = 0;
if (!requested.length && !serve) requested.push(...Object.keys(engines));
for (const name of requested) assert.ok(Object.hasOwn(engines, name), `Unknown engine: ${name}`);
assert.equal(new Set(requested).size, requested.length, "Duplicate engines are not independent evidence");

const controls = {
  "short-deadline": "early-deadline",
  "second-short-deadline": "early-deadline",
  "removed-deadline": "missing-deadline",
  "missing-termination": "worker-open",
  "second-missing-termination": "worker-open",
};
async function fixtureAssets(control) {
let mutations = 0;
const result = await build({
  configFile: false, envFile: false, root: path.resolve("tests/browser/shared-session"),
  plugins: [{
    name: "local-identity-only", enforce: "pre",
    resolveId(id) {
      if (id === "@/hooks/use-auth" || id === "./use-auth" || /\/hooks\/use-auth(?:\.ts)?$/.test(id))
        return path.resolve("tests/browser/shared-session/auth.ts");
    },
    transform(source, id) {
      if (!control || id !== path.resolve("client/src/lib/learning-lab.ts")) return;
      const deadline = 'timer = setTimeout(() => finish(new Error("Execution exceeded the 10-second deadline.")), 10_000);';
      const target = control.endsWith("missing-termination") ? "worker.terminate();" : deadline;
      assert.equal(source.split(target).length, 2, `Control ${control} must mutate exactly one production site`);
      mutations++;
      if (control === "second-short-deadline") {
        // Each fresh control context completes one real training job first.
        // Preserve that job and the first held job; shorten only held job two.
        return "let fixtureTrainingJobs = 0;\n" + source.replace(deadline,
          deadline.replace("10_000", '(kind === "lab" && ++fixtureTrainingJobs === 3 ? 2_000 : 10_000)'));
      }
      if (control === "second-missing-termination") {
        // Count only held training deadlines, not successful training/source
        // completion, cancellation or other errors. Keep the first termination.
        return "let fixtureTrainingTimeouts = 0;\n" + source.replace(target,
          'if (!(kind === "lab" && error?.message === "Execution exceeded the 10-second deadline." && ++fixtureTrainingTimeouts === 2)) worker.terminate();');
      }
      return source.replace(target, control === "short-deadline" ? deadline.replace("10_000", "2_000") :
        control === "removed-deadline" ? "/* fixture-only removed deadline */" :
          'if (error?.message !== "Execution exceeded the 10-second deadline.") worker.terminate();');
    },
  }, react(), tailwind()],
  css: { postcss: { plugins: [] } },
  resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
  build: { write: false, minify: false, assetsInlineLimit: 0 }, logLevel: "warn",
});
assert.equal(mutations, control ? 1 : 0, "Fault must be applied in the isolated build, never silently omitted");
return new Map(result.output.map(asset => [
  `/${asset.fileName}`, asset.type === "asset" ? asset.source : asset.code,
]));
}
let assets = await fixtureAssets();
const arrivals = [];
const headers = {
  "Permissions-Policy": "camera=(self), microphone=(self), geolocation=(), payment=(), usb=()",
  // Worker sockets bypass Playwright routing in some engines. Enforce this on
  // both the document and worker responses, without relaxing autoplay policy.
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; base-uri 'none'; form-action 'none'",
};
const server = createServer((req, res) => {
  const pathname = new URL(req.url, "http://fixture.invalid").pathname;
  const key = pathname === "/" ? "/index.html" : pathname;
  if (key === "/favicon.ico") { res.writeHead(204).end(); return; }
  if (!assets.has(key)) { arrivals.push(req.url); res.writeHead(403).end(); return; }
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.setHeader("Content-Type", key.endsWith(".html") ? "text/html" :
    key.endsWith(".css") ? "text/css" : "application/javascript");
  res.end(assets.get(key));
});
server.on("upgrade", (req, socket) => { arrivals.push(req.url); socket.destroy(); });
await new Promise(resolve => server.listen(serve ? 5176 : 0, serve ? "0.0.0.0" : "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
if (serve) {
  console.log(`Isolated shared-session fixture on port 5176; local synthetic identity/signaling only`);
} else {
  try {
    for (const name of requested) await checkEngine(name);
    for (const control of Object.keys(controls)) {
      assets = await fixtureAssets(control);
      for (const name of requested) await checkEngine(name, control);
    }
    console.log(`PASS complete requested matrix and all five timeout sensitivity controls: ${requested.join(", ")}; Linux synthetic engines, not Safari.app or physical-device evidence`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

async function checkEngine(name, control) {
  const watchdog = setTimeout(() => {
    console.error(`FAIL ${name} ${control ?? "ordinary"}: combined-flow safety deadline exceeded; NOT a pass`);
    process.exit(1);
  }, 180_000);
  const env = {};
  for (const key of ["PATH", "HOME", "TMPDIR", "XDG_CACHE_HOME", "PLAYWRIGHT_BROWSERS_PATH",
    "FONTCONFIG_FILE", "FONTCONFIG_PATH", "XDG_DATA_DIRS", "LIBGL_ALWAYS_SOFTWARE",
    "EGL_PLATFORM", "__EGL_VENDOR_LIBRARY_FILENAMES", "LIBGL_DRIVERS_PATH",
    "GST_PLUGIN_SYSTEM_PATH_1_0", "GST_PLUGIN_SCANNER_1_0"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  // Never leak application credentials into native browser children.
  const libraries = process.env[`WLS_${name.toUpperCase()}_LIBRARY_PATH`];
  if (libraries) env.LD_LIBRARY_PATH = libraries;
  if (name === "firefox") env.MOZ_DISABLE_CONTENT_SANDBOX = "1";
  const executablePath = process.env[`WNSP_TEST_${name.toUpperCase()}_PATH`] ||
    (name === "chromium" && existsSync("/repl/tools/bin/chromium") ? "/repl/tools/bin/chromium" : undefined);
  let browser;
  try {
  browser = await engines[name].launch({
    executablePath, env, timeout: 30_000,
    ...(name === "chromium" ? {
      args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
    } : {}),
    ...(name === "firefox" ? { firefoxUserPrefs: {
      "media.navigator.streams.fake": true, "media.navigator.permission.disabled": true,
    } } : {}),
  }).catch(cause => {
    throw new Error(`Requested ${name} unavailable. Install its native browser and host dependencies; unavailable is NOT passed.`, { cause });
  });
  let context;
  const blocked = [];
  try {
  context = await browser.newContext({
    viewport: { width: 390, height: 844 }, acceptDownloads: true, serviceWorkers: "block",
    ...(name === "firefox" ? {} : { permissions: ["camera", "microphone"] }),
  });
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (route.request().method() === "GET" && url.origin === origin &&
        (url.pathname === "/" || assets.has(url.pathname))) return route.continue();
    blocked.push(url.href); return route.abort();
  });
  await context.routeWebSocket("**/*", ws => { blocked.push(ws.url()); ws.close(); });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const errors = [], workers = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("worker", worker => {
    const entry = { url: worker.url(), worker, closed: false };
    worker.on("close", () => { entry.closed = true; });
    workers.push(entry);
  });
  const click = name => page.getByRole("button", { name, exact: true }).click();
  // Poll awaited native results in Node, not an async waitForFunction predicate.
  async function eventually(probe, label) {
    const until = Date.now() + 20_000;
    while (Date.now() < until) {
      if (await probe()) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw new Error(`Timed out: ${label}`);
  }
  async function mountCall() {
    await page.goto(origin);
    await page.getByTestId("video-streaming-container").waitFor();
    await page.evaluate(() => window.sessionFixture.invite());
    await click("Join with camera and microphone");
    await page.getByText("Private two-way call connected.", { exact: true }).waitFor().catch(async error => {
      console.error(name, await page.evaluate(() => ({
        failures: window.sessionFixture.failures,
        peers: window.sessionFixture.peers.map(p => ({ connection: p.connectionState, ice: p.iceConnectionState,
          local: p.localDescription?.sdp, remote: p.remoteDescription?.sdp })),
      })));
      throw error;
    });
    await eventually(() => page.evaluate(() => {
      const v = document.querySelector('[data-testid="private-call-remote"]');
      return !!v && v.videoWidth > 0 && !v.paused && v.currentTime > 0;
    }), "native decoded call playback");
  }
  async function callIntact() {
    assert.equal(await page.evaluate(() => {
      const f = window.sessionFixture;
      const v = document.querySelector('[data-testid="private-call-remote"]');
      return !!v && v.videoWidth > 0 && !v.paused &&
        f.tracks.every(t => t.readyState === "live") &&
        f.peers.slice(0, 2).every(p => p.connectionState === "connected") &&
        f.sockets.filter(s => s.url.includes("streaming")).length === 1;
    }), true, "Unrelated call owners must remain connected");
    const sample = () => page.evaluate(() => window.sessionFixture.callEvidence());
    const before = await sample();
    assert.equal(before.muted, true, "Real component starts muted with normal autoplay policy");
    await eventually(async () => {
      const after = await sample();
      return after.decoded > before.decoded && after.time > before.time;
    }, "displayed remote track keeps decoding")
      .catch(async error => {
        console.error(name, "decode diagnostic", await page.evaluate(async () => ({
          video: [...document.querySelectorAll("video")].map(v => ({
            width: v.videoWidth, time: v.currentTime, paused: v.paused,
            quality: v.getVideoPlaybackQuality(),
          })),
          stats: await Promise.all(window.sessionFixture.peers.slice(0, 2).map(async p => [...(await p.getStats()).values()])),
        })));
        throw error;
      });
  }
  async function acceptFile(paced = false) {
    await click("Files");
    await eventually(() => page.evaluate(() => window.sessionFixture.sockets.some(s => s.url.includes("p2p-files"))), "file socket");
    const id = await page.evaluate(paced => window.sessionFixture.offer(paced), paced);
    await page.getByTestId("p2p-receive-tab").click();
    await click("Accept and receive");
    await eventually(() => page.evaluate(id => window.sessionFixture.accepted.has(id), id), "explicit acceptance");
    return id;
  }
  async function receiveFile(id) {
    await page.evaluate(id => window.sessionFixture.release(id), id);
    await eventually(() => page.evaluate(id => window.sessionFixture.received.has(id), id), "verified receipt");
    await verifyDownload(id);
  }
  async function verifyDownload(id) {
    await click("Files");
    const downloadReady = page.waitForEvent("download");
    await page.locator(`a[download="${id}.bin"]`).click();
    const download = await downloadReady;
    assert.equal(download.suggestedFilename(), `${id}.bin`);
    const bytes = await readFile(await download.path());
    const transferNumber = Number(/^local-file-(\d+)$/.exec(id)?.[1]);
    assert.ok(Number.isSafeInteger(transferNumber) && transferNumber > 0);
    const expected = Buffer.from(Array.from({ length: 262_144 }, (_, i) => (i * 17 + transferNumber) % 251));
    assert.deepEqual(bytes, expected, `Downloaded bytes match independent oracle for ${id}`);
  }
  await mountCall();
  const sourceTimeoutFile = await acceptFile(!control);
  const sourceRetryFile = control ? undefined : await acceptFile();
  const fileSnapshot = () => page.evaluate(id => window.sessionFixture.fileEvidence(id), sourceTimeoutFile);
  async function waitForFileBatch(bytes) {
    await eventually(async () => {
      const evidence = await fileSnapshot();
      return evidence.bytes === bytes && evidence.pendingOffset === bytes &&
        evidence.progress === bytes / 262_144 * 100;
    }, `native receiver and real progress reached ${bytes} bytes for ${sourceTimeoutFile}`);
    const evidence = await fileSnapshot();
    assert.equal(evidence.accepted, true);
    assert.equal(evidence.received, false, "Partial bytes cannot be a verified receipt");
    assert.equal(evidence.cancelled, false);
    assert.equal(evidence.channelState, "open", "Transfer must use an open native data channel");
    assert.equal(evidence.endMessages, 0, "No completion message before the final source batch");
    assert.equal(evidence.chunks, bytes / 16_384, "Actual native binary chunk delivery");
    return evidence;
  }
  // Establish actual partial delivery BEFORE starting the held source job.
  let sourceFileBefore;
  if (!control) {
    await page.evaluate(id => window.sessionFixture.release(id), sourceTimeoutFile);
    sourceFileBefore = await waitForFileBatch(65_536);
  }
  await click("Learning Lab");
  const labWorkers = () => workers.filter(w => w.url.includes("learning-lab.worker"));
  async function newLabWorker(action) {
    const before = labWorkers().length;
    await action();
    await eventually(async () => labWorkers().length === before + 1, "specific native Lab worker observed");
    return labWorkers().at(-1);
  }
  function requireTimeout(condition, reason, message) {
    if (!condition) {
      const error = new Error(message);
      error.timeoutVerdict = reason;
      throw error;
    }
  }
  async function observeDeadline(entry, alert, label, duringStall = async () => {}) {
    const samples = [];
    while (!(await alert.isVisible())) {
      samples.push(await page.evaluate(() => window.sessionFixture.callEvidence()));
      await callIntact();
      const elapsed = await page.evaluate(() => window.heldLab.elapsed());
      requireTimeout(elapsed < 20_000, "missing-deadline",
        `${label}: production deadline must settle without the runner watchdog`);
      await duringStall(elapsed);
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    const elapsedMs = await page.evaluate(() => window.heldLab.timeoutElapsed());
    // Production schedules the timer immediately before postMessage; tolerate
    // scheduling skew, never an accelerated clock or injected early failure.
    requireTimeout(elapsedMs >= 9_900, "early-deadline", `${label}: reach the real production ten-second deadline`);
    requireTimeout(elapsedMs < 20_000, "late-deadline", `${label}: bounded timeout UI observation`);
    assert.ok(samples.length >= 2, `${label}: observe the call during the stall`);
    assert.ok(samples.at(-1).decoded > samples[0].decoded &&
      samples.at(-1).time > samples[0].time, `${label}: displayed track decoded throughout the stall`);
    const closeBy = Date.now() + 20_000;
    while (!entry.closed && Date.now() < closeBy) {
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    requireTimeout(entry.closed, "worker-open", `${label}: native worker must close before context teardown`);
    return { elapsedMs, samples };
  }
  let sourceDeadline, sourceTimedOut, sourceRecovered;
  const sourceFileProgress = [];
  let sourceFileCompletedDuringStall;
  // The ordinary flow retains independent source timeout coverage. Fault
  // contexts isolate the training verdict rather than failing earlier on source.
  if (!control) {
  // Exercise sourceError before any training has run: this cannot be satisfied
  // by the training error branch or recovery from an injected worker exception.
  const editedSource = "print(1341 + 7)";
  await page.getByLabel("Editable WLS source", { exact: true }).fill(editedSource);
  await page.evaluate(() => {
    window.heldLab = window.sessionFixture.holdNextLabRequest("source");
  });
  sourceTimedOut = await newLabWorker(() => click("Run source separately"));
  await sourceTimedOut.worker.evaluate(() => {
    self.onmessage = event => {
      self.heldLabKind = event.data.kind;
      self.heldLabInput = event.data.input;
    };
  });
  await page.evaluate(() => window.heldLab.deliver());
  await eventually(() => sourceTimedOut.worker.evaluate(source =>
    self.heldLabKind === "source" && self.heldLabInput === source, editedSource),
  "exact edited source parked in the native worker");
  const sourcePanel = page.locator('[aria-labelledby="source-heading"]');
  sourceDeadline = await observeDeadline(sourceTimedOut, sourcePanel.getByRole("alert").filter({
    hasText: "Execution exceeded the 10-second deadline.",
  }), "edited source timeout", async elapsed => {
    const stage = sourceFileProgress.length;
    if (sourceFileCompletedDuringStall || elapsed < (stage + 1) * 1_000) return;
    assert.equal(sourceTimedOut.closed, false, "Source worker must still be running during file progress");
    await page.evaluate(id => window.sessionFixture.advanceFile(id), sourceTimeoutFile);
    if (stage < 2) {
      const evidence = await waitForFileBatch((stage + 2) * 65_536);
      sourceFileProgress.push({ ...evidence, elapsedMs: await page.evaluate(() => window.heldLab.elapsed()) });
      await callIntact();
      return;
    }
    await eventually(() => page.evaluate(id => window.sessionFixture.received.has(id), sourceTimeoutFile),
      "active file finishes while edited source is still stalled");
    const completed = await fileSnapshot();
    assert.equal(completed.bytes, 262_144);
    assert.equal(completed.chunks, 16);
    assert.equal(completed.endMessages, 1, "Native completion message after all binary chunks");
    assert.equal(completed.cancelled, false);
    await verifyDownload(sourceTimeoutFile);
    await callIntact();
    await click("Learning Lab");
    const completedAt = await page.evaluate(() => window.heldLab.elapsed());
    assert.ok(completedAt < 9_900, "Full downloaded-byte verification finishes BEFORE the source deadline");
    assert.equal(sourceTimedOut.closed, false, "File download cannot depend on source-worker termination");
    assert.equal(await sourcePanel.getByRole("alert").count(), 0, "Source is still stalled without a timeout result");
    sourceFileCompletedDuringStall = { ...completed, elapsedMs: completedAt };
  });
  assert.equal(sourceFileProgress.length, 2, "Two distinct partial native progress advances during the stall");
  assert.ok(sourceFileCompletedDuringStall, "A pending offer or post-timeout transfer cannot satisfy this case");
  assert.equal(await sourcePanel.getByRole("alert").count(), 1, "The independent source-error UI appears");
  assert.equal(await page.getByRole("alert").filter({
    hasText: "Execution exceeded the 10-second deadline.",
  }).count(), 1, "No training deadline alert may duplicate the source error");
  assert.equal(await page.getByRole("heading", { name: "What the model learned", exact: true }).count(), 0,
    "No training result may satisfy the source-only path");
  assert.equal(await sourcePanel.getByText("Local execution output", { exact: true }).count(), 0,
    "A stalled source cannot display successful output");
  assert.equal(await page.getByLabel("Editable WLS source", { exact: true }).inputValue(), editedSource);
  assert.equal(await page.getByRole("button", { name: "Run source separately", exact: true }).isEnabled(), true);
  assert.equal(await page.getByRole("button", { name: "Train and evaluate", exact: true }).isEnabled(), true);
  assert.equal(await page.getByRole("button", { name: "Cancel execution", exact: true }).count(), 0);
  assert.deepEqual(await page.evaluate(() => window.sessionFixture.labRuns.map(run => ({
    messages: run.messages.length, errors: run.errors,
  }))), [{ messages: 0, errors: 0 }], "Real source deadline, without a result or injected worker error");
  assert.equal(await page.evaluate(id => window.sessionFixture.received.has(id) &&
    !window.sessionFixture.cancelled.has(id), sourceTimeoutFile), true,
  "Source timeout must preserve its specific already-verified transfer");
  assert.equal(await page.evaluate(id => window.sessionFixture.accepted.has(id) &&
    !window.sessionFixture.received.has(id) && !window.sessionFixture.cancelled.has(id), sourceRetryFile), true,
  "Source timeout must preserve its specific accepted pending transfer");
  // Retry immediately in the same mounted source panel, before training, file
  // release or panel switches. No handoff gate or injected failure on this run.
  const retrySource = await page.evaluate(() => window.sessionFixture.sourceRetry);
  assert.notEqual(retrySource, editedSource);
  await page.getByLabel("Editable WLS source", { exact: true }).fill(retrySource);
  sourceRecovered = await newLabWorker(() => click("Run source separately"));
  assert.notEqual(sourceRecovered.worker, sourceTimedOut.worker, "Source retry needs a fresh native worker");
  await sourcePanel.getByText("Local execution output", { exact: true }).waitFor();
  await eventually(async () => sourceRecovered.closed, "retried source worker closed before context teardown");
  assert.deepEqual(await page.evaluate(() => window.sessionFixture.labRuns.map(run => ({
    messages: run.messages, errors: run.errors,
  }))), [
    { messages: [], errors: 0 },
    { messages: [{ ok: true, result: { output: ["1351", "42"], cycles: 11 } }], errors: 0 },
  ], "Real source-only recovery must emit exactly the edited result, not training or a synthetic response");
  assert.equal(await sourcePanel.locator("pre").textContent(), "1351\n42");
  assert.equal(await sourcePanel.getByText("11 cycles", { exact: true }).count(), 1);
  assert.equal(await sourcePanel.getByRole("alert").count(), 0, "Source retry clears its deadline error");
  assert.equal(await page.getByRole("alert").filter({
    hasText: "Execution exceeded the 10-second deadline.",
  }).count(), 0, "No stale source deadline elsewhere");
  assert.equal(await page.getByLabel("Editable WLS source", { exact: true }).inputValue(), retrySource);
  assert.equal(await page.getByRole("button", { name: "Run source separately", exact: true }).isEnabled(), true);
  assert.equal(await page.getByRole("button", { name: "Train and evaluate", exact: true }).isEnabled(), true);
  assert.equal(await page.getByRole("button", { name: "Cancel execution", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Cancel run", exact: true }).count(), 0);
  assert.equal(await page.getByRole("heading", { name: "What the model learned", exact: true }).count(), 0,
    "Source recovery completes before any training");
  assert.equal(await page.evaluate(id => window.sessionFixture.accepted.has(id) &&
    !window.sessionFixture.received.has(id) && !window.sessionFixture.cancelled.has(id), sourceRetryFile), true,
  "The same accepted transfer remains pending through source recovery");
  await callIntact();
  await receiveFile(sourceRetryFile);
  await callIntact();
  await page.evaluate(() => window.heldLab.dispose());
  }
  const timeoutFile = control ? sourceTimeoutFile : await acceptFile();
  await click("Learning Lab");
  const trained = await newLabWorker(() => click("Train and evaluate"));
  await page.getByText("What the model learned", { exact: true }).waitFor();
  await eventually(async () => trained.closed, "successful Lab worker closed before context teardown");
  for (const panel of ["Files", "Call", "Learning Lab"]) {
    await click(panel); await callIntact();
  }
  // Deliver the actual request to the actual production worker, but park its
  // message handler. Only this disposable worker is changed; the production
  // job's timer and termination path are untouched in the ordinary build.
  // Fault builds change only the exact production site, never this verdict.
  const timeoutAlert = page.locator('[aria-labelledby="data-heading"]').getByRole("alert").filter({
    hasText: "Execution exceeded the 10-second deadline.",
  });
  await page.evaluate(() => {
    window.timeoutLab = document.querySelector('[aria-labelledby="data-heading"]');
  });
  const trainingTimeouts = [];
  const secondDeadlineControl = control === "second-short-deadline";
  const secondTerminationControl = control === "second-missing-termination";
  const secondRunControl = secondDeadlineControl || secondTerminationControl;
  let timedOut;
  let rejection;
  let rejectedRun;
  let rejectedTiming;
  for (let run = 0; run < (control && !secondRunControl ? 1 : 2); run++) {
    const previous = trainingTimeouts.at(-1);
    if (previous) {
      assert.equal(previous.entry.closed, true, "First timed-out worker closed before the next run");
      assert.equal(await timeoutAlert.count(), 1, "Second gate is installed with the first alert still present");
    }
    assert.equal(await page.evaluate(() => {
      window.previousHeldLab = window.heldLab;
      window.heldLab = window.sessionFixture.holdNextLabRequest();
      return window.heldLab !== window.previousHeldLab &&
        window.heldLab.timing().startedAt === undefined &&
        window.heldLab.timing().alertClearedAt === undefined &&
        window.heldLab.timing().timeoutAt === undefined;
    }), true, "Every held training run starts with a fresh gate/observer and empty timing evidence");
    timedOut = await newLabWorker(() => click("Train and evaluate"));
    assert.notEqual(timedOut.worker, trained.worker, "Held training cannot reuse the successful worker");
    if (previous) assert.notEqual(timedOut.worker, previous.entry.worker, "Second timeout uses a fresh native worker");
    await timedOut.worker.evaluate(() => {
      self.onmessage = event => {
        self.heldLabKind = event.data.kind;
        self.heldLabInput = event.data.input;
      };
    });
    await page.evaluate(() => window.heldLab.deliver());
    await eventually(() => timedOut.worker.evaluate(() =>
      self.heldLabKind === "lab" && self.heldLabInput != null), "native Lab request parked in worker");
    await eventually(() => page.evaluate(() => window.heldLab.timing().alertClearedAt !== undefined),
      "current request's observer saw the previous deadline alert clear");
    const started = await page.evaluate(() => window.heldLab.timing());
    assert.equal(started.timeoutAt, undefined, "No stale alert may timestamp a newly started run");
    assert.ok(started.alertClearedAt >= started.startedAt, "Alert clearance belongs to the current request");
    if (previous) assert.ok(started.startedAt > previous.timing.timeoutAt, "Second request starts after the first deadline");
    assert.equal(await page.evaluate(() => window.timeoutLab.isConnected &&
      window.timeoutLab === document.querySelector('[aria-labelledby="data-heading"]')), true,
    "Consecutive runs retain the same mounted Lab");
    try {
      const deadline = await observeDeadline(timedOut, timeoutAlert, `training timeout ${run + 1}`);
      const timing = await page.evaluate(() => window.heldLab.timing());
      assert.equal(timing.startedAt, started.startedAt, "Request timestamp cannot change during the run");
      assert.equal(deadline.elapsedMs, timing.timeoutAt - timing.startedAt, "Deadline is measured from this request");
      if (previous) {
        assert.ok(timing.timeoutAt > previous.timing.timeoutAt, "Second timeout needs a new alert timestamp");
        assert.deepEqual(await page.evaluate(() => window.previousHeldLab.timing()), previous.timing,
          "The disconnected first observer cannot change its evidence during the second run");
      }
      assert.equal(await page.getByRole("button", { name: "Train and evaluate", exact: true }).isEnabled(), true);
      assert.equal(await page.getByRole("button", { name: "Cancel run", exact: true }).count(), 0);
      assert.deepEqual(await page.evaluate(index => ({
        messages: window.sessionFixture.labRuns[index].messages.length,
        errors: window.sessionFixture.labRuns[index].errors,
      }), labWorkers().length - 1), { messages: 0, errors: 0 }, "Held training has no native result or error");
      trainingTimeouts.push({ ...deadline, timing, entry: timedOut });
      // Disposal cannot supply worker-close evidence: observeDeadline already
      // required native closure, before creating the next gate or tearing down.
      await page.evaluate(() => window.heldLab.dispose());
      await callIntact();
    } catch (error) {
      if (!control || error.timeoutVerdict !== controls[control]) throw error;
      assert.equal(run, secondRunControl ? 1 : 0, "Control must fail on its intended held training run");
      assert.equal(trainingTimeouts.length, run, "Every earlier held run must pass the complete ordinary verdict");
      rejection = error.timeoutVerdict;
      rejectedRun = run + 1;
      rejectedTiming = await page.evaluate(() => window.heldLab.timing());
      break;
    }
  }
  if (control) {
    assert.equal(rejection, controls[control], `Ordinary timeout verdict must reject ${control}`);
    if (secondDeadlineControl) {
      assert.equal(trainingTimeouts.length, 1, "First held training deadline must pass before the second is rejected");
      assert.deepEqual(await page.evaluate(() => window.previousHeldLab.timing()), trainingTimeouts[0].timing,
        "First observer evidence must remain unchanged even when the second deadline is early");
      assert.ok(rejectedTiming.timeoutAt > trainingTimeouts[0].timing.timeoutAt,
        "Early second verdict must use a new timeout observation");
    }
    // Establish the fault before explicit fixture cleanup. Context shutdown or
    // this termination must never provide evidence for the ordinary verdict.
    assert.equal(await page.evaluate(() => window.heldLab.elapsed() < 60_000), true);
    assert.deepEqual(await page.evaluate(index => ({
      messages: window.sessionFixture.labRuns[index].messages,
      errors: window.sessionFixture.labRuns[index].errors,
    }), labWorkers().length - 1), { messages: [], errors: 0 }, "Rejected held run has no native result or error");
    if (secondTerminationControl) {
      assert.equal(trainingTimeouts.length, 1, "First full production timeout must pass the ordinary verdict");
      assert.equal(trainingTimeouts[0].entry.closed, true, "First worker closed before second-run rejection");
      assert.notEqual(timedOut.worker, trainingTimeouts[0].entry.worker);
      const timing = await page.evaluate(() => window.heldLab.timing());
      assert.ok(timing.timeoutAt > trainingTimeouts[0].timing.timeoutAt,
        "Second-run rejection uses a fresh deadline alert");
      assert.deepEqual(await page.evaluate(() => window.previousHeldLab.timing()), trainingTimeouts[0].timing,
        "First observer evidence remains unchanged through second-run rejection");
    }
    let faultWorkerReachableBeforeCleanup = false;
    if (control !== "short-deadline" && !secondDeadlineControl) {
      assert.equal(timedOut.closed, false);
      assert.equal(await timedOut.worker.evaluate(() => self.heldLabKind), "lab",
        "Fault worker must still be natively reachable before explicit cleanup");
      faultWorkerReachableBeforeCleanup = true;
    } else {
      await eventually(async () => timedOut.closed, "early-deadline worker closed before explicit cleanup");
    }
    await page.evaluate(() => {
      window.heldLab.dispose();
      window.sessionFixture.unmount();
      window.sessionFixture.cleanup();
    });
    await eventually(async () => workers.every(w => w.closed), "control workers closed before context shutdown");
    assert.deepEqual(await page.evaluate(() => ({
      tracksEnded: window.sessionFixture.tracks.every(t => t.readyState === "ended"),
      peersClosed: window.sessionFixture.peers.every(p => p.connectionState === "closed"),
      socketsClosed: window.sessionFixture.sockets.every(s => s.readyState === 3),
      failures: window.sessionFixture.failures,
    })), { tracksEnded: true, peersClosed: true, socketsClosed: true, failures: [] });
    assert.deepEqual(errors, []);
    assert.deepEqual(blocked, []);
    assert.deepEqual(arrivals, []);
    await context.close();
    context = undefined;
    console.log(JSON.stringify({ engine: name, control, ordinaryTimeoutRejected: rejection,
      rejectedRun, rejectedTiming,
      passedTrainingTimeouts: trainingTimeouts.map(({ elapsedMs, timing, entry }) =>
        ({ elapsedMs, timing, closedBeforeCleanup: entry.closed })),
      rejectedTrainingRun: rejectedRun, faultWorkerReachableBeforeCleanup,
      completedTrainingTimeouts: trainingTimeouts.map(({ elapsedMs, entry }) => ({
        elapsedMs, workerClosedBeforeCleanup: entry.closed,
      })),
      cleanupBeforeContext: true, networkAttempts: 0 }));
    return;
  }
  assert.equal(trainingTimeouts.length, 2, "Both independent production training deadlines were observed");
  const { elapsedMs: timeoutElapsedMs, samples: timeoutSamples } = trainingTimeouts[0];
  assert.equal(await page.evaluate(id => window.sessionFixture.accepted.has(id) &&
    !window.sessionFixture.received.has(id) && !window.sessionFixture.cancelled.has(id), timeoutFile), true,
  "The same accepted transfer stays pending through both training timeouts");
  await receiveFile(timeoutFile);
  await callIntact();
  const file = await acceptFile();
  await click("Learning Lab");
  // Hold only the native Lab worker's post, then cancel while a file is accepted.
  await page.evaluate(() => {
    window.nativeWorkerPost = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function(message, ...rest) {
      if (message?.kind === "lab") return;
      return window.nativeWorkerPost.call(this, message, ...rest);
    };
  });
  const cancelled = await newLabWorker(() => click("Train and evaluate"));
  await callIntact();
  await click("Cancel run");
  await eventually(async () => cancelled.closed, "cancelled Lab worker closed before context teardown");
  await callIntact();
  // Raise an actual asynchronous worker error, not a synthetic DOM error event.
  const faulted = await newLabWorker(() => click("Train and evaluate"));
  await callIntact();
  await faulted.worker.evaluate(() => {
    setTimeout(() => { throw new Error("Injected local learning worker failure"); }, 0);
  });
  await page.getByRole("alert").filter({ hasText: "Learning worker failed" }).waitFor();
  await eventually(async () => faulted.closed, "errored Lab worker closed before context teardown");
  assert.equal(await page.getByRole("heading", { name: "What the model learned", exact: true }).count(), 0,
    "Failed training must not leave a stale successful result");
  assert.deepEqual(await page.evaluate(() => window.sessionFixture.labRuns.map(run => ({
    messages: run.messages.length, errors: run.errors,
  }))), [
    { messages: 0, errors: 0 },
    { messages: 1, errors: 0 },
    { messages: 1, errors: 0 }, { messages: 0, errors: 0 },
    { messages: 0, errors: 0 },
    { messages: 0, errors: 0 }, { messages: 0, errors: 1 },
  ], "The failure came from the actual native worker, without a successful response");
  await page.evaluate(() => { Worker.prototype.postMessage = window.nativeWorkerPost; });
  // Retry in the same mounted Lab immediately after failure, before releasing
  // the accepted file or starting the later held-pending leave scenario.
  // Different held-out rows distinguish this response/UI from the first run.
  await page.getByLabel("Held-out evaluation", { exact: true }).fill(JSON.stringify([
    { x1: "-0.500", x2: "-0.500", label: 0 },
    { x1: "0.500", x2: "0.500", label: 1 },
    { x1: "-0.500", x2: "-0.500", label: 0 },
  ]));
  const recovered = await newLabWorker(() => click("Train and evaluate"));
  assert.notEqual(recovered.worker, faulted.worker, "Retry must use a fresh native worker");
  assert.notEqual(recovered.worker, trained.worker, "Retry cannot reuse the original successful worker");
  await page.getByRole("heading", { name: "What the model learned", exact: true }).waitFor();
  await eventually(async () => recovered.closed, "recovered Lab worker closed before context teardown");
  const recoveryMessages = await page.evaluate(() => window.sessionFixture.labRuns[7].messages);
  assert.equal(recoveryMessages.length, 1, "Fresh worker must return exactly one genuine result");
  const recoveryResponse = recoveryMessages[0];
  assert.equal(recoveryResponse.ok, true);
  const recoveryResult = recoveryResponse.result;
  assert.deepEqual(recoveryResult.predictions, [0, 1, 0]);
  assert.equal(recoveryResult.finalMistakes, 0);
  assert.equal(recoveryResult.evaluationMistakes, 0);
  assert.equal(recoveryResult.parameterUpdates.length, 12, "Real three-epoch training completed");
  assert.deepEqual(recoveryResult.sources.map(stage => stage.label), ["Train classifier", "Evaluate classifier"]);
  assert.ok(recoveryResult.sources.every(stage => stage.source.length > 0 && stage.cycles > 0 && stage.cycles <= 2048),
    "Both real WLS training and evaluation executed");
  const resultPanel = page.getByRole("region", { name: "What the model learned", exact: true });
  assert.deepEqual(await resultPanel.locator("code").allTextContents(), Object.values(recoveryResult.model));
  assert.deepEqual(await resultPanel.locator("tbody").first().locator("tr").evaluateAll(rows =>
    rows.map(row => [...row.querySelectorAll("td")].map(cell => cell.textContent))),
  recoveryResult.predictions.map((prediction, index) => [
    String(index + 1).padStart(2, "0"), String(prediction), recoveryResult.scores[index], String(prediction), "match",
  ]), "Displayed held-out rows must match the fresh native response");
  assert.equal(await page.getByRole("alert").filter({ hasText: "Learning worker failed" }).count(), 0,
    "Successful retry clears the previous Lab error without asserting unrelated call/file alerts");
  assert.equal(await page.getByRole("button", { name: "Train and evaluate", exact: true }).isEnabled(), true);
  assert.equal(await page.getByRole("button", { name: "Cancel run", exact: true }).count(), 0);
  assert.equal(await page.evaluate(id => window.sessionFixture.accepted.has(id) &&
    !window.sessionFixture.received.has(id) && !window.sessionFixture.cancelled.has(id), file), true,
  "The accepted file must stay pending throughout training recovery");
  await callIntact();
  await receiveFile(file);
  await callIntact();
  // Accepted fifth transfer survives leaving media with a pending Lab worker.
  const second = await acceptFile();
  await click("Learning Lab");
  await page.evaluate(() => {
    Worker.prototype.postMessage = function(message, ...rest) {
      if (message?.kind === "lab") return;
      return window.nativeWorkerPost.call(this, message, ...rest);
    };
  });
  const pending = await newLabWorker(() => click("Train and evaluate"));
  assert.equal(pending.closed, false, "Leave must exercise an active Lab worker");
  await callIntact();
  await page.getByRole("button", { name: "Leave broadcast", exact: true }).click();
  await page.getByText("Local session lobby", { exact: true }).waitFor();
  await eventually(async () => pending.closed, "Lab worker closed on leave before context shutdown");
  assert.equal(await page.evaluate(() => window.sessionFixture.sockets.find(s => s.url.includes("p2p-files")).readyState), 1);
  await receiveFile(second);
  // A mounted workspace owns cleanup; unrelated external resources stay live.
  await page.evaluate(() => {
    window.independentPeer = new RTCPeerConnection();
    window.sessionFixture.unmount();
  });
  assert.equal(await page.evaluate(() => window.sessionFixture.sockets.every(s => s.readyState === 3)), true);
  assert.equal(await page.evaluate(() => window.independentPeer.connectionState), "new");
  await page.evaluate(() => { window.independentPeer.close(); window.sessionFixture.cleanup(); });
  await eventually(async () => workers.every(w => w.closed), "all workers closed before context shutdown");
  assert.equal(labWorkers().length, 9, "All nine native Lab lifecycle runs, including source timeout/retry and consecutive training timeouts, ran");
  assert.ok(workers.length >= 14 && workers.length <= 16, "Bounded Lab and real file-integrity workers were exercised");
  assert.deepEqual(await page.evaluate(() => window.sessionFixture.labRuns.map(run => ({
    messages: run.messages.length, errors: run.errors,
  }))), [
    { messages: 0, errors: 0 },
    { messages: 1, errors: 0 },
    { messages: 1, errors: 0 }, { messages: 0, errors: 0 },
    { messages: 0, errors: 0 },
    { messages: 0, errors: 0 }, { messages: 0, errors: 1 },
    { messages: 1, errors: 0 }, { messages: 0, errors: 0 },
  ]);
  assert.deepEqual(await page.evaluate(() => ({
    capture: window.sessionFixture.captureRequests.length,
    tracksEnded: window.sessionFixture.tracks.every(t => t.readyState === "ended"),
    peersClosed: window.sessionFixture.peers.every(p => p.connectionState === "closed"),
  })), { capture: 2, tracksEnded: true, peersClosed: true });
  assert.deepEqual(errors, []);
  assert.deepEqual(await page.evaluate(() => window.sessionFixture.failures), []);
  assert.deepEqual(blocked, []);
  assert.deepEqual(arrivals, []);
  const report = {
    engine: name, automationReportedVersion: browser.version(),
    capture: name === "chromium" ? "native fake-device flags" :
      name === "firefox" ? "native media.navigator.streams.fake" : "native WebKit automation mock devices",
    evidence: `synthetic native Linux ${name}; not Safari.app or participant-confirmed physical evidence`,
    decodedPrivateCall: true, panelSwitches: true, trainingAndCancel: true, workerFailure: true,
    completedTrainingAfterWorkerFailure: true, recoveryUsedFreshWorker: true,
    recoveredResultVerified: true, decodedRemoteTrackAfterRecovery: true,
    productionTimeout: true, timeoutElapsedMs, timeoutDecodeSamples: timeoutSamples.length,
    timeoutFileVerified: timeoutFile, timeoutWorkerClosedBeforeContext: trainingTimeouts[0].entry.closed,
    consecutiveTrainingTimeouts: trainingTimeouts.map(({ elapsedMs, samples, timing, entry }) => ({
      elapsedMs, decodeSamples: samples.length, ...timing, workerClosedBeforeContext: entry.closed,
    })),
    consecutiveTimeoutsSameMountedLab: true, consecutiveTimeoutsFreshWorkersAndObservers: true,
    productionSourceTimeout: true, sourceTimeoutElapsedMs: sourceDeadline.elapsedMs,
    sourceTimeoutDecodeSamples: sourceDeadline.samples.length,
    sourceTimeoutFileVerified: sourceTimeoutFile, sourceTimeoutWorkerClosedBeforeContext: sourceTimedOut.closed,
    sourceFileBefore, sourceFileProgress, sourceFileCompletedDuringStall,
    independentSourceErrorUI: true,
    completedEditedSourceAfterTimeout: true, sourceRecoveryUsedFreshWorker: true,
    sourceRecoveryOutput: ["1351", "42"], sourceRecoveryCycles: 11,
    sourceRecoveryErrorClearedAndIdle: true, decodedRemoteTrackAfterSourceRecovery: true,
    sourceRecoveryFileVerified: sourceRetryFile,
    sourceRecoveryWorkerClosedBeforeContext: sourceRecovered.closed,
    acceptedFilesVerified: 5, fileSurvivesMediaLeave: true, ownedUnmount: true,
    workerCount: workers.length, workersClosedBeforeContext: true, networkAttempts: blocked.length,
  };
  await context.close();
  context = undefined;
  console.log(JSON.stringify(report, null, 2));
  } finally {
    await context?.close();
  }
  } finally {
    await browser?.close();
    clearTimeout(watchdog);
  }
}
