import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, readlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Server } from "node:http";
import express from "express";
import pg from "pg";
import { chromium, type Browser, type Page } from "playwright-core";
import { build } from "vite";
import type {} from "../server/auth";
import { WlsFileRecords } from "../server/wls-file-records";
import { registerWlsFileRoutes } from "../server/wls-file-routes";
import { resolveWlsFileRecipient } from "../server/wls-file-recipient";
import { OfflineWlsFileRelayPolicy, WLS_RELAY_LIMITS, type WlsFileRelayRequest } from "../server/wls-file-relay-policy";
import type { WlsFileOperation } from "../shared/wls-file-execution";
import type { fixture } from "./fixtures/wls-relay-browser";
import { relayEgressGate, relayStreamEgressGate } from "./fixtures/wls-relay-egress-gate";

declare global {
  interface Window { fixture: typeof fixture; fixtureIce?: RTCConfiguration }
}
const required = (condition: unknown, check: string): asserts condition => {
  if (!condition) throw new AuditFailure(check);
};
class AuditFailure extends Error {}
const check: typeof required = required;
const socket = process.env.WLS_RELAY_TMP ?? "";
const host = process.env.WLS_RELAY_HOST ?? "";
const gatePorts = {
  udp: Number(process.env.WLS_RELAY_UDP_GATE_PORT),
  tcp: Number(process.env.WLS_RELAY_TCP_GATE_PORT),
  tls: Number(process.env.WLS_RELAY_TLS_GATE_PORT),
};
const password = process.env.WLS_RELAY_PASSWORD ?? "";
const pids = [process.env.WLS_RELAY_PEER_1 ?? "", process.env.WLS_RELAY_PEER_2 ?? ""];
const forwarding = "/proc/sys/net/ipv4/ip_forward";
const wave = "wnsp://Ψ(1,2,H)/relay-fixture";
const [sender, receiver, outsider] = Array.from({ length: 3 }, () => randomUUID());
const synthetic = randomBytes(65_536);
const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const expectedDigest = digest(synthetic);
let phase = "isolated fixture inputs";
let pool: pg.Pool | undefined, server: Server | undefined, origin = "";
const browsers: Browser[] = [];
type RelayProtocol = "udp" | "tcp" | "tls";
type Scenario = { forward?: true; blockUdp?: true; relay?: RelayProtocol; blocked?: true };
const scenarios = {
  "direct-allowed": { forward: true },
  "direct-blocked": { blocked: true },
  "relay-udp": { relay: "udp" },
  "relay-udp-blocked": { blockUdp: true, relay: "udp", blocked: true },
  "relay-tcp": { blockUdp: true, relay: "tcp" },
  "relay-tls": { blockUdp: true, relay: "tls" },
  "relay-tls-wrong-address": { blockUdp: true, relay: "tls", blocked: true },
  "relay-tls-expired-certificate": { blockUdp: true, relay: "tls", blocked: true },
  "relay-tls-recovered": { blockUdp: true, relay: "tls" },
} as const satisfies Record<string, Scenario>;
type Mode = keyof typeof scenarios;
const tlsCases = [
  ["relay-tls", 5349],
  ["relay-tls-wrong-address", 5350],
  ["relay-tls-recovered", 5352],
  ["relay-tls-expired-certificate", 5351],
] as const satisfies readonly (readonly [Mode, number])[];

const dropChain = "WLS_RELAY_UDP";
const udpFilter = ["-i", "peer+", "-d", host, "-p", "udp", "-j", dropChain];
function iptables(...args: string[]) {
  const result = spawnSync("iptables", ["-w", "2", ...args], { encoding: "utf8", timeout: 3_000 });
  check(result.status === 0, "could not set or verify the isolated relay firewall");
  return result.stdout;
}
function blockRelayUdp() {
  iptables("-N", dropChain);
  for (const link of ["peer1", "peer2"]) iptables("-A", dropChain, "-i", link, "-j", "DROP");
  // Browser-to-relay ingress only. Relay-to-relay traffic stays local and
  // signaling and TCP/TLS listeners remain usable.
  iptables("-I", "INPUT", "1", ...udpFilter);
}
function udpDropCounters() {
  iptables("-C", "INPUT", ...udpFilter);
  const counters = new Map<string, number>();
  for (const line of iptables("-L", dropChain, "-n", "-v", "-x").split("\n")) {
    const [packets, , target, , , input] = line.trim().split(/\s+/);
    if (/^\d+$/.test(packets) && target === "DROP") counters.set(input, Number(packets));
  }
  const left = counters.get("peer1"), right = counters.get("peer2");
  check(counters.size === 2 && left !== undefined && right !== undefined, "missing per-peer UDP drop rules");
  return [left, right];
}

