import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "esbuild";
import ts from "typescript";
import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import type { Express } from "express";
import { webkit } from "playwright-core";
import { SessionSockets, SocketPeers, boundedSocketLookup } from "../session-sockets";
import { browserSocketToken } from "../browser-session-policy";
import { canViewStream, watchPrivateStream } from "../p2p-stream-access";
import { DirectoryCallInvitations } from "../directory-call-invitations";
import { createStreamSchema } from "@shared/schema";
import { registerPublicLaneInviteRoutes } from "../public-lane-invites";
import { z } from "zod";

/** Compile the real app stylesheet for opt-in mobile layout checks. */
export async function liveVideoStyles() {
  const { compile } = await import("@tailwindcss/node");
  const { Scanner } = await import("@tailwindcss/oxide");
  const compiler = await compile(readFileSync("client/src/index.css", "utf8"), {
    base: resolve("client/src"),
    onDependency() {},
  });
  const scanner = new Scanner({
    sources: [{ base: resolve("client/src"), pattern: "**/*.{ts,tsx}", negated: false }],
  });
  return compiler.build(scanner.scan());
}

// Test-only extraction, also used by session-sockets.routes.test.ts. Never
// imports the application startup, real auth provider, wallets or DB storage.
export function privateCallRoutesSource(source: string) {
  const start = '  app.post("/api/streams/:streamId/call-invitation"';
  const end = "  // End private-call HTTP routes.";
  const from = source.indexOf(start), to = source.indexOf(end, from);
  if (from < 0 || to <= from) throw new Error("Private-call fixture route boundaries missing or reversed");
  const section = source.slice(from, to);
  const parsed = ts.createSourceFile("private-call-fixture.ts", section, ts.ScriptTarget.ES2022, true);
  const routes = parsed.statements.map(statement => {
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return null;
    const call = statement.expression;
    if (!ts.isPropertyAccessExpression(call.expression) || call.expression.expression.getText(parsed) !== "app" ||
        !call.arguments[0] || !ts.isStringLiteral(call.arguments[0])) return null;
    return [call.expression.name.text, call.arguments[0].text];
  });
  const expected = [
    ["post", "/api/streams/:streamId/call-invitation"],
    ["get", "/api/call-invitations"],
    ["delete", "/api/streams/:streamId/call-invitation/:invitationId"],
  ];
  if (JSON.stringify(routes) !== JSON.stringify(expected)) {
    throw new Error("Private-call fixture contains unexpected route registrations");
  }
  return ts.transpileModule(section, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
}

export function wireLiveVideoRoutes(app: Express, server: Server, storage: any, registry: SessionSockets) {
  const source = readFileSync(resolve("server/routes.ts"), "utf8");
  const section = (start: string, end: string) => {
    const from = source.indexOf(start), to = source.indexOf(end, from);
    if (from < 0 || to < from) throw new Error(`Live fixture route boundary missing: ${start}`);
    return ts.transpileModule(source.slice(from, to), {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText;
  };
  const connectedClients = new SocketPeers();
  const wired = new Function(
    "httpServer", "storage", "socketSessions", "connectedClients", "WebSocketServer", "WebSocket",
    "browserSocketToken", "boundedSocketLookup", "SocketPeers", "canViewStream", "watchPrivateStream", "DirectoryCallInvitations",
    // No relay provider in this isolated fixture: it must never reach an outside service.
    "p2pRelayProviderFromEnvironment",
    section("  const wss = new WebSocketServer", "  // AUTHENTICATION ROUTES") +
      "; return {wss, streamingWss, streamClients, endPrivateCall, directoryCalls, privateCalls};",
  )(server, storage, registry, connectedClients, WebSocketServer, WebSocket,
    browserSocketToken, boundedSocketLookup, SocketPeers, canViewStream, watchPrivateStream, DirectoryCallInvitations,
    () => undefined);
  const auth = (req: any, res: any, next: any) => {
    const session = storage.sessions.get(req.cookies.auth_token);
    if (!session) return res.sendStatus(401);
    req.user = { id: session.userId, username: session.userId };
    next();
  };
  const optional = (req: any, _res: any, next: any) => {
    req.user = storage.sessions.get(req.cookies.auth_token);
    if (req.user) req.user = { id: req.user.userId };
    next();
  };
  const validate = new Function("z",
    section("function validateRequest", "async function secureProxyToSpectralAPI") + "; return validateRequest;",
  )(z);
  new Function("app", "storage", "authenticate", "optionalAuth", "canViewStream", "logAction",
    "validateRequest", "createStreamSchema", "checkRateLimit", "endPrivateCall", "registerPublicLaneInviteRoutes",
    section('  app.post("/api/streams",', '  app.patch("/api/streams/:streamId/settings"') +
    section('  app.post("/api/streams/:streamId/join"', '  app.post("/api/streams/:streamId/recordings"'),
  )(app, storage, auth, optional, canViewStream, async () => {}, validate, createStreamSchema, async () => true, wired.endPrivateCall, registerPublicLaneInviteRoutes);
  new Function("app", "authenticate", "z", "storage", "resolveDirectoryCallTarget", "canViewStream", "streamClients",
    "socketSessions", "privateCalls", "directoryCalls", "connectedClients",
    privateCallRoutesSource(source),
  )(app, auth, z, storage, async (address: string) => {
    const userId = ["guest", "guest-two"].find(user => address === `wnsp://Ψ(12,3,H)/${user}`);
    if (!userId) throw new Error("Fixture directory address unavailable");
    return { userId };
  }, canViewStream, wired.streamClients, registry, wired.privateCalls, wired.directoryCalls, connectedClients);
  return wired;
}

export async function liveVideoBundle() {
  const result = await build({
    stdin: { contents: `import React from "react"; import {createRoot} from "react-dom/client";
      import {QueryClientProvider} from "@tanstack/react-query";
      import {queryClient} from "./client/src/lib/queryClient";
      import Page from "./client/src/pages/streaming";
      import Video from "./client/src/components/VideoStreaming";
      import Inbox from "./client/src/components/IncomingPrivateCalls";
      import Notifier from "./client/src/components/FriendRequestNotifier";
      const root=createRoot(document.getElementById("root"));
      window.fixtureUnmount=()=>root.unmount();
      root.render(window.fixtureDirect
        ? React.createElement(Video,{streamId:"private",mode:window.fixtureDirect})
        : React.createElement(QueryClientProvider,{client:queryClient},React.createElement(React.Fragment,null,
            window.fixtureCallInbox && React.createElement(React.Fragment,null,React.createElement(Inbox),React.createElement(Notifier)),
            React.createElement(Page))));`,
      resolveDir: process.cwd(), loader: "tsx" },
    bundle: true, write: false, format: "iife", platform: "browser", jsx: "automatic",
    alias: { "@": resolve("client/src"), "@shared": resolve("shared") },
    plugins: [{ name: "isolated-identity", setup(plugin) {
      plugin.onResolve({ filter: /use-auth$/ }, () => ({ path: "auth", namespace: "fixture" }));
      plugin.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents:
        `export const useAuth=()=>({user:{id:window.fixtureUser,username:window.fixtureUser},isAuthenticated:true,isLoading:false});` }));
    } }],
  });
  return result.outputFiles[0].text;
}

