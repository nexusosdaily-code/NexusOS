import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it as test, vi } from "vitest";
import { createServer, type Server } from "node:http";
import express from "express";
import cookieParser from "cookie-parser";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { SessionSockets } from "./session-sockets";
import { notifySessionRevoked, notifyUserSessionsRevoked } from "./session-lifecycle";
import { revokeStreamGuest } from "./p2p-stream-access";
import { launchLiveVideoWebKit, liveVideoBundle, liveVideoStyles, observeNativeMedia, sampleRemotePlayback,
  wireLiveVideoRoutes } from "./fixtures/live-video-browser";
import { browserPermissionsPolicy } from "./browser-policy";

const acl = vi.hoisted(() => ({ guests: new Set<string>(), fail: false, reads: 0 }));
vi.mock("./db", () => ({ pool: { query: async (sql: string, params: unknown[]) => {
  if (!sql.includes("SELECT 1 FROM p2p_stream_guests")) throw new Error("Real DB access forbidden in video fixture");
  acl.reads++;
  if (acl.fail) throw new Error("Synthetic ACL outage");
  return { rows: acl.guests.has(`${params[0]}:${params[1]}`) ? [{ allowed: 1 }] : [] };
} } }));

const runWebKit = process.env.WNSP_LIVE_VIDEO_WEBKIT_TEST === "1";
const it = test.skipIf(runWebKit); // Existing Chromium coverage (including Chromium-only capture flags).

