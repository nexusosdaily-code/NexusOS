// Disposable subprocess controls only, NEVER native browser conformance evidence.
// Keep the runner and real checkManifest intact; replace only external setup and
// browser dependencies. The parent copies all pinned source and vector bytes.
import { registerHooks } from "node:module";
import { appendFileSync, writeFileSync } from "node:fs";

const mode = process.env.STAGE1_FIXTURE_MODE;
const mark = value => {
  appendFileSync("fixture-events.jsonl", JSON.stringify(value) + "\n");
  process.send?.(value);
};
const pause = async () => {
  setInterval(() => {}, 1000);
  await new Promise(() => {});
};
const hold = async () => {
  const resumed = new Promise(resolve => {
    const listener = message => {
      if (message !== "resume") return;
      process.off("message", listener);
      resolve();
    };
    process.on("message", listener);
  });
  mark("paused");
  await resumed;
};
const server = {
  middlewares: { use() {} },
  httpServer: { address: () => ({ port: 12345 }) },
  async listen() {
    mark("listen");
    if (mode === "listen-failure") throw new Error("synthetic listen failure");
    if (mode === "interrupt-start") { mark("paused"); await pause(); }
    if (mode === "hold-success" || mode === "hold-close-failure") await hold();
  },
  async close() {
    mark("server-close");
    if (mode === "close-failure" || mode === "hold-close-failure")
      throw new Error("synthetic server close failure");
  },
};
const browser = engine => ({
  version: () => "synthetic-not-native",
  async close() { mark(`close:${engine}`); },
  async newContext() {
    return {
      async route() {}, async routeWebSocket() {}, async close() {},
      async newPage() {
        return {
          on() {}, async goto() {},
          async evaluate(_callback, pins) {
            mark(`check:${engine}`);
            if (mode === "mixed" && engine === "webkit") throw new Error("synthetic page mismatch");
            if (mode === "postflight-drift" && engine === "webkit")
              writeFileSync("shared/wls-core-runtime.ts", "// synthetic drift");
            return {
              positive: pins.positive.map(v => {
                const actual = { cycles: v.cycles, result: v.result };
                return { ...v, actual, replayed: actual, resultBytes: JSON.stringify(v.result),
                  replayBytes: JSON.stringify(v.result), replayDigest: v.resultDigest };
              }),
              negative: pins.negative.map(({ id, error, phase }) => ({ id, error, phase })),
            };
          },
        };
      },
    };
  },
});
// Imported by data-URL modules below, scoped to this disposable child.
globalThis.stage1Fixture = {
  async createServer() {
    mark("create-server");
    if (mode === "create-failure") throw new Error("synthetic create failure");
    return server;
  },
  ...Object.fromEntries(["chromium", "firefox", "webkit"].map(engine => [engine, {
    async launch() {
      mark(`launch:${engine}`);
      if (mode === "mixed" && engine === "firefox") throw new Error("synthetic missing engine");
      if (mode === "interrupt-engine") { mark("paused"); await pause(); }
      return browser(engine);
    },
  }])),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const names = specifier === "vite" ? ["createServer"] :
      specifier === "playwright-core" ? ["chromium", "firefox", "webkit"] : null;
    if (!names) return nextResolve(specifier, context);
    return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(
      names.map(name => `export const ${name} = globalThis.stage1Fixture.${name};`).join("\n")) };
  },
});
