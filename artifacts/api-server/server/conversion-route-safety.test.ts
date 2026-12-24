import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { SUPPORTED_LANGS } from "./lang-transpiler";
import { encodeVMName } from "@shared/wnsp-model";
import { UnsupportedExecutionError } from "@shared/vm-security";
import { convertSource, ConversionInputError } from "./source-conversion";
import { executePythonWavelength } from "@shared/wavelength-python-vm";
import { parseSourceCharacterWLS } from "@shared/wls-source-characters";

// Exercise actual route callback source without importing live services/auth
// bootstrap. Authentication middleware is NOT bypassed in the application.
const file = ts.createSourceFile("routes.ts", readFileSync(new URL("./routes.ts", import.meta.url), "utf8"),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
function findRoute(path: string, rateLimit = async () => true) {
  let source: string | undefined;
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText(file) === "app" && node.expression.name.text === "post" &&
      ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === path) {
      source = node.arguments.at(-1)!.getText(file);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  if (!source) throw new Error(`Missing actual route: ${path}`);
  const js = ts.transpileModule(`const handler = ${source}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return new Function("z", "SUPPORTED_LANGS", "convertSource", "ConversionInputError", "checkRateLimit", "deriveChannel",
    `${js};return handler`)(z, SUPPORTED_LANGS, convertSource, ConversionInputError, rateLimit,
      (name: string) => ({ wdm: encodeVMName(name).nm }));
}
function response() {
  const result: { statusCode: number; body: any } = { statusCode: 200, body: undefined };
  const res = {
    status(code: number) { result.statusCode = code; return res; },
    json(body: unknown) { result.body = body; return res; },
  };
  return { res, result };
}
describe.each(["/api/dev/transpile", "/api/ide/transpile"])("%s actual callback", path => {
  it("runs real JavaScript arithmetic and native Map dependencies through the API", async () => {
    const { res, result } = response();
    await findRoute(path)({
      body: { source_language: "javascript", execute: true,
        source_code: 'const result = 1 + 2; const m = new Map(); m.set("a", "x"); console.log(result, m.get("a"));' },
      user: { username: "synthetic" },
    }, res);
    expect(result.statusCode).toBe(200);
    expect(result.body).toMatchObject({ execution_mode: "javascript_subset", execution_profile: "WLS-JS/1",
      executable: true, manifest: null, spectral_address: null, execution: { output: ["3 x"] } });
    expect(result.body.execution.native_operations).toEqual(["map.empty", "map.set", "map.has", "map.get"]);
    expect(result.body.execution.cycles).toBeLessThanOrEqual(2048);
    expect(result.body.execution_limits).toMatchObject({ map_entries: 20, map_key_characters: 256, map_value_characters: 256 });
  });
  it("does not execute JavaScript during a compile-only request", async () => {
    const { res, result } = response();
    await findRoute(path)({
      body: { source_language: "javascript", source_code: "console.log(1 / 0);" },
      user: { username: "synthetic" },
    }, res);
    expect(result.statusCode).toBe(200);
    expect(result.body.execution_profile).toBe("WLS-JS/1");
    expect(result.body.execution).toBeNull();
  });
  it.each([
    ['external access', 'fetch("https://example.com");'],
    ['wallet access', 'wallet.transfer(1);'],
    ['partial output on failure', 'console.log("partial"); console.log(1 / 0);'],
    ['wrong Map value type', 'const m = new Map(); m.set("key", 1);'],
    ['Map caller cycle budget', 'const m = new Map();' + 'm.has("x");'.repeat(400)],
  ])("rejects JavaScript %s with HTTP 400 and no execution result", async (_label, source) => {
    const { res, result } = response();
    await findRoute(path)({
      body: { source_language: "javascript", source_code: source, execute: true },
      user: { username: "synthetic" },
    }, res);
    expect(result.statusCode).toBe(400);
    expect(result.body).toEqual({ error: expect.any(String) });
  });
  it("retains authentication middleware and stops on a denied rate limit", async () => {
    const text = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
    expect(text).toContain(`app.post("${path}", ${path.includes("/dev/") ? "authenticateApiKey" : "authenticate"},`);
    const { res, result } = response();
    await findRoute(path, async () => {
      res.status(429).json({ error: "Rate limited" });
      return false;
    })({ body: { source_code: "print(3)", source_language: "python", execute: true } }, res);
    expect(result).toEqual({ statusCode: 429, body: { error: "Rate limited" } });
  });
  it("compiles real Python without executing by default", async () => {
    const { res, result } = response();
    await findRoute(path)({
      body: { source_code: "print(1 // 0)", source_language: "python" },
      user: { username: "synthetic" },
    }, res);
    expect(result.statusCode).toBe(200);
    expect(result.body).toMatchObject({
      ok: true, execution_mode: "python_subset", execution_profile: "WLS-PY/1",
      executable: true, execution: null, manifest: null, spectral_address: null,
      execution_limits: { source_characters: 20000, instructions: 2048, cycles: 2048 },
    });
    expect(result.body.wavelength_script).toMatch(/^\/\/ WLS-PY\/1 /);
    expect(() => executePythonWavelength(result.body.wavelength_script)).toThrow(/zero/);
  });
  it("runs the same Python engine, yielding real computed output", async () => {
    const { res, result } = response();
    await findRoute(path)({
      body: {
        source_code: "def add(a, b):\n    return a + b\nvalue = add(1, 2)\nif value == 3:\n    print(value)",
        source_language: "python", execute: true,
      }, user: { username: "synthetic" },
    }, res);
    expect(result.statusCode).toBe(200);
    expect(result.body.execution.output).toEqual(["3"]);
    expect(result.body.execution.cycles).toBeGreaterThan(0);
    expect(result.body.execution.cycles).toBeLessThanOrEqual(2048);
    expect(executePythonWavelength(result.body.wavelength_script).output).toEqual(["3"]);
    expect(result.body.execution).not.toHaveProperty("trace");
    expect(result.body.execution).not.toHaveProperty("variables");
    if (path === "/api/dev/transpile") expect(result.body.vm_instructions).toBeNull();
  });
  it.each([
    ["imports", 'import os'], ["file access", 'open("secret")'],
    ["generic send", 'send("hello")'], ["wallet access", 'wallet.transfer(100)'],
    ["division by zero", 'print(1 // 0)'], ["partial output", 'print("sensitive partial result")\nprint(missing)'],
    ["recursion", 'def recur():\n    return recur()\nrecur()'],
    ["expression depth", 'print(' + '('.repeat(70) + '1' + ')'.repeat(70) + ')'],
    ["instruction budget", 'x = 1\n'.repeat(1100)],
  ])("rejects %s without partial output", async (_name, source) => {
    const { res, result } = response();
    await findRoute(path)({
      body: { source_code: source, source_language: "python", execute: true },
      user: { username: "synthetic" },
    }, res);
    expect(result.statusCode).toBe(400);
    expect(result.body).toEqual({ error: expect.any(String) });
    expect(result.body).not.toHaveProperty("execution");
    expect(result.body).not.toHaveProperty("ok");
  });
  it.each([
    { source_code: "print(3)", source_language: "python", execute: "true" },
    { source_code: "x".repeat(20001), source_language: "python", execute: true },
    { source_code: 'console.log(3)', source_language: "typescript", execute: true },
  ])("rejects invalid input and unsupported execution requests", async body => {
    const { res, result } = response();
    await findRoute(path)({ body, user: { username: "synthetic" } }, res);
    expect(result.statusCode).toBe(400);
    expect(result.body).not.toHaveProperty("execution");
  });
  it("exposes nonexecutable mode and does not advertise preview deployment", async () => {
    const { res, result } = response();
    await findRoute(path)({
      body: { source_code: 'send("hello")', source_language: "typescript" },
      user: { username: "synthetic", spectralBand: "SYSTEM" },
    }, res);
    expect(result.statusCode).toBe(200);
    expect(result.body).toMatchObject({ ok: true, executable: false, execution_mode: "encoding_preview" });
    expect(result.body.diagnostics.length).toBeGreaterThan(0);
    expect(result.body.wavelength_script).toContain("// WLS-ENCODING-PREVIEW/1");
    if (path === "/api/dev/transpile") expect(result.body.vm_instructions).toBeNull();
  });
  it("retains input validation rather than converting an unsupported language", async () => {
    const { res, result } = response();
    await findRoute(path)({ body: { source_code: "anything", source_language: "not-supported" } }, res);
    expect(result.statusCode).toBe(400);
    expect(result.body.error).toBe("Validation failed");
  });
  it.each([
    ["python", "def greet():\n    return '中'"],
    ["javascript", "const label = 'Hi';\nconsole.log(label);"],
    ["typescript", "const msg: string = 'ab BA Ab';\n// comment"],
  ] as const)("returns an exact, reversible WLS-SRC-CHAR/1 character_map for %s", async (language, source) => {
    const { res, result } = response();
    await findRoute(path)({
      body: { source_code: source, source_language: language },
      user: { username: "synthetic", spectralBand: "USER" },
    }, res);
    expect(result.statusCode).toBe(200);
    expect(result.body.character_map).toMatchObject({
      profile: "WLS-SRC-CHAR/1",
      base_profile: "ce-utf8-coordinate-v1",
      character_count: [...source].length,
      byte_count: Buffer.byteLength(source, "utf8"),
      line_count: source.split("\n").length,
    });
    expect(parseSourceCharacterWLS(result.body.character_map.wls)).toBe(source);
    expect(result.body.wavelength_script).not.toContain("// WLS-SRC-CHAR/1");
  });
  it.each([
    ["unpaired surrogate", "print('\uD800')"],
    ["UTF-8 byte limit overflow", "𐐷".repeat(16385)],
  ])("rejects %s with HTTP 400", async (_label, source) => {
    const { res, result } = response();
    await findRoute(path)({
      body: { source_code: source, source_language: "typescript" },
      user: { username: "synthetic" },
    }, res);
    expect(result.statusCode).toBe(400);
    expect(result.body).toEqual({ error: expect.any(String) });
  });
});

it("returns HTTP 400 for rejected execution instead of a server error", () => {
  let body: string | undefined;
  function visit(node: ts.Node) {
    if (ts.isCatchClause(node) && node.block.getText(file).includes("Contract execution failed; database changes were rolled back") &&
      node.block.getText(file).includes("UnsupportedExecutionError")) body = node.block.getText(file);
    ts.forEachChild(node, visit);
  }
  visit(file);
  expect(body).toBeDefined();
  const js = ts.transpileModule(`function reject(e, res) ${body!}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const reject = new Function("UnsupportedExecutionError", `${js};return reject`)(UnsupportedExecutionError);
  const { res, result } = response();
  reject(new UnsupportedExecutionError("Encoding preview is not executable."), res);
  expect(result.statusCode).toBe(400);
  expect(result.body).toEqual({ error: "Encoding preview is not executable." });
});
