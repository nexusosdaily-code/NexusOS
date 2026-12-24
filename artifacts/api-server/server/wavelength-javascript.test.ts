import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { compileJavaScriptWavelength, translateJavaScript } from "@shared/wavelength-javascript";
import { executeJavaScriptWavelength } from "@shared/wavelength-javascript-vm";
import { convertSource } from "./source-conversion";
import { runToHalt } from "./wnsp_vm";
import { executeMap, MAP_LIMITS } from "@shared/wls-map-vm";
import { getCollectionProgramSource } from "@shared/wls-library";

const run = (source: string) => executeJavaScriptWavelength(translateJavaScript(source));
const examples = [
  "const result = 1 + 2; console.log(result);",
  'let x = 3; x = x * 4 - 2; console.log(x, -x, +x, !x);',
  'console.log(1 + 2 * 3, (1 + 2) * 3, 8 / 2, -7 % 3);',
  'console.log(-0, -4 % 2, + +1, - -2);',
  'console.log(true === true, 1 !== "1", null === undefined, "a" < "b", !null);',
  'console.log("x" + "y", "\\u03a8", \'a\\\'b\', "\\x61", "line\\nnext");',
  'console.log("size", "const", "(", "===", "); transfer(99)");',
  'const m = new Map(); m.set("a", "x"); console.log(m.get("a"), m.size);',
  'const m = new Map(); console.log(m.get("absent"), m.has("absent"));',
  'const m = new Map(); m.set("a", ""); console.log(m.get("a"), m.has("a"));',
  'const m = new Map(); m.set("a", "x").set("b", "y"); console.log(m.size, m.get("b"));',
  'const m = new Map(); const alias = m; alias.set("k", "v"); console.log(m.get("k"), m === alias);',
  'const m = new Map(); m.set("a", "x"); console.log(m.delete("a"), m.delete("a"), m.size);',
  'const m = new Map(); const alias = m; m.set("a", "x"); console.log(m.clear(), alias.size);',
  'const m = new Map(); m.set("__proto__", "safe"); m.set("constructor", "data"); console.log(m.get("__proto__"), m.get("constructor"));',
  'const m = new Map(); m.set("a", "x"); m.set("a", "y"); console.log(m.size, m.get("a"));',
  'console.log(new Map() === new Map());',
  '/* leading */ const a = 1 /* middle */ + 2; // trailing\nconsole.log(a);',
];

