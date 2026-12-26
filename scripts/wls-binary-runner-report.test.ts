import { createHash } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Exercise the real runner's assertions, deadline and report publication, not a
// copy of its validator. Only its host/browser boundaries are synthetic.
const host = vi.hoisted(() => ({
  reports: new Map<string, string>(),
  writeFile: vi.fn(),
  mkdir: vi.fn(),
  build: vi.fn(),
  existsSync: vi.fn(() => false),
  execFileSync: vi.fn(() => { throw Error("Host processes are forbidden in this suite"); }),
  listen: vi.fn(),
  serverClose: vi.fn(),
  launches: [] as string[],
  contextClose: vi.fn(),
  browserClose: vi.fn(),
  evaluate: vi.fn(),
  result: (_engine: string): unknown => undefined,
}));

vi.mock("node:fs", () => ({ existsSync: host.existsSync }));
vi.mock("node:fs/promises", () => ({ mkdir: host.mkdir, writeFile: host.writeFile }));
vi.mock("node:child_process", () => ({ execFileSync: host.execFileSync }));
vi.mock("esbuild", () => ({ build: host.build }));
vi.mock("node:http", () => ({
  createServer: () => ({
    listen: (...args: unknown[]) => {
      host.listen(...args);
      (args.at(-1) as () => void)();
    },
    address: () => ({ port: 12345 }),
    close: (callback: () => void) => { host.serverClose(); callback(); },
  }),
}));
vi.mock("playwright-core", () => {
  const engine = (name: string) => ({
    launch: async () => {
      host.launches.push(name);
      return {
        close: host.browserClose,
        newContext: async () => ({
          route: async () => {},
          serviceWorkers: () => [],
          close: host.contextClose,
          newPage: async () => ({
            on: () => {},
            goto: async () => {},
            waitForFunction: async () => {},
            evaluate: () => { host.evaluate(name); return host.result(name); },
            workers: () => [],
          }),
        }),
      };
    },
  });
  return { chromium: engine("chromium"), firefox: engine("firefox"), webkit: engine("webkit") };
});

const engines = ["chromium", "firefox", "webkit"];
const ordinaryPath = "generated-artifacts/wls-binary-stream/browser.json";
const maxPath = "generated-artifacts/wls-binary-stream-max/browser.json";
const retainedPath = "generated-artifacts/wls-binary/browser.json";
const maxBytes = 256 * 1024 * 1024;
const sizes = [0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048577, 2097169, 8388673, maxBytes];
type Vector = {
  size: number; digest: string; peakOwnedBytes: number; hashedBytes: number;
  declaredBytes: number; chunks: number; ownedBytes: number; activeHash: boolean; state: string;
};
let vectors: Vector[];
const multiInputSizes = [96 * 1024 * 1024 + 1, 160 * 1024 * 1024 - 1];
let multiInputDigests: string[];
const originalArgv = process.argv;

function patternDigest(size: number, shift = 0) {
  const period = Buffer.from(Array.from({ length: 251 }, (_, i) => (i + shift) % 251));
  const block = Buffer.concat(Array.from({ length: 256 }, () => period));
  const hash = createHash("sha256");
  for (let offset = 0; offset < size; offset += block.length) {
    hash.update(block.subarray(0, Math.min(block.length, size - offset)));
  }
  return hash.digest("hex");
}

// Supply genuine digests without allocating a 256 MiB buffer or invoking any
// application code. A 251-byte period independently defines the fixture bytes.
beforeAll(() => {
  multiInputDigests = multiInputSizes
    .map((size, input) => patternDigest(size, input * 37));
  vectors = sizes.map(size => {
    return {
      size, digest: patternDigest(size), peakOwnedBytes: Math.min(size, 65536),
      hashedBytes: size, declaredBytes: size, chunks: Math.ceil(size / 65536),
      ownedBytes: 0, activeHash: false, state: "completed",
    };
  });
});

