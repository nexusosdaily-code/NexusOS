import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  publishToNostr: vi.fn(async () => ({ id: "nostr_evt_123", relays: ["wss://relay.damus.io"] })),
}));

vi.mock("./nostr-service", () => ({
  publishToNostr: mocks.publishToNostr,
}));

import {
  DEV_UPDATE_DISPATCHES,
  TELEGRAM_COMMUNITY_CHAT_ID,
  fireNextScheduledDevUpdate,
  isValidDiscordWebhookUrl,
  loadPersistedState,
  publishDevUpdate,
  sendDiscordDevUpdate,
  sendTelegramDevUpdate,
  stopDevUpdatesScheduler,
} from "./dev-updates-bridge";

afterEach(() => {
  stopDevUpdatesScheduler();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  mocks.publishToNostr.mockClear();
});

describe("dev-updates-bridge", () => {
  it("validates Discord webhook URLs strictly and never leaks them on failure", async () => {
    expect(isValidDiscordWebhookUrl("https://discord.com/api/webhooks/12345/abcdef_123")).toBe(true);
    expect(isValidDiscordWebhookUrl("https://evil.example/api/webhooks/12345/abcdef")).toBe(false);
    expect(isValidDiscordWebhookUrl("http://discord.com/api/webhooks/12345/abcdef")).toBe(false);

    vi.stubEnv("DISCORD_WEBHOOK_URL", "https://evil.example/secret-token");
    const res = await sendDiscordDevUpdate("hello");
    expect(res.ok).toBe(false);
    expect(res.error).not.toContain("secret-token");
  });

  it("sends to Discord webhook, Telegram numeric channel -1002572762871, and Nostr with provider readback", async () => {
    vi.stubEnv("DISCORD_WEBHOOK_URL", "https://discord.com/api/webhooks/1450852087603789838/tok_test_123");
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "bot_token_test");
    vi.stubEnv("NOSTR_NSEC", "nsec1test");

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://discord.com/api/webhooks/")) {
        expect(url).toContain("wait=true");
        return { ok: true, status: 200, json: async () => ({ id: "discord_msg_99" }) } as any;
      }
      if (url.startsWith("https://api.telegram.org/bot")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        expect(body.chat_id).toBe(TELEGRAM_COMMUNITY_CHAT_ID);
        return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 777 } }) } as any;
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const report = await publishDevUpdate({
      dispatchId: "wls-spectral-gap-v2-hub",
      channels: ["discord", "telegram", "nostr"],
    });

    expect(report.discord).toEqual({ ok: true, id: "discord_msg_99" });
    expect(report.telegram).toEqual({ ok: true, id: "777" });
    expect(report.nostr).toEqual({ ok: true, id: "nostr_evt_123", relays: 1 });
    expect(mocks.publishToNostr).toHaveBeenCalledTimes(1);
  });

  it("rotates and persists nextIndex across scheduled ticks without repeating", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dev-updates-test-"));
    const stateFile = path.join(tmpDir, "state.json");
    vi.stubEnv("DISCORD_WEBHOOK_URL", "https://discord.com/api/webhooks/1450852087603789838/tok_test_123");
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    vi.stubEnv("NOSTR_NSEC", "");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ id: "msg_1" }) } as any)),
    );

    const first = await fireNextScheduledDevUpdate(stateFile);
    const second = await fireNextScheduledDevUpdate(stateFile);
    expect(first?.dispatchId).toBe(DEV_UPDATE_DISPATCHES[0].id);
    expect(second?.dispatchId).toBe(DEV_UPDATE_DISPATCHES[1].id);
    expect(loadPersistedState(stateFile).nextIndex).toBe(2);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("keeps all 10 dispatches grounded on wnsp.io with zero APY or hardware-fundraising hype", () => {
    expect(DEV_UPDATE_DISPATCHES.length).toBeGreaterThanOrEqual(8);
    const ids = new Set(DEV_UPDATE_DISPATCHES.map((d) => d.id));
    expect(ids.size).toBe(DEV_UPDATE_DISPATCHES.length);
    for (const d of DEV_UPDATE_DISPATCHES) {
      const combined = `${d.discordContent}\n${d.telegramHtml}\n${d.nostrText}\n${d.redditMarkdown}\n${d.quoraAnswer}`;
      expect(combined).toContain("wnsp.io");
      expect(combined).not.toContain("wnsp.tech");
      expect(combined).not.toMatch(/420%|buy NXT|APY/i);
    }
  });

  it("returns a clean error when Telegram token is missing", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    const res = await sendTelegramDevUpdate("hi");
    expect(res.ok).toBe(false);
    expect(res.error).toContain("TELEGRAM_BOT_TOKEN");
  });
});
