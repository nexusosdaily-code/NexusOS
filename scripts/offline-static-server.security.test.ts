import { afterAll, beforeAll, expect, it } from "vitest";
import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { request } from "node:http";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

let directory: string;
let child: ChildProcess | undefined;
let port: number;

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "offline-static-security-"));
  await mkdir(path.join(directory, "server/templates"), { recursive: true });
  await mkdir(path.join(directory, "static-build/ios"), { recursive: true });
  await mkdir(path.join(directory, "static-build/android"), { recursive: true });
  await writeFile(path.join(directory, "server/templates/landing-page.html"),
    '<title>APP_NAME_PLACEHOLDER</title><a href="EXPS_URL_ATTRIBUTE_PLACEHOLDER">Open</a><script>const link=EXPS_URL_JSON_PLACEHOLDER;</script>');
  await writeFile(path.join(directory, "app.json"), JSON.stringify({ expo: { name: "Offline fixture" } }));
  await writeFile(path.join(directory, "static-build/app.js"), "fixture asset");
  await writeFile(path.join(directory, "static-build/space name.txt"), "encoded fixture asset");
  await writeFile(path.join(directory, "static-build/ios/manifest.json"), '{"platform":"ios"}');
  await writeFile(path.join(directory, "static-build/android/manifest.json"), '{"platform":"android"}');
  await writeFile(path.join(directory, "private-fixture.txt"), "outside-export-fixture");
  await mkdir(path.join(directory, "static-build-sibling"), { recursive: true });
  await writeFile(path.join(directory, "static-build-sibling/outside.txt"), "sibling-export-fixture");
  await symlink(path.join(directory, "private-fixture.txt"), path.join(directory, "static-build/leak.txt"));
  await symlink(path.join(directory, "static-build-sibling"), path.join(directory, "static-build/linked-directory"));
  await symlink(path.join(directory, "private-fixture.txt"), path.join(directory, "static-build/android/manifest.json.link"));
  await symlink(path.join(directory, "missing.txt"), path.join(directory, "static-build/dangling.txt"));
  // Exercise the actual standalone server in its own disposable build tree.
  // No API, application database, native radio or configured account is used.
  const source = await readFile("artifacts/nexusos-offline/server/serve.js", "utf8");
  const fixture = path.join(directory, "server/serve.cjs");
  await writeFile(fixture, `${source}\nserver.once("listening",()=>process.send({port:server.address().port}));\n`);
  child = fork(fixture, [], {
    execArgv: [],
    env: { NODE_ENV: "test", PORT: "0", BASE_PATH: "/offline" },
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  port = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Static fixture did not listen")), 5_000);
    child!.once("message", value => { clearTimeout(timer); resolve((value as { port: number }).port); });
    child!.once("exit", code => { clearTimeout(timer); reject(new Error(`Static fixture exited: ${code}`)); });
    child!.once("error", error => { clearTimeout(timer); reject(error); });
  });
});

afterAll(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit");
    child.kill();
    await exited;
  }
  if (directory) await rm(directory, { recursive: true, force: true });
});

function get(target: string, headers: Record<string, string> = {}, method = "GET") {
  return new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port, path: target, headers, method }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", part => { body += part; });
      res.on("end", () => resolve({ status: res.statusCode!, body, headers: res.headers }));
      res.on("error", reject);
    });
    req.setTimeout(3_000, () => req.destroy(new Error("Fixture request timed out")));
    req.on("error", reject);
    req.end();
  });
}

it("serves exported assets and only the two supported platform manifests", async () => {
  expect(await get("/offline/app.js")).toMatchObject({ status: 200, body: "fixture asset" });
  for (const platform of ["ios", "android"]) {
    expect(await get("/offline/manifest", { "expo-platform": platform }))
      .toMatchObject({ status: 200, body: JSON.stringify({ platform }) });
    expect(await get("/", { "expo-platform": platform }))
      .toMatchObject({ status: 200, body: JSON.stringify({ platform }) });
    expect(await get(`/${platform}/manifest.json`))
      .toMatchObject({ status: 200, body: JSON.stringify({ platform }) });
  }
  expect((await get("/offline/manifest", { "expo-platform": "../.." })).status).toBe(404);
  expect(await get("/offline/app.js", {}, "HEAD")).toMatchObject({ status: 200, body: "" });
});

it("does not serve files outside the export through a symbolic link", async () => {
  const result = await get("/offline/leak.txt");
  expect([403, 404]).toContain(result.status);
  expect(result.body).not.toContain("outside-export-fixture");
  expect((await get("/offline/dangling.txt")).status).toBe(404);
  expect((await get("/offline/linked-directory/outside.txt")).status).toBe(404);
  expect((await get("/offline/android/manifest.json.link")).status).toBe(404);
  for (const traversal of ["/offline/..%2fprivate-fixture.txt", "/offline/%2e%2e%2fprivate-fixture.txt"]) {
    const escaped = await get(traversal);
    expect(escaped.status).toBe(404);
    expect(escaped.body).not.toContain("outside-export-fixture");
  }
});

it("rejects paths outside the configured route and unsupported methods", async () => {
  expect((await get("/offlineapp.js")).status).toBe(404);
  expect((await get("/offline/app.js", {}, "POST")).status).toBe(405);
});

it("decodes valid asset names but rejects malformed or null-containing names", async () => {
  expect(await get("/offline/space%20name.txt")).toMatchObject({ status: 200, body: "encoded fixture asset" });
  expect((await get("/offline/%ZZ")).status).toBe(400);
  expect((await get("/offline/%00")).status).toBe(400);
  expect((await get("/offline/app.js")).status).toBe(200);
});

it("treats host headers as data without letting malformed values crash the service", async () => {
  expect((await get("/offline/app.js", { host: "[" })).status).toBe(200);
  expect((await get("/offline/", { host: "EXAMPLE.test:443" })).status).toBe(200);
  expect((await get("/offline/", { host: "[::1]:8080" })).status).toBe(200);
  const page = await get("/offline/", { "x-forwarded-host": 'fixture.test"><img src=x onerror=alert(1)>' });
  expect(page.status).toBe(400);
  expect(page.body).not.toContain('"><img');
  expect((await get("/offline/app.js")).status).toBe(200);
});
