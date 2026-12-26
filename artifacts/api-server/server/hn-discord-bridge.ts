// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

/**
 * Hacker News Read-Only Thread Watcher → Discord Bridge
 *
 * Uses the official read-only Hacker News Firebase API
 * (https://hacker-news.firebaseio.com/v0/) to watch NexusOS HN threads
 * (account `nexusosdaily` + pinned story IDs such as 50880471) for new
 * external replies and forward instant alerts to Discord via webhook.
 *
 * Strictly read-only on HN (HN has no write API and prohibits automated posting).
 */
import fs from "node:fs";
import path from "node:path";
import { isValidDiscordWebhookUrl, sendDiscordDevUpdate } from "./dev-updates-bridge";

const HN_API_BASE = "https://hacker-news.firebaseio.com/v0";
const DEFAULT_HN_USER = "nexusosdaily";
const DEFAULT_WATCH_IDS = [50880471];
const DEFAULT_POLL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_WATCHED_ROOTS = 20;
const MAX_REPLY_FETCHES_PER_POLL = 60;
const MAX_SEEN_IDS = 1000;
const STATE_FILE = path.resolve(process.cwd(), ".local", "hn-bridge-state.json");
const TAG = "[HnDiscordBridge]";

export interface HnItem {
  id: number;
  type?: string;
  by?: string;
  time?: number;
  text?: string;
  title?: string;
  parent?: number;
  kids?: number[];
  deleted?: boolean;
  dead?: boolean;
}

export interface HnBridgePersistedState {
  seenIds: number[];
  lastPollAt: string | null;
  forwardedCount: number;
  lastError: string | null;
}

export interface HnBridgeState extends HnBridgePersistedState {
  running: boolean;
  hnUser: string;
  watchedRootIds: number[];
  pollMs: number;
}

