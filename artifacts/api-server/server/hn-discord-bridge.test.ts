import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeHnHtml,
  loadHnState,
  pollHackerNewsReplies,
  stopHnDiscordBridge,
} from "./hn-discord-bridge";

afterEach(() => {
  stopHnDiscordBridge();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("hn-discord-bridge", () => {
  it("decodes Hacker News HTML comments cleanly", () => {
    const html = "Interesting approach.<p>Does it handle &gt;44 bits &amp; &#x27;round-trip&#x27; via <a href=\"https://wnsp.io\">wnsp.io</a>?";
    expect(decodeHnHtml(html)).toBe(
      "Interesting approach.\n\nDoes it handle >44 bits & 'round-trip' via wnsp.io (https://wnsp.io)?",
    );
  });

  it("forwards external HN replies to Discord once and skips own/deleted comments", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hn-bridge-test-"));
    const stateFile = path.join(tmpDir, "hn-state.json");
    vi.stubEnv("DISCORD_WEBHOOK_URL", "https://discord.com/api/webhooks/1450852087603789838/tok_test_123");

    const discordPosts: string[] = [];
    const items: Record<number, any> = {
      50880471: {
        id: 50880471,
        type: "story",
        by: "nexusosdaily",
        title: "Wls_spectral_gap/1 – 51-bit lossless IEEE-754 wavelength encoding",
        kids: [50880472, 50880999, 50881000],
      },
      50880472: {
        id: 50880472,
        type: "comment",
        by: "nexusosdaily",
        parent: 50880471,
        text: "Author context comment.",
      },
      50880999: {
        id: 50880999,
        type: "comment",
        by: "dev_reviewer",
        parent: 50880471,
        text: "Nice binary64 packing! How do you test round-trip determinism?",
      },
      50881000: {
        id: 50881000,
        type: "comment",
        by: "deleted_user",
        deleted: true,
      },
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/user/nexusosdaily.json")) {
          return { ok: true, status: 200, json: async () => ({ id: "nexusosdaily", submitted: [50880471] }) } as any;
        }
        const m = url.match(/\/item\/(\d+)\.json$/);
        if (m) {
          return { ok: true, status: 200, json: async () => items[Number(m[1])] ?? null } as any;
        }
        if (url.startsWith("https://discord.com/api/webhooks/")) {
          const body = JSON.parse(String(init?.body ?? "{}"));
          discordPosts.push(body.content);
          return { ok: true, status: 200, json: async () => ({ id: "discord_hn_1" }) } as any;
        }
        throw new Error(`Unexpected URL: ${url}`);
      }),
    );

    const first = await pollHackerNewsReplies({ statePath: stateFile, hnUser: "nexusosdaily", pinnedIds: [50880471] });
    expect(first).toMatchObject({ checkedRoots: 1, newReplies: 1, forwarded: 1, error: null });
    expect(discordPosts).toHaveLength(1);
    expect(discordPosts[0]).toContain("dev_reviewer");
    expect(discordPosts[0]).toContain("https://news.ycombinator.com/item?id=50880999");

    // Second poll should not duplicate the already-seen reply.
    const second = await pollHackerNewsReplies({ statePath: stateFile, hnUser: "nexusosdaily", pinnedIds: [50880471] });
    expect(second).toMatchObject({ newReplies: 0, forwarded: 0, error: null });
    expect(discordPosts).toHaveLength(1);
    expect(loadHnState(stateFile).seenIds).toContain(50880999);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