async function stopBrowsers() {
  const results = await Promise.allSettled(browsers.splice(0).map(browser => browser.close()));
  check(results.every(result => result.status === "fulfilled"), "browser shutdown failed");
}
async function startServer(db: pg.Pool) {
  phase = "initialize disposable WLS data";
  await db.query(`CREATE TABLE users(id varchar PRIMARY KEY, is_active boolean NOT NULL);
    CREATE TABLE blockchain_blocks(id varchar(36) PRIMARY KEY,block_number integer UNIQUE NOT NULL,content text NOT NULL,
      wavelength_nm numeric,psi_channel text,wdm integer,oam integer,polarisation text,band text,
      energy_joules numeric,lambda_mass_kg numeric,frequency_hz numeric,previous_psi text,nxt_reward numeric,
      miner_address text,tx_count integer,transactions jsonb);
    CREATE TABLE wallets(id text PRIMARY KEY, user_id varchar);
    CREATE TABLE wnsp_registry(id text PRIMARY KEY,wnsp_uri text,registered_by varchar,
      resource_type text,resource_id text,is_public boolean DEFAULT true,
      is_canonical boolean DEFAULT true,created_at timestamptz DEFAULT now());`);
  for (const migration of ["20261118_wls_file_operations.sql", "20261121_wls_file_invites.sql"])
    await db.query(await readFile(`migrations/${migration}`, "utf8"));
  await db.query("INSERT INTO users SELECT unnest($1::varchar[]),true", [[sender, receiver, outsider]]);
  await db.query("INSERT INTO wallets VALUES('fixture-wallet',$1)", [receiver]);
  await db.query("INSERT INTO wnsp_registry VALUES('recipient',$1,$2,'user',$3)", [wave, receiver, receiver]);

  phase = "build the isolated browser and worker assets";
  const output = await build({
    configFile: false, envFile: false, publicDir: false, logLevel: "silent",
    resolve: { alias: { "@": resolve("client/src"), "@shared": resolve("shared") } },
    build: { write: false, target: "es2022", minify: false,
      rollupOptions: { input: resolve("scripts/fixtures/wls-relay-browser.tsx"), output: { entryFileNames: "page.js" } } },
  });
  check(!Array.isArray(output) && "output" in output, "fixture build did not emit assets");
  const assets = new Map(output.output.map(asset => [`/${asset.fileName}`, asset.type === "chunk" ? asset.code : asset.source]));
  check(assets.has("/page.js") && [...assets.keys()].filter(name => /p2p-integrity\.worker-.+\.js$/.test(name)).length === 1,
    "the real integrity worker was not built");
  const app = express();
  const actor = (cookie: string) => cookie.match(/(?:^|; *)fixture_actor=([0-9a-f-]+)(?:;|$)/)?.[1] ?? "";
  const known = (id: string) => id === sender || id === receiver || id === outsider;
  app.use(express.json({ limit: "96kb" }));
  app.use((_req, res, next) => {
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self' blob:");
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  registerWlsFileRoutes(app, new WlsFileRecords(db), (req, res, next) => {
    const id = actor(req.headers.cookie ?? "");
    if (!known(id)) { res.status(401).end(); return; }
    req.user = { id } as NonNullable<typeof req.user>; next();
  }, address => resolveWlsFileRecipient(db, address));
  app.get("/", (req, res) => {
    const id = actor(req.headers.cookie ?? "");
    if (!known(id)) { res.status(401).end(); return; }
    res.type("html").send(`<!doctype html><body data-owner="${id}"><div id="root"></div><script type="module" src="/page.js"></script>`);
  });
  app.use((req, res) => {
    const asset = req.method === "GET" ? assets.get(req.path) : undefined;
    if (asset === undefined) { res.status(404).end(); return; }
    res.type("js").send(typeof asset === "string" ? asset : Buffer.from(asset));
  });
  // The fixture never records request bodies or raw error objects.
  app.use((_: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => res.status(400).end());
  phase = "start signaling inside the fixture network";
  server = app.listen(0, host);
  await new Promise<void>((resolve, reject) => server!.once("listening", resolve).once("error", reject));
  const address = server.address();
  check(address && typeof address !== "string" && address.address === host, "fixture HTTP bound to the wrong interface");
  return `http://${host}:${address.port}`;
}
async function api(actor: string, path: string, body?: unknown) {
  return fetch(`${origin}/api/wls/files/${path}`, {
    headers: { cookie: `fixture_actor=${actor}`, "X-WLS-Owner": actor, origin, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(5_000),
    ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
  });
}
async function pageFor(index: number, relay: RelayProtocol | undefined, unexpected: { count: number },
  errors: { count: number }, relayPort = relay === "tls" ? 5349 : 3478): Promise<Page> {
  const browser = await chromium.launch({
    executablePath: `${socket}/launch-chromium`,
    env: { PATH: process.env.PATH!, HOME: socket, TMPDIR: socket,
      FIXTURE_PEER_PID: pids[index], FIXTURE_CHROMIUM: process.env.WLS_TEST_CHROMIUM || chromium.executablePath() },
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-background-networking",
      "--disable-features=WebRtcHideLocalIpsWithMdns", `--unsafely-treat-insecure-origin-as-secure=${origin}`],
    timeout: 15_000,
  });
  browsers.push(browser);
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.addCookies([{ name: "fixture_actor", value: [sender, receiver][index], url: origin, httpOnly: true, sameSite: "Strict" }]);
  await context.route("**/*", route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    unexpected.count++; return route.abort();
  });
  const ice: RTCConfiguration = {
    iceTransportPolicy: relay ? "relay" : "all", iceCandidatePoolSize: 0,
    iceServers: relay
      ? [{ urls: `${relay === "tls" ? "turns" : "turn"}:${host}:${relayPort}?transport=${relay === "udp" ? "udp" : "tcp"}`,
        username: "fixture", credential: password }]
      : [{ urls: `stun:${host}:3478` }],
  };
  await context.addInitScript(options => { window.fixtureIce = options; }, ice);
  const page = await context.newPage();
  page.on("pageerror", () => { errors.count++; });
  page.setDefaultTimeout(12_000);
  await page.goto(origin);
  await page.waitForFunction(() => window.isSecureContext && window.fixture?.ready());
  return page;
}
const value = (page: Page, id: string) => page.evaluate(id => window.fixture.view(id), id);
async function signalCounts(id: string) {
  // Never SELECT the signal body or print candidates.
  const { rows: [counts] } = await pool!.query<{ offers: number; answers: number; candidate_sides: number }>(`SELECT
    count(*) FILTER (WHERE body->>'type'='offer')::int AS offers,
    count(*) FILTER (WHERE body->>'type'='answer')::int AS answers,
    count(DISTINCT sender_id) FILTER (WHERE body ? 'candidate')::int AS candidate_sides
    FROM wls_file_signals WHERE operation_id=$1`, [id]);
  return counts;
}
async function waitUntilNegotiated(id: string, requireCandidates: boolean) {
  for (let index = 0; index < 80; index++) {
    const counts = await signalCounts(id);
    if (counts.offers === 1 && counts.answers === 1 && (!requireCandidates || counts.candidate_sides === 2)) return;
    await new Promise(resolve => setTimeout(resolve, 125));
  }
  throw new AuditFailure("blocked control did not negotiate native offer/answer or expected candidates");
}
async function launchAuditPeers(relay?: RelayProtocol, port?: number) {
  const unexpected = { count: 0 }, errors = { count: 0 };
  const left = await pageFor(0, relay, unexpected, errors, port);
  const right = await pageFor(1, relay, unexpected, errors, port);
  return { left, right, unexpected, errors };
}

async function audit(mode: Mode, tls?: {
  gate: ReturnType<typeof relayStreamEgressGate>;
  peers: Awaited<ReturnType<typeof launchAuditPeers>>;
  previousId?: string;
}) {
  const stage = (name: string) => { phase = `${mode}: ${name}`; };
  const { forward, blockUdp, relay, blocked }: Scenario = scenarios[mode];
  stage("apply isolated network restrictions");
  const setting = forward ? "1" : "0";
  await writeFile(forwarding, `${setting}\n`);
  check((await readFile(forwarding, "utf8")).trim() === setting, "kernel did not apply the intended forwarding policy");
  if (mode === "relay-udp-blocked") blockRelayUdp();
  const dropsBefore = blockUdp ? udpDropCounters() : undefined;
  stage(tls ? "check existing browsers and fresh peer state" : "launch independent browsers");
  const { left, right, unexpected, errors } = tls?.peers ?? await launchAuditPeers(relay);
  if (tls?.previousId) {
    const prior = await Promise.all([value(left, tls.previousId), value(right, tls.previousId)]);
    check(prior.every(view => view.peers.length === 0 && !view.selected && !view.statsFailed),
      "previous peer state survived into the new TLS attempt");
  }

  stage("invite and admit request");
  const inviteResponse = await api(receiver, "invites/issue", {});
  check(inviteResponse.ok, "synthetic recipient could not issue an invitation");
  const { token } = await inviteResponse.json() as { token: string };
  await left.evaluate(token => window.fixture.useInvite(token), token);
  await left.locator("#source").setInputFiles({ name: "synthetic.bin", mimeType: "application/octet-stream", buffer: synthetic });
  await left.waitForFunction(() => window.fixture.selection());
  const id = await left.evaluate(() => window.fixture.selection());
  check(id, "synthetic file was not selected");
  check(id !== tls?.previousId, "TLS attempt reused the previous operation");
  await left.evaluate(() => { window.fixture.compile(); window.fixture.permit(); });
  await left.waitForFunction(() => window.fixture.canRun());
  await left.evaluate(() => window.fixture.run());
  await right.waitForFunction(id => window.fixture.view(id).state === "requested", id);

  stage("participant and acceptance controls");
  const statuses = await Promise.all([
    api(outsider, `incoming/${id}`), api(outsider, `signals/${id}`), api(outsider, `signal/${id}`, { candidate: "" }),
    api(sender, `accept/${id}`, {}), api(receiver, `signal/${id}`, { candidate: "" }),
    api(receiver, `ack/${id}`, { token: "0".repeat(64) }),
  ]).then(values => values.map(res => res.status).join(","));
  check(statuses === "404,404,404,409,409,409", "participant, acceptance or acknowledgement gate did not reject");
  check((await value(left, id)).peers.length === 0 && (await value(right, id)).peers.length === 0,
    "a peer started before recipient acceptance");
  await right.evaluate(id => window.fixture.accept(id), id);
  let summary: string;
  if (blocked) {
    stage("bounded connectivity failure");
    await waitUntilNegotiated(id, !blockUdp);
    // `complete` is not required: with some unreachable candidate pairs ICE
    // gathering can outlast the window. For the relay controls, require
    // independent network evidence from both peers instead of candidates.
    await new Promise(resolve => setTimeout(resolve, 8_000));
    const [a, b] = await Promise.all([value(left, id), value(right, id)]);
    check([a, b].every(x => x.state === "accepted" && !x.hasError && !x.localVerified && !x.verifiedByServer &&
      !x.acknowledged && !x.receipt && !x.selected && !x.statsFailed && x.peers.length === 1 &&
      !x.peers[0].everConnected && !x.peers[0].incomingChannel && !["connected", "completed"].includes(x.peers[0].ice)),
    "blocked control falsely connected or advanced delivery");
    if (tls) {
      check([a, b].every(x => !x.peers[0].relayCandidate) && (await signalCounts(id)).candidate_sides === 0,
        "TURN TLS certificate control unexpectedly gathered or signaled a candidate");
      summary = `PASS ${mode}: both browsers exchanged TLS bytes with coturn through the gate; no relay candidate or delivery over 8 s.`;
    } else if (dropsBefore) {
      check(udpDropCounters().every((count, index) => count > dropsBefore[index]) &&
        (await signalCounts(id)).candidate_sides === 0, "UDP-only TURN did not hit both drop rules or unexpectedly gathered candidates");
      summary = "PASS relay UDP blocked: offer and answer; real UDP dropped from both browsers, no candidates or delivery over 8 s.";
    } else {
      summary = "PASS direct blocked: offer, answer and ICE candidates; no connection, verification or acknowledgement over 8 s.";
    }
  } else {
    stage("verified native delivery");
    const start = Date.now();
    await right.waitForFunction(id => {
      const evidence = window.fixture.view(id);
      return evidence.selected && evidence.localVerified && evidence.state === "verified";
    }, id, { timeout: 20_000 });
    const verificationMs = Date.now() - start;
    const [before, sending] = await Promise.all([value(right, id), value(left, id)]);
    if (mode === "relay-tls-recovered") {
      check(before.peers.length === 1 && sending.peers.length === 1,
        "TLS recovery must use one fresh peer connection in each browser");
    }
    const got = Buffer.from(await right.evaluate(id => window.fixture.receivedBytes(id), id));
    check(got.equals(synthetic) && digest(got) === expectedDigest, "received Blob differs from the independently hashed source");
    const path = before.selected;
    check(path && path.dtls === "connected" && path.pair === "succeeded" && path.protocol === "udp" &&
      path.channelReceived >= got.length && path.pairReceived >= got.length, "selected native transport did not carry DTLS bytes");
    const directTypes = ["host", "srflx", "prflx"];
    check([path, sending.selected].every(route => route && route.dtls === "connected" &&
      route.pair === "succeeded" && route.protocol === "udp" && (relay
        ? route.local === "relay" && route.remote === "relay" && route.relayProtocol === relay
        : directTypes.includes(route.local) && directTypes.includes(route.remote) && route.relayProtocol === null)),
    "both native selected routes must match the intended ICE path and client-to-relay transport");
    check(before.verifiedByServer && !before.acknowledged && !before.receipt && before.hasAckToken &&
      (await api(receiver, `recover/${id}`, {})).status === 409, "verification produced an implicit acknowledgement or receipt");
    const senderRows: WlsFileOperation[] = await (await api(sender, "operations")).json();
    const outsiderRows: WlsFileOperation[] = await (await api(outsider, "operations")).json();
    check(senderRows.some(row => row.id === id && row.state === "verified" && row.verifiedAt &&
      row.digest === expectedDigest && row.size === got.length && !("ackToken" in row)) &&
      !outsiderRows.some(row => row.id === id), "verification or acknowledgement secret was projected to the wrong account");
    check((await api(sender, `ack/${id}`, { token: "0".repeat(64) })).status === 409, "sender acknowledgement was accepted");
    await right.evaluate(id => window.fixture.acknowledge(id), id);
    await left.waitForFunction(id => window.fixture.view(id).state === "acknowledged", id);
    const after = await value(right, id);
    check(after.acknowledged && !after.receipt, "explicit recipient acknowledgement was not saved separately");
    if (blockUdp) udpDropCounters();
    const label = mode === "relay-tls-recovered" ? `${mode} (same URL and browsers after certificate replacement)` : mode;
    summary = `PASS ${label}: ${got.length} matching bytes, SHA-256, ${path.local}/${path.remote} ICE${relay ? `, TURN ${relay.toUpperCase()} on both peers` : ""}, DTLS, saved WLS verification and explicit ACK (${verificationMs} ms to verification).`;
  }
  if (tls) {
    const state = tls.gate.snapshot();
    check(!state.fault && !state.cutoff && state.ingress.every(bytes => bytes > 0) && state.forwarded.every(bytes => bytes > 0),
      "both browsers must exchange TLS bytes with coturn through a fault-free gate " +
      `[fault=${state.fault}; ingress=${state.ingress.join("/")}; egress=${state.forwarded.join("/")}]`);
  }
  check(unexpected.count === 0 && errors.count === 0, "non-fixture page activity or browser exception");
  if (!tls) await stopBrowsers();
  console.log(summary);
  return id;
}

const cutoffLabels = {
  expired: "grant expiry",
  egress_limit: "byte cap",
  pilot_unavailable: "operator stop",
} as const;
type Cutoff = keyof typeof cutoffLabels;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const combined = (bytes: number[]) => bytes.reduce((total, value) => total + value, 0);
const sendProbe = (page: Page, tag: number, count = 1) =>
  page.evaluate(([tag, count]) => window.fixture.relayProbe.send(tag, count), [tag, count] as const);

async function relayGateRules(relay: RelayProtocol) {
  const port = gatePorts[relay];
  check((await readFile(forwarding, "utf8")).trim() === "0", "direct forwarding must stay off");
  udpDropCounters();
  const tcpPorts = [new URL(origin).port, ...(relay === "udp" ? [] : [port])].join(",");
  const rules = [
    ["INPUT", "-i", "peer+", "-d", host, "-p", "tcp", "-m", "multiport", "!", "--dports", tcpPorts, "-j", "DROP"],
    ["OUTPUT", "-o", "peer+", "-p", "tcp", "-m", "multiport", "!", "--sports", tcpPorts, "-j", "DROP"],
    ["OUTPUT", "-o", "peer+", "-p", "udp", ...(relay === "udp" ? ["!", "--sport", String(port)] : []), "-j", "DROP"],
  ];
  // UDP is already blocked on browser input; only its fixture gate gets an exception.
  if (relay === "udp") rules.push(["INPUT", "-i", "peer+", "-d", host, "-p", "udp", "--dport", String(port), "-j", "ACCEPT"]);
  return rules;
}

async function auditTlsCertificates() {
  phase = "relay TLS certificates: enforce the gate-only TURN path";
  const rules = await relayGateRules("tls");
  for (const [chain, ...rule] of rules) iptables("-I", chain, "1", ...rule);
  try {
    phase = "relay TLS certificates: launch the browser pair once";
    const peers = await launchAuditPeers("tls", gatePorts.tls);
    let previousId: string | undefined;
    // Keep both browser processes, contexts, firewall, TURN URL and trust
    // store throughout. Only the gate's isolated upstream serves a new leaf.
    for (const [index, [mode, upstreamPort]] of tlsCases.entries()) {
      phase = `${mode}: start the transparent TLS gate`;
      const gate = relayStreamEgressGate(host, gatePorts.tls, upstreamPort, () => null,
        { allowClientResetAfterTraffic: true });
      try {
        await gate.start();
        previousId = await audit(mode, { gate, peers, previousId });
        if (index + 1 < tlsCases.length) {
          // Retire the old peer connections before exposing the next leaf.
          // Reload only the documents, not the browsers or their contexts.
          phase = `${mode}: retire peer connections in the existing browsers`;
          await Promise.all([peers.left, peers.right].map(async page => {
            await page.reload();
            await page.waitForFunction(() => window.isSecureContext && window.fixture?.ready());
          }));
        }
      } finally {
        gate.close();
      }
    }
  } finally {
    try { await stopBrowsers(); } finally {
      for (const rule of rules.reverse()) iptables("-D", ...rule);
    }
  }
}

async function auditCutoff(relay: RelayProtocol, reason: Cutoff) {
  const stage = (name: string) => { phase = `established ${relay.toUpperCase()} relay ${cutoffLabels[reason]}: ${name}`; };
  const cap = WLS_RELAY_LIMITS.egressBytesPerAttempt;
  const port = gatePorts[relay];
  stage("enforce the gate-only TURN path");
  const rules = await relayGateRules(relay);
  for (const [chain, ...rule] of rules) iptables("-I", chain, "1", ...rule);
  const actors = [sender, receiver];
  const request: WlsFileRelayRequest = {
    operationId: randomUUID(), senderId: sender, recipientId: receiver, acceptedAt: 0,
    state: "accepted", senderActive: true, recipientActive: true,
  };
  const policy = new OfflineWlsFileRelayPolicy({
    startsAt: 0, endsAt: WLS_RELAY_LIMITS.pilotMs, allowedUserIds: actors,
    budgetMicros: 100n, fixedCostMicros: 0n, attemptCostMicros: 0n, egressMicrosPerGB: 50_000n,
  });
  // Start the clock after launching the browsers. Jump only the reference
  // grant clock to its deadline after proving bidirectional delivery; the
  // browsers, TURN allocation and network all keep running in real time.
  let started = performance.now();
  let offset = 0;
  const now = () => Math.floor(performance.now() - started) + offset;
  const admit = (peer: number, bytes: number) => {
    const decision = policy.admitEgress(actors[peer], request, now(), bytes);
    return decision.ok ? null : decision.reason;
  };
  const gate = relay === "udp"
    ? relayEgressGate(host, port, admit)
    : relayStreamEgressGate(host, port, relay === "tls" ? 5349 : 3478, admit);
  const unexpected = { count: 0 }, errors = { count: 0 };
  try {
    stage("launch relay-only browsers and issue synthetic plans");
    const pages = [
      await pageFor(0, relay, unexpected, errors, port),
      await pageFor(1, relay, unexpected, errors, port),
    ];
    started = performance.now();
    const issued = now();
    const leftPlan = policy.planCredential(sender, request, issued);
    const rightPlan = policy.planCredential(receiver, request, issued);
    check(leftPlan.ok && rightPlan.ok && leftPlan.credential.expiresAt === rightPlan.credential.expiresAt,
      "both fixture peers need one shared grant");
    await gate.start();

    stage("create native peers");
    await Promise.all(pages.map((page, index) => page.evaluate(offerer => window.fixture.relayProbe.start(offerer), index === 0)));
    for (const [index, source] of pages.entries()) {
      const target = pages[1 - index];
      stage(`gather native ${index === 0 ? "offer" : "answer"} candidates`);
      await source.waitForFunction(() => window.fixture.relayProbe.hasRelayCandidate());
      const description = await source.evaluate(() => window.fixture.relayProbe.description());
      check(description, "native negotiation did not produce a description");
      stage(`apply native ${index === 0 ? "offer" : "answer"}`);
      await target.evaluate(description => window.fixture.relayProbe.accept(description), description);
    }
    stage("establish native data channels");
    await Promise.all(pages.map(page => page.waitForFunction(() => window.fixture.relayProbe.open())));
    stage("deliver baseline bytes in both directions");
    check((await Promise.all(pages.map((page, index) => sendProbe(page, 10 + index)))).every(count => count === 1),
      "baseline probes were not sent");
    await Promise.all(pages.map((page, index) =>
      page.waitForFunction(tag => window.fixture.relayProbe.saw(tag), 11 - index)));
    stage("verify both selected relay routes");
    const routes = await Promise.all(pages.map(page => page.evaluate(() => window.fixture.relayProbe.route())));
    check(routes.every(route => route.local === "relay" && route.remote === "relay" && route.relayProtocol === relay &&
      route.protocol === "udp" && route.dtls === "connected" && route.pair === "succeeded" && route.channelReceived >= 1024),
    "baseline did not deliver matching bytes over the selected TURN pair at each peer");
    const baseline = gate.snapshot();
    check(!baseline.fault && !baseline.cutoff && baseline.forwarded.every(bytes => bytes > 1024) &&
      ("forwardedData" in baseline ? baseline.forwardedData.every(count => count > 0) : baseline.active.every(Boolean)),
      "baseline did not pass through both sides of the egress meter");

    if (reason === "egress_limit") {
      stage("drive the shared meter with native traffic");
      const deadline = performance.now() + 12_000;
      let paced = false;
      for (let state = gate.snapshot(); !state.cutoff && !state.fault && performance.now() < deadline; state = gate.snapshot()) {
        if (!paced && cap - combined(state.forwarded) < 256 * 1024) {
          paced = true;
          // Do not leave a burst in the SCTP queue when crossing the cap.
          await Promise.all(pages.map(page => page.waitForFunction(() => window.fixture.relayProbe.drained())));
        }
        await Promise.all(pages.map((page, index) => sendProbe(page, 20 + index, paced ? 1 : 8)));
        await pause(paced ? 120 : 80);
      }
    } else if (reason === "expired") {
      stage("expire the grant with both allocations still in use");
      offset += leftPlan.credential.expiresAt - now();
      check(now() >= leftPlan.credential.expiresAt, "fixture clock did not reach the grant deadline");
    } else {
      stage("stop the offline policy with both allocations still in use");
      check((await Promise.all(pages.map(page => page.evaluate(() => window.fixture.relayProbe.open())))).every(Boolean),
        "both original channels must still be open at operator stop");
      check(now() < leftPlan.credential.expiresAt, "the grant expired before operator stop");
      policy.stop();
    }

    stage("send fresh payload on the same channels after the boundary");
    const boundary = gate.snapshot();
    const sent = [0, 0];
    for (let sample = 0; sample < 16; sample++) {
      const counts = await Promise.all(pages.map((page, index) => sendProbe(page, 30 + index)));
      counts.forEach((count, index) => { sent[index] += count; });
      await pause(100);
    }
    const after = gate.snapshot();
    const observations = await Promise.all(pages.map(page => page.evaluate(() => ({
      open: window.fixture.relayProbe.open(),
      arrived: window.fixture.relayProbe.arrived(30) || window.fixture.relayProbe.arrived(31),
    }))));
    check(sent.every(count => count > 0) && observations.every(({ arrived }) => !arrived),
      "both peers must send fresh probes and neither may receive one after cutoff");
    check(!after.fault && after.cutoff?.reason === reason, "the gate did not record the expected cutoff");
    if ("deniedData" in after && "deniedData" in boundary) {
      check(after.deniedData.every((count, index) => count > boundary.deniedData[index]),
        "the gate did not deny new TURN ChannelData for both established allocations");
    } else {
      // TLS is opaque and TCP reads are not TURN frame boundaries. Prove fresh
      // sends crossed the original ingress streams and bytes were rejected on
      // both return streams; the browsers, not the proxy, identify the probes.
      check("active" in after && "active" in boundary && boundary.active.every(Boolean) && after.active.every(Boolean) &&
        after.ingress.every((bytes, index) => bytes - boundary.ingress[index] >= 1024) &&
        after.deniedBytes.every((bytes, index) => bytes - boundary.deniedBytes[index] >= 1024),
      "new traffic was not observed and denied on both original TURN streams");
    }
    check(after.forwarded.every((bytes, index) => bytes === boundary.forwarded[index]),
      "egress escaped after the cutoff boundary");
    const total = combined(after.forwarded);
    check(total <= cap && (reason === "egress_limit"
      ? boundary.cutoff?.reason === reason && total > combined(baseline.forwarded) && total + after.cutoff.rejectedBytes > cap
      : !boundary.cutoff && total + after.cutoff.rejectedBytes <= cap),
    "the cutoff was not distinguished from reaching the combined byte cap");
    if (reason === "pilot_unavailable") {
      check(observations.every(({ open }) => open) && now() < leftPlan.credential.expiresAt,
        "the original channels and grant must outlast the operator-stop observation");
    }
    for (const rule of rules) iptables("-C", ...rule);
    check(unexpected.count === 0 && errors.count === 0, "non-fixture page activity or browser exception");
    console.log(`PASS established ${relay.toUpperCase()} relay ${cutoffLabels[reason]}: ` +
      `matching payload both ways before cutoff; egress denied on both allocations and no new payload or forwarded bytes after cutoff ` +
      `(${total}/${cap} metered bytes).`);
  } catch (error) {
    const state = gate.snapshot();
    const denied = "deniedData" in state
      ? `denied data frames=${state.deniedData.join("/")}`
      : `active streams=${state.active.map(Boolean).join("/")}; ingress bytes=${state.ingress.join("/")}; denied bytes=${state.deniedBytes.join("/")}`;
    console.error(`Cutoff gate evidence: socket fault=${state.fault}; forwarded bytes=${state.forwarded.join("/")}; ${denied}.`);
    throw error;
  } finally {
    try { await stopBrowsers(); } finally {
      gate.close();
      for (const rule of rules.reverse()) iptables("-D", ...rule);
    }
  }
}

try {
  check(/^\/tmp\/wls-relay\.[a-zA-Z0-9]+$/.test(socket) && host === "10.77.0.1" &&
    gatePorts.udp === 3480 && gatePorts.tcp === 3481 && gatePorts.tls === 5348 &&
    /^[a-f0-9]{48}$/.test(password) && pids.every(pid => /^\d+$/.test(pid)), "invalid isolated launcher inputs");
  const namespaces = await Promise.all(["self", ...pids].map(pid => readlink(`/proc/${pid}/ns/net`)));
  check(new Set(namespaces).size === 3 && !!process.env.WLS_OUTER_NET && !namespaces.includes(process.env.WLS_OUTER_NET),
    "expected three distinct isolated network namespaces");
  const ip = spawnSync("ip", ["-j", "route", "show"], { encoding: "utf8" });
  check(ip.status === 0, "could not verify no outside IPv4 routes");
  const routes = JSON.parse(ip.stdout) as { dst: string; dev: string }[];
  check(routes.length === 2 && routes.every(route => /^10\.78\.[12]\.0\/30$/.test(route.dst) && /^peer[12]$/.test(route.dev)),
    "unexpected route in fixture namespace");
  await writeFile(`${socket}/launch-chromium`,
    "#!/usr/bin/env bash\nexec nsenter -t \"$FIXTURE_PEER_PID\" -n -- \"$FIXTURE_CHROMIUM\" \"$@\"\n", { mode: 0o700 });
  pool = new pg.Pool({ host: socket, port: 55432, user: "fixture", database: "postgres", password: "", max: 5,
    connectionTimeoutMillis: 4_000 });
  origin = await startServer(pool);
  for (const mode of Object.keys(scenarios) as Mode[]) {
    if (!tlsCases.some(([tlsMode]) => tlsMode === mode)) await audit(mode);
  }
  await auditTlsCertificates();
  for (const relay of ["udp", "tcp", "tls"] as const) {
    await auditCutoff(relay, "expired");
    await auditCutoff(relay, "egress_limit");
  }
  await auditCutoff("udp", "pilot_unavailable");
} catch (error) {
  // Playwright/browser/SQL errors can include request data. Do not print them.
  console.error(`FAIL WLS relay assessment: ${phase}${error instanceof AuditFailure ? ` (${error.message})` : ""}.`);
  process.exitCode = 1;
} finally {
  try { await stopBrowsers(); } catch { console.error("FAIL disposable browser shutdown."); process.exitCode = 1; }
  if (server) {
    server.closeAllConnections();
    await new Promise<void>(resolve => server!.close(() => resolve()));
  }
  await pool?.end();
}
