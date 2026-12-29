/**
 * Synthetic Telegram transport: no real bot, DB, headers or HTTP calls.
 * Raw HTML/truncation expectations are intentionally replaced: alert values
 * are now opaque, even when this public entry point is called with raw input.
 */
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { probeBlockValue } from "./probe-privacy";
import { PENDING_PROBE_ALERT_CAPACITY as CAPACITY, PENDING_PROBE_ALERT_TTL_MS as TTL } from "./pending-probe-alerts";

vi.mock("telegraf", () => ({ Telegraf: class {} }));
const mockFetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
vi.stubGlobal("fetch", mockFetch);
const { save, invalidate } = vi.hoisted(() => ({
  save: vi.fn().mockResolvedValue(undefined),
  invalidate: vi.fn(),
}));
vi.mock("./db", () => ({ db: { insert: () => ({ values: save }) } }));
vi.mock("@shared/schema", () => ({ dynamicBlocks: {} }));
vi.mock("./traffic-logger", () => ({ invalidateDynamicBlockCache: invalidate }));
import { sendProbeAlert, _pendingProbeBlocks, _handleProbeBlockCallback } from "./telegram-bot";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "fixture-token");
  vi.stubEnv("TELEGRAM_ADMIN_ID", "123456789");
  _pendingProbeBlocks.clear();
  save.mockResolvedValue(undefined);
  mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) });
});

