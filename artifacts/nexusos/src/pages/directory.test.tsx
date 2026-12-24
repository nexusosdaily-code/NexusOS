import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DirectoryPage from "./directory";

const SEVEN_USERS = [
  {
    username: "Nexus",
    role: "admin",
    createdAt: "2026-01-01T00:00:00.000Z",
    wallet: { address: "NXT-NEXUS-01" },
    spectral: { psi: "Ψ(52,3,V)", wdm: 52, oam: 3, pol: "V", nm: 586.8, band: "SYSTEM" },
  },
  {
    username: "test",
    role: "ai_agent",
    createdAt: "2026-01-02T00:00:00.000Z",
    wallet: { address: "NXT-TEST-02" },
    spectral: { psi: "Ψ(52,20,H)", wdm: 52, oam: 20, pol: "H", nm: 542.5, band: "SYSTEM" },
  },
  {
    username: "sample@bz",
    role: "user",
    createdAt: "2026-01-03T00:00:00.000Z",
    wallet: { address: "NXT-CRUSTY-03" },
    spectral: { psi: "Ψ(11,8,H)", wdm: 11, oam: 8, pol: "H", nm: 397.3, band: "SYSTEM" },
  },
  {
    username: "sample.person@example.com",
    role: "user",
    createdAt: "2026-01-04T00:00:00.000Z",
    wallet: { address: "NXT-TEMA-04" },
    spectral: { psi: "Ψ(11,34,H)", wdm: 11, oam: 34, pol: "H", nm: 397.3, band: "SYSTEM" },
  },
  {
    username: "SampleKernel",
    role: "user",
    createdAt: "2026-01-05T00:00:00.000Z",
    wallet: { address: "NXT-SHAZ-05" },
    spectral: { psi: "Ψ(94,27,V)", wdm: 94, oam: 27, pol: "V", nm: 527.5, band: "KERNEL" },
  },
  {
    username: "SampleUser",
    role: "user",
    createdAt: "2026-01-06T00:00:00.000Z",
    wallet: { address: "NXT-ROONEY-06" },
    spectral: { psi: "Ψ(145,4,V)", wdm: 145, oam: 4, pol: "V", nm: 607.5, band: "USER" },
  },
  {
    username: "samplecrab",
    role: "user",
    createdAt: "2026-01-07T00:00:00.000Z",
    wallet: { address: "NXT-CRAB-07" },
    spectral: { psi: "Ψ(221,32,H)", wdm: 221, oam: 32, pol: "H", nm: 726.7, band: "GUEST" },
  },
];

let client: QueryClient;

function renderPage() {
  return render(
    <QueryClientProvider client={client}>
      <DirectoryPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  window.history.replaceState({}, "", "/directory");
});

afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
});

describe("DirectoryPage", () => {
  it("shows accurate authority-band summary counts summing to total and filters by band", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ users: SEVEN_USERS, total: SEVEN_USERS.length }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("card-user-Nexus")).toBeTruthy();
    });

    // Summary tiles must sum to 7 (4 SYSTEM + 1 KERNEL + 1 USER + 1 GUEST)
    expect(screen.getByTestId("band-summary-SYSTEM").textContent).toContain("4");
    expect(screen.getByTestId("band-summary-KERNEL").textContent).toContain("1");
    expect(screen.getByTestId("band-summary-USER").textContent).toContain("1");
    expect(screen.getByTestId("band-summary-GUEST").textContent).toContain("1");

    // Filter chips display non-zero counts
    expect(screen.getByTestId("filter-band-ALL").textContent).toContain("(7)");
    expect(screen.getByTestId("filter-band-SYSTEM").textContent).toContain("(4)");
    expect(screen.getByTestId("filter-band-KERNEL").textContent).toContain("(1)");
    expect(screen.getByTestId("filter-band-USER").textContent).toContain("(1)");
    expect(screen.getByTestId("filter-band-GUEST").textContent).toContain("(1)");

    // Clicking KERNEL filters to SampleKernel only
    fireEvent.click(screen.getByTestId("filter-band-KERNEL"));
    expect(screen.getByTestId("card-user-SampleKernel")).toBeTruthy();
    expect(screen.queryByTestId("card-user-Nexus")).toBeNull();
    expect(screen.queryByTestId("card-user-samplecrab")).toBeNull();

    // Clicking USER filters to SampleUser only
    fireEvent.click(screen.getByTestId("filter-band-USER"));
    expect(screen.getByTestId("card-user-SampleUser")).toBeTruthy();
    expect(screen.queryByTestId("card-user-SampleKernel")).toBeNull();

    // Clicking GUEST filters to samplecrab only
    fireEvent.click(screen.getByTestId("filter-band-GUEST"));
    expect(screen.getByTestId("card-user-samplecrab")).toBeTruthy();
    expect(screen.queryByTestId("card-user-SampleUser")).toBeNull();

    // Clicking SYSTEM shows all 4 SYSTEM identities
    fireEvent.click(screen.getByTestId("filter-band-SYSTEM"));
    expect(screen.getByTestId("card-user-Nexus")).toBeTruthy();
    expect(screen.getByTestId("card-user-test")).toBeTruthy();
    expect(screen.getByTestId("card-user-sample@bz")).toBeTruthy();
    expect(screen.getByTestId("card-user-sample.person@example.com")).toBeTruthy();
    expect(screen.queryByTestId("card-user-samplecrab")).toBeNull();

    // Clicking ALL restores all 7 identities
    fireEvent.click(screen.getByTestId("filter-band-ALL"));
    expect(screen.getByTestId("card-user-Nexus")).toBeTruthy();
    expect(screen.getByTestId("card-user-SampleKernel")).toBeTruthy();
    expect(screen.getByTestId("card-user-SampleUser")).toBeTruthy();
    expect(screen.getByTestId("card-user-samplecrab")).toBeTruthy();
  });

  it("maps legacy spectral colour labels to authority bands as a defensive fallback", async () => {
    const legacyUsers = [
      {
        username: "violetUser",
        role: "user",
        createdAt: "2026-01-01T00:00:00.000Z",
        wallet: null,
        spectral: { psi: "Ψ(10,1,H)", wdm: 10, oam: 1, pol: "H", nm: 410, band: "VIOLET" },
      },
      {
        username: "greenUser",
        role: "user",
        createdAt: "2026-01-02T00:00:00.000Z",
        wallet: null,
        spectral: { psi: "Ψ(45,2,V)", wdm: 45, oam: 2, pol: "V", nm: 550, band: "GREEN" },
      },
      {
        username: "redUser",
        role: "user",
        createdAt: "2026-01-03T00:00:00.000Z",
        wallet: null,
        spectral: { psi: "Ψ(80,3,H)", wdm: 80, oam: 3, pol: "H", nm: 680, band: "RED" },
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ users: legacyUsers, total: legacyUsers.length }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("card-user-violetUser")).toBeTruthy();
    });

    expect(screen.getByTestId("band-summary-SYSTEM").textContent).toContain("1");
    expect(screen.getByTestId("band-summary-USER").textContent).toContain("1");
    expect(screen.getByTestId("band-summary-GUEST").textContent).toContain("1");

    fireEvent.click(screen.getByTestId("filter-band-USER"));
    expect(screen.getByTestId("card-user-greenUser")).toBeTruthy();
    expect(screen.queryByTestId("card-user-violetUser")).toBeNull();
  });
});