export function decodeHnHtml(raw?: string): string {
  if (!raw) return "";
  return raw
    .replace(/<p>/gi, "\n\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<a\s+[^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/gi, (_m, href, label) =>
      label && label !== href ? `${label} (${href})` : href,
    )
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/gi, "'")
    .replace(/&#x2F;/gi, "/")
    .replace(/&quot;/gi, '"')
    .replace(/&gt;/gi, ">")
    .replace(/&lt;/gi, "<")
    .replace(/&amp;/gi, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function loadHnState(statePath = STATE_FILE): HnBridgePersistedState {
  try {
    if (fs.existsSync(statePath)) {
      const parsed = JSON.parse(fs.readFileSync(statePath, "utf8"));
      return {
        seenIds: Array.isArray(parsed?.seenIds)
          ? parsed.seenIds.filter((n: unknown) => typeof n === "number").slice(-MAX_SEEN_IDS)
          : [],
        lastPollAt: typeof parsed?.lastPollAt === "string" ? parsed.lastPollAt : null,
        forwardedCount: Number.isFinite(parsed?.forwardedCount) ? Number(parsed.forwardedCount) : 0,
        lastError: typeof parsed?.lastError === "string" ? parsed.lastError : null,
      };
    }
  } catch {
    // Fall back to fresh state.
  }
  return { seenIds: [], lastPollAt: null, forwardedCount: 0, lastError: null };
}

export function saveHnState(state: HnBridgePersistedState, statePath = STATE_FILE): void {
  try {
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    fs.writeFileSync(
      statePath,
      JSON.stringify({ ...state, seenIds: state.seenIds.slice(-MAX_SEEN_IDS) }, null, 2),
      "utf8",
    );
  } catch (err: any) {
    console.error(`${TAG} Failed to persist state:`, err?.message ?? err);
  }
}

async function fetchHnJson<T>(endpoint: string): Promise<T | null> {
  try {
    const res = await fetch(`${HN_API_BASE}/${endpoint}`);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function getConfiguredHnUser(): string {
  return (process.env.HN_WATCH_USER || DEFAULT_HN_USER).trim();
}

export function getPinnedWatchIds(): number[] {
  const raw = process.env.HN_WATCH_ITEM_IDS?.trim();
  if (!raw) return [...DEFAULT_WATCH_IDS];
  const parsed = raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  return parsed.length ? parsed : [...DEFAULT_WATCH_IDS];
}

export async function pollHackerNewsReplies(options?: {
  statePath?: string;
  hnUser?: string;
  pinnedIds?: number[];
}): Promise<{ checkedRoots: number; newReplies: number; forwarded: number; error: string | null }> {
  const statePath = options?.statePath ?? STATE_FILE;
  const hnUser = (options?.hnUser ?? getConfiguredHnUser()).toLowerCase();
  const pinnedIds = options?.pinnedIds ?? getPinnedWatchIds();
  const state = loadHnState(statePath);
  const seen = new Set<number>(state.seenIds);

  let checkedRoots = 0;
  let newReplies = 0;
  let forwarded = 0;
  let error: string | null = null;

  try {
    const userObj = await fetchHnJson<{ id?: string; submitted?: number[] }>(`user/${encodeURIComponent(hnUser)}.json`);
    const rootSet = new Set<number>(pinnedIds);
    if (Array.isArray(userObj?.submitted)) {
      for (const id of userObj.submitted.slice(0, MAX_WATCHED_ROOTS)) {
        if (Number.isInteger(id)) rootSet.add(id);
      }
    }

    const rootIds = Array.from(rootSet).slice(0, MAX_WATCHED_ROOTS);
    checkedRoots = rootIds.length;

    let fetchedCount = 0;
    const visitedInPoll = new Set<number>();

    const walkKids = async (parentItem: HnItem, threadTitle: string, rootId: number, depth: number): Promise<void> => {
      if (depth > 4 || !Array.isArray(parentItem.kids) || !parentItem.kids.length) return;
      for (const kidId of parentItem.kids) {
        if (fetchedCount >= MAX_REPLY_FETCHES_PER_POLL) return;
        if (visitedInPoll.has(kidId)) continue;
        visitedInPoll.add(kidId);
        fetchedCount++;

        const kid = await fetchHnJson<HnItem>(`item/${kidId}.json`);
        if (!kid || kid.deleted || kid.dead) continue;

        const isOwn = (kid.by ?? "").toLowerCase() === hnUser;
        if (!isOwn && !seen.has(kid.id)) {
          newReplies++;
          const body = decodeHnHtml(kid.text).slice(0, 1200) || "(no text)";
          const msg = [
            `🟠 **New Hacker News Reply** on *${threadTitle}*`,
            `**Author:** ${kid.by ?? "unknown"}`,
            "",
            `> ${body.replace(/\n/g, "\n> ")}`,
            "",
            `Reply on HN: https://news.ycombinator.com/item?id=${kid.id} · Thread: https://news.ycombinator.com/item?id=${rootId}`,
          ].join("\n");

          const sendRes = await sendDiscordDevUpdate(msg);
          if (sendRes.ok) {
            forwarded++;
            seen.add(kid.id);
          } else {
            error = sendRes.error ?? "Discord forward failed";
          }
        } else if (isOwn) {
          seen.add(kid.id);
        }

        await walkKids(kid, threadTitle, rootId, depth + 1);
      }
    };

    for (const rootId of rootIds) {
      if (fetchedCount >= MAX_REPLY_FETCHES_PER_POLL) break;
      if (visitedInPoll.has(rootId)) continue;
      visitedInPoll.add(rootId);
      fetchedCount++;

      const rootItem = await fetchHnJson<HnItem>(`item/${rootId}.json`);
      if (!rootItem || rootItem.deleted || rootItem.dead) continue;
      seen.add(rootItem.id);

      const title = rootItem.title || `HN Item #${rootItem.id}`;
      await walkKids(rootItem, title, rootItem.id, 1);
    }

    state.seenIds = Array.from(seen).slice(-MAX_SEEN_IDS);
    state.lastPollAt = new Date().toISOString();
    state.forwardedCount += forwarded;
    state.lastError = error;
    saveHnState(state, statePath);
  } catch (err: any) {
    error = err?.message ?? "HN poll failed";
    state.lastPollAt = new Date().toISOString();
    state.lastError = error;
    saveHnState(state, statePath);
  }

  return { checkedRoots, newReplies, forwarded, error };
}

// ── Background Watcher ────────────────────────────────────────────────────────
let _timer: ReturnType<typeof setInterval> | null = null;
let _running = false;
let _pollMs = DEFAULT_POLL_MS;
let _inFlight = false;

export function startHnDiscordBridge(pollMs?: number): void {
  if (_running) return;
  if (process.env.HN_BRIDGE_DISABLED === "true") {
    console.log(`${TAG} Disabled by HN_BRIDGE_DISABLED=true`);
    return;
  }
  if (!isValidDiscordWebhookUrl(process.env.DISCORD_WEBHOOK_URL)) {
    console.log(`${TAG} Skipping — DISCORD_WEBHOOK_URL not configured`);
    return;
  }

  _pollMs = pollMs ?? DEFAULT_POLL_MS;
  _running = true;
  const user = getConfiguredHnUser();
  const pinned = getPinnedWatchIds();
  console.log(`${TAG} Started — watching HN user "${user}" & pinned threads [${pinned.join(", ")}] every ${Math.round(_pollMs / 1000)}s → Discord`);

  const run = async () => {
    if (_inFlight) return;
    _inFlight = true;
    try {
      const res = await pollHackerNewsReplies();
      if (res.forwarded > 0) {
        console.log(`${TAG} Forwarded ${res.forwarded} new HN reply(ies) to Discord`);
      }
    } finally {
      _inFlight = false;
    }
  };

  run().catch((e) => console.error(`${TAG} Initial poll failed:`, e?.message ?? e));
  _timer = setInterval(() => {
    run().catch((e) => console.error(`${TAG} Poll failed:`, e?.message ?? e));
  }, _pollMs);
}

export function stopHnDiscordBridge(): void {
  _running = false;
  if (_timer) {
    clearInterval(_timer);
    _timer = null;
  }
}

export function getHnBridgeState(statePath = STATE_FILE): HnBridgeState {
  const persisted = loadHnState(statePath);
  return {
    ...persisted,
    running: _running,
    hnUser: getConfiguredHnUser(),
    watchedRootIds: getPinnedWatchIds(),
    pollMs: _pollMs,
  };
}
