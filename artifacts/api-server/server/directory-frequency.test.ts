import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { resolveAuthorityBand } from "./physics";

// Run the actual helper and route without starting unrelated services or loading
// the application database. Every dynamic import is strictly allowlisted.
const source = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("routes.ts", source, ts.ScriptTarget.Latest, true);
let helper: ts.FunctionDeclaration | undefined;
let registration: ts.ExpressionStatement | undefined;
function visit(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === "ceSe") helper = node;
  if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)) {
    const call = node.expression;
    if (call.expression.getText(ast) === "app.get" &&
      ts.isStringLiteral(call.arguments[0]) && call.arguments[0].text === "/api/directory") {
      registration = node;
    }
  }
  ts.forEachChild(node, visit);
}
visit(ast);
if (!helper || !registration) throw new Error("Directory route or ceSe helper not found");
const javascript = ts.transpileModule(`${helper.getText(ast)}\n${registration.getText(ast)}`, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

describe("directory spectral frequency", () => {
  it("returns finite four-decimal THz strings matching each returned wavelength", async () => {
    const usernames = [" ", "~", "Alice", "mixed-case123", "é波", ""];
    const rows = usernames.map((username, id) => ({
      id, username, role: "user", createdAt: "2026-01-01T00:00:00.000Z",
    }));
    const users = { id: "id", isActive: "isActive", spectralWdm: "spectralWdm" };
    const wallets = { address: "address", userId: "userId" };
    const db = { select: vi.fn(() => ({
      from: (table: unknown) => ({
        where: () => table === users
          ? { orderBy: async () => rows }
          : Promise.resolve([]),
      }),
    })) };
    const modules: Record<string, unknown> = {
      "./db": { db },
      "@shared/schema": { users, wallets },
      "drizzle-orm": { eq: vi.fn(), asc: vi.fn() },
    };
    let handler: (req: unknown, res: unknown) => Promise<void>;
    const authenticate = vi.fn();
    const app = { get: vi.fn((path, auth, callback) => {
      expect(path).toBe("/api/directory");
      expect(auth).toBe(authenticate);
      handler = callback;
    }) };
    new Function("app", "authenticate", "require", "resolveAuthorityBand", javascript)(
      app,
      authenticate,
      (name: string) => {
        if (!Object.hasOwn(modules, name)) throw new Error(`Unexpected import: ${name}`);
        return modules[name];
      },
      resolveAuthorityBand,
    );
    const res = { json: vi.fn(), status: vi.fn().mockReturnThis() };
    await handler!({}, res);
    expect(res.status).not.toHaveBeenCalled();
    const response = JSON.parse(JSON.stringify(res.json.mock.calls[0][0]));
    expect(response.total).toBe(usernames.length);
    expect(response.users).toHaveLength(usernames.length);
    for (const [index, user] of response.users.entries()) {
      expect(user.username).toBe(usernames[index]);
      const { nm, frequencyTHz } = user.spectral;
      expect(typeof frequencyTHz).toBe("string");
      expect(frequencyTHz).toMatch(/^\d+\.\d{4}$/);
      expect(Number.isFinite(Number(frequencyTHz))).toBe(true);
      expect(Number(frequencyTHz)).toBeGreaterThan(0);
      const expectedTHz = 299_792_458 / (nm * 1e-9) / 1e12;
      expect(frequencyTHz).toBe(expectedTHz.toFixed(4));
      expect(Math.abs(Number(frequencyTHz) - expectedTHz)).toBeLessThanOrEqual(0.00005);
    }
  });
});
