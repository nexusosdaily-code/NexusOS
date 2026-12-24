import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = process.env.LEARNING_LAB_BASE_URL ||
  (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : "");
if (!base) throw new Error("Set LEARNING_LAB_BASE_URL or REPLIT_DEV_DOMAIN.");
const browser = await chromium.launch({
  executablePath: "/repl/tools/bin/chromium",
  args: ["--no-sandbox"],
  env: { PATH: process.env.PATH, HOME: process.env.HOME },
});
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  const exceptions = [], mutations = [], workers = [];
  page.on("pageerror", e => exceptions.push(e.message));
  page.on("worker", worker => {
    const evidence = { url: worker.url(), closed: false };
    workers.push(evidence);
    worker.on("close", () => { evidence.closed = true; });
  });
  // Never allow the fixture to mutate a real service. The lab must not attempt it.
  await context.route("**/*", async route => {
    if (!["GET", "HEAD", "OPTIONS"].includes(route.request().method())) {
      mutations.push({ method: route.request().method(), url: route.request().url() });
      return route.abort();
    }
    return route.continue();
  });
  const response = await page.goto(`${base}/learning-lab`, { waitUntil: "domcontentloaded" });
  assert.equal(response.status(), 200, "Lab direct route must return 200");
  await page.getByRole("button", { name: "Train and evaluate", exact: true }).waitFor();
  const initialMutations = mutations.length;
  const source = page.getByLabel("Editable WLS source");
  const run = () => page.getByRole("button", { name: "Train and evaluate", exact: true }).click();
  const done = () => page.getByRole("heading", { name: "What the model learned", exact: true }).waitFor();

  await run(); await done();
  assert.equal(await page.getByText("match", { exact: true }).count(), 2);
  const originalSource = await source.inputValue();
  assert.ok(originalSource.includes("WLS-PY/1"));
  assert.equal(await page.getByLabel("Generated source stage").locator("option").count(), 2);
  await page.getByLabel("Fit feature scaling").check();
  assert.equal(await page.getByRole("heading", { name: "What the model learned" }).count(), 0);
  await run(); await done();
  await page.getByText("Fitted training bounds", { exact: true }).waitFor();
  assert.equal(await page.getByLabel("Generated source stage").locator("option").count(), 4);
  await page.getByLabel("Held-out evaluation").fill('[{"x1":"0.501","x2":"0.500","label":1}]');
  await run();
  await page.getByRole("alert").waitFor();
  assert.equal(await page.getByRole("heading", { name: "What the model learned" }).count(), 0);
  await page.getByRole("button", { name: "Reset example" }).click();
  await run(); await done();
  await source.fill("invalid source");
  assert.equal(await page.getByRole("heading", { name: "What the model learned" }).count(), 0);
  await page.getByRole("button", { name: "Run source separately", exact: true }).click();
  await page.getByRole("alert").waitFor();
  await source.fill(originalSource);
  await page.getByRole("button", { name: "Run source separately", exact: true }).click();
  await page.getByText("Local execution output", { exact: true }).waitFor();
  assert.equal(await page.getByRole("alert").count(), 0);

  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "No page-wide mobile overflow");
  assert.equal(mutations.length, initialMutations, "No data upload/payment/API mutations during lab interaction");
  assert.equal(workers.length >= 6, true, "Must exercise actual native module workers");
  // Await resolved native close events, not the potentially stale page.workers list.
  for (let i = 0; i < 50 && workers.some(w => !w.closed); i++) await new Promise(r => setTimeout(r, 20));
  assert.ok(workers.every(w => w.closed), "Completed workers must close before context teardown");
  assert.deepEqual(exceptions, []);
  console.log(JSON.stringify({
    nativeTraining: true, nativeScaling: true, rangeRejection: true, recovery: true,
    editedSourceExecution: true, staleResultsCleared: true, mobileNoOverflow: true,
    completedWorkers: workers.length, workersClosedBeforeContext: true,
    labMutationRequests: mutations.length - initialMutations, pageExceptions: exceptions,
  }, null, 2));
  await context.close();
} finally {
  await browser.close();
}
