import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, firefox, webkit } from "playwright-core";

const base = process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : null;
assert.ok(base, "REPLIT_DEV_DOMAIN is required for the running preview");
const engines = { chromium, firefox, webkit };
const explicit = process.argv.slice(2);
const requested = explicit.length ? explicit : Object.keys(engines);
assert.equal(new Set(requested).size, requested.length, "Duplicate browser engine");
for (const name of requested) assert.ok(Object.hasOwn(engines, name), `Unknown engine: ${name}`);
const output = "generated-artifacts/wls-disclosures";
await mkdir(output, { recursive: true });
const results = [];
const unavailable = [];
const scenarios = [1280, 390, 320].flatMap(width =>
  [1, 2].map(textScale => ({ width, textScale })));
const expectedLinks = ["/wavelength-lang", "/wnsp-vm", "https://github.com/nexusosdaily-code/NexusOS"];
const save = verdict => writeFile(`${output}/results.json`,
  JSON.stringify({ verdict, requested, unavailable, results }, null, 2));

// Test text-only enlargement, not DPR or root sizing (which also enlarges boxes).
// Snapshot computed sizes first so nested rem/em inheritance is not doubled twice.
async function scaleText(page, scale) {
  return page.evaluate(scale => {
    const elements = [...document.querySelectorAll("body, body *")].map(el => {
      const style = getComputedStyle(el);
      return { el, font: parseFloat(style.fontSize), line: style.lineHeight };
    });
    const paragraph = document.querySelector("#wls-protocol-evidence p");
    const before = parseFloat(getComputedStyle(paragraph).fontSize);
    for (const { el, font, line } of elements) {
      el.style.setProperty("font-size", `${font * scale}px`, "important");
      if (line !== "normal") el.style.setProperty("line-height", `${parseFloat(line) * scale}px`, "important");
    }
    return { before, after: parseFloat(getComputedStyle(paragraph).fontSize) };
  }, scale);
}

// A section can have no scroll overflow while individual paragraphs are clipped.
// Inspect actual text fragments against the viewport and every clipping ancestor.
async function clippedText(section) {
  return section.evaluate(section => {
    const failures = [];
    for (const el of section.querySelectorAll("p, h2, h3, a")) {
      const label = el.textContent.trim().slice(0, 70);
      if (!el.getClientRects().length || getComputedStyle(el).visibility !== "visible") {
        failures.push(`${label}: hidden`);
        continue;
      }
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        if (!walker.currentNode.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        for (const rect of range.getClientRects()) {
          if (rect.width === 0 || rect.height === 0) continue;
          if (rect.left < -1 || rect.right > innerWidth + 1) failures.push(`${label}: outside viewport`);
          for (let parent = el; parent; parent = parent.parentElement) {
            const style = getComputedStyle(parent);
            if (style.display === "none" || style.visibility !== "visible" || Number(style.opacity) === 0 ||
                style.webkitLineClamp !== "none" && Number(style.webkitLineClamp) > 0) {
              failures.push(`${label}: hidden or line-clamped`);
            }
            const box = parent.getBoundingClientRect();
            const left = box.left + parent.clientLeft, top = box.top + parent.clientTop;
            if (/(hidden|clip|auto|scroll)/.test(style.overflowX) &&
                (rect.left < left - 1 || rect.right > left + parent.clientWidth + 1)) {
              failures.push(`${label}: horizontally clipped`);
            }
            // Root scrolling is how a visitor reaches later paragraphs.
            if (parent !== document.body && parent !== document.documentElement &&
                /(hidden|clip|auto|scroll)/.test(style.overflowY) &&
                (rect.top < top - 1 || rect.bottom > top + parent.clientHeight + 1)) {
              failures.push(`${label}: vertically clipped`);
            }
          }
        }
      }
    }
    return [...new Set(failures)];
  });
}

async function checkLinks(page, section, label) {
  const links = section.locator("a");
  assert.deepEqual(await links.evaluateAll(elements => elements.map(el => el.getAttribute("href"))), expectedLinks);
  // Focus only a starting landmark, then require native sequential keyboard access.
  await section.evaluate(el => { el.tabIndex = -1; el.focus(); });
  for (let i = 0; i < expectedLinks.length; i++) {
    await page.keyboard.press("Tab");
    const link = links.nth(i);
    assert.ok(await link.evaluate(el => document.activeElement === el), `${label}: keyboard link ${i}`);
    await link.scrollIntoViewIfNeeded();
    await link.click({ trial: true }); // Hit testing only: never navigate or sign in.
    assert.ok(await link.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.left >= -1 && rect.right <= innerWidth + 1 &&
        el.matches(":focus-visible") && !el.hasAttribute("aria-disabled");
    }), `${label}: evidence link ${i} fits and has keyboard focus`);
  }
  await section.evaluate(el => el.removeAttribute("tabindex"));
}