export function launchLiveVideoWebKit() {
  // WebKit automation provides native synthetic capture inputs. Keep its
  // default autoplay policy and do not forward application secrets.
  const env = Object.fromEntries([
    "PATH", "HOME", "TMPDIR", "XDG_CACHE_HOME", "PLAYWRIGHT_BROWSERS_PATH",
    "FONTCONFIG_FILE", "FONTCONFIG_PATH", "XDG_DATA_DIRS", "LIBGL_ALWAYS_SOFTWARE",
    "EGL_PLATFORM", "__EGL_VENDOR_LIBRARY_FILENAMES", "LIBGL_DRIVERS_PATH",
    "GST_PLUGIN_SYSTEM_PATH_1_0", "GST_PLUGIN_SCANNER_1_0", "GIO_EXTRA_MODULES",
  ].flatMap(key => process.env[key] ? [[key, process.env[key]!]] : []));
  if (process.env.WLS_WEBKIT_LIBRARY_PATH) env.LD_LIBRARY_PATH = process.env.WLS_WEBKIT_LIBRARY_PATH;
  return webkit.launch({ env, executablePath: process.env.WNSP_TEST_WEBKIT_PATH, headless: true });
}

// Observe native browser objects; do not stub RTC, capture, signaling or clocks.
export function observeNativeMedia({ localIceOnly = false } = {}) {
  // A new call tab starts in about:blank before its authenticated app document.
  if (location.protocol === "about:") return;
  const w = window as any;
  w.mediaEvidence = { peers: [], tracks: [], captureRequests: [], sockets: [], recorders: [], intervals: new Map(), errors: [] };
  const evidence = w.mediaEvidence;
  const NativePeer = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends NativePeer {
    constructor(config?: RTCConfiguration) {
      // Keep the WebKit test off public STUN without replacing native ICE.
      super(localIceOnly ? { ...config, iceServers: [] } : config);
      evidence.peers.push(this);
    }
  };
  const NativeSocket = window.WebSocket;
  window.WebSocket = class extends NativeSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols); evidence.sockets.push(this);
    }
  };
  const NativeRecorder = window.MediaRecorder;
  const cloneTrack = MediaStreamTrack.prototype.clone;
  MediaStreamTrack.prototype.clone = function() {
    const track = cloneTrack.call(this);
    evidence.tracks.push({ track, source: "clone" });
    return track;
  };
  // Some WebKit builds do not expose recording, even when live RTC works.
  if (NativeRecorder) {
    window.MediaRecorder = class extends NativeRecorder {
      constructor(stream: MediaStream, options?: MediaRecorderOptions) {
        super(stream, options); evidence.recorders.push(this);
      }
    };
  }
  // Use the prototype in WebKit so a replaced JS wrapper cannot lose the
  // observer between document initialization and the first capture gesture.
  const devices = navigator.mediaDevices;
  const captureOwner: MediaDevices = localIceOnly ? Object.getPrototypeOf(devices) : devices;
  for (const method of ["getUserMedia", "getDisplayMedia"] as const) {
    const native = captureOwner[method];
    if (!native) continue;
    captureOwner[method] = async function (this: MediaDevices, constraints?: MediaStreamConstraints) {
      // Record requests even if native capture rejects, without recording device IDs.
      evidence.captureRequests.push({ method, audio: !!constraints?.audio, video: !!constraints?.video });
      const stream = await native.call(this, constraints);
      evidence.tracks.push(...stream.getTracks().map(track => ({ track, source: method })));
      if (w.fixtureHoldCapture) await new Promise<void>(resolve => { w.fixtureReleaseCapture = resolve; });
      return stream;
    };
  }
  const interval = window.setInterval.bind(window), clear = window.clearInterval.bind(window);
  window.setInterval = ((callback: TimerHandler, ms?: number, ...args: any[]) => {
    const id = interval(callback, ms, ...args);
    evidence.intervals.set(id, ms);
    return id;
  }) as typeof window.setInterval;
  window.clearInterval = ((id?: number) => { evidence.intervals.delete(id); clear(id); }) as typeof window.clearInterval;
  window.addEventListener("unhandledrejection", event => evidence.errors.push(String(event.reason)));
}