function fixture(maximumSizeRun = true) {
  const inputSizes = multiInputSizes;
  const isolation = (["pending", "idle"] as const).flatMap(phase => [false, true].map(survivorFirst => ({
    phase, survivorFirst,
    result: {
      value: createHash("sha256").update("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq").digest("hex"),
      hashedBytes: 56, declaredBytes: 56,
    },
    recovery: { value: createHash("sha256").update("abc").digest("hex"), hashedBytes: 3, declaredBytes: 3 },
    victim: { state: "failed", hashedBytes: 1, chunks: phase === "pending" ? 2 : 1,
      ownedBytes: 0, peakOwnedBytes: 1, activeHash: false },
    survivor: { state: "completed", hashedBytes: 56, chunks: 3, ownedBytes: 0,
      peakOwnedBytes: 26, activeHash: false },
    recovered: { state: "completed", hashedBytes: 3, chunks: 2, ownedBytes: 0,
      peakOwnedBytes: 2, activeHash: false },
  })));
  return {
    status: "PASS", profile: "WLS-BINARY-STREAM/1", maximumSizeRun,
    cancelled: true, preCancelled: true,
    vectors: structuredClone(maximumSizeRun ? vectors : vectors.slice(0, -1)),
    isolation,
    maximumMultiInputRuns: maximumSizeRun ? multiInputDigests.map((value, returned) => ({
      sizes: [...inputSizes], returned, value, declaredBytes: maxBytes, hashedBytes: maxBytes,
      chunks: 4097, peakOwnedBytes: 65536, ownedBytes: 0, activeHash: false, state: "completed",
      trace: [{ op: "SHA256_STREAM", line: 2 }, { op: "SHA256_STREAM", line: 3 }, { op: "RETURN", line: 4 }],
      boundaries: inputSizes.map((_, input) => ({
        input: input ? "b" : "a", state: "open", activeHash: false, ownedBytes: 0, peakOwnedBytes: 65536,
        hashedBytes: inputSizes.slice(0, input + 1).reduce((sum, size) => sum + size, 0),
        chunks: inputSizes.slice(0, input + 1).reduce((sum, size) => sum + Math.ceil(size / 65536), 0),
      })),
    })) : [],
  };
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  host.launches.length = 0;
  host.reports.clear();
  host.reports.set(ordinaryPath, "untouched ordinary report");
  host.reports.set(retainedPath, "untouched retained report");
  // A stale success in the selected lane must also be replaced on failure.
  host.reports.set(maxPath, JSON.stringify({ status: "PASS", stale: true }));
  host.writeFile.mockImplementation(async (path: string, contents: string) => {
    host.reports.set(path, contents);
  });
  host.build.mockResolvedValue({ outputFiles: [{ text: "// synthetic fixture bundle" }] });
  host.result = () => fixture();
  process.argv = ["node", "scripts/test-browser-wls-binary.ts", "--stream", "--max-stream"];
});

afterEach(() => {
  process.argv = originalArgv;
  vi.useRealTimers();
});

// Attach the rejection handler immediately: a failed assertion or deadline is
// expected test evidence, not an unhandled import rejection.
function run() {
  return import("./test-browser-wls-binary").then(
    () => ({ error: undefined }),
    (error: unknown) => ({ error }),
  );
}

function reportsWritten() {
  return host.writeFile.mock.calls.map(([path, text]) => ({ path, ...JSON.parse(text) }));
}

function expectFailure(error: unknown, message: RegExp, launched = ["chromium"]) {
  expect(error).toBeInstanceOf(Error);
  expect(String(error)).toMatch(message);
  expect(host.launches).toEqual(launched);
  expect(reportsWritten().map(report => report.status)).toEqual(["RUNNING", "FAIL"]);
  expect(reportsWritten().every(report => report.path === maxPath)).toBe(true);
  const report = JSON.parse(host.reports.get(maxPath)!);
  expect(report).toMatchObject({
    status: "FAIL", maximumSizeRun: true, requestedEngines: engines,
  });
  expect(report.error).toMatch(message);
  expect(report.results).toBeUndefined();
  expect(host.reports.get(ordinaryPath)).toBe("untouched ordinary report");
  expect(host.reports.get(retainedPath)).toBe("untouched retained report");
  expect(host.browserClose).toHaveBeenCalledTimes(launched.length);
  expect(host.serverClose).toHaveBeenCalledOnce();
  expect(host.execFileSync).not.toHaveBeenCalled();
}