describe.skipIf(process.env.WNSP_LIVE_VIDEO_BROWSER_TEST !== "1")("isolated native live-video RTC", () => {
  let ownerBrowser: Browser, viewerBrowser: Browser, bundle: string, styles: string;
  let server: Server, registry: SessionSockets, wired: ReturnType<typeof wireLiveVideoRoutes>, origin: string;
  let owner: Page, viewer: Page, contexts: BrowserContext[];
  let sessions: Map<string, any>, streams: Map<string, any>, viewers: Set<string>;
  let failStart: boolean;
  const unexpected: string[] = [], mutations: string[] = [], browserErrors: string[] = [];
  const makeStream = (id: string, isPublic: boolean) => ({
    id, isPublic, broadcasterId: "owner", title: `${id} fixture broadcast`, status: "pending",
    viewerCount: 0, quality: "720p", createdAt: new Date().toISOString(),
  });
  beforeAll(async () => {
    bundle = await liveVideoBundle();
    styles = await liveVideoStyles();
    if (runWebKit) {
      ownerBrowser = await launchLiveVideoWebKit();
      viewerBrowser = await launchLiveVideoWebKit();
      return;
    }
    const options = { executablePath: process.env.WNSP_TEST_CHROMIUM_PATH || "/repl/tools/bin/chromium", headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
        "--auto-select-tab-capture-source-by-title=Live video fixture", "--allow-http-screen-capture"] };
    // Independent browser processes, not two mocked peers in one JS runtime.
    [ownerBrowser, viewerBrowser] = await Promise.all([chromium.launch(options), chromium.launch(options)]);
  }, 30_000);
  beforeEach(async () => {
    acl.guests.clear(); acl.guests.add("private:guest"); acl.fail = false; acl.reads = 0;
    contexts = []; unexpected.length = 0; mutations.length = 0; browserErrors.length = 0;
    failStart = false;
    sessions = new Map(["owner", "guest", "guest-two", "outsider"].map(id =>
      [id, { id, userId: id, expiresAt: new Date(Date.now() + 600_000) }]));
    streams = new Map([["private", makeStream("private", false)], ["public", makeStream("public", true)]]);
    streams.get("public").status = "live"; // Existing public discovery fixture.
    viewers = new Set();
    const storage = {
      sessions,
      checkRateLimit: async () => true,
      getSessionByToken: async (token: string) => sessions.get(token),
      getStream: async (id: string) => streams.get(id),
      createStream: async (input: any) => {
        const id = `created-${streams.size}`;
        const stream = { ...makeStream(id, input.isPublic), ...input, id, status: "pending" };
        streams.set(id, stream);
        return stream;
      },
      getUser: async (id: string) => ({ id, username: id }),
      // Storage-only substitute; the real SQL ACL is separately PostgreSQL-tested.
      getLiveStreams: async () => [...streams.values()].filter(s => s.isPublic && s.status === "live")
        .map(stream => ({ stream, broadcaster: { id: "owner", username: "owner" } })),
      getUserStreams: async (id: string) => [...streams.values()].filter(s => s.broadcasterId === id),
      addStreamViewer: async (id: string, user: string) => { viewers.add(`${id}:${user}`); return { userId: user }; },
      removeStreamViewer: async (id: string, user: string) => { viewers.delete(`${id}:${user}`); },
      updateStreamStatus: async (id: string, status: string) => {
        if (failStart) throw new Error("Synthetic stream-start storage failure");
        return Object.assign(streams.get(id), { status });
      },
      endStream: async (id: string) => Object.assign(streams.get(id), { status: "ended", duration: 0, peakViewers: 1 }),
    };
    const app = express();
    app.use((_req, res, next) => {
      res.setHeader("Permissions-Policy", browserPermissionsPolicy());
      next();
    });
    app.use(express.json(), cookieParser());
    app.use((req, _res, next) => { if (req.method !== "GET") mutations.push(`${req.method} ${req.path}`); next(); });
    app.get("/fixture.js", (_req, res) => res.type("js").send(bundle));
    app.get("/api/lightning/balance", (_req, res) => res.json({ satsBalance: 0 }));
    // Test-only discovery/invitation model. Actual SQL/HTTP invitation handlers
    // are covered independently by the isolated PostgreSQL integration suite.
    const audience = (id: string) => [...acl.guests].filter(key => key.startsWith(id + ":"))
      .map(key => ({ userId:key.slice(id.length + 1),waveAddress:`wnsp://Ψ(12,3,H)/${key.slice(id.length + 1)}` }));
    app.get("/api/p2p/live", (req,res) => {
      const user = sessions.get(req.cookies.auth_token)?.userId;
      res.setHeader("Cache-Control","no-store");
      res.json({ streams:[...streams.values()].filter(stream =>
        (stream.isPublic && stream.status === "live") ||
        (["pending","live"].includes(stream.status) &&
          (stream.broadcasterId === user || acl.guests.has(`${stream.id}:${user}`))))
        .map(stream => ({id:stream.id,title:stream.title,broadcasterId:stream.broadcasterId,isPublic:stream.isPublic,status:stream.status})) });
    });
    app.get("/api/p2p/live/:id/guests", (req,res) => {
      if (streams.get(req.params.id)?.broadcasterId !== sessions.get(req.cookies.auth_token)?.userId) return res.sendStatus(404);
      res.json({guests:audience(req.params.id)});
    });
    app.post("/api/p2p/live/:id/guests", (req,res) => {
      const room=streams.get(req.params.id);
      if (!room || room.broadcasterId !== sessions.get(req.cookies.auth_token)?.userId) return res.sendStatus(404);
      const target = ["guest","guest-two"].find(user => req.body.address === `wnsp://Ψ(12,3,H)/${user}`);
      if (!target || room.isPublic || !["pending","live"].includes(room.status)) return res.sendStatus(400);
      acl.guests.add(`${room.id}:${target}`);
      res.json({ok:true});
    });
    app.get("/api/stream-invitations", (_req,res) => res.json({streams:[]}));
    app.get("/api/directory/recipients", (_req,res) => res.json({recipients:[
      {username:"guest",waveAddress:"wnsp://Ψ(12,3,H)/guest"},
      {username:"guest-two",waveAddress:"wnsp://Ψ(12,3,H)/guest-two"},
    ],hasMore:false}));
    app.get(["/streaming", "/streaming/:id", "/direct/:mode"], (req, res) => {
      if (req.query.denyScreen === "1") res.setHeader("Permissions-Policy", "display-capture=()");
      // Identity cookies are installed by Playwright only, on this ephemeral server.
      res.send(`<!doctype html><html><head><title>Live video fixture</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        ${req.query.styled === "1" ? '<link rel="stylesheet" href="/fixture.css">' :
        '<style>body{margin:0;background:#0f172a;color:white} video{width:640px;height:360px} button{margin:4px}</style>'}</head>
        <body><div id="root"></div><script>window.fixtureUser=${JSON.stringify(req.cookies.auth_token)};
        window.fixtureDirect=${JSON.stringify(req.params.mode || null)};window.fixtureCallInbox=${req.query.callTest === "1" || typeof req.query.call === "string"}</script><script src="/fixture.js"></script></body></html>`);
    });
    app.get("/fixture.css", (_req, res) => res.type("css").send(styles));
    server = createServer(app);
    registry = new SessionSockets(async ids => [...sessions.values()].filter(s => ids.includes(s.id)));
    wired = wireLiveVideoRoutes(app, server, storage, registry);
    app.use((req, res) => { unexpected.push(`${req.method} ${req.path}`); res.sendStatus(404); });
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    origin = `http://127.0.0.1:${(server.address() as any).port}`;
    owner = await pageFor(ownerBrowser, "owner"); viewer = await pageFor(viewerBrowser, "guest");
  });
  async function pageFor(browser: Browser, user: string) {
    const context = await browser.newContext({ permissions: ["camera", "microphone"] });
    context.setDefaultTimeout(10_000);
    contexts.push(context);
    await context.addCookies([{ name: "auth_token", value: user, url: origin, httpOnly: true, sameSite: "Lax" }]);
    await context.addInitScript(observeNativeMedia, { localIceOnly: runWebKit });
    await context.route("**/*", route => {
      if (!route.request().url().startsWith(origin + "/")) {
        unexpected.push(route.request().url()); return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.on("pageerror", error => browserErrors.push(error.message));
    return page;
  }
  afterEach(async () => {
    await Promise.all(contexts.map(context => context.close()));
    registry?.dispose();
    if (wired) for (const ws of [...wired.wss.clients, ...wired.streamingWss.clients]) ws.terminate();
    if (server) {
      server.closeAllConnections();
      await new Promise<void>(done => server.close(() => done()));
    }
    expect(unexpected, "unexpected HTTP/API calls").toEqual([]);
    expect(browserErrors, "uncaught page errors").toEqual([]);
  });
  afterAll(async () => { await Promise.all([ownerBrowser?.close(), viewerBrowser?.close()]); });

  async function start(source = "camera", id = "private", direct = false, styled = false) {
    await owner.goto(origin + (direct ? "/direct/broadcaster" : `/streaming/${id}`) + (styled ? "?styled=1" : ""));
    await owner.getByTestId(`button-source-${source}`).click();
    await owner.getByTestId("button-go-live").click();
    await owner.getByTestId("badge-live").waitFor();
    await owner.waitForFunction(() => (window as any).mediaEvidence.sockets.some((s: WebSocket) => s.readyState === 1));
  }
  // The installed Playwright poller treats the Promise itself as truthy.
  // Poll in the test process so the resolved native getStats result must be true.
  async function waitForNativeMedia(
    page: Page, predicate: (arg: any) => Promise<boolean>, arg?: any,
    options: { timeout: number } = { timeout: 10_000 },
  ) {
    await expect.poll(() => page.evaluate(predicate, arg), options).toBe(true);
  }
  async function receive(id = "private") {
    await viewer.goto(origin + `/streaming/${id}`);
    await viewer.getByTestId("video-viewer").waitFor();
    await waitForNativeMedia(viewer, async () => {
      const peers = (window as any).mediaEvidence.peers as RTCPeerConnection[];
      for (const pc of peers) {
        const stats = await pc.getStats();
        if ([...stats.values()].some(s => s.type === "inbound-rtp" && s.kind === "video" && s.framesDecoded >= 8)) return true;
      }
      return false;
    }, undefined, { timeout: 30_000 });
    await viewer.evaluate(() => {
      const w = window as any;
      w.mediaEvidence.presentedFrames = 0;
      const video = document.querySelector("video")!;
      const count = () => { w.mediaEvidence.presentedFrames++; video.requestVideoFrameCallback(count); };
      video.requestVideoFrameCallback(count);
    });
    await viewer.waitForFunction(() => (window as any).mediaEvidence.presentedFrames >= 5);
  }

  it("requires resolved native media evidence rather than a truthy pending Promise", async () => {
    await expect(waitForNativeMedia(owner, async () => false, undefined, { timeout: 150 }))
      .rejects.toThrow();
    await owner.evaluate(() => { (window as any).pollEvidenceAttempts = 0; });
    await waitForNativeMedia(owner, async () => {
      (window as any).pollEvidenceAttempts++;
      return (window as any).pollEvidenceAttempts >= 3;
    }, undefined, { timeout: 2_000 });
    expect(await owner.evaluate(() => (window as any).pollEvidenceAttempts)).toBe(3);
  });

  async function inviteCall() {
    await owner.getByRole("button", { name: "Invite guest to private call", exact: true }).click();
    await viewer.getByRole("button", { name: "Join with camera and microphone", exact: true }).waitFor();
  }
  async function joinCall(checkMobileSoundControl = false) {
    await inviteCall();
    await owner.getByRole("button", { name: "Join with camera and microphone", exact: true }).click();
    await viewer.getByRole("button", { name: "Join with camera and microphone", exact: true }).click();
    for (const page of [owner, viewer]) {
      await waitForNativeMedia(page, async () => {
        const video = document.querySelector('[data-testid="private-call-remote"]') as HTMLVideoElement;
        if (!video?.srcObject || video.paused || video.videoWidth === 0 || !video.muted) return false;
        const peers = (window as any).mediaEvidence.peers as RTCPeerConnection[];
        for (const pc of peers) {
          if (!pc.getSenders().some(s => s.track?.kind === "video")) continue;
          const reports = [...(await pc.getStats()).values()];
          if (reports.some(s => s.type === "inbound-rtp" && s.kind === "video" && s.framesDecoded >= 8) &&
              reports.some(s => s.type === "inbound-rtp" && s.kind === "audio" && s.totalSamplesReceived > 0)) return true;
        }
        return false;
      }, undefined, { timeout: 30_000 });
      await page.evaluate(() => {
        const w = window as any;
        w.privatePresentedFrames = 0;
        const video = document.querySelector('[data-testid="private-call-remote"]') as HTMLVideoElement;
        const count = () => {
          if (!video.srcObject) return;
          w.privatePresentedFrames++;
          video.requestVideoFrameCallback(count);
        };
        video.requestVideoFrameCallback(count);
      });
      await page.waitForFunction(() => (window as any).privatePresentedFrames >= 3);
      const sound = page.getByRole("button", { name: "Enable call sound", exact: true });
      if (checkMobileSoundControl) {
        await sound.scrollIntoViewIfNeeded();
        const box = await sound.boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      }
      await sound.click();
      expect(await page.getByTestId("private-call-remote").evaluate((v: HTMLVideoElement) => !v.muted && !v.paused)).toBe(true);
    }
  }
  async function privateClosed(page: Page) {
    await page.waitForFunction(() => {
      const e = (window as any).mediaEvidence;
      // The original broadcast remains connected, but the separate call is closed.
      return e.peers.length >= 2 && e.peers.at(-1).connectionState === "closed";
    });
    // Native peer closure can be observed before React commits the removal.
    await page.getByTestId("private-call-remote").waitFor({ state: "detached" });
  }

  // Require advancing playback and inbound media on the same receiver,
  // not just an unmuted element or connected peer.
  type PlaybackSample = NonNullable<Awaited<ReturnType<typeof sampleRemotePlayback>>>;
  async function playing(
    player: Locator, muted: boolean, label: string,
    previous?: PlaybackSample, mode: "audio" | "video" = "video",
    requireAudioSamples = false,
  ) {
    let current: Awaited<ReturnType<typeof sampleRemotePlayback>> = null;
    await expect.poll(async () => {
      current = await player.evaluate(sampleRemotePlayback, mode);
      if (!current) return null;
      return {
        playing: !current.paused && current.volume > 0,
        muted: current.muted,
        remoteAudio: !current.audioTrackMuted && current.audioBytes > (previous?.audioBytes ?? 0) &&
          (!requireAudioSamples || current.audioSamples > (previous?.audioSamples ?? 0)),
        expectedVideo: mode === "audio" ? current.width === 0 && current.videoId === null :
          current.width > 0 && current.videoFrames > (previous?.videoFrames ?? 0),
        playbackAdvanced: current.time > (previous?.time ?? 0),
        sameReceiver: !previous || (current.peerIndex === previous.peerIndex &&
          current.audioId === previous.audioId && current.videoId === previous.videoId),
      };
    }, { timeout: 15_000, message: label }).toEqual({
      playing: true, muted, remoteAudio: true, expectedVideo: true, playbackAdvanced: true, sameReceiver: true,
    });
    return current!;
  }

  async function captureEvidence(page: Page) {
    return page.evaluate(() => {
      const { captureRequests, tracks } = (window as any).mediaEvidence as {
        captureRequests: { method: string; audio: boolean; video: boolean }[];
        tracks: { track: MediaStreamTrack; source: string }[];
      };
      return { requests: captureRequests, tracks: tracks.map(({ track, source }) => ({ kind: track.kind, source })) };
    });
  }

  // Founder decision, 30 December 2026: the full audit does not run Linux WebKit.
  if (process.env.WNSP_NO_LINUX_WEBKIT_TEST !== "1") {
  const broadcastPreferences = [
    { preference: "enabled", mutedBeforeCall: false },
    { preference: "muted", mutedBeforeCall: true },
  ];
  test.skipIf(!runWebKit).each((["video", "audio"] as const).flatMap(mode =>
    broadcastPreferences.map(preference => ({ ...preference, mode }))),
  )("native WebKit (synthetic capture, not physical iPhone/iPad): resumes private $mode call and restores $preference broadcast sound",
    async ({ mode, mutedBeforeCall }) => {
      acl.guests.add("private:guest-two");
      await start();
      const audience = await pageFor(viewerBrowser, "guest-two");
      await Promise.all([viewer, audience].map(page => page.goto(origin + "/streaming/private")));
      const participantBroadcast = viewer.getByTestId("video-viewer");
      const audienceBroadcast = audience.getByTestId("video-viewer");
      await Promise.all([
        playing(participantBroadcast, true, "participant starts with muted remote broadcast playback"),
        playing(audienceBroadcast, true, "audience starts with muted remote broadcast playback"),
      ]);
      if (!mutedBeforeCall) await viewer.getByRole("button", { name: "Enable sound", exact: true }).click();
      await audience.getByRole("button", { name: "Enable sound", exact: true }).click();
      const [participantBefore, audienceBefore] = await Promise.all([
        playing(participantBroadcast, mutedBeforeCall, "participant's original broadcast preference"),
        playing(audienceBroadcast, false, "independent audience enabled broadcast sound"),
      ]);

      // The Join control confirms actual invitation delivery. A watch-only
      // viewer need not have rendered the idle call panel beforehand.
      await inviteCall();
      expect(await captureEvidence(viewer)).toEqual({ requests: [], tracks: [] });
      const hostCaptureBefore = await captureEvidence(owner);
      const join = mode === "audio" ? "Join with microphone only" : "Join with camera and microphone";
      await owner.getByRole("button", { name: join, exact: true }).click();
      await viewer.getByRole("button", { name: join, exact: true }).click();
      const callPlayer = viewer.getByTestId("private-call-remote");
      const playingCall = (muted: boolean, label: string, previous?: PlaybackSample) =>
        playing(callPlayer, muted, label, previous, mode);
      await Promise.all([
        playing(owner.getByTestId("private-call-remote"), true, "host receives the participant's real call media", undefined, mode),
        playingCall(true, "participant receives real call media while playback starts muted"),
      ]);
      expect((await captureEvidence(viewer)).tracks.map(({ kind }) => kind).sort())
        .toEqual(mode === "audio" ? ["audio"] : ["audio", "video"]);
      const localNotice = viewer.getByText(/Broadcast sound paused on this device/);
      await localNotice.waitFor();
      const [participantDuring, audienceDuring] = await Promise.all([
        playing(participantBroadcast, true, "call locally mutes the broadcast without stopping it", participantBefore),
        playing(audienceBroadcast, false, "call does not mute the other viewer", audienceBefore),
      ]);
      await viewer.getByRole("button", { name: "Enable call sound", exact: true }).click();
      const callBeforePause = await playingCall(false, "gesture enables call sound");
      await callPlayer.evaluate((video: HTMLVideoElement) => video.pause());
      const resume = viewer.getByRole("button", { name: "Resume call playback", exact: true });
      await resume.waitFor();
      const [participantAtPause, audienceAtPause] = await Promise.all([
        participantBroadcast.evaluate(sampleRemotePlayback),
        audienceBroadcast.evaluate(sampleRemotePlayback),
      ]);
      expect(participantAtPause).toMatchObject({ paused: false, muted: true, peerIndex: participantDuring.peerIndex,
        audioId: participantDuring.audioId, videoId: participantDuring.videoId });
      expect(audienceAtPause).toMatchObject({ paused: false, muted: false, peerIndex: audienceDuring.peerIndex,
        audioId: audienceDuring.audioId, videoId: audienceDuring.videoId });
      const [participantWhilePaused, audienceWhilePaused] = await Promise.all([
        playing(participantBroadcast, true, "participant's broadcast advances while call playback is paused", participantAtPause!),
        playing(audienceBroadcast, false, "audience broadcast advances while call playback is paused", audienceAtPause!),
      ]);
      const callPaused = await callPlayer.evaluate(sampleRemotePlayback, mode);
      expect(callPaused).toMatchObject({ paused: true, peerIndex: callBeforePause.peerIndex,
        audioId: callBeforePause.audioId, videoId: callBeforePause.videoId });
      await resume.click();
      await playingCall(false, "resume plays fresh call media without reconnecting", callPaused!);
      await resume.waitFor({ state: "detached" });
      const [participantAfterResume, audienceAfterResume] = await Promise.all([
        playing(participantBroadcast, true, "resumed call keeps only the participant's broadcast muted", participantWhilePaused),
        playing(audienceBroadcast, false, "audience broadcast stays unmuted during resumed call playback", audienceWhilePaused),
      ]);

      if (mode === "audio") {
        expect(await captureEvidence(viewer)).toEqual({
          requests: [{ method: "getUserMedia", audio: true, video: false }],
          tracks: [{ kind: "audio", source: "getUserMedia" }],
        });
        expect(await captureEvidence(owner)).toEqual({
          requests: hostCaptureBefore.requests,
          tracks: [...hostCaptureBefore.tracks, { kind: "audio", source: "clone" }],
        });
      }
      await viewer.getByRole("button", { name: "Leave private call", exact: true }).click();
      await Promise.all([privateClosed(owner), privateClosed(viewer)]);
      await localNotice.waitFor({ state: "detached" });
      await viewer.getByRole("button", { name: mutedBeforeCall ? "Enable sound" : "Mute sound", exact: true }).waitFor();
      await Promise.all([
        playing(participantBroadcast, mutedBeforeCall, "leaving restores the participant's preference without another gesture", participantAfterResume),
        playing(audienceBroadcast, false, "independent audience stays unmuted", audienceAfterResume),
      ]);
      expect(await audience.evaluate(() => ({
        captured: (window as any).mediaEvidence.tracks.length,
        peers: (window as any).mediaEvidence.peers.length,
        privatePlayer: !!document.querySelector('[data-testid="private-call-remote"]'),
      }))).toEqual({ captured: 0, peers: 1, privatePlayer: false });
      expect(streams.get("private").status).toBe("live");
    }, 90_000);

  test.skipIf(!runWebKit)("native WebKit (synthetic capture): broadcaster resumes microphone-only call sound without interrupting the audience",
    async () => {
      acl.guests.add("private:guest-two");
      await start();
      const audience = await pageFor(viewerBrowser, "guest-two");
      await Promise.all([viewer, audience].map(page => page.goto(origin + "/streaming/private")));
      const audienceBroadcast = audience.getByTestId("video-viewer");
      const audiencePlaying = (label: string, previous: PlaybackSample) =>
        playing(audienceBroadcast, false, label, previous, "video", true);
      const audienceMuted = await playing(audienceBroadcast, true, "audience initially plays the broadcast muted");
      await audience.getByRole("button", { name: "Enable sound", exact: true }).click();
      const audienceBeforeCall = await audiencePlaying("audience receives fresh video and audio before the call", audienceMuted);

      const hostBeforeInvite = await captureEvidence(owner);
      await inviteCall();
      expect(await captureEvidence(owner)).toEqual(hostBeforeInvite);
      const join = { name: "Join with microphone only", exact: true };
      await owner.getByRole("button", join).click();
      expect(await captureEvidence(viewer)).toEqual({ requests: [], tracks: [] });
      await viewer.getByRole("button", join).click();

      const hostPlayer = owner.getByTestId("private-call-remote");
      const hostCallPlaying = (muted: boolean, label: string, previous?: PlaybackSample) =>
        playing(hostPlayer, muted, label, previous, "audio", true);
      const [hostMuted, , audienceBeforePause] = await Promise.all([
        hostCallPlaying(true, "broadcaster receives microphone-only call audio with playback initially muted"),
        playing(viewer.getByTestId("private-call-remote"), true, "guest also receives microphone-only call audio", undefined, "audio"),
        audiencePlaying("audience keeps decoding the broadcast during the call", audienceBeforeCall),
      ]);
      await owner.getByRole("button", { name: "Enable call sound", exact: true }).click();
      const hostBeforePause = await hostCallPlaying(false, "broadcaster explicitly enables call sound", hostMuted);

      await hostPlayer.evaluate((video: HTMLVideoElement) => video.pause());
      const resume = owner.getByRole("button", { name: "Resume call playback", exact: true });
      await resume.waitFor();
      const audienceAtPause = await audienceBroadcast.evaluate(sampleRemotePlayback);
      expect(audienceAtPause).toMatchObject({ paused: false, muted: false, peerIndex: audienceBeforePause.peerIndex,
        audioId: audienceBeforePause.audioId, videoId: audienceBeforePause.videoId });
      const audienceWhilePaused = await audiencePlaying(
        "audience decodes fresh video and audio while broadcaster playback is paused", audienceAtPause!);

      const hostPaused = await hostPlayer.evaluate(sampleRemotePlayback, "audio");
      expect(hostPaused).toMatchObject({ paused: true, peerIndex: hostBeforePause.peerIndex,
        audioId: hostBeforePause.audioId, videoId: null });
      await resume.click();
      await hostCallPlaying(false, "broadcaster resumes fresh call audio on the same connection", hostPaused!);
      await resume.waitFor({ state: "detached" });
      // Establish a new baseline after the host is playing; paused-period
      // traffic must not satisfy the post-resume audience check.
      const audienceAfterResume = await audienceBroadcast.evaluate(sampleRemotePlayback);
      expect(audienceAfterResume).toMatchObject({ paused: false, muted: false, peerIndex: audienceWhilePaused.peerIndex,
        audioId: audienceWhilePaused.audioId, videoId: audienceWhilePaused.videoId });
      await audiencePlaying("audience still decodes fresh video and audio after resume", audienceAfterResume!);

      expect(await captureEvidence(owner)).toEqual({
        requests: hostBeforeInvite.requests,
        tracks: [...hostBeforeInvite.tracks, { kind: "audio", source: "clone" }],
      });
      expect(await captureEvidence(viewer)).toEqual({
        requests: [{ method: "getUserMedia", audio: true, video: false }],
        tracks: [{ kind: "audio", source: "getUserMedia" }],
      });
      expect(await captureEvidence(audience)).toEqual({ requests: [], tracks: [] });
      expect(await audience.getByTestId("private-call-remote").count()).toBe(0);
      expect(streams.get("private").status).toBe("live");
    }, 90_000);
  }

  it("alerts a directory recipient outside the room while an existing viewer keeps decoding the stream", async () => {
    acl.guests.add("private:guest-two");
    await start();
    const audience = await pageFor(viewerBrowser, "guest-two");
    await audience.goto(origin + "/streaming/private?callTest=1");
    await audience.getByTestId("badge-live").waitFor();
    await viewer.goto(origin + "/streaming?callTest=1");
    await viewer.waitForFunction(() => (window as any).mediaEvidence.sockets.some((socket: WebSocket) =>
      new URL(socket.url).pathname === "/ws/signaling" && socket.readyState === WebSocket.OPEN));
    await waitForNativeMedia(audience, async () => {
      const [peer] = (window as any).mediaEvidence.peers as RTCPeerConnection[];
      if (!peer) return false;
      return [...(await peer.getStats()).values()].some(s => s.type === "inbound-rtp" && s.kind === "video" && s.framesDecoded >= 8);
    });
    const audienceTime = await audience.getByTestId("video-viewer").evaluate((video: HTMLVideoElement) => video.currentTime);
    await owner.getByRole("button", { name: "Go to private call controls" }).click();
    await owner.getByRole("button", { name: "Choose who to call" }).click();
    await owner.getByRole("list", { name: "Matching recipients" })
      .getByRole("listitem").filter({ has: owner.getByText("guest", { exact: true }) }).getByRole("button", { name: "Select" }).click();
    const alert = viewer.getByText("Incoming private call from owner");
    await alert.waitFor();
    expect(await audience.getByText("Incoming private call from owner").count()).toBe(0);
    expect(await viewer.evaluate(() => (window as any).mediaEvidence.tracks.length)).toBe(0);
    const [recipient] = await Promise.all([viewer.context().waitForEvent("page"),
      viewer.getByRole("link", { name: /Open call/ }).click()]);
    recipient.on("pageerror", error => browserErrors.push(error.message));
    await recipient.getByText("You are invited to a private two-way call. Watching does not share your camera or microphone.").waitFor();
    expect(await recipient.evaluate(() => (window as any).mediaEvidence.tracks.length)).toBe(0);
    await recipient.getByRole("button", { name: "Join with camera and microphone", exact: true }).click();
    await owner.getByRole("button", { name: "Join with camera and microphone", exact: true }).click();
    for (const page of [owner, recipient]) {
      await waitForNativeMedia(page, async () => {
        const video = document.querySelector('[data-testid="private-call-remote"]') as HTMLVideoElement;
        return !!video && video.videoWidth > 0 && video.currentTime > 0;
      }, undefined, { timeout: 30_000 });
    }
    await audience.waitForFunction(time => {
      const video = document.querySelector('[data-testid="video-viewer"]') as HTMLVideoElement;
      return video.currentTime > time + 0.5;
    }, audienceTime);
    expect(await audience.getByTestId("private-call-remote").count()).toBe(0);
    expect(await owner.getByTestId("badge-live").isVisible()).toBe(true);
    const beforeLeave = await audience.getByTestId("video-viewer").evaluate((video: HTMLVideoElement) => video.currentTime);
    await recipient.getByRole("button", { name: "Leave private call", exact: true }).click();
    await privateClosed(owner);
    expect(await owner.getByTestId("badge-live").isVisible()).toBe(true);
    await audience.waitForFunction(time => {
      const video = document.querySelector('[data-testid="video-viewer"]') as HTMLVideoElement;
      return video.currentTime > time + 0.5;
    }, beforeLeave);
  }, 80_000);

  it("prepares a private call from the directory without capture or an alert until the host starts video", async () => {
    await viewer.goto(origin + "/streaming?callTest=1");
    await owner.goto(origin + "/streaming?create=private");
    await owner.getByRole("button", { name: "Choose who to call" }).click();
    await owner.getByRole("list", { name: "Matching recipients" })
      .getByRole("listitem").filter({ has: owner.getByText("guest", { exact: true }) }).getByRole("button", { name: "Select" }).click();
    const goLive = owner.getByTestId("button-go-live");
    await goLive.waitFor();
    const prepared = [...streams.values()].find(stream => stream.title === "Private call")!;
    expect(prepared?.isPublic).toBe(false);
    expect(prepared?.status).toBe("pending");
    expect(acl.guests.has(`${prepared.id}:guest`)).toBe(true);
    expect(await owner.evaluate(() => (window as any).mediaEvidence.tracks.length)).toBe(0);
    expect(await viewer.getByText("Incoming private call from owner").count()).toBe(0);
    await goLive.click();
    await viewer.getByText("Incoming private call from owner").waitFor({ timeout: 15_000 });
    await viewer.getByRole("button", { name: "Decline", exact: true }).click();
    await owner.getByText("The call invitation was closed. The broadcast is still active.").waitFor();
    expect(await owner.getByTestId("badge-live").isVisible()).toBe(true);
    expect(await viewer.evaluate(() => (window as any).mediaEvidence.tracks.length)).toBe(0);
  }, 40_000);

  it("keeps invitations and decline watch-only, then decodes two-way private audio/video without leaking to another viewer", async () => {
    acl.guests.add("private:guest-two");
    await start(); await receive();
    const audience = await pageFor(viewerBrowser, "guest-two");
    await audience.goto(origin + "/streaming/private");
    await audience.getByTestId("badge-live").waitFor();
    await inviteCall();
    expect(await viewer.evaluate(() => (window as any).mediaEvidence.tracks.length)).toBe(0);
    await viewer.getByRole("button", { name: "Decline call — keep watching", exact: true }).click();
    await owner.getByRole("button", { name: "Invite guest to private call", exact: true }).waitFor();
    expect(await viewer.getByTestId("badge-live").isVisible()).toBe(true);
    expect(await viewer.evaluate(() => (window as any).mediaEvidence.tracks.length)).toBe(0);
    await owner.getByTestId("button-toggle-audio").click();
    await owner.getByTestId("button-toggle-video").click();
    await joinCall();
    expect(await owner.evaluate(() => {
      const tracks = (window as any).mediaEvidence.tracks;
      return tracks.filter((t: any) => t.source === "getUserMedia").length === 2 &&
        tracks.filter((t: any) => t.source === "getUserMedia").every((t: any) => !t.track.enabled) &&
        tracks.filter((t: any) => t.source === "clone").length === 2 &&
        tracks.filter((t: any) => t.source === "clone").every((t: any) => t.track.enabled);
    })).toBe(true);
    await owner.getByTestId("button-toggle-audio").click();
    await owner.getByTestId("button-toggle-video").click();
    expect(await audience.evaluate(() => ({
      captured: (window as any).mediaEvidence.tracks.length,
      peers: (window as any).mediaEvidence.peers.length,
      privateVideo: !!document.querySelector('[data-testid="private-call-remote"]'),
    }))).toEqual({ captured: 0, peers: 1, privateVideo: false });
    // Private incoming tracks are never put in any audience sender.
    expect(await owner.evaluate(() => {
      const pcs = (window as any).mediaEvidence.peers as RTCPeerConnection[];
      const incoming = pcs.at(-1)!.getReceivers().map(r => r.track.id);
      return pcs.slice(0, -1).every(pc => pc.getSenders().every(s => !s.track || !incoming.includes(s.track.id)));
    })).toBe(true);
    await viewer.getByRole("button", { name: "Mute microphone", exact: true }).click();
    await viewer.getByRole("button", { name: "Turn camera off", exact: true }).click();
    expect(await viewer.evaluate(() => (window as any).mediaEvidence.tracks.every(({ track }: any) => !track.enabled))).toBe(true);
    await viewer.getByRole("button", { name: "Unmute microphone", exact: true }).click();
    await viewer.getByRole("button", { name: "Turn camera on", exact: true }).click();
    await viewer.getByRole("button", { name: "Leave private call", exact: true }).click();
    await privateClosed(owner); await privateClosed(viewer);
    expect(await owner.evaluate(() => {
      const tracks = (window as any).mediaEvidence.tracks;
      return tracks.filter((t: any) => t.source === "clone").every((t: any) => t.track.readyState === "ended") &&
        tracks.filter((t: any) => t.source === "getUserMedia").every((t: any) => t.track.readyState === "live");
    })).toBe(true);
    expect(await viewer.evaluate(() => (window as any).mediaEvidence.tracks.every(({ track }: any) => track.readyState === "ended"))).toBe(true);
    expect(await owner.getByTestId("badge-live").isVisible()).toBe(true);
    expect(streams.get("private").status).toBe("live");
    expect(mutations.some(path => /tip|payment|withdraw|stake/.test(path))).toBe(false);
  }, 60_000);

  it.each(["acl", "acl-sweep", "acl-outage", "session", "account", "host-end", "broadcast-end", "http-end", "unmount"] as const)(
    "terminates private capture and peers on %s without reviving an ended call",
    async reason => {
      await start(); await receive(); await joinCall();
      if (reason === "acl") {
        await viewer.evaluate(() => {
          const pc = (window as any).mediaEvidence.peers.at(-1) as RTCPeerConnection;
          Object.defineProperty(pc, "connectionState", { configurable: true, value: "disconnected" });
          pc.dispatchEvent(new Event("connectionstatechange"));
        });
        await viewer.getByText(/Private call connection interrupted/).waitFor();
        acl.guests.delete("private:guest"); revokeStreamGuest("private", "guest");
        // The temporary media grace period never extends revoked access.
        await viewer.getByTestId("private-call-remote").waitFor({ state: "detached", timeout: 4_000 });
        await viewer.evaluate(() => {
          Reflect.deleteProperty((window as any).mediaEvidence.peers.at(-1), "connectionState");
        });
      }
      if (reason === "acl-sweep") acl.guests.delete("private:guest");
      if (reason === "acl-outage") acl.fail = true;
      if (reason === "session") { sessions.delete("guest"); notifySessionRevoked("guest"); }
      if (reason === "account") {
        sessions.delete("owner"); notifyUserSessionsRevoked("owner");
      }
      if (reason === "host-end") await owner.getByRole("button", { name: "End private call", exact: true }).click();
      if (reason === "broadcast-end") await owner.getByTestId("button-close").click();
      if (reason === "http-end") expect((await owner.request.post(origin + "/api/streams/private/end")).status()).toBe(200);
      if (reason === "unmount") await viewer.evaluate(() => (window as any).fixtureUnmount());
      for (const page of [owner, viewer]) await privateClosed(page);
      expect(await viewer.evaluate(() => (window as any).mediaEvidence.tracks.every(({ track }: any) => track.readyState === "ended"))).toBe(true);
      expect(await owner.evaluate(() => {
        const e = (window as any).mediaEvidence;
        const pc = e.peers.at(-1) as RTCPeerConnection;
        return pc.getSenders().every(s => !s.track || s.track.readyState === "ended");
      })).toBe(true);
      if (reason === "host-end") expect(streams.get("private").status).toBe("live");
    }, 60_000,
  );

  it("prioritizes private call sound, resumes a paused player, and keeps the broadcast playing through a brief call interruption", async () => {
    await start(); await receive();
    await viewer.getByTestId("button-stream-sound").click();
    expect(await viewer.getByTestId("video-viewer").evaluate((video: HTMLVideoElement) => !video.muted)).toBe(true);
    await joinCall();
    const privateVideo = viewer.getByTestId("private-call-remote");
    await viewer.getByText(/Broadcast sound paused on this device/).waitFor();
    expect(await viewer.getByTestId("video-viewer").evaluate((video: HTMLVideoElement) => video.muted && !video.paused)).toBe(true);

    await privateVideo.evaluate((video: HTMLVideoElement) => video.pause());
    const resume = viewer.getByRole("button", { name: "Resume call playback", exact: true });
    await resume.waitFor();
    await resume.click();
    await viewer.waitForFunction(() => {
      const video = document.querySelector('[data-testid="private-call-remote"]') as HTMLVideoElement;
      return video && !video.paused && !video.muted;
    });

    await viewer.evaluate(() => {
      const pc = (window as any).mediaEvidence.peers.at(-1) as RTCPeerConnection;
      // Exercise app recovery around a real, already working RTC session.
      Object.defineProperty(pc, "connectionState", { configurable: true, value: "disconnected" });
      pc.dispatchEvent(new Event("connectionstatechange"));
    });
    await viewer.getByText(/Private call connection interrupted/).waitFor();
    expect(await owner.getByTestId("private-call-remote").count()).toBe(1);
    await viewer.evaluate(() => {
      const pc = (window as any).mediaEvidence.peers.at(-1) as RTCPeerConnection;
      Reflect.deleteProperty(pc, "connectionState");
      pc.dispatchEvent(new Event("connectionstatechange"));
    });
    await viewer.getByText("Private two-way call connected.", { exact: true }).waitFor();
    const time = await privateVideo.evaluate((video: HTMLVideoElement) => video.currentTime);
    await viewer.waitForFunction(previous => {
      const video = document.querySelector('[data-testid="private-call-remote"]') as HTMLVideoElement;
      return video && !video.paused && !video.muted && video.currentTime > previous + 0.4;
    }, time);

    await viewer.getByRole("button", { name: "Leave private call", exact: true }).click();
    await privateClosed(owner);
    await viewer.getByTestId("button-stream-sound").waitFor();
    expect(await viewer.getByTestId("video-viewer").evaluate((video: HTMLVideoElement) => !video.muted && !video.paused)).toBe(true);
    expect(await owner.getByTestId("badge-live").isVisible()).toBe(true);
  }, 60_000);

  it("ends a private call after the disconnect grace period without stopping the broadcast", async () => {
    await start(); await receive(); await joinCall();
    await viewer.evaluate(() => {
      const pc = (window as any).mediaEvidence.peers.at(-1) as RTCPeerConnection;
      Object.defineProperty(pc, "connectionState", { configurable: true, value: "disconnected" });
      pc.dispatchEvent(new Event("connectionstatechange"));
    });
    await viewer.getByText(/Private call connection interrupted/).waitFor();
    await viewer.getByRole("alert").filter({ hasText: "The private call lost its media connection." }).waitFor({ timeout: 12_000 });
    await privateClosed(owner);
    expect(await viewer.getByTestId("private-call-remote").count()).toBe(0);
    expect(await viewer.evaluate(() => (window as any).mediaEvidence.tracks.every(({ track }: any) => track.readyState === "ended"))).toBe(true);
    expect(await viewer.getByTestId("video-viewer").evaluate((video: HTMLVideoElement) => !video.paused && video.currentTime > 0)).toBe(true);
    expect(await owner.getByTestId("badge-live").isVisible()).toBe(true);
  }, 65_000);

  it("replaces private camera video without replacing audio, reconnecting, or exposing return media to the audience", async () => {
    await start(); await receive(); await joinCall();
    await viewer.evaluate(() => {
      const w = window as any;
      const native = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      w.privateBeforeSwitch = {
        peer: w.mediaEvidence.peers.at(-1),
        audio: (document.querySelector('[data-testid="private-call-local"]') as HTMLVideoElement)
          .srcObject as MediaStream,
      };
      w.privateBeforeSwitch.audio = w.privateBeforeSwitch.audio.getAudioTracks()[0];
      navigator.mediaDevices.getUserMedia = async constraints => {
        const video = constraints?.video as MediaTrackConstraints;
        if (!(video?.facingMode as ConstrainDOMStringParameters)?.exact) return native(constraints);
        // Native Chromium has no physical rear camera. Supply a real canvas
        // track for this capture boundary only; RTC/replaceTrack/decoding stay native.
        const canvas = document.createElement("canvas");
        canvas.width = 640; canvas.height = 360;
        const context = canvas.getContext("2d")!;
        context.fillStyle = "#ff0000"; context.fillRect(0, 0, 640, 360);
        const stream = canvas.captureStream(20);
        const track = stream.getVideoTracks()[0];
        const settings = track.getSettings.bind(track);
        track.getSettings = () => ({ ...settings(), deviceId: "synthetic-private-rear", facingMode: "environment" });
        const draw = () => {
          if (track.readyState === "ended") return;
          context.fillRect(0, 0, 640, 360); requestAnimationFrame(draw);
        };
        draw(); w.mediaEvidence.tracks.push({ track, source: "synthetic-rear" });
        return stream;
      };
    });
    await viewer.getByRole("button", { name: "Switch call camera", exact: true }).click();
    await owner.waitForFunction(() => {
      const video = document.querySelector('[data-testid="private-call-remote"]') as HTMLVideoElement;
      const canvas = document.createElement("canvas"); canvas.width = 1; canvas.height = 1;
      const context = canvas.getContext("2d")!;
      context.drawImage(video, 0, 0, 1, 1);
      const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
      return r > 160 && g < 80 && b < 80;
    });
    expect(await viewer.evaluate(() => {
      const w = window as any;
      const stream = (document.querySelector('[data-testid="private-call-local"]') as HTMLVideoElement).srcObject as MediaStream;
      return w.privateBeforeSwitch.peer === w.mediaEvidence.peers.at(-1) &&
        stream.getAudioTracks()[0] === w.privateBeforeSwitch.audio &&
        stream.getAudioTracks()[0].readyState === "live" &&
        stream.getVideoTracks()[0].getSettings().facingMode === "environment" &&
        w.mediaEvidence.tracks.filter((t: any) => t.source === "getUserMedia" && t.track.kind === "video")
          .every((t: any) => t.track.readyState === "ended");
    })).toBe(true);
    await viewer.getByRole("button", { name: "Leave private call", exact: true }).click();
    await privateClosed(owner); await privateClosed(viewer);
  }, 60_000);

  it.each(["audio", "video"] as const)("stops a late %s permission result after declining during capture and never joins automatically", async mode => {
    await start(); await receive(); await inviteCall();
    await viewer.evaluate(() => { (window as any).fixtureHoldCapture = true; });
    await viewer.getByRole("button", { name: mode === "audio" ? "Join with microphone only" : "Join with camera and microphone", exact: true }).click();
    await viewer.waitForFunction(() => !!(window as any).fixtureReleaseCapture);
    await viewer.getByRole("button", { name: "Decline call — keep watching", exact: true }).click();
    await viewer.evaluate(() => { (window as any).fixtureReleaseCapture(); });
    await viewer.waitForFunction(expected => {
      const e = (window as any).mediaEvidence;
      return e.tracks.length === expected && e.tracks.every(({ track }: any) => track.readyState === "ended") && e.peers.length === 1;
    }, mode === "audio" ? 1 : 2);
    expect(await viewer.getByTestId("badge-live").isVisible()).toBe(true);
    await owner.getByRole("button", { name: "Invite guest to private call", exact: true }).waitFor();
  }, 45_000);

  it("handles native camera/microphone denial and retries only on a new explicit gesture", async () => {
    const denialBrowser = await chromium.launch({
      executablePath: process.env.WNSP_TEST_CHROMIUM_PATH || "/repl/tools/bin/chromium",
      headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage", "--use-fake-device-for-media-stream"],
    });
    try {
      await viewer.context().close();
      viewer = await pageFor(denialBrowser, "guest");
      await viewer.context().clearPermissions();
      await viewer.context().grantPermissions([], { origin });
      await start(); await receive(); await inviteCall();
      await viewer.getByRole("button", { name: "Join with camera and microphone", exact: true }).click();
      await viewer.getByRole("alert").filter({ hasText: "Camera or microphone access failed" }).waitFor();
      expect(await viewer.evaluate(() => (window as any).mediaEvidence.tracks.length)).toBe(0);
      expect(await viewer.getByTestId("badge-live").isVisible()).toBe(true);
      await viewer.context().grantPermissions(["camera", "microphone"], { origin });
      expect(await viewer.evaluate(() => (window as any).mediaEvidence.tracks.length)).toBe(0);
      await viewer.getByRole("button", { name: "Retry camera and microphone", exact: true }).click();
      await owner.getByRole("button", { name: "Join with camera and microphone", exact: true }).click();
      await viewer.getByTestId("private-call").getByRole("status").filter({ hasText: "connected" }).waitFor();
      await viewer.getByRole("button", { name: "Leave private call", exact: true }).click();
      await privateClosed(owner); await privateClosed(viewer);
    } finally { await denialBrowser.close(); }
  }, 60_000);

  it.each([
    { hostMode: "audio", guestMode: "audio" },
    { hostMode: "audio", guestMode: "video" },
    { hostMode: "video", guestMode: "audio" },
  ])("delivers private $hostMode/$guestMode media without expanding either participant's consent", async ({ hostMode, guestMode }) => {
    await start(); await receive(); await inviteCall();
    for (const [page, mode] of [[owner, hostMode], [viewer, guestMode]] as const) {
      await page.getByRole("button", { name: mode === "audio" ? "Join with microphone only" : "Join with camera and microphone", exact: true }).click();
    }
    for (const [page, mode, remoteMode] of [[owner, hostMode, guestMode], [viewer, guestMode, hostMode]] as const) {
      await page.getByTestId("private-call").getByRole("status").filter({ hasText: "connected" }).waitFor();
      expect(await page.evaluate(() => (window as any).mediaEvidence.peers.at(-1).getSenders()
        .filter((s: RTCRtpSender) => s.track).map((s: RTCRtpSender) => s.track!.kind).sort()))
        .toEqual(mode === "audio" ? ["audio"] : ["audio", "video"]);
      expect(await page.getByRole("button", { name: "Switch call camera", exact: true }).count()).toBe(mode === "audio" ? 0 : 1);
      expect(await page.getByRole("button", { name: "Turn camera off", exact: true }).count()).toBe(mode === "audio" ? 0 : 1);
      await waitForNativeMedia(page, async needsVideo => {
        const pc = (window as any).mediaEvidence.peers.at(-1) as RTCPeerConnection;
        const stats = [...(await pc.getStats()).values()];
        return stats.some(s => s.type === "inbound-rtp" && s.kind === "audio" && s.totalSamplesReceived > 0) &&
          (!needsVideo || stats.some(s => s.type === "inbound-rtp" && s.kind === "video" && s.framesDecoded >= 8));
      }, remoteMode === "video");
      await page.getByRole("button", { name: "Enable call sound", exact: true }).click();
      expect(await page.getByTestId("private-call-remote").evaluate((v: HTMLVideoElement) => !v.muted && !v.paused)).toBe(true);
    }
    await viewer.getByRole("button", { name: "Mute microphone", exact: true }).click();
    expect(await viewer.evaluate(() => (window as any).mediaEvidence.peers.at(-1).getSenders()
      .filter((s: RTCRtpSender) => s.track?.kind === "audio").every((s: RTCRtpSender) => !s.track!.enabled))).toBe(true);
    await owner.getByRole("button", { name: "End private call", exact: true }).click();
    await privateClosed(owner); await privateClosed(viewer);
    expect(await owner.evaluate(() => {
      const tracks = (window as any).mediaEvidence.tracks;
      return tracks.filter((t: any) => t.source === "clone").every((t: any) => t.track.readyState === "ended") &&
        tracks.filter((t: any) => t.source === "getUserMedia").every((t: any) => t.track.readyState === "live");
    })).toBe(true);
    expect(await viewer.evaluate(() => (window as any).mediaEvidence.tracks.every(({ track }: any) => track.readyState === "ended"))).toBe(true);
    expect(streams.get("private").status).toBe("live");
    expect(mutations.some(path => /tip|payment|withdraw|stake/.test(path))).toBe(false);
  }, 60_000);

  it("keeps native camera denial separate from an explicitly chosen microphone-only call", async () => {
    const denialBrowser = await chromium.launch({
      executablePath: process.env.WNSP_TEST_CHROMIUM_PATH || "/repl/tools/bin/chromium",
      headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage", "--use-fake-device-for-media-stream"],
    });
    try {
      await viewer.context().close();
      viewer = await pageFor(denialBrowser, "guest");
      // Native browser permissions: microphone granted, camera denied.
      await viewer.context().grantPermissions(["microphone"], { origin });
      await start(); await receive(); await inviteCall();
      await viewer.getByRole("button", { name: "Join with camera and microphone", exact: true }).click();
      await viewer.getByRole("alert").filter({ hasText: "Camera or microphone access failed" }).waitFor();
      expect(await viewer.evaluate(() => (window as any).mediaEvidence.tracks.length)).toBe(0);
      expect(await viewer.getByRole("button", { name: "Leave private call", exact: true }).count()).toBe(0);
      await viewer.getByRole("button", { name: "Join with microphone only", exact: true }).click();
      await owner.getByRole("button", { name: "Join with camera and microphone", exact: true }).click();
      await viewer.getByTestId("private-call").getByRole("status").filter({ hasText: "connected" }).waitFor();
      expect(await viewer.evaluate(() => (window as any).mediaEvidence.tracks.map(({ track }: any) => track.kind))).toEqual(["audio"]);
      expect(await viewer.evaluate(async () => (await navigator.permissions.query({ name: "camera" as PermissionName })).state)).toBe("denied");
      await waitForNativeMedia(owner, async () => {
        const stats = [...(await (window as any).mediaEvidence.peers.at(-1).getStats()).values()] as any[];
        return stats.some(s => s.type === "inbound-rtp" && s.kind === "audio" && s.totalSamplesReceived > 0);
      });
      await viewer.getByRole("button", { name: "Leave private call", exact: true }).click();
      await privateClosed(owner); await privateClosed(viewer);
    } finally { await denialBrowser.close(); }
  }, 60_000);

  it.each([{ width: 360, height: 640 }, { width: 390, height: 844 }])(
    "keeps labelled private call controls reachable at $width x $height with real application CSS",
    async viewport => {
      await owner.setViewportSize(viewport); await viewer.setViewportSize(viewport);
      await start("camera", "private", false, true);
      await viewer.goto(origin + "/streaming/private?styled=1");
      await viewer.getByTestId("badge-live").waitFor();
      await joinCall(true);
      for (const page of [owner, viewer]) {
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
        for (const label of ["Mute microphone", "Turn camera off", "Switch call camera",
          page === owner ? "End private call" : "Leave private call"]) {
          const button = page.getByRole("button", { name: label, exact: true });
          await button.scrollIntoViewIfNeeded();
          const box = await button.boundingBox();
          expect(box!.width).toBeGreaterThanOrEqual(44);
          expect(box!.height).toBeGreaterThanOrEqual(44);
          expect(box!.x).toBeGreaterThanOrEqual(0);
          expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
        }
      }
      await viewer.getByRole("button", { name: "Switch call camera", exact: true }).click();
      // Synthetic desktop capture has no rear camera. Require a clear failure,
      // keep the existing private media live, and do not claim hardware switching.
      await viewer.getByRole("alert").waitFor();
      expect(await viewer.getByTestId("private-call-local").evaluate((v: HTMLVideoElement) =>
        (v.srcObject as MediaStream).getVideoTracks()[0].readyState)).toBe("live");
      await owner.getByRole("button", { name: "End private call", exact: true }).click();
      await privateClosed(owner); await privateClosed(viewer);
    }, 60_000,
  );

  it("negotiates a viewer already waiting before the broadcaster connects, with normal autoplay policy", async () => {
    await viewer.goto(origin + "/direct/viewer");
    await viewer.waitForFunction(() => (window as any).mediaEvidence.sockets.some((socket: WebSocket) => socket.readyState === 1));
    await viewer.getByTestId("stream-receive-status").waitFor();
    expect(await viewer.getByTestId("badge-live").count()).toBe(0);
    await start("camera", "private", true);
    await waitForNativeMedia(viewer, async () => {
      for (const pc of (window as any).mediaEvidence.peers as RTCPeerConnection[]) {
        const stats = await pc.getStats();
        if ([...stats.values()].some(s => s.type === "inbound-rtp" && s.kind === "video" && s.framesDecoded >= 8)) return true;
      }
      return false;
    }, undefined, { timeout: 30_000 });
    await viewer.getByTestId("badge-live").waitFor();
    await viewer.waitForFunction(() => /Connection: connected; video: [1-9]\d* frames/.test(
      document.querySelector('[data-testid="stream-media-diagnostic"]')?.textContent ?? "",
    ));
    expect(await viewer.getByTestId("video-viewer").evaluate((video: HTMLVideoElement) => video.muted && !video.paused)).toBe(true);
    await viewer.getByTestId("button-stream-sound").click();
    expect(await viewer.getByTestId("video-viewer").evaluate((video: HTMLVideoElement) => video.muted)).toBe(false);
    await owner.getByTestId("button-close").click();
    await closed(owner, true); await closed(viewer);
  }, 45_000);
  it("delivers to two authorised viewers and applies live encoder limits to both", async () => {
    acl.guests.add("private:guest-two");
    await start();
    await receive();
    const second = await pageFor(viewerBrowser, "guest-two");
    await second.goto(origin + "/streaming/private");
    await waitForNativeMedia(second, async () => {
      for (const pc of (window as any).mediaEvidence.peers as RTCPeerConnection[]) {
        const stats = await pc.getStats();
        if ([...stats.values()].some(s => s.type === "inbound-rtp" && s.kind === "video" && s.framesDecoded >= 8)) return true;
      }
      return false;
    }, undefined, { timeout: 30_000 });
    await owner.waitForFunction(() => {
      const peers = ((window as any).mediaEvidence.peers as RTCPeerConnection[])
        .filter(pc => pc.connectionState === "connected");
      return peers.length === 2 && peers.every(pc =>
        pc.getSenders().filter(s => s.track?.kind === "video").every(sender =>
          sender.getParameters().encodings.every(encoding => encoding.maxBitrate === 2500000)));
    });
    const before = await second.getByTestId("video-viewer").evaluate((video: HTMLVideoElement) => video.currentTime);
    await owner.getByTestId("button-settings").click();
    await owner.getByTestId("slider-bitrate-live").getByRole("slider").press("Home");
    await owner.waitForFunction(() => {
      const peers = ((window as any).mediaEvidence.peers as RTCPeerConnection[])
        .filter(pc => pc.connectionState === "connected");
      return peers.length === 2 && peers.every(pc =>
        pc.getSenders().filter(s => s.track?.kind === "video").every(sender =>
          sender.getParameters().encodings.every(encoding => encoding.maxBitrate === 500000)));
    });
    await second.waitForFunction(time =>
      (document.querySelector('[data-testid="video-viewer"]') as HTMLVideoElement).currentTime > time + 0.1, before);
    expect(await owner.getByTestId("stream-bitrate-warning").count()).toBe(0);
    sessions.delete("guest-two");
    notifySessionRevoked("guest-two");
    await closed(second);
    await owner.getByTestId("button-close").click();
    await closed(owner, true);
    await closed(viewer);
  }, 60_000);

  it("still answers and delivers media when a remote candidate is rejected before SDP arrives", async () => {
    // Exercise the actual signaling routes and native addIceCandidate, not an
    // RTC mock. This reproduces a negotiation defect, not the physical Safari
    // incident: we do not know which candidates those devices exchanged.
    for (const page of [owner, viewer]) {
      await page.addInitScript(() => {
        const send = WebSocket.prototype.send;
        WebSocket.prototype.send = function(data) {
          const message = typeof data === "string" ? JSON.parse(data) : {};
          if (message.type === "offer" || message.type === "answer") {
            send.call(this, JSON.stringify({
              ...message, type: "ice-candidate",
              // No lane check, as from an older sender, so the candidate reaches the browser.
              laneTag: undefined,
              payload: { candidate: "candidate:invalid", sdpMid: "missing", sdpMLineIndex: 65535 },
            }));
          }
          return send.call(this, data);
        };
      });
    }
    await start("camera");
    await receive();
    for (const page of [owner, viewer]) {
      await expect.poll(() => page.getByTestId("stream-media-diagnostic").textContent(), { timeout: 10_000 })
        .toMatch(/remote ICE: \d+ accepted, 1 rejected/);
    }
    await viewer.getByTestId("button-stream-sound").click();
    await waitForNativeMedia(viewer, async () => {
      const pc = (window as any).mediaEvidence.peers[0] as RTCPeerConnection;
      const stats = await pc.getStats();
      return [...stats.values()].some(s => s.type === "inbound-rtp" &&
        s.kind === "audio" && s.bytesReceived > 0);
    });
    // Recovery must not keep the direct media path alive after access is lost.
    acl.guests.delete("private:guest");
    revokeStreamGuest("private", "guest");
    await closed(viewer);
    await noMoreFrames();
  }, 45_000);

  it("reconnects a failed receiver with fresh decoded video, no capture, and renewed access checks", async () => {
    await start("camera");
    await receive();
    const failReceiver = async () => {
      await viewer.evaluate(() => {
        const pc = (window as any).mediaEvidence.peers.at(-1) as RTCPeerConnection;
        // Fault injection tests the recovery action, not real NAT traversal:
        // close the actual transport, then deliver a failed-state notification.
        pc.close();
        Object.defineProperty(pc, "connectionState", { configurable: true, value: "failed" });
        pc.dispatchEvent(new Event("connectionstatechange"));
        Reflect.deleteProperty(pc, "connectionState");
      });
      await viewer.getByTestId("button-reconnect-stream").waitFor().catch(async error => {
        console.error("Receiver reconnect fault evidence", await viewer.evaluate(() => ({
          peers: (window as any).mediaEvidence.peers.map((pc: RTCPeerConnection) => ({
            state: pc.connectionState, ice: pc.iceConnectionState, handler: Boolean(pc.onconnectionstatechange),
          })),
          sockets: (window as any).mediaEvidence.sockets.map((ws: WebSocket) => ws.readyState),
          text: document.body.innerText,
        })));
        throw error;
      });
    };
    await failReceiver();
    const socketsBefore = await viewer.evaluate(() => (window as any).mediaEvidence.sockets.length);
    await viewer.getByTestId("button-play-stream").click();
    expect(await viewer.evaluate(() => (window as any).mediaEvidence.sockets.length)).toBe(socketsBefore);
    await viewer.getByTestId("button-reconnect-stream").click();
    await waitForNativeMedia(viewer, async () => {
      const pc = (window as any).mediaEvidence.peers.at(-1) as RTCPeerConnection;
      if (pc.connectionState !== "connected") return false;
      const stats = await pc.getStats();
      return [...stats.values()].some(s => s.type === "inbound-rtp" &&
        s.kind === "video" && s.framesDecoded >= 8);
    }, undefined, { timeout: 30_000 });
    expect(await viewer.evaluate(() => (window as any).mediaEvidence.sockets.length)).toBe(socketsBefore + 1);
    expect(await viewer.evaluate(() => (window as any).mediaEvidence.tracks)).toEqual([]);
    expect(streams.get("private").status).toBe("live");
    await failReceiver();
    // Change the authority before the new handshake. Do not notify/close the
    // existing socket first: specifically exercise the reconnect access gate.
    acl.guests.delete("private:guest");
    await viewer.getByTestId("button-reconnect-stream").click();
    await closed(viewer);
    await noMoreFrames();
    expect(streams.get("private").status).toBe("live");
    await owner.getByRole("button", { name: "End broadcast", exact: true }).first().click();
    await closed(owner, true);
  }, 60_000);

  it("delivers H.264-only offers to an independent receiver without SDP rewriting", async () => {
    // A codec-specific Chromium interoperability check, NOT Safari emulation
    // and not evidence that the reported iOS failure was codec-related.
    await owner.addInitScript(() => {
      const createOffer = RTCPeerConnection.prototype.createOffer;
      RTCPeerConnection.prototype.createOffer = function(options?: RTCOfferOptions) {
        const codecs = RTCRtpSender.getCapabilities("video")!.codecs.filter(codec =>
          codec.mimeType.toLowerCase() === "video/h264");
        if (!codecs.length) throw new Error("H.264 encoder unavailable in test browser");
        for (const transceiver of this.getTransceivers()) {
          if (transceiver.sender.track?.kind === "video") transceiver.setCodecPreferences(codecs);
        }
        return createOffer.call(this, options);
      };
    });
    await start("camera");
    await receive();
    await expect.poll(() => viewer.getByTestId("stream-media-diagnostic").textContent(), { timeout: 10_000 })
      .toMatch(/codecs:.*video\/H264/i);
    await expect.poll(() => owner.getByTestId("stream-media-diagnostic").textContent(), { timeout: 10_000 })
      .toMatch(/SDP: answer applied \(stable\).*DTLS: connected/);
  }, 45_000);

  it("switches generated camera video twice on the same native RTC connection without replacing microphone audio", async () => {
    await start(); await receive();
    expect(await viewer.getByTestId("button-switch-camera").count()).toBe(0);
    await owner.evaluate(() => {
      const w = window as any;
      const original = document.querySelector("video")!.srcObject as MediaStream;
      w.switchEvidence = { audio: original.getAudioTracks()[0], requests: [], replacements: [], failNext: true };
      // Hardware directions are synthetic here; actual media tracks, encoding,
      // RTCRtpSender.replaceTrack, transport and receiver decoding remain native.
      navigator.mediaDevices.getUserMedia = async input => {
        const facing = (input?.video as MediaTrackConstraints)?.facingMode as { exact: string };
        if (input?.audio !== false || !facing?.exact) throw new Error("Unexpected switch capture");
        w.switchEvidence.requests.push(facing.exact);
        if (w.switchEvidence.failNext) {
          w.switchEvidence.failNext = false;
          throw new DOMException("Synthetic camera denial", "NotAllowedError");
        }
        const canvas = document.createElement("canvas");
        canvas.width = 640; canvas.height = 360;
        const context = canvas.getContext("2d")!;
        context.fillStyle = facing.exact === "environment" ? "#ff0000" : "#0000ff";
        context.fillRect(0, 0, 640, 360);
        const stream = canvas.captureStream(20);
        const track = stream.getVideoTracks()[0];
        const draw = () => {
          if (track.readyState === "ended") return;
          context.fillRect(0, 0, 640, 360);
          requestAnimationFrame(draw);
        };
        draw();
        w.switchEvidence.replacements.push(track);
        w.mediaEvidence.tracks.push({ track, source: "generated-camera-switch" });
        return stream;
      };
    });
    await owner.getByTestId("button-switch-camera").click();
    await owner.getByTestId("camera-switch-error").waitFor();
    expect(await owner.getByTestId("camera-switch-error").textContent()).toContain("Synthetic camera denial");
    expect(await owner.evaluate(() => (document.querySelector("video")!.srcObject as MediaStream)
      .getAudioTracks()[0] === (window as any).switchEvidence.audio)).toBe(true);
    await owner.getByTestId("button-toggle-recording").click();
    expect(await owner.getByTestId("button-switch-camera").isDisabled()).toBe(true);
    await owner.getByTestId("button-toggle-recording").click();
    for (const expectedColor of ["red", "blue"]) {
      await owner.getByTestId("button-switch-camera").click();
      await viewer.waitForFunction(color => {
        const video = document.querySelector("video")!;
        if (video.readyState < 2) return false;
        const canvas = document.createElement("canvas"); canvas.width = 1; canvas.height = 1;
        const context = canvas.getContext("2d")!;
        context.drawImage(video, 0, 0, 1, 1);
        const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
        return color === "red" ? red > 180 && green < 70 && blue < 70 : blue > 180 && red < 70 && green < 70;
      }, expectedColor, { timeout: 15_000 });
    }
    expect(await owner.evaluate(() => {
      const w = window as any, current = document.querySelector("video")!.srcObject as MediaStream;
      return {
        requests: w.switchEvidence.requests,
        sameMicrophone: current.getAudioTracks()[0] === w.switchEvidence.audio,
        microphoneLive: w.switchEvidence.audio.readyState,
        peers: w.mediaEvidence.peers.length, sockets: w.mediaEvidence.sockets.length,
        oldReplacementStopped: w.switchEvidence.replacements[0].readyState,
      };
    })).toEqual({ requests: ["environment", "environment", "user"], sameMicrophone: true,
      microphoneLive: "live", peers: 1, sockets: 1, oldReplacementStopped: "ended" });
    expect(await viewer.evaluate(() => (window as any).mediaEvidence.peers.length)).toBe(1);
    await owner.getByTestId("button-close").click();
    await closed(owner, true); await closed(viewer); await noMoreFrames();
  }, 60_000);

  async function closed(page: Page, captureEnded = false) {
    await page.waitForFunction((captureEnded) => {
      const e = (window as any).mediaEvidence;
      return e.peers.length > 0 && e.peers.every((pc: RTCPeerConnection) => pc.connectionState === "closed") &&
        [...document.querySelectorAll("video")].every(v => v.srcObject === null) &&
        (!captureEnded || (e.tracks.length > 0 && e.tracks.every(({ track }: any) => track.readyState === "ended"))) &&
        e.recorders.every((recorder: MediaRecorder) => recorder.state === "inactive") &&
        ![...e.intervals.values()].some(ms => ms === 1000 || ms === 60_000);
    }, captureEnded);
    expect(await page.evaluate(() => (window as any).mediaEvidence.errors)).toEqual([]);
  }
  async function noMoreFrames() {
    // Allow already queued presentation callbacks to settle, then observe a
    // real interval. Closure alone would not prove that rendered media stopped.
    await viewer.waitForTimeout(300);
    const before = await viewer.evaluate(() => (window as any).mediaEvidence.presentedFrames);
    await viewer.waitForTimeout(1200);
    expect(await viewer.evaluate(() => (window as any).mediaEvidence.presentedFrames)).toBe(before);
  }

  it.each([{ width: 390, height: 844 }, { width: 360, height: 640 }])(
    "ends a broadcast from its labelled mobile header control at $width x $height",
    async viewport => {
      await owner.setViewportSize(viewport);
      await start("camera", "private", false, true); await receive();
      const end = owner.getByRole("button", { name: "End broadcast", exact: true }).first();
      await end.waitFor({ state: "visible" });
      const box = await end.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
      await end.click();
      await closed(owner, true); await closed(viewer); await noMoreFrames();
      await owner.waitForFunction(() => !document.querySelector('[data-testid="video-streaming-container"]'));
      expect(streams.get("private").status).toBe("ended");
      expect(mutations).toContain("POST /api/streams/private/end");
      expect(viewers.size).toBe(0);
      expect((await viewer.request.post(origin + "/api/streams/private/join")).status()).toBe(400);
    }, 45_000,
  );

  it("lets a mobile viewer leave without ending the broadcaster's room, then rejoin", async () => {
    await viewer.setViewportSize({ width: 390, height: 844 });
    await start(); await receive();
    await viewer.getByRole("button", { name: "Leave broadcast", exact: true }).click();
    await closed(viewer);
    expect(streams.get("private").status).toBe("live");
    expect(mutations).not.toContain("POST /api/streams/private/end");
    expect(await owner.evaluate(() => (window as any).mediaEvidence.tracks.every(
      ({ track }: any) => track.readyState === "live",
    ))).toBe(true);
    await receive();
    await owner.getByTestId("button-close").click();
    await closed(owner, true); await closed(viewer);
  }, 45_000);

  it.each([true, false])("creates a pending channel over actual HTTP, then publishes and delivers media (public=%s)", async isPublic => {
    await owner.goto(origin + "/streaming");
    const created = await owner.request.post(origin + "/api/streams", {
      data: { title: "New pending broadcast", isPublic, streamType: "camera" },
    });
    expect(created.status()).toBe(201);
    const { stream } = await created.json();
    expect(stream.status).toBe("pending");
    expect((await viewer.request.post(origin + `/api/streams/${stream.id}/join`)).status()).toBe(isPublic ? 400 : 404);
    const pendingDiscovery = await (await viewer.request.get(origin + "/api/streams/live")).json();
    expect(pendingDiscovery.streams.some((s: any) => s.id === stream.id)).toBe(false);

    // This is also the owner-URL flow used after /p2p stream creation.
    if (!isPublic) {
      expect((await owner.request.post(origin + `/api/p2p/live/${stream.id}/guests`, {
        data:{address:"wnsp://Ψ(12,3,H)/guest"},
      })).status()).toBe(200);
    }
    await start("camera", stream.id);
    expect(streams.get(stream.id).status).toBe("live");
    const discovery = await (await viewer.request.get(origin + "/api/streams/live")).json();
    expect(discovery.streams.some((s: any) => s.id === stream.id)).toBe(isPublic);
    if (!isPublic) {
      const outsider=await pageFor(viewerBrowser,"outsider");
      expect((await outsider.request.post(origin + `/api/streams/${stream.id}/join`)).status()).toBe(404);
    }
    await receive(stream.id);
    await owner.getByTestId("button-close").click();
    await closed(owner, true); await closed(viewer); await noMoreFrames();
    await owner.waitForFunction(() => document.querySelector('[data-testid="tab-mine"]') !== null);
    expect(streams.get(stream.id).status).toBe("ended");
  }, 45_000);

  it("cleans capture after a failed server start, stays pending, and can retry successfully", async () => {
    failStart = true;
    await owner.goto(origin + "/streaming/private");
    await owner.getByTestId("button-go-live").click();
    await owner.getByTestId("camera-error-banner").getByText(/Could not start broadcast/).waitFor();
    expect(streams.get("private").status).toBe("pending");
    expect(await owner.evaluate(() => {
      const e = (window as any).mediaEvidence;
      return { captured: e.tracks.length > 0, stopped: e.tracks.every(({ track }: any) => track.readyState === "ended"),
        sockets: e.sockets.length, peers: e.peers.length, videoCleared: document.querySelector("video")?.srcObject === null,
        duration: [...e.intervals.values()].includes(1000) };
    })).toEqual({ captured: true, stopped: true, sockets: 0, peers: 0, videoCleared: true, duration: false });
    expect(await owner.getByTestId("badge-live").count()).toBe(0);
    failStart = false;
    await owner.getByTestId("button-go-live").click();
    await owner.getByTestId("badge-live").waitFor();
    await receive();
    await owner.getByTestId("button-close").click();
    await closed(owner, true); await closed(viewer); await noMoreFrames();
  }, 45_000);

  it("shows public discovery, hides private metadata/media from outsiders and protects owner controls", async () => {
    await start();
    const outsider = await pageFor(viewerBrowser, "outsider");
    await outsider.goto(origin + "/streaming");
    await outsider.getByTestId("card-stream-public").waitFor();
    expect(await outsider.getByTestId("card-stream-private").count()).toBe(0);
    expect((await outsider.request.get(origin + "/api/streams/private")).status()).toBe(404);
    expect((await outsider.request.post(origin + "/api/streams/private/join")).status()).toBe(404);
    for (const action of ["start", "end"]) {
      expect((await viewer.request.post(origin + `/api/streams/private/${action}`)).status()).toBe(404);
    }
    mutations.length = 0;
    await outsider.goto(origin + "/direct/viewer");
    await outsider.waitForFunction(() => (window as any).mediaEvidence.sockets.some((s: WebSocket) => s.readyState === 3));
    expect(await outsider.evaluate(() => (window as any).mediaEvidence.peers.length)).toBe(0);
    // A forged broadcaster role still goes through the actual socket handler.
    await viewer.goto(origin + "/streaming");
    const rejected = await viewer.evaluate(async () => new Promise<number>(resolve => {
      const ws = new WebSocket(`ws://${location.host}/ws/streaming?streamId=private&role=broadcaster`);
      ws.onclose = event => resolve(event.code);
    }));
    expect(rejected).toBe(1008);
    await receive();
    expect(await viewer.getByTestId("button-go-live").count()).toBe(0);
    expect(await viewer.getByTestId("button-settings").count()).toBe(0);
    await owner.getByTestId("button-toggle-audio").click();
    await owner.getByTestId("button-toggle-video").click();
    expect(await owner.evaluate(() => (window as any).mediaEvidence.tracks.every(({ track }: any) => !track.enabled))).toBe(true);
    await owner.getByTestId("button-toggle-audio").click();
    await owner.getByTestId("button-toggle-video").click();
    await viewer.getByTestId("button-close").click();
    await closed(viewer);
    await owner.waitForFunction(() => (window as any).mediaEvidence.peers.every((p: RTCPeerConnection) => p.connectionState === "closed"));
    expect(mutations).not.toContain("POST /api/streams/private/end");
    expect(mutations).toContain("POST /api/streams/private/leave");
    expect(await owner.evaluate(() => (window as any).mediaEvidence.tracks.every(({ track }: any) => track.readyState === "live"))).toBe(true);
    await owner.getByTestId("button-close").click();
    await closed(owner, true);
    await noMoreFrames();
  }, 60_000);

  it.each(["grant", "session", "remote ACL", "ACL outage"])("stops both established peers and all further frames after %s revocation", async kind => {
    await start(); await receive();
    if (kind === "session") { sessions.delete("guest"); notifySessionRevoked("guest"); }
    else if (kind === "ACL outage") acl.fail = true;
    else { acl.guests.delete("private:guest"); if (kind === "grant") revokeStreamGuest("private", "guest"); }
    await closed(viewer);
    await owner.waitForFunction(() => (window as any).mediaEvidence.peers.every((pc: RTCPeerConnection) => pc.connectionState === "closed"));
    await noMoreFrames();
    expect(viewers.has("private:guest")).toBe(false);
    const rejoinStatus = (await viewer.request.post(origin + "/api/streams/private/join")).status();
    expect(rejoinStatus).toBe(kind === "session" ? 401 : kind === "ACL outage" ? 500 : 404);
    expect(await owner.evaluate(() => (window as any).mediaEvidence.tracks.every(({ track }: any) => track.readyState === "live"))).toBe(true);
    await owner.getByTestId("button-close").click();
    await closed(owner, true);
  }, 45_000);

  it.each(["end", "disconnect", "unmount"])("cleans camera, recording, duration and heartbeat on owner %s", async action => {
    await start(); await receive();
    await owner.getByTestId("button-toggle-recording").click();
    await owner.getByTestId("badge-recording").waitFor();
    if (action === "end") await owner.getByTestId("button-close").click();
    if (action === "disconnect") {
      for (const ws of wired.streamingWss.clients) {
        // The owner is identified by the actual route's peer registry.
        if (wired.streamClients.get("private")?.get("owner")?.ws === ws) ws.terminate();
      }
    }
    if (action === "unmount") await owner.evaluate(() => (window as any).fixtureUnmount());
    await closed(owner, true); await closed(viewer); await noMoreFrames();
    expect(viewers.size).toBe(0);
    expect(await owner.evaluate(() => document.querySelector('[data-testid="badge-recording"]'))).toBeNull();
  }, 45_000);

  it("transmits a real captured browser tab and cleans screen tracks when capture ends", async () => {
    await start("screen"); await receive();
    expect(await owner.evaluate(() => (window as any).mediaEvidence.tracks.some(
      ({ track, source }: any) => source === "getDisplayMedia" && track.kind === "video" && track.readyState === "live"))).toBe(true);
    // Native track.stop does not dispatch ended; emulate the browser's stop-
    // sharing notification after stopping the real captured source.
    await owner.evaluate(() => {
      const { track } = (window as any).mediaEvidence.tracks.find(({ source, track }: any) => source === "getDisplayMedia" && track.kind === "video");
      track.stop(); track.dispatchEvent(new Event("ended"));
    });
    await closed(owner, true); await closed(viewer); await noMoreFrames();
  }, 45_000);

  it("delivers public video to an uninvited authenticated browser", async () => {
    await start("camera", "public");
    await viewer.context().addCookies([{ name: "auth_token", value: "outsider", url: origin }]);
    await receive("public");
    await owner.getByTestId("button-close").click();
    await closed(owner, true); await closed(viewer); await noMoreFrames();
  }, 45_000);

  it("reports native camera permission denial without starting signaling, capture or timers", async () => {
    // Fake-UI launch flags override explicit denials. Use a separate native
    // browser without that flag so denial is enforced by Chromium itself.
    const deniedBrowser = await chromium.launch({ executablePath: process.env.WNSP_TEST_CHROMIUM_PATH || "/repl/tools/bin/chromium", headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--use-fake-device-for-media-stream"] });
    const deniedPage = await pageFor(deniedBrowser, "owner");
    owner = deniedPage;
    try {
    await owner.context().clearPermissions();
    await owner.context().grantPermissions([], { origin });
    await owner.goto(origin + "/streaming/private");
    await owner.getByTestId("button-go-live").click();
    await owner.getByTestId("camera-error-banner").getByText(/permission denied/).waitFor();
    expect(await owner.evaluate(() => {
      const e = (window as any).mediaEvidence;
      return { tracks: e.tracks.length, peers: e.peers.length, sockets: e.sockets.length,
        duration: [...e.intervals.values()].includes(1000) };
    })).toEqual({ tracks: 0, peers: 0, sockets: 0, duration: false });
    await owner.evaluate(() => (window as any).fixtureUnmount());
    await owner.waitForFunction(() => ![...(window as any).mediaEvidence.intervals.values()].includes(60_000));
    } finally { await deniedBrowser.close(); }
  }, 20_000);

  it("reports browser-enforced screen-capture denial without leaking media or timers", async () => {
    await owner.goto(origin + "/streaming/private?denyScreen=1");
    await owner.getByTestId("button-source-screen").click();
    await owner.getByTestId("button-go-live").click();
    await owner.getByTestId("camera-error-banner").getByText(/Screen sharing was denied/).waitFor();
    expect(await owner.evaluate(() => {
      const e = (window as any).mediaEvidence;
      return [e.tracks.length, e.peers.length, e.sockets.length,
        [...e.intervals.values()].filter(ms => ms === 1000).length];
    })).toEqual([0, 0, 0, 0]);
  }, 20_000);

  it("selects multiple private recipients before capture and discovers the live invitation in an already-open receiver", async () => {
    await viewer.goto(origin + "/streaming");
    await owner.goto(origin + "/streaming?create=private");
    await owner.getByTestId("input-stream-title").fill("Family live test");
    for (const target of ["guest","guest-two"]) {
      await owner.getByTestId("input-broadcast-address").fill(`wnsp://Ψ(12,3,H)/${target}`);
      await owner.getByRole("button",{name:"Add",exact:true}).click();
    }
    expect(await owner.getByTestId("broadcast-recipient-count").textContent()).toContain("2 / 20");
    await owner.getByTestId("input-broadcast-address").fill("wnsp://Ψ(12,3,H)/guest");
    await owner.getByRole("button",{name:"Add",exact:true}).click();
    expect(await owner.getByTestId("broadcast-recipient-count").textContent()).toContain("2 / 20");
    await owner.getByRole("button",{name:"Remove wnsp://Ψ(12,3,H)/guest-two",exact:true}).click();
    expect(await owner.getByTestId("broadcast-recipient-count").textContent()).toContain("1 / 20");
    await owner.getByRole("button",{name:"Browse recipient directory"}).click();
    await owner.getByTestId("recipient-picker-select").nth(1).click();
    expect(await owner.getByTestId("broadcast-recipient-count").textContent()).toContain("2 / 20");
    await owner.getByTestId("button-create-stream").click();
    await owner.getByTestId("button-go-live").waitFor();
    const room=[...streams.values()].find(stream => stream.title === "Family live test");
    expect(room).toBeDefined();
    expect(room.isPublic).toBe(false);
    expect(room.status).toBe("pending");
    expect(acl.guests.has(`${room.id}:guest`)).toBe(true);
    expect(acl.guests.has(`${room.id}:guest-two`)).toBe(true);
    expect(await owner.evaluate(() => (window as any).mediaEvidence.tracks.length)).toBe(0);
    await owner.getByTestId("button-go-live").click();
    await owner.getByTestId("badge-live").waitFor();
    const outsider=await pageFor(viewerBrowser,"outsider");
    expect((await outsider.request.post(origin + `/api/streams/${room.id}/join`)).status()).toBe(404);
    expect((await (await outsider.request.get(origin + "/api/p2p/live")).json()).streams
      .some((item:any) => item.id === room.id)).toBe(false);
    // Foreground discovery is the real page's timer, not a navigation/reload.
    await viewer.getByTestId(`button-join-invited-${room.id}`).waitFor({timeout:15_000});
    expect(await viewer.evaluate(() => (window as any).mediaEvidence.peers.length)).toBe(0);
    await viewer.getByTestId(`button-join-invited-${room.id}`).click();
    await viewer.waitForFunction(() => {
      const video=document.querySelector("video");
      return !!video && video.videoWidth>0 && video.readyState>=2;
    },undefined,{timeout:30_000});
    await waitForNativeMedia(viewer, async () => {
      for (const pc of (window as any).mediaEvidence.peers as RTCPeerConnection[]) {
        const stats=await pc.getStats();
        if ([...stats.values()].some(s => s.type === "inbound-rtp" && s.kind === "video" && s.framesDecoded>=8)) return true;
      }
      return false;
    },undefined,{timeout:30_000});
    revokeStreamGuest(room.id,"guest");
    acl.guests.delete(`${room.id}:guest`);
    await closed(viewer);
    await owner.getByTestId("button-close").click();
    await closed(owner,true);
  },60_000);

  it("stops late native camera permission results after unmount without opening signaling", async () => {
    await owner.goto(origin + "/streaming/private");
    // Delay delivery of a real browser capture result, not a fabricated stream.
    await owner.evaluate(() => { (window as any).fixtureHoldCapture = true; });
    await owner.getByTestId("button-go-live").click();
    await owner.waitForFunction(() => typeof (window as any).fixtureReleaseCapture === "function");
    await owner.evaluate(() => {
      (window as any).fixtureUnmount();
      (window as any).fixtureReleaseCapture();
    });
    await owner.waitForFunction(() => (window as any).mediaEvidence.tracks.every(({ track }: any) => track.readyState === "ended"));
    expect(await owner.evaluate(() => {
      const e = (window as any).mediaEvidence;
      return [e.sockets.length, e.peers.length, [...e.intervals.values()].filter(ms => ms === 1000 || ms === 60_000).length];
    })).toEqual([0, 0, 0]);
  }, 20_000);

  it("bounds native recipient selection and resets it between public/private modes without granting access", async () => {
    await owner.goto(origin + "/streaming?create=private");
    for (let i=0; i<20; i++) {
      await owner.getByTestId("input-broadcast-address").fill(`wnsp://Ψ(12,3,H)/person-${i}`);
      await owner.getByRole("button",{name:"Add",exact:true}).click();
    }
    expect(await owner.getByTestId("broadcast-recipient-count").textContent()).toContain("20 / 20");
    await owner.getByTestId("input-broadcast-address").fill("wnsp://Ψ(12,3,H)/overflow");
    await owner.getByRole("button",{name:"Add",exact:true}).click();
    expect(await owner.getByRole("alert").textContent()).toContain("at most 20");
    expect(await owner.getByTestId("input-broadcast-address").inputValue()).toContain("overflow");
    expect(await owner.getByTestId("broadcast-recipient-count").textContent()).toContain("20 / 20");
    expect(mutations).toEqual([]);
    expect(await owner.evaluate(() => (window as any).mediaEvidence.tracks.length)).toBe(0);
    await owner.getByRole("button",{name:"Remove wnsp://Ψ(12,3,H)/person-0",exact:true}).click();
    await owner.getByRole("button",{name:"Add",exact:true}).click();
    expect(await owner.getByTestId("broadcast-recipient-count").textContent()).toContain("20 / 20");
    await owner.getByTestId("switch-public").click();
    expect(await owner.getByTestId("broadcast-recipient-count").count()).toBe(0);
    await owner.getByTestId("switch-public").click();
    expect(await owner.getByTestId("broadcast-recipient-count").textContent()).toContain("0 / 20");
    await owner.getByTestId("input-broadcast-address").fill("wnsp://Ψ(12,3,H)/guest");
    await owner.getByRole("button",{name:"Add",exact:true}).click();
    expect(await owner.getByTestId("broadcast-recipient-count").textContent()).toContain("1 / 20");
    expect(mutations).toEqual([]);
  }, 20_000);
});