/** Read native stats for the exact audio/video tracks attached to this player. */
export async function sampleRemotePlayback(video: HTMLVideoElement, mode: "audio" | "video" = "video") {
  const stream = video.srcObject as MediaStream | null;
  const audio = stream?.getAudioTracks()[0], picture = stream?.getVideoTracks()[0];
  if (!audio || audio.readyState !== "live") return null;
  if (mode === "audio" ? !!picture : picture?.readyState !== "live") return null;
  const peers = (window as any).mediaEvidence.peers as RTCPeerConnection[];
  const peerIndex = peers.findIndex(pc => {
    const receivers = pc.getReceivers();
    return receivers.some(r => r.track === audio) && (!picture || receivers.some(r => r.track === picture));
  });
  const peer = peers[peerIndex];
  if (peer?.connectionState !== "connected") return null;
  const stats = [...(await peer.getStats()).values()];
  const inbound = (track: MediaStreamTrack) => stats.find(report =>
    report.type === "inbound-rtp" && report.kind === track.kind &&
    (report.trackIdentifier ? report.trackIdentifier === track.id :
      peer.getReceivers().filter(receiver => receiver.track.kind === track.kind).length === 1));
  const audioStats = inbound(audio);
  return {
    peerIndex, audioId: audio.id, videoId: picture?.id ?? null,
    audioBytes: audioStats?.bytesReceived ?? 0,
    // Playback evidence can require fresh samples as well as incoming RTP.
    audioSamples: audioStats?.totalSamplesReceived ?? 0,
    videoFrames: picture ? inbound(picture)?.framesDecoded ?? 0 : 0,
    width: video.videoWidth, time: video.currentTime, paused: video.paused, muted: video.muted,
    audioTrackMuted: audio.muted, volume: video.volume,
  };
}
