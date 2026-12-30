import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { automaticFinancialJobsAllowed } from "./financial-background-policy";

describe("automatic financial startup hold", () => {
  it("holds unintegrated financial automation in every deployment mode", () => {
    for (const mode of ["development", "production", "test", undefined]) {
      expect(automaticFinancialJobsAllowed(mode)).toBe(false);
    }
  });

  it("guards every financial worker launch in the real server entrypoint", () => {
    const source = ts.createSourceFile(
      "index.ts", readFileSync("server/index.ts", "utf8"), ts.ScriptTarget.Latest, true,
    );
    const required = new Set([
      "startAutoProcessor", "startWithdrawalProcessor", "startRuneProcessor", "startBlockchainAuditor",
      "startStakeScanner", "startWalletSentinel", "startAssetsSentinel",
      "startWnspIoLiquidity", "startWnspBtcEtcher", "startWnspWavelengthscriptEtcher",
    ]);
    const found: string[] = [];
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node)) {
        const name = ts.isIdentifier(node.expression) ? node.expression.text
          : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : "";
        if (required.has(name)) {
          found.push(name);
          let child: ts.Node = node;
          let guarded = false;
          for (let parent = node.parent; parent; child = parent, parent = parent.parent) {
            if (ts.isIfStatement(parent) && parent.thenStatement === child &&
                parent.expression.getText(source) === "automaticFinancialJobsAllowed(process.env.NODE_ENV)") {
              guarded = true;
            }
          }
          expect(guarded, `${name} must remain behind the development startup hold`).toBe(true);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    expect(found.sort()).toEqual([...required].sort());
  });

  it("also guards the Lightning queue timer registered with HTTP routes", () => {
    const source = ts.createSourceFile(
      "routes.ts", readFileSync("server/routes.ts", "utf8"), ts.ScriptTarget.Latest, true,
    );
    let found = 0;
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
          node.expression.text === "setInterval" &&
          node.arguments[0]?.getText(source).includes("processBatchQueue()")) {
        found++;
        const statement = node.parent;
        const block = statement.parent;
        const guard = block.parent;
        expect(ts.isBlock(block)).toBe(true);
        expect(ts.isIfStatement(guard) && guard.thenStatement === block &&
          guard.expression.getText(source) === "automaticFinancialJobsAllowed(process.env.NODE_ENV)").toBe(true);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    expect(found).toBe(1);
  });
});
