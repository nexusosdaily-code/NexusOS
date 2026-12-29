import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { oracle } from "./fixtures/wls-fin-exact-oracle-transport";

// Transport-level limits of the test-only Python checker: the 16 MiB request
// and the 20,000-program batch. Per-program JSON size and numeric semantics are
// covered by wls-fin-exact-oracle.test.ts; nothing here imports the kernel.
const REQUEST_LIMIT = 16 * 1024 * 1024;
const BATCH_LIMIT = 20000;
const script = "scripts/fixtures/wls-fin-exact-oracle.py";
const inert = JSON.stringify({ profile: "WLS-FIN-EXACT/1", instructions: [{ op: "add", a: "1", b: "2" }] });
const answer = { ok: true, results: ["3"] };
const bytes = (text: string) => Buffer.byteLength(text, "utf8");

/** Raw stdin to the real checker, with the same minimal environment as the transport. */
function rawChecker(request: string | Buffer) {
  return spawnSync("python", ["-I", "-B", script], {
    input: request, timeout: 30000, maxBuffer: 4 * 1024 * 1024,
    env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT },
  });
}

/** An explicit failing process that exposes no answer, before any program is evaluated. */
function expectRejectedBeforeEvaluation(child: ReturnType<typeof rawChecker>, reason: RegExp) {
  expect(child.error).toBeUndefined();
  expect(child.signal).toBeNull();
  expect(child.status).toBe(1);
  expect(child.stdout.length, "no partial accepted answers").toBe(0);
  const stderr = child.stderr.toString("utf8");
  expect(stderr).toMatch(/^Traceback/);
  expect(stderr).toMatch(reason);
  // Rejection is raised by the module-level transport, never inside evaluation.
  expect(stderr).not.toMatch(/in (?:evaluate|instruction|units|quotient)\b/);
}

/**
 * Inert valid programs whose transport JSON is exactly `total` bytes. Padding is
 * JSON whitespace inside each program string (under the per-program budget), so
 * every program at the boundary remains a genuine, accepted answer.
 */
function paddedBatch(total: number) {
  const count = 96;
  const base = bytes(JSON.stringify(Array(count).fill(inert)));
  const extra = total - base;
  const jsons = Array.from({ length: count }, (_, index) =>
    inert + " ".repeat(Math.floor(extra / count) + (index < extra % count ? 1 : 0)));
  expect(bytes(JSON.stringify(jsons))).toBe(total);
  expect(Math.max(...jsons.map(bytes))).toBeLessThanOrEqual(256 * 1024);
  return jsons;
}

describe("numeric checker request byte limit (16 MiB)", () => {
  it("accepts a request of exactly 16 MiB through the real transport", () => {
    const jsons = paddedBatch(REQUEST_LIMIT);
    expect(oracle(jsons, { timeout: 30000 })).toEqual(jsons.map(() => answer));
  });

  it("rejects 16 MiB + 1 byte as a process failure through the real transport", () => {
    expect(() => oracle(paddedBatch(REQUEST_LIMIT + 1), { timeout: 30000 }))
      .toThrow(/Numeric oracle failed \(never skip\/fallback\):[\s\S]*ValueError: Outside exact numeric semantics/);
  });

  it("rejects 16 MiB + 1 byte with no stdout before evaluating any program", () => {
    expectRejectedBeforeEvaluation(rawChecker(JSON.stringify(paddedBatch(REQUEST_LIMIT + 1))),
      /require\(len\(request\) <= 16 \* 1024 \* 1024\)[\s\S]*ValueError/);
  });

  it("counts UTF-8 bytes, not characters, at the boundary", () => {
    // Two-byte characters: under 16 Mi characters but exactly and one over 16 MiB.
    const envelope = (size: number) => {
      const fixed = bytes(JSON.stringify([inert, ""]));
      const text = "é".repeat(Math.floor((size - fixed) / 2)) + " ".repeat((size - fixed) % 2);
      const request = JSON.stringify([inert, text]);
      expect(bytes(request)).toBe(size);
      expect(request.length).toBeLessThan(REQUEST_LIMIT);
      return request;
    };
    const accepted = rawChecker(envelope(REQUEST_LIMIT));
    expect(accepted.status, accepted.stderr.toString()).toBe(0);
    expect(accepted.stderr.length).toBe(0);
    // The oversized second program is only a per-program rejection here.
    expect(JSON.parse(accepted.stdout.toString())).toEqual([answer, { ok: false }]);
    expectRejectedBeforeEvaluation(rawChecker(envelope(REQUEST_LIMIT + 1)),
      /require\(len\(request\) <= 16 \* 1024 \* 1024\)/);
  });
});

