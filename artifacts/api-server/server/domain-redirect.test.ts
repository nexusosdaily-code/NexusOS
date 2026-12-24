import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDomainRedirect, DOMAIN_REDIRECT_MAX_DISCARD_BYTES } from "./domain-redirect";

let server: http.Server;
let port = 0;

beforeAll(async () => {
  const app = express();
  app.use(createDomainRedirect({ "psivm.io": "/wnsp-vm" }));
  app.use((_req, res) => res.status(200).send("app"));
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

function send(method: string, host: string, path: string, body?: Buffer) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, method, path, headers: { host, ...(body ? { "content-length": body.length } : {}) } },
      (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
      },
    );
    req.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EPIPE" || error.code === "ECONNRESET") return;
      reject(error);
    });
    req.end(body);
  });
}

describe("branded domain redirect", () => {
  it("redirects page visits on the branded root to the product page", async () => {
    const res = await send("GET", "psivm.io", "/");
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe("https://wnsp.io/wnsp-vm");
  });

  it("keeps the path for other branded GET and HEAD requests", async () => {
    expect((await send("GET", "psivm.io", "/about")).headers.location).toBe("https://wnsp.io/about");
    expect((await send("HEAD", "psivm.io", "/about")).status).toBe(301);
  });

  it("reads the whole POST body before answering 405 without closing a clean keep-alive connection", async () => {
    const res = await send("POST", "psivm.io", "/", Buffer.alloc(32 * 1024, 120));
    expect(res.status).toBe(405);
    expect(res.headers.allow).toBe("GET, HEAD");
    expect(res.headers.connection).not.toBe("close");
  });

  it("handles rapid POST bursts over a shared keep-alive agent with zero aborted requests", async () => {
    const agent = new http.Agent({ keepAlive: true, maxSockets: 2 });
    try {
      const burst = await Promise.all(
        Array.from({ length: 8 }, (_, idx) =>
          new Promise<{ status: number; connection?: string }>((resolve, reject) => {
            const body = Buffer.from(`probe-${idx}`);
            const req = http.request(
              {
                host: "127.0.0.1",
                port,
                method: "POST",
                path: "/",
                agent,
                headers: { host: "psivm.io", "content-length": body.length },
              },
              (res) => {
                res.resume();
                res.on("end", () =>
                  resolve({ status: res.statusCode ?? 0, connection: res.headers.connection }),
                );
              },
            );
            req.on("error", reject);
            req.end(body);
          }),
        ),
      );
      expect(burst.every((r) => r.status === 405)).toBe(true);
      expect(burst.every((r) => r.connection !== "close")).toBe(true);
    } finally {
      agent.destroy();
    }
  });

  it("answers 405 with Connection: close for an oversized POST body without reading it all", async () => {
    const res = await send("POST", "psivm.io", "/", Buffer.alloc(DOMAIN_REDIRECT_MAX_DISCARD_BYTES * 4, 120));
    expect(res.status).toBe(405);
    expect(res.headers.connection).toBe("close");
  });

  it("leaves other hostnames to the app", async () => {
    expect((await send("POST", "wnsp.io", "/", Buffer.from("x"))).status).toBe(200);
  });
});
