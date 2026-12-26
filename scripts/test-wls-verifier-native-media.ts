/**
 * Bounded, credential-free Linux WebKit media controls. No app/account/server.
 * Run through the parent branch so every native descendant is supervised.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { accessSync, constants, mkdirSync, mkdtempSync, readFileSync,
  rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeEnvironment, superviseProbe } from "./development-soak-process";
import { assertNativeMediaResult, withoutWavDecoder } from "./fixtures/wls-verifier-media-control";

type Libraries = {
  libraryPath: string; eglVendor: string; drivers: string; tlsModules: string;
  gstreamerPlugins: string; gstreamerScanner: string;
};
const childMode = process.argv[2];

if (!childMode) {
  assert.equal(process.platform, "linux", "Native plugin controls require Linux");
  const scratch = mkdtempSync(join(tmpdir(), "verifier-native-media-"));
  try {
    // Host evaluator settings never enter the native child. No real secrets
    // are enumerated or copied, and no packages are installed/modified.
    const libraries: Libraries = JSON.parse(execFileSync("nix-instantiate",
      ["--eval", "--strict", "--json", "scripts/browser-host-libraries.nix"], {
        encoding: "utf8", timeout: 30_000, maxBuffer: 65_536,
        env: { ...probeEnvironment(), ...Object.fromEntries([
          "NIX_PATH", "NIX_CONFIG", "NIX_SSL_CERT_FILE", "SSL_CERT_FILE", "SSL_CERT_DIR",
        ].flatMap(key => process.env[key] ? [[key, process.env[key]!]] : [])) },
      }));
    for (const path of libraries.gstreamerPlugins.split(":")) {
      assert.ok(statSync(path).isDirectory(), "Native positive control requires installed plugin directories");
      accessSync(path, constants.R_OK | constants.X_OK);
    }
    const settings = join(scratch, "libraries.json");
    writeFileSync(settings, JSON.stringify(libraries), { mode: 0o600 });
    // Positive controls bracket the fault, in fresh browser processes/registries.
    // A general host failure, crash, timeout or failed launch cannot pass.
    for (const mode of ["positive-before", "missing-decoder", "positive-after"]) {
      await superviseProbe(import.meta.filename, [mode, scratch, settings], 65_000);
    }
    console.log("PASS: native WebKit capture and WAV playback; missing decoder explicitly rejected; restored playback verified");
    console.log("Scope: Linux WebKit synthetic media only; not Safari.app, physical devices, or RTC delivery");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
} else {
  assert.ok(["positive-before", "missing-decoder", "positive-after"].includes(childMode));
  const [, , , scratch, settings] = process.argv;
  const libraries: Libraries = JSON.parse(readFileSync(settings, "utf8"));
  const directory = join(scratch, childMode);
  mkdirSync(directory, { mode: 0o700 });
  const broken = childMode === "missing-decoder";
  let plugins = libraries.gstreamerPlugins;
  if (broken) {
    // Preserve core/capture/sinks/WAV parsing; remove the mu-law decoder and
    // libav fallback. Symlinks never mutate installed plugins or registries.
    plugins = withoutWavDecoder(libraries.gstreamerPlugins, directory);
  }
  // Force complete fresh discovery. Neither user plugins nor a shared registry
  // may silently restore the removed elements.
  const env = {
    ...probeEnvironment(), LD_LIBRARY_PATH: libraries.libraryPath,
    LIBGL_ALWAYS_SOFTWARE: "1", EGL_PLATFORM: "surfaceless",
    __EGL_VENDOR_LIBRARY_FILENAMES: libraries.eglVendor,
    LIBGL_DRIVERS_PATH: libraries.drivers, GIO_EXTRA_MODULES: libraries.tlsModules,
    GST_PLUGIN_SYSTEM_PATH_1_0: plugins, GST_PLUGIN_SYSTEM_PATH: plugins,
    GST_PLUGIN_PATH_1_0: "", GST_PLUGIN_PATH: "",
    GST_PLUGIN_SCANNER: libraries.gstreamerScanner,
    GST_PLUGIN_SCANNER_1_0: libraries.gstreamerScanner,
    GST_REGISTRY: join(directory, "registry.bin"),
    GST_REGISTRY_1_0: join(directory, "registry.bin"),
  };
  // Native playback of generated mu-law WAV, not canPlayType(), a launch/version
  // probe, JS decoding, or a mocked HTMLMediaElement.
  const rate = 16_000, samples = rate * 2;
  const wav = Buffer.alloc(44 + samples);
  wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(7, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate, 28);
  wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34);
  wav.write("data", 36); wav.writeUInt32LE(samples, 40);
  // Alternating signed mu-law samples form a 440 Hz square wave.
  for (let i = 0; i < samples; i++) wav[44 + i] = Math.sin(i * 440 * 2 * Math.PI / rate) >= 0 ? 0x8f : 0x0f;
  // Like the verifier launcher, use the pinned Nix closure rather than
  // Playwright's ldconfig-cache probe. Only actual media results count below.
  process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
  const { webkit } = await import("playwright-core");
  const browser = await webkit.launch({ env, timeout: 20_000 });
  try {
    const context = await browser.newContext({ permissions: ["camera", "microphone"], serviceWorkers: "block" });
    const blocked: string[] = [];
    await context.route("**/*", route => {
      if (route.request().url() === "https://media.invalid/") return route.fulfill({
        contentType: "text/html", body: '<!doctype html><title>Native media control</title>',
      });
      blocked.push(route.request().url());
      return route.abort();
    });
    await context.routeWebSocket("**/*", socket => { blocked.push(socket.url()); socket.close(); });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    await page.goto("https://media.invalid/");
    assert.equal(await page.evaluate("Promise.resolve(6 * 7)"), 42);
    const capture = await page.evaluate(`(async () => {
      const stream = await navigator.mediaDevices.getUserMedia({audio: true, video: true});
      try {
        return stream.getTracks().map(track => ({kind: track.kind, state: track.readyState})).sort((a,b) => a.kind.localeCompare(b.kind));
      } finally { stream.getTracks().forEach(track => track.stop()); }
    })()`);
    assert.deepEqual(capture, [{ kind: "audio", state: "live" }, { kind: "video", state: "live" }],
      "Native capture must work even in the missing-decoder control");
    const result = await page.evaluate(`(async () => {
      const audio = document.createElement("audio");
      audio.muted = true;
      document.body.append(audio);
      let timer;
      try {
        return await Promise.race([
          new Promise(resolve => {
            audio.onerror = () => resolve({kind: "media-error", code: audio.error.code});
            audio.ontimeupdate = () => {
              if (audio.currentTime >= 0.2 && audio.readyState >= 2)
                resolve({kind: "decoded", time: audio.currentTime});
            };
            audio.src = "data:audio/wav;base64,${wav.toString("base64")}";
            audio.play().catch(error => {
              // Autoplay/permission errors are never missing-plugin evidence.
              if (audio.error) resolve({kind: "media-error", code: audio.error.code});
              else resolve({kind: "play-rejected", name: error.name});
            });
          }),
          new Promise(resolve => { timer = setTimeout(() => resolve({kind: "deadline"}), 12000); })
        ]);
      } finally { clearTimeout(timer); audio.pause(); audio.removeAttribute("src"); audio.load(); audio.remove(); }
    })()`);
    assertNativeMediaResult(result, broken);
    if (broken) {
      console.log("PASS: existing plugin directories, working native capture, explicit native missing-decoder error (4)");
    } else {
      console.log(`PASS: ${childMode}: native capture and decoded WAV playback`);
    }
    assert.deepEqual(blocked, [], "Native fixture must not contact external services");
  } finally {
    await browser.close();
  }
}
