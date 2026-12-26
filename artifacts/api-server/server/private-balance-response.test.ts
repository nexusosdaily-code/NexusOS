import express from "express";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { privateBalanceResponse } from "./private-balance-response";

describe("private balance responses", () => {
  it.each([200, 401, 500])("prevents caching for status %s without financial effects", async status => {
    const app = express();
    app.get("/", privateBalanceResponse, (_req, res) => res.status(status).json({}));
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    try {
      const address = server.address() as { port: number };
      const response = await fetch(`http://127.0.0.1:${address.port}/`);
      expect(response.status).toBe(status);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
  it.each(["/api/auth/me", "/api/wallet", "/api/lightning/balance"])("protects %s before authentication", endpoint => {
    const routes = readFileSync("server/routes.ts", "utf8");
    expect(routes).toContain(`app.get("${endpoint}", privateBalanceResponse, authenticate,`);
  });
});
