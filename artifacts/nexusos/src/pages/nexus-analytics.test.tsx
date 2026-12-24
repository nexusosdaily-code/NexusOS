import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import NexusAnalyticsPage from "./nexus-analytics";
import {
  trafficBrowserSignal, TRAFFIC_UA_ENGINE_PRESENT, TRAFFIC_UA_ENGINE_ABSENT,
} from "@shared/traffic-browser-signal";

const state = vi.hoisted(() => ({ data: {} as any }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: state.data, isLoading: false, refetch: vi.fn(), dataUpdatedAt: 0 }),
}));

const legacy = "SyntheticBrowser/999 Gecko/1 <img src=x onerror=synthetic()>";
const values = [TRAFFIC_UA_ENGINE_PRESENT, TRAFFIC_UA_ENGINE_ABSENT, legacy, null, "", "Unknown"];

function report(metadata: boolean) {
  const rows = values.map((userAgent, i) => ({
    path: `/synthetic-${i}`, country: "ZZ", userAgent,
    ...(metadata ? { browserSignal: trafficBrowserSignal(userAgent) } : {}),
    method: "GET", statusCode: 404, isBot: false, botName: null,
    createdAt: "2026-01-01T00:00:00Z",
  }));
  return {
    totalHits: 6, humanHits: 6, botHits: 0,
    topPages: [{ path: "/synthetic", hits: 6, humans: 6, bots: 0 }],
    topBots: [], countries: [], seoIssues: [], blockedReferrers: [], blockedHits: 0,
    recentHits: rows,
    threats: rows.map(row => ({
      ...row, botName: "HONEYPOT:Synthetic", hits: 1,
      firstSeen: row.createdAt, lastSeen: row.createdAt,
    })),
    threatSummary: { totalProbes: 6, uniquePaths: 6, countriesProbing: 1, uniqueIps: 1 },
  };
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("traffic report browser-signal rendering with synthetic fixtures only", () => {
  it.each([
    ["Live Feed", true], ["Live Feed", false], ["⚠ Threats", true], ["⚠ Threats", false],
  ])("shows minimised and historical rows in %s (metadata=%s)", (tab, metadata) => {
    const fetch = vi.fn(() => { throw new Error("Real requests forbidden in fixture"); });
    vi.stubGlobal("fetch", fetch);
    state.data = report(metadata);
    const before = JSON.stringify(state.data);
    const { container } = render(<NexusAnalyticsPage />);
    fireEvent.click(screen.getByRole("button", { name: tab }));
    expect(screen.getByText("Engine token present (minimised)")).toBeInTheDocument();
    expect(screen.getByText("No engine token (minimised)")).toBeInTheDocument();
    expect(screen.getByText("Historical UA sample (untrusted)")).toBeInTheDocument();
    expect(screen.getByText(legacy)).toBeInTheDocument();
    expect(screen.getAllByText("Browser signal unavailable")).toHaveLength(3);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).not.toContain(TRAFFIC_UA_ENGINE_PRESENT);
    expect(container.textContent).not.toContain(TRAFFIC_UA_ENGINE_ABSENT);
    expect(container.textContent).toContain("compatibility sentinel, not an actual Gecko browser identification");
    expect(container.textContent).toContain("not verified browser families or proof of a human");
    expect(screen.queryByText("Human")).not.toBeInTheDocument();
    expect(screen.queryByText("Human Visits")).not.toBeInTheDocument();
    expect(screen.getByText("Not flagged as bot")).toBeInTheDocument();
    expect(JSON.stringify(state.data)).toBe(before);
    expect(fetch).not.toHaveBeenCalled();
  });
});
