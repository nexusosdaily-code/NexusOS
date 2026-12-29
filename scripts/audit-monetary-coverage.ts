/**
 * Read-only source inventory. No application startup, environment access,
 * database connection or provider calls. Candidate detection is intentionally
 * broad; it supplements, not replaces, review and the shared pool boundary.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { isPausedMonetaryRequest } from "../server/monetary-policy";

// Individually reviewed candidates. These are not exemptions from the shared
// SQL guard: an accidental value write still fails at that boundary.
const nonmonetary:Record<string,string>={
  "/api/p2p/listings":"Price advertisement and zero-wallet provisioning; purchase separately paused",
  "/api/p2p/live/:streamId/guests":"Audience invitation only",
  "/api/auth/nostr":"Authentication and zero-only wallet provisioning",
  "/api/auth/register":"Registration and zero-only wallet provisioning",
  "/api/auth/login":"Authentication and balance read",
  "/api/auth/recover":"Existing account credential recovery, not a funds operation",
  "/api/wallet/pin/set":"PIN-only update, no balance columns",
  "/api/wallet/pin/verify":"PIN comparison only",
  "/api/dev/transpile":"Bounded source translation",
  "/api/ide/transpile":"Bounded source translation",
  "/api/messages/send":"Private wallet-wave message delivery without value transfer",
  "/api/messages/:id/read":"Private delivery acknowledgement",
  "/api/messages/:id/decode":"Private delivery acknowledgement",
  "/api/streams":"Explicitly free broadcast",
  "/api/streams/:streamId/join":"Explicitly free viewing",
  "/api/streams/:streamId/heartbeat":"Explicitly nonbilling heartbeat",
  "/api/transmission/report":"Transmission metadata, not an asset credit",
  "/api/wnsp/register":"Ownership-checked resource registry, not funds",
  "/api/network/nodes/register":"Node advertisement, not funds",
  "/api/user/lightning-address":"Receiving-address preference; automatic sweep remains paused",
  "/api/user/admin-btc-wallet":"Receiving-address preference, no submission",
  "/api/admin/block-withdrawals":"Outgoing safety restriction, no value write",
  "/api/admin/wallet-lock/uncjuddy":"Existing founder-authorised outgoing safety restriction",
  "/api/campaign/start":"Social campaign control under existing engineering hold",
  "/api/campaign/stop":"Social campaign stop, no funds",
  "/api/crowdfund/fire-promo":"Social announcement, not payment settlement",
  "/api/wave-vault":"Private file filing without monetary posting",
  "/api/wave-vault/:id/grants":"Private file access control without monetary posting",
  "/api/spectral-workspace/video":"Media upload to App Storage; no NXT credit or fee (founder-approved 2026-12-02)",
  "/api/spectral-workspace/video/:id/visibility":"Upload public/private access setting; no funds (founder-approved 2026-12-02)",
  "/api/spectral-workspace/video/:id/shares":"Private upload share list; no funds (founder-approved 2026-12-02)",
  "/api/spectral-workspace/video/:id/shares/:shareId":"Private upload share removal; no funds (founder-approved 2026-12-02)",
  "/api/wls-apps/:id/record-payment":"Links an already-posted internal-finance sats receipt after authoritative participantEvidence verification; zero wallet balance writes (founder-approved 2026-12-04)",
};
export function monetaryRouteInventory() {
  const inventory: Array<{ file: string; line: number; method: string; route: string; state: string }> = [];
  const files = fs.readdirSync("server").filter(f => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  for (const file of files) {
    const filename = path.join("server", file);
    const source = ts.createSourceFile(filename, fs.readFileSync(filename, "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
          /^(get|post|put|patch|delete)$/.test(node.expression.name.text) &&
          ["app","router"].includes(node.expression.expression.getText(source)) &&
          node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
        const route = node.arguments[0].text;
        const method = node.expression.name.text.toUpperCase();
        const text = node.getText(source);
        const candidate = /(?:sats|nxt|wallet|staking|collateral|mint|redeem|rune|inscrib|withdraw|treasury|payment|refund|donat|purchase|airdrop|blockchain|invoice|fractal|spectral-bundles|p2p\/orders|p2p\/tips|contract)/i.test(text);
        if (route.startsWith("/api/") && candidate && (method !== "GET" || isPausedMonetaryRequest(method, route))) {
          inventory.push({ file: filename, line: source.getLineAndCharacterOfPosition(node.getStart()).line+1,
            method, route, state: ["/api/spectral-bundles/create",
              "/api/lightning/verified-payments/:id/:action","/api/verified-sats-staking",
              // Service fees post through the internal finance workflow atomically with the action.
              "/api/keys","/api/files/upload","/api/secure-documents",
              // Paid read: reader -> creator 90% / public reserve 10%, same workflow.
              "/api/secure-documents/:docId/read"].includes(route) && method==="POST"
              ? "integrated" : isPausedMonetaryRequest(method,route) ? "paused" : nonmonetary[route]
                ? `nonmonetary: ${nonmonetary[route]}` : "review_candidate" });
        }
      }
      ts.forEachChild(node,visit);
    };
    visit(source);
  }
  return inventory;
}
if (process.argv[1]?.endsWith("audit-monetary-coverage.ts")) {
  console.log(JSON.stringify(monetaryRouteInventory(),null,2));
}
