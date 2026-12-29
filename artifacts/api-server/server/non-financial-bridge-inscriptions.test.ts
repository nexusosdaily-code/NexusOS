/**
 * non-financial-bridge-inscriptions.test.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Spectral records, AI agent actions, and campaigns are not financial records,
 * so their BTC bridge events queued for Bitcoin inscription must not carry
 * wallet addresses, usernames, user IDs, or caller-supplied triggeredBy values.
 * Synthetic data only — no database access.
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import {
  btcBridge,
  buildSpectralRecordEvent,
  buildAgentActionEvent,
  buildCampaignEvent,
  buildInscriptionContent,
} from "./btc-bridge-service";

const SYNTHETIC = {
  userId: "synthetic-user-9b4c",
  username: "synthetic_caller_handle",
  wallet: "bc1qsyntheticnonfinancialwalletxxxxxxxxxxx",
  email: "synthetic-owner@example.invalid",
  contentHash: "a".repeat(64),
};

afterEach(() => vi.restoreAllMocks());

describe("SPECTRAL_RECORD bridge event", () => {
  it("contains only spectral record metadata with fixed triggeredBy", () => {
    const event = buildSpectralRecordEvent({
      id: 42,
      label: "Private spectral record",
      psiChannel: "Ψ(20,11,H)",
      band: "CORE",
      wavelengthNm: "550.25",
      contentHash: SYNTHETIC.contentHash,
    });
    expect(event).toEqual({
      type: "SPECTRAL_RECORD",
      ref: "spectral-42",
      triggeredBy: "spectral-db",
      data: {
        record_id: 42,
        label: "Private spectral record",
        psi_channel: "Ψ(20,11,H)",
        band: "CORE",
        wavelength: "550.2500 nm",
        content_hash: SYNTHETIC.contentHash,
        layer: "NexusOS Spectral Database",
      },
    });
  });

  it("drops wallet and identity fields even if a caller passes them", async () => {
    const queued: unknown[] = [];
    vi.spyOn(btcBridge, "queueEvent").mockImplementation(async (e) => {
      queued.push(e);
      return { id: 1, content: "", psi: "" };
    });

    await btcBridge.triggerFromSpectralRecord({
      id: 42,
      label: "Private spectral record",
      psiChannel: "Ψ(20,11,H)",
      band: "CORE",
      wavelengthNm: "550",
      contentHash: SYNTHETIC.contentHash,
      ...({
        walletAddress: SYNTHETIC.wallet,
        triggeredBy: SYNTHETIC.username,
        username: SYNTHETIC.username,
        userId: SYNTHETIC.userId,
      } as object),
    });

    expect(queued).toHaveLength(1);
    const serialised = JSON.stringify(queued[0]);
    const content = buildInscriptionContent(queued[0] as any);
    for (const secret of [SYNTHETIC.userId, SYNTHETIC.username, SYNTHETIC.wallet]) {
      expect(serialised).not.toContain(secret);
      expect(content).not.toContain(secret);
    }
    expect(Object.keys((queued[0] as any).data).sort()).toEqual([
      "band",
      "content_hash",
      "label",
      "layer",
      "psi_channel",
      "record_id",
      "wavelength",
    ]);
  });

  it("route hook in routes.ts passes no walletAddress, triggeredBy, username or user", () => {
    const src = readFileSync(join(__dirname, "routes.ts"), "utf8");
    const start = src.indexOf("btcBridge.triggerFromSpectralRecord(");
    expect(start).toBeGreaterThan(-1);
    const call = src.slice(start, src.indexOf("})", start));
    expect(call).toContain("contentHash");
    for (const forbidden of ["walletAddress", "triggeredBy", "username", "user?.", "user!."]) {
      expect(call).not.toContain(forbidden);
    }
  });
});

describe("AGENT_ACTION bridge event", () => {
  it("uses fixed ai-kernel trigger and preserves benign metrics such as wallet_count", () => {
    const event = buildAgentActionEvent(
      {
        agentId: "watchdog_daemon",
        agentName: "Watchdog Daemon",
        action: "Scanned 12 wallets",
        psiChannel: "Ψ(95,10,V)",
        data: { anomalies_fixed: 0, wallet_count: 12, layer: "NexusOS Watchdog" },
      },
      1700000000000,
    );
    expect(event).toEqual({
      type: "AGENT_ACTION",
      ref: "agent-watchdog_daemon-1700000000000",
      triggeredBy: "ai-kernel",
      data: {
        anomalies_fixed: 0,
        wallet_count: 12,
        agent_id: "watchdog_daemon",
        agent_name: "Watchdog Daemon",
        action: "Scanned 12 wallets",
        psi_channel: "Ψ(95,10,V)",
        layer: "NexusOS Watchdog",
      },
    });
  });

  it("drops wallet and identity fields passed at top level or inside data", async () => {
    const queued: unknown[] = [];
    vi.spyOn(btcBridge, "queueEvent").mockImplementation(async (e) => {
      queued.push(e);
      return { id: 2, content: "", psi: "" };
    });

    await btcBridge.triggerFromAgentAction({
      agentId: "auth_gateway",
      agentName: "Auth Gateway",
      action: "Assigned spectral channels to 3 user(s)",
      psiChannel: "Ψ(110,15,H)",
      data: {
        channels_assigned: 3,
        wallet: SYNTHETIC.wallet,
        walletAddress: SYNTHETIC.wallet,
        wallet_address: SYNTHETIC.wallet,
        username: SYNTHETIC.username,
        userId: SYNTHETIC.userId,
        user_id: SYNTHETIC.userId,
        ownerId: SYNTHETIC.userId,
        triggeredBy: SYNTHETIC.username,
        email: SYNTHETIC.email,
      },
      ...({
        walletAddress: SYNTHETIC.wallet,
        triggeredBy: SYNTHETIC.username,
      } as object),
    });

    expect(queued).toHaveLength(1);
    const serialised = JSON.stringify(queued[0]);
    const content = buildInscriptionContent(queued[0] as any);
    for (const secret of [SYNTHETIC.userId, SYNTHETIC.username, SYNTHETIC.wallet, SYNTHETIC.email]) {
      expect(serialised).not.toContain(secret);
      expect(content).not.toContain(secret);
    }
    expect((queued[0] as any).triggeredBy).toBe("ai-kernel");
    expect((queued[0] as any).data.channels_assigned).toBe(3);
  });

  it("kernel_agents.ts callers pass no walletAddress, triggeredBy, username or userId", () => {
    const src = readFileSync(join(__dirname, "kernel_agents.ts"), "utf8");
    const matches = [...src.matchAll(/btcBridge\.triggerFromAgentAction\(/g)];
    expect(matches.length).toBeGreaterThanOrEqual(2);
    for (const match of matches) {
      const start = match.index!;
      const call = src.slice(start, src.indexOf("}).catch", start));
      for (const forbidden of ["walletAddress", "triggeredBy", "username", "userId"]) {
        expect(call).not.toContain(forbidden);
      }
    }
  });
});

describe("CAMPAIGN bridge event", () => {
  it("contains only campaign fields with fixed wnsp.io trigger", () => {
    const event = buildCampaignEvent({
      id: "camp-001",
      name: "Wavelength Protocol Launch",
      type: "CAMPAIGN_MILESTONE",
      milestone: "100 nodes",
    });
    expect(event).toEqual({
      type: "CAMPAIGN_MILESTONE",
      ref: "campaign-camp-001",
      triggeredBy: "wnsp.io",
      data: {
        campaign_id: "camp-001",
        campaign_name: "Wavelength Protocol Launch",
        milestone: "100 nodes",
        platform: "wnsp.io",
        org: "wnsp.io",
      },
    });
  });

  it("drops wallet and identity fields even if a caller passes them", async () => {
    const queued: unknown[] = [];
    vi.spyOn(btcBridge, "queueEvent").mockImplementation(async (e) => {
      queued.push(e);
      return { id: 3, content: "", psi: "" };
    });

    await btcBridge.triggerFromCampaign({
      id: "camp-002",
      name: "Synthetic Campaign",
      type: "CAMPAIGN_LAUNCH",
      ...({
        walletAddress: SYNTHETIC.wallet,
        triggeredBy: SYNTHETIC.username,
        username: SYNTHETIC.username,
        userId: SYNTHETIC.userId,
      } as object),
    });

    expect(queued).toHaveLength(1);
    const serialised = JSON.stringify(queued[0]);
    const content = buildInscriptionContent(queued[0] as any);
    for (const secret of [SYNTHETIC.userId, SYNTHETIC.username, SYNTHETIC.wallet]) {
      expect(serialised).not.toContain(secret);
      expect(content).not.toContain(secret);
    }
    expect(Object.keys((queued[0] as any).data).sort()).toEqual([
      "campaign_id",
      "campaign_name",
      "milestone",
      "org",
      "platform",
    ]);
  });

  it("routes.ts has no campaign bridge call passing wallet or user identity", () => {
    const src = readFileSync(join(__dirname, "routes.ts"), "utf8");
    const matches = [...src.matchAll(/btcBridge\.triggerFromCampaign\(/g)];
    for (const match of matches) {
      const start = match.index!;
      const call = src.slice(start, src.indexOf("})", start));
      for (const forbidden of ["walletAddress", "triggeredBy", "username", "user?.", "user!."]) {
        expect(call).not.toContain(forbidden);
      }
    }
  });
});