describe("block callbacks retain only opaque matching evidence", () => {
  const raw = "https://FixtureUser:FixturePassword@external.invalid/FixturePrivate?token=FixtureQuery#FixtureFragment";
  async function context(sender = 123456789) {
    await sendProbeAlert("referer", raw, 6);
    const id = [..._pendingProbeBlocks.keys()][0];
    return {
      from: { id: sender }, match: ["blk_" + id, id],
      callbackQuery: { message: { text: raw + "<script>FixtureCallback</script>" } },
      answerCbQuery: vi.fn().mockResolvedValue(undefined),
      editMessageText: vi.fn().mockResolvedValue(undefined),
    };
  }
  it("saves a versioned block, invalidates matching cache and never echoes external message text", async () => {
    const ctx = await context();
    await _handleProbeBlockCallback(ctx);
    await new Promise<void>(r => setImmediate(r));
    expect(save).toHaveBeenCalledExactlyOnceWith({
      field: "referer:v1", value: probeBlockValue("referer", raw), label: "Dynamic-Block-referer",
    });
    expect(invalidate).toHaveBeenCalledOnce();
    expect(JSON.stringify([save.mock.calls, ctx.editMessageText.mock.calls, ctx.answerCbQuery.mock.calls])).not.toMatch(/Fixture|external\.invalid/);
    expect(_pendingProbeBlocks.size).toBe(0);
  });
  it("does not consume the token or write a block for another sender", async () => {
    const ctx = await context(999);
    await _handleProbeBlockCallback(ctx);
    expect(save).not.toHaveBeenCalled();
    expect(_pendingProbeBlocks.size).toBe(1);
    expect(ctx.answerCbQuery).toHaveBeenCalledWith("⛔ Unauthorized.");
  });
  it("does not leak a database error containing the original URL", async () => {
    const ctx = await context();
    save.mockRejectedValueOnce(new Error(raw));
    await _handleProbeBlockCallback(ctx);
    expect(JSON.stringify(ctx.answerCbQuery.mock.calls)).not.toMatch(/Fixture|external\.invalid/);
    expect(ctx.editMessageText).not.toHaveBeenCalled();
  });
  it("does not repeat a processed block", async () => {
    const ctx = await context();
    await _handleProbeBlockCallback(ctx);
    await _handleProbeBlockCallback(ctx);
    expect(save).toHaveBeenCalledOnce();
    expect(ctx.answerCbQuery).toHaveBeenLastCalledWith("⚠️ Already processed or expired.");
  });
  it("expires pending opaque values after 24 hours", async () => {
    vi.useFakeTimers();
    try {
      await context();
      expect(_pendingProbeBlocks.size).toBe(1);
      vi.advanceTimersByTime(24 * 60 * 60 * 1000);
      expect(_pendingProbeBlocks.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
afterEach(() => {
  _pendingProbeBlocks.clear();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("bounded pending callback lifecycle (synthetic clock and services)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-01T00:00:00Z"));
  });

  function callback(id: string, sender: number | undefined = 123456789) {
    return {
      from: sender === undefined ? undefined : { id: sender },
      match: ["blk_" + id, id],
      // A callback's external text must never determine what is blocked.
      callbackQuery: { message: { text: "Forged identity" } },
      answerCbQuery: vi.fn().mockResolvedValue(undefined),
      editMessageText: vi.fn().mockResolvedValue(undefined),
    };
  }

  async function emit(n: number, field: "referer" | "ua" = "ua") {
    await sendProbeAlert(field, `synthetic-identity-${n}`, 6);
    const body = JSON.parse(mockFetch.mock.lastCall![1].body);
    return body.reply_markup.inline_keyboard[0][0].callback_data.slice(4) as string;
  }

  it("bounds distinct alerts and timers through repeated overflow, evicting FIFO without changing matching", async () => {
    const ids: string[] = [];
    for (let n = 0; n < CAPACITY * 2 + 3; n++) {
      ids.push(await emit(n, n % 2 ? "referer" : "ua"));
      expect(_pendingProbeBlocks.size).toBe(Math.min(n + 1, CAPACITY));
      expect(vi.getTimerCount()).toBe(1);
    }
    expect(new Set(ids).size).toBe(ids.length);
    const oldestRetained = ids.length - CAPACITY;
    expect([..._pendingProbeBlocks.keys()]).toEqual(ids.slice(oldestRetained));
    for (const id of [ids[0], ids[oldestRetained - 1]]) {
      const ctx = callback(id);
      await _handleProbeBlockCallback(ctx);
      expect(ctx.answerCbQuery).toHaveBeenCalledWith("⚠️ Already processed or expired.");
    }
    expect(save).not.toHaveBeenCalled();
    const ctx = callback(ids[oldestRetained]);
    await _handleProbeBlockCallback(ctx);
    expect(save).toHaveBeenCalledExactlyOnceWith({
      field: "referer:v1",
      value: probeBlockValue("referer", `synthetic-identity-${oldestRetained}`),
      label: "Dynamic-Block-referer",
    });
    await _handleProbeBlockCallback(ctx);
    expect(save).toHaveBeenCalledOnce();
    expect(ctx.answerCbQuery).toHaveBeenLastCalledWith("⚠️ Already processed or expired.");
  });

  it("expires idle entries at their individual deadlines and releases the shared timer", async () => {
    const first = await emit(1);
    await vi.advanceTimersByTimeAsync(1_000);
    const second = await emit(2);
    await vi.advanceTimersByTimeAsync(TTL - 1_001);
    expect([..._pendingProbeBlocks.keys()]).toEqual([first, second]);
    await vi.advanceTimersByTimeAsync(1);
    expect([..._pendingProbeBlocks.keys()]).toEqual([second]);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(_pendingProbeBlocks.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("accepts a callback 1 ms before expiry but rejects the exact deadline even if the timer has not run", async () => {
    const first = await emit(1);
    const second = await emit(2);
    const start = Date.now();
    vi.setSystemTime(start + TTL - 1); // Deliberately do not dispatch timers.
    await _handleProbeBlockCallback(callback(first));
    expect(save).toHaveBeenCalledOnce();
    vi.setSystemTime(start + TTL);
    const ctx = callback(second);
    await _handleProbeBlockCallback(ctx);
    expect(ctx.answerCbQuery).toHaveBeenCalledWith("⚠️ Already processed or expired.");
    expect(save).toHaveBeenCalledOnce();
    expect(_pendingProbeBlocks.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("prunes expired entries before capacity eviction even when timer delivery is delayed", async () => {
    for (let n = 0; n < CAPACITY; n++) await emit(n);
    vi.setSystemTime(Date.now() + TTL);
    const fresh = await emit(CAPACITY);
    expect([..._pendingProbeBlocks.keys()]).toEqual([fresh]);
    expect(vi.getTimerCount()).toBe(1);
    await _handleProbeBlockCallback(callback(fresh));
    expect(save).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not consume active buttons for unauthorised or missing senders/admin configuration", async () => {
    const id = await emit(1);
    for (const ctx of [callback(id, 999), { ...callback(id), from: undefined }]) {
      await _handleProbeBlockCallback(ctx);
      expect(ctx.answerCbQuery).toHaveBeenCalledWith("⛔ Unauthorized.");
    }
    vi.stubEnv("TELEGRAM_ADMIN_ID", "");
    const ctx = callback(id);
    await _handleProbeBlockCallback(ctx);
    expect(ctx.answerCbQuery).toHaveBeenCalledWith("⛔ Unauthorized.");
    expect([..._pendingProbeBlocks.keys()]).toEqual([id]);
    expect(save).not.toHaveBeenCalled();
    vi.stubEnv("TELEGRAM_ADMIN_ID", "123456789");
    await _handleProbeBlockCallback(callback(id));
    expect(save).toHaveBeenCalledOnce();
  });

  it("claims an active callback once before async persistence, even while new alerts overflow", async () => {
    let finish!: () => void;
    save.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const id = await emit(1, "referer");
    const ctx = callback(id);
    const active = _handleProbeBlockCallback(ctx);
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    for (let n = 2; n < CAPACITY + 3; n++) await emit(n);
    const replay = callback(id);
    await _handleProbeBlockCallback(replay);
    expect(replay.answerCbQuery).toHaveBeenCalledWith("⚠️ Already processed or expired.");
    finish();
    await active;
    expect(ctx.answerCbQuery).toHaveBeenCalledWith("✅ Blocked!");
    expect(save).toHaveBeenCalledExactlyOnceWith({
      field: "referer:v1",
      value: probeBlockValue("referer", "synthetic-identity-1"),
      label: "Dynamic-Block-referer",
    });
    expect(_pendingProbeBlocks.size).toBe(CAPACITY);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("does not retain failed sends or allocate pending state when delivery is unconfigured", async () => {
    mockFetch.mockRejectedValueOnce(new Error("synthetic network failure"));
    await sendProbeAlert("ua", "synthetic-1", 6);
    mockFetch.mockResolvedValueOnce({ ok: false });
    await sendProbeAlert("ua", "synthetic-2", 6);
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    await sendProbeAlert("ua", "synthetic-3", 6);
    expect(_pendingProbeBlocks.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("releases timers on clear and fails closed after a module restart without aliasing old buttons", async () => {
    const oldId = await emit(1);
    _pendingProbeBlocks.clear(); // Process shutdown drops all local memory.
    expect(vi.getTimerCount()).toBe(0);
    vi.resetModules();
    const restarted = await import("./telegram-bot");
    try {
      expect(restarted._pendingProbeBlocks.size).toBe(0);
      await restarted.sendProbeAlert("ua", "synthetic-identity-2", 6);
      const [newId] = restarted._pendingProbeBlocks.keys();
      expect(newId).not.toBe(oldId);
      const stale = callback(oldId);
      await restarted._handleProbeBlockCallback(stale);
      expect(stale.answerCbQuery).toHaveBeenCalledWith("⚠️ Already processed or expired.");
      expect(save).not.toHaveBeenCalled();
      await restarted._handleProbeBlockCallback(callback(newId));
      expect(save).toHaveBeenCalledExactlyOnceWith({
        field: "ua:v1", value: probeBlockValue("ua", "synthetic-identity-2"), label: "Dynamic-Block-ua",
      });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      restarted._pendingProbeBlocks.clear();
    }
  });
});

describe("probe alerts: prospective minimisation at the transport boundary", () => {
  const fixtures = [
    "https://FixtureUser:FixturePassword@external.invalid/private/FixtureFile?token=FixtureQuery#FixtureFragment",
    "https://external.invalid/<script>FixtureScript</script>?a=1&b=2",
    "https://external.invalid/foo>FixtureBar",
    "not a URL <FixtureInvalid>&token=FixtureSecret",
    "https://external.invalid/" + "FixtureLongPath".repeat(100),
    "https://external.invalid/",
    "A".repeat(300),
    "B".repeat(400),
    "D".repeat(300) + "<FixtureTail>",
    "E".repeat(5) + "<FixtureHead>" + "F".repeat(400),
    "EvilUA/<script>FixtureXss</script>/99",
    "MyUA/1.0 (FixtureTrack&trace=1)",
    "G".repeat(300) + "H".repeat(100),
    "I".repeat(299) + "<" + "J".repeat(100),
    "pb1:ua:" + "a".repeat(64),
  ];
  for (const field of ["referer", "ua"] as const) {
    it.each(fixtures)(`${field}: emits only a fixed-format identity for %s`, async (raw) => {
      await sendProbeAlert(field, raw, 6);
      expect(mockFetch).toHaveBeenCalledOnce();
      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.parse_mode).toBe("HTML");
      expect(body.chat_id).toBe("123456789");
      expect(body.text).toContain(field === "referer" ? "Referer" : "User-Agent");
      expect(body.text).toContain("<b>Hits (probe window):</b> 6");
      const value = body.text.match(/<code>(.*?)<\/code>/)[1];
      expect(value).toBe(probeBlockValue(field, raw));
      expect(value.length).toBeLessThanOrEqual(141);
      expect(body.text).not.toContain(raw);
      expect(body.text).not.toMatch(/Fixture|<script>|&trace=1/);
      const callback = body.reply_markup.inline_keyboard[0][0].callback_data;
      expect(callback).toMatch(/^blk_[a-z0-9]+$/);
      expect(callback.length).toBeLessThanOrEqual(64);
      expect([..._pendingProbeBlocks.values()]).toEqual([
        { field, value: probeBlockValue(field, raw) },
      ]);
    });
  }

  it("accepts a validated internal identity without hashing it again", async () => {
    const blockValue = probeBlockValue("referer", fixtures[0]);
    await sendProbeAlert("referer", { blockValue }, 7);
    expect(JSON.parse(mockFetch.mock.calls[0][1].body).text).toContain(blockValue);
  });
  it.each(["<script>private</script>", "pb1:ua:invalid"])("rejects malformed internal identities: %s", async (blockValue) => {
    await expect(sendProbeAlert("ua", { blockValue }, 6)).rejects.toThrow("Invalid probe alert identity");
    expect(mockFetch).not.toHaveBeenCalled();
    expect(_pendingProbeBlocks.size).toBe(0);
  });
  it.each(["TELEGRAM_BOT_TOKEN", "TELEGRAM_ADMIN_ID"])("does not send or retain pending state without %s", async (name) => {
    vi.stubEnv(name, "");
    await sendProbeAlert("referer", fixtures[0], 6);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(_pendingProbeBlocks.size).toBe(0);
  });
});