describe("numeric checker batch count limit (20,000 programs)", () => {
  it("accepts exactly 20,000 programs through the real transport", () => {
    expect(oracle(Array(BATCH_LIMIT).fill(inert), { timeout: 30000 }))
      .toEqual(Array(BATCH_LIMIT).fill(answer));
  });

  it("rejects 20,001 small programs as a process failure through the real transport", () => {
    const jsons = Array(BATCH_LIMIT + 1).fill(inert);
    expect(bytes(JSON.stringify(jsons))).toBeLessThan(REQUEST_LIMIT);
    expect(() => oracle(jsons, { timeout: 30000 }))
      .toThrow(/Numeric oracle failed \(never skip\/fallback\):[\s\S]*ValueError: Outside exact numeric semantics/);
  });

  it("rejects 20,001 entries with no stdout before evaluating any, even when all are trivial", () => {
    for (const entry of [inert, "{", ""]) {
      expectRejectedBeforeEvaluation(rawChecker(JSON.stringify(Array(BATCH_LIMIT + 1).fill(entry))),
        /require\(isinstance\(programs, list\) and len\(programs\) <= 20000\)/);
    }
  });

  it("keeps the two limits independent: 20,000 programs at exactly 16 MiB pass", () => {
    const jsons = Array(BATCH_LIMIT).fill(inert);
    const padding = REQUEST_LIMIT - bytes(JSON.stringify(jsons));
    // Whitespace between envelope tokens adds bytes without adding programs.
    const request = `[${" ".repeat(padding)}${JSON.stringify(jsons).slice(1)}`;
    expect(bytes(request)).toBe(REQUEST_LIMIT);
    const child = rawChecker(request);
    expect(child.status, child.stderr.toString()).toBe(0);
    expect(child.stderr.length).toBe(0);
    expect(JSON.parse(child.stdout.toString())).toEqual(Array(BATCH_LIMIT).fill(answer));
    expectRejectedBeforeEvaluation(rawChecker(request + " "),
      /require\(len\(request\) <= 16 \* 1024 \* 1024\)/);
  });
});

describe("malformed or non-list batch envelopes", () => {
  const malformed = [
    { name: "empty request", request: "" },
    { name: "truncated list", request: `[${JSON.stringify(inert)}` },
    { name: "trailing data after list", request: `[${JSON.stringify(inert)}] []` },
    { name: "two concatenated lists", request: `[${JSON.stringify(inert)}][${JSON.stringify(inert)}]` },
    { name: "single-quoted strings", request: `['${inert}']` },
    { name: "invalid UTF-8", request: Buffer.concat([Buffer.from("[\""), Buffer.from([0xff, 0xfe]), Buffer.from("\"]")]) },
  ];
  it.each(malformed)("$name fails as a parse error with no answers", ({ request }) => {
    expectRejectedBeforeEvaluation(rawChecker(request), /(?:JSONDecodeError|UnicodeDecodeError)/);
  });

  const nonList = [
    { name: "object envelope", request: JSON.stringify({ programs: [inert] }) },
    { name: "index-keyed object", request: JSON.stringify({ 0: inert }) },
    { name: "bare program string", request: JSON.stringify(inert) },
    { name: "bare program object", request: inert },
    { name: "null", request: "null" },
    { name: "number", request: "20000" },
    { name: "boolean", request: "true" },
    { name: "NaN literal", request: "NaN" },
  ];
  it.each(nonList)("$name is rejected before evaluation with no answers", ({ request }) => {
    expectRejectedBeforeEvaluation(rawChecker(request),
      /require\(isinstance\(programs, list\) and len\(programs\) <= 20000\)[\s\S]*ValueError/);
  });

  it("checks inert local checker scope: no network, provider, payment or database modules", () => {
    const source = readFileSync(script, "utf8");
    expect(source.match(/^(?:import|from) .+$/gm)).toEqual(["import json", "import sys"]);
    expect(source).toMatch(/sys\.stdin\.buffer\.read\(16 \* 1024 \* 1024 \+ 1\)/);
    expect(source).toMatch(/require\(len\(request\) <= 16 \* 1024 \* 1024\)/);
    expect(source).toMatch(/require\(isinstance\(programs, list\) and len\(programs\) <= 20000\)/);
  });
});