describe("isolated maximum-size binary runner report validation", () => {
  it("publishes complete maximum evidence only after every mandatory engine, in order", async () => {
    const { error } = await run();
    expect(error).toBeUndefined();
    expect(host.launches).toEqual(engines);
    expect(reportsWritten().map(report => report.status)).toEqual(["RUNNING", "PASS"]);
    const report = JSON.parse(host.reports.get(maxPath)!);
    expect(report).toMatchObject({ status: "PASS", maximumSizeRun: true, requestedEngines: engines });
    expect(report.results.map((result: { engine: string }) => result.engine)).toEqual(engines);
    for (const result of report.results) {
      expect(result.vectors.map((vector: Vector) => vector.size)).toEqual(sizes);
    }
    expect(host.reports.get(ordinaryPath)).toBe("untouched ordinary report");
    expect(host.reports.get(retainedPath)).toBe("untouched retained report");
    expect(host.build).toHaveBeenCalledWith(expect.objectContaining({
      define: { WLS_BINARY_STREAM_MAX_TEST: "true" },
    }));
    expect(host.contextClose).toHaveBeenCalledTimes(3);
    expect(host.browserClose).toHaveBeenCalledTimes(3);
    expect(host.serverClose).toHaveBeenCalledOnce();
    expect(host.execFileSync).not.toHaveBeenCalled();
  }, 20_000);

  const corruptions: [string, (result: ReturnType<typeof fixture>) => void, RegExp][] = [
    ["missing multi-input run", result => { result.maximumMultiInputRuns.pop(); }, /1 !== 2/],
    ["incorrect multi-input digest", result => { result.maximumMultiInputRuns[1].value = "0".repeat(64); },
      /Independent multi-input digest 1/],
    ["retained intermediate multi-input bytes",
      result => { result.maximumMultiInputRuns[0].boundaries[0].ownedBytes = 1; }, /ownedBytes: 1/],
    ["missing concurrent isolation record", result => { result.isolation.pop(); }, /deep-equal/],
    ["incorrect survivor digest", result => { result.isolation[0].result.value = "0".repeat(64); }, /00000000/],
    ["incorrect recovery byte count", result => { result.isolation[0].recovery.hashedBytes--; }, /2 !== 3/],
    ["retained survivor bytes", result => { result.isolation[0].survivor.ownedBytes = 1; }, /ownedBytes: 1/],
    ["missing 256 MiB vector", result => { result.vectors.pop(); }, /ordered inventory|13 !== 14/],
    ["wrong maximum digest", result => { result.vectors.at(-1)!.digest = "0".repeat(64); }, /00000000/],
    ["incorrect declared byte count", result => { result.vectors.at(-1)!.declaredBytes--; }, /268435455.*268435456/s],
    ["incorrect hashed byte count", result => { result.vectors.at(-1)!.hashedBytes--; }, /268435455.*268435456/s],
    ["incorrect chunk count", result => { result.vectors.at(-1)!.chunks--; }, /4095.*4096/s],
    ["retained snapshot bytes", result => { result.vectors.at(-1)!.ownedBytes = 1; }, /1 !== 0/],
    ["active hash", result => { result.vectors.at(-1)!.activeHash = true; }, /true !== false/],
    ["incomplete multi-input inventory", result => { result.maximumMultiInputRuns.pop(); }, /1 !== 2/],
    ["wrong multi-input digest", result => { result.maximumMultiInputRuns[0].value = "0".repeat(64); }, /Independent multi-input digest 0/],
    ["incorrect intermediate byte total", result => { result.maximumMultiInputRuns[0].boundaries[0].hashedBytes--; }, /hashedBytes/],
    ["missing isolation evidence", result => { result.isolation.pop(); }, /pending|idle/],
  ];

  it.each(corruptions)("rejects %s without publishing PASS", async (_label, corrupt, message) => {
    host.result = () => {
      const result = fixture();
      corrupt(result);
      return result;
    };
    const { error } = await run();
    expectFailure(error, message);
  }, 20_000);

  it("does not let earlier engines' successes hide invalid final-engine evidence", async () => {
    host.result = engine => {
      const result = fixture();
      if (engine === "webkit") result.vectors.at(-1)!.activeHash = true;
      return result;
    };
    const { error } = await run();
    expectFailure(error, /true !== false/, engines);
    expect(host.contextClose).toHaveBeenCalledTimes(2);
  }, 20_000);

  it("fails a never-settling maximum fixture at its deadline without publishing PASS", async () => {
    vi.useFakeTimers();
    let evaluatedAt = 0;
    host.evaluate.mockImplementation(() => { evaluatedAt = Date.now(); });
    host.result = () => new Promise<never>(() => {});
    const pending = run();
    await vi.waitFor(() => expect(host.evaluate).toHaveBeenCalledOnce());
    expect(reportsWritten().map(report => report.status)).toEqual(["RUNNING"]);
    // waitFor advances fake time while waiting for the dynamic import; count
    // from the actual evaluation rather than adding that polling time again.
    await vi.advanceTimersByTimeAsync(179_999 - (Date.now() - evaluatedAt));
    expect(reportsWritten().map(report => report.status)).toEqual(["RUNNING"]);
    await vi.advanceTimersByTimeAsync(1);
    const { error } = await pending;
    expectFailure(error, /chromium: binary fixture deadline exceeded/);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps ordinary reports separate and preserves explicitly requested engine ordering", async () => {
    process.argv = ["node", "scripts/test-browser-wls-binary.ts", "--stream", "webkit", "chromium"];
    host.result = () => fixture(false);
    const maximumBefore = host.reports.get(maxPath);
    const { error } = await run();
    expect(error).toBeUndefined();
    expect(host.launches).toEqual(["webkit", "chromium"]);
    expect(reportsWritten().map(report => report.status)).toEqual(["RUNNING", "PASS"]);
    expect(reportsWritten().every(report => report.path === ordinaryPath)).toBe(true);
    const report = JSON.parse(host.reports.get(ordinaryPath)!);
    expect(report).toMatchObject({ maximumSizeRun: false, requestedEngines: ["webkit", "chromium"] });
    expect(report.results.map((result: { engine: string }) => result.engine)).toEqual(["webkit", "chromium"]);
    expect(report.results.every((result: { vectors: Vector[] }) =>
      result.vectors.length === 13 && !result.vectors.some(vector => vector.size === maxBytes))).toBe(true);
    expect(host.reports.get(maxPath)).toBe(maximumBefore);
    expect(host.reports.get(retainedPath)).toBe("untouched retained report");
    expect(host.build).toHaveBeenCalledWith(expect.objectContaining({
      define: { WLS_BINARY_STREAM_MAX_TEST: "false" },
    }));
  });
});