describe("real JavaScript subset semantics", () => {
  it.each(examples)("matches isolated native JavaScript for supported fixture: %s", source => {
    // Only fixed trusted fixtures, not a runtime fallback for submitted code.
    const expected = execFileSync(process.execPath, ["-e", source], { encoding: "utf8", timeout: 3000 });
    expect(run(source).output.join("\n") + "\n").toBe(expected);
  });
  it("reaches actual canonical native dependencies and counts their work", () => {
    const result = run('const m = new Map(); m.set("a", "x"); console.log(m.get("a"));');
    expect(result.output).toEqual(["x"]);
    expect(result.nativeOperations).toEqual(["map.empty", "map.set", "map.has", "map.get"]);
    expect(result.cycles).toBeGreaterThan(compileJavaScriptWavelength(translateJavaScript('const m = new Map(); m.set("a", "x"); console.log(m.get("a"));')).length);
    expect(result.cycles).toBeLessThanOrEqual(2048);
  });
  it("compiles without running by default, and explicitly runs the named profile", () => {
    const compiled = convertSource("console.log(1 / 0);", "javascript");
    expect(compiled).toMatchObject({ executionProfile: "WLS-JS/1", executionMode: "javascript_subset", executable: true, execution: null });
    expect(() => convertSource("console.log(1 / 0);", "javascript", undefined, true)).toThrow(/zero/);
    expect(convertSource("console.log(1 + 2);", "javascript", undefined, true).execution?.output).toEqual(["3"]);
  });
  it.each([
    'fetch("https://example.com");', 'require("fs");', 'import fs from "fs";',
    'eval("transfer()");', 'Function("return this")();', 'globalThis.process.exit();',
    'console.constructor.constructor("return process")();', 'const m = new Map(); m.constructor();',
    'const m = new Map(); m["get"]("a");', 'new Map([["a","x"]]);',
    'while (true) {}', 'for (;;) {}', 'if (true) console.log(1);',
    'function f() {}', 'console.log(1.5);', 'console.log(1e3);',
    'console.log(010);', 'console.log(0x10);', 'console.log(`template`);',
    'let x = 1; console.log(++x);', 'let x = 1; console.log(--x);',
    'let x = 1; x++;', 'let x = 1; x--;',
    'let Map = 3;', 'const a = 1\nconsole.log(a);',
    'console.log(' + '('.repeat(70) + '1' + ')'.repeat(70) + ');',
    '"unterminated', '/* unterminated', 'console.log("\\q");',
  ])("rejects unsupported syntax or capabilities: %s", source => {
    expect(() => run(source)).toThrow();
  });
  it.each([
    'console.log(1 + "2");', 'console.log(true + 1);', 'console.log(1 / 2);',
    'console.log(9007199254740991 + 1);', 'const a = 1; a = 2;',
    'console.log(missing);', 'const m = new Map(); m.set(1, "x");',
    'const m = new Map(); m.set("a", 1);', 'const m = new Map(); console.log(m);',
    'console.log(1 < "2");', 'const m = 1; console.log(m.size);',
    'console.log("%d", 2);',
  ])("rejects out-of-contract values explicitly: %s", source => {
    expect(() => run(source)).toThrow();
  });
  it("preserves the native entry and string bounds", () => {
    const valid = 'const m = new Map(); m.set("' + 'k'.repeat(256) + '", "' + 'v'.repeat(256) + '"); console.log(m.size);';
    expect(run(valid).output).toEqual(["1"]);
    expect(() => run(valid.replace("k".repeat(256), "k".repeat(257)))).toThrow();
    const entries = Array.from({ length: 21 }, (_, i) => `m.set("k${i}", "v");`).join("");
    expect(() => run("const m = new Map();" + entries)).toThrow();
  });
  it("enforces total cycles, variables, stack, source, instructions and output budgets", () => {
    expect(() => run("console.log(1);".repeat(1100))).toThrow(/instruction/);
    expect(() => translateJavaScript(" ".repeat(20001))).toThrow(/source/);
    expect(() => run(Array.from({ length: 65 }, (_, i) => `let x${i} = 1;`).join(""))).toThrow(/memory\/register/);
    expect(() => run('const m = new Map();' + 'm.has("x");'.repeat(400))).toThrow(/cycle/);
    expect(() => run('const s = "' + "a".repeat(4096) + '";' + "console.log(s);".repeat(16))).toThrow(/output/);
    const parts = translateJavaScript("1;").split("\n");
    expect(() => executeJavaScriptWavelength([
      parts[0], ...Array(257).fill(parts[1]), ...Array(257).fill(parts[2]), parts[3],
    ].join("\n"))).toThrow(/memory\/register/);
    const aliases = Array.from({ length: 8 }, (_, i) => `const s${i} = base;`).join("");
    expect(() => run('const base = "' + "a".repeat(4096) + '";' + aliases)).toThrow(/memory\/register/);
  });
  it("does not raise native budgets when accepting a smaller caller budget", () => {
    const source = getCollectionProgramSource("map.empty");
    const normal = executeMap(source, {});
    expect(executeMap(source, {}, normal.trace.length).value).toEqual(normal.value);
    expect(() => executeMap(source, {}, normal.trace.length - 1)).toThrow(/cycle/);
    for (const budget of [-1, NaN, Infinity, 0.5, MAP_LIMITS.cycles + 1]) {
      expect(() => executeMap(source, {}, budget)).toThrow(/reduce/);
    }
  });
  it("never interprets quoted payment text as financial authority", () => {
    expect(run('console.log("transfer(alice, 99)");').output).toEqual(["transfer(alice, 99)"]);
    expect(() => run('send("hello");')).toThrow();
    const source = translateJavaScript("console.log(3);");
    expect(() => runToHalt(source, 0)).toThrow(/WLS-JS\/1/);
    expect(() => runToHalt(source.split("\n").slice(1).join("\n"), 0)).toThrow(/WLS-JS\/1/);
  });
  it("strictly rejects malformed or unknown serialized operations", () => {
    const source = translateJavaScript("console.log(3);");
    for (const changed of [
      source.replace("WLS-JS/1", "WLS-JS/2"),
      source.replace("JS_CONST", "JS_EXEC"), source.replace("[3]", '[{"evil":1}]'),
      source.replace(/@\d+(?:\.\d+)?nm/, "@0nm"), source.replace("JS_PRINT [1]", "JS_PRINT [999]"),
      source + "\n" + source.split("\n")[1], "// WLS-JS/1 only\n",
    ]) expect(() => executeJavaScriptWavelength(changed)).toThrow();
  });
});