await save("RUNNING");
try {
  for (const name of requested) {
    let browser;
    // Browser children need host libraries, not application credentials.
    const env = {};
    for (const key of ["PATH", "HOME", "TMPDIR", "LD_LIBRARY_PATH", "PLAYWRIGHT_BROWSERS_PATH",
      "FONTCONFIG_FILE", "FONTCONFIG_PATH", "XDG_DATA_DIRS", "XDG_CACHE_HOME", "GIO_EXTRA_MODULES",
      "LIBGL_ALWAYS_SOFTWARE", "EGL_PLATFORM", "__EGL_VENDOR_LIBRARY_FILENAMES", "LIBGL_DRIVERS_PATH"]) {
      if (process.env[key]) env[key] = process.env[key];
    }
    const libs = process.env[`WLS_${name.toUpperCase()}_LIBRARY_PATH`];
    if (libs) env.LD_LIBRARY_PATH = libs;
    if (name === "firefox") env.MOZ_DISABLE_CONTENT_SANDBOX = "1";
    try {
      browser = await engines[name].launch({ headless: true, env, timeout: 30000,
        executablePath: engines[name].executablePath(),
        ...(name === "chromium" ? {
          ...(existsSync("/repl/tools/bin/chromium") ? { executablePath: "/repl/tools/bin/chromium" } : {}),
          args: ["--no-sandbox", "--disable-dev-shm-usage"],
        } : {}),
      });
    } catch (error) {
      if (explicit.length || name === "chromium") throw error;
      unavailable.push({ engine: name, status: "unverified", reason: error.message });
      console.warn(`${name}: unavailable, NOT verified (${error.message.split("\n")[0]})`);
      continue;
    }
    try {
      for (const { width, textScale } of scenarios) {
        const context = await browser.newContext({
          viewport: { width, height: 900 }, ignoreHTTPSErrors: true, serviceWorkers: "block",
        });
        const mutations = [], authHeaders = [];
        try {
          assert.deepEqual(await context.cookies(), [], "Start with a fresh signed-out context");
          await context.route("**/*", route => {
            const request = route.request();
            if (request.headers().authorization) authHeaders.push(request.url());
            if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
              mutations.push(`${request.method()} ${new URL(request.url()).pathname}`);
              return route.abort();
            }
            return route.continue(); // Never fulfill APIs or fake an authenticated user.
          });
          const authBefore = await context.request.get(`${base}/api/auth/me`);
          assert.equal(authBefore.status(), 401, "Protected account endpoint rejects signed-out access");
          for (const path of ["/research-transparency", "/wavelength-lang"]) {
            const label = `${name} ${path} ${width}px ${textScale * 100}%`;
            const page = await context.newPage();
            const errors = [];
            page.on("pageerror", error => errors.push(error.message));
            try {
              const response = await page.goto(`${base}${path}`, { waitUntil: "domcontentloaded", timeout: 60000 });
              assert.equal(response.status(), 200, label);
              assert.equal(new URL(page.url()).pathname, path, `${label}: public page, not a sign-in redirect`);
              const raw = await response.text();
              const section = page.locator("section#wls-protocol-evidence");
              await section.waitFor();
              await page.evaluate(() => document.fonts.ready);
              const text = await section.innerText();
              for (const phrase of ["WLS-PY/2", "Chromium", "Firefox", "WebKit", "CPython", "12,726", "54",
                "five medium", "seven low", "No preview or production host configuration was removed",
                "not unrestricted Python", "self-hosting", "human-language semantic translation",
                "JSON array", "clock", "binary.sha256", "not proof of a remote GitHub push"]) {
                assert.ok(text.includes(phrase), `${label}: ${phrase}`);
              }
              const meta = await page.locator('meta[name="description"]').getAttribute("content");
              assert.ok(meta.includes("WLS-PY/2"));
              assert.ok(raw.includes(meta), "Raw crawler description matches the rendered metadata");
              assert.ok(raw.includes("Verified protocol-to-WLS browser workflow"));
              const scaling = await scaleText(page, textScale);
              assert.ok(Math.abs(scaling.after - scaling.before * textScale) < 0.1, `${label}: actual text scaling`);
              assert.equal(await page.evaluate(() => innerWidth), width, `${label}: no viewport auto-shrinking`);
              assert.equal(await section.evaluate(el => el.scrollWidth > el.clientWidth), false, label);
              assert.deepEqual(await clippedText(section), [], `${label}: all disclosure text remains readable`);
              await checkLinks(page, section, label);
              assert.deepEqual(errors, [], label);
              // Sensitivity control: a clipped paragraph must not be accepted.
              const paragraph = section.locator("p").first();
              const originalStyle = await paragraph.getAttribute("style");
              await paragraph.evaluate(el => { el.style.height = "1px"; el.style.overflow = "hidden"; });
              assert.ok((await clippedText(section)).length > 0, `${label}: clipping detector sensitivity`);
              await paragraph.evaluate((el, style) => {
                if (style === null) el.removeAttribute("style"); else el.setAttribute("style", style);
              }, originalStyle);
              const screenshot = `${path.slice(1)}-${name}-${width}-text-${textScale * 100}.png`;
              await section.screenshot({ path: `${output}/${screenshot}`, timeout: 60000 });
              results.push({ engine: name, path, width, textScale, status: "passed", scaling,
                metadata: "matched", disclosureOverflow: false, keyboardLinks: expectedLinks.length });
              console.log(`PASS ${label}`);
            } finally { await page.close(); }
          }
          const authAfter = await context.request.get(`${base}/api/auth/me`);
          assert.equal(authAfter.status(), 401, "Reading evidence must not create authenticated access");
          assert.deepEqual(mutations, [], "Public disclosure checks must make no mutation requests");
          assert.deepEqual(authHeaders, [], "No authorization credentials injected");
        } finally { await context.close(); }
      }
    } finally { await browser.close(); }
  }
  assert.equal(results.length, (requested.length - unavailable.length) * scenarios.length * 2);
  await save(unavailable.length ? "PASS_AVAILABLE_ENGINES" : "PASS");
} catch (error) {
  await save("FAIL");
  throw error;
}
