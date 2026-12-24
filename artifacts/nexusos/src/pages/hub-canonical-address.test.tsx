import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getQueryFn } from "@/lib/queryClient";
import HubPage from "./hub";

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    user: { id: "test-account", username: "Example", spectralWdm: 42, spectralOam: 18, spectralPol: "H" },
    isLoading: false,
    logout: vi.fn(),
  }),
}));
vi.mock("@/hooks/use-unisat", () => ({
  useUnisat: () => ({ available: false, connected: false }),
}));
vi.mock("@/components/WelcomeModal", () => ({ default: () => null }));
vi.mock("@/components/TelegramVideoGallery", () => ({ default: () => null }));

const path = "/api/spectral/my-canonical";
const response = {
  username: "Example",
  spectral: {
    psi: "Ψ(42,18,H)", uri: "wnsp://Ψ(42,18,H)/example",
    wdm: 42, oam: 18, pol: "H", nm: 547.31, band: "GREEN",
    freqTHz: 547.76, energyJ: 3.629e-19, massKg: 4.038e-36, resolveCount: 0,
  },
  registered: true,
  wavelengthScript: "@547.31nm declare canonical {}",
};
const clients: QueryClient[] = [];

function openHub(data: typeof response | null) {
  const fetchCanonical = vi.fn(async () =>
    data ? Response.json(data) : new Response("Unavailable", { status: 503 }),
  );
  vi.stubGlobal("fetch", fetchCanonical);
  const read = getQueryFn({ on401: "throw" });
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        queryFn: context => context.queryKey[0] === path ? read(context) : null,
      },
    },
  });
  clients.push(client);
  render(<QueryClientProvider client={client}><HubPage /></QueryClientProvider>);
  return fetchCanonical;
}

afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.unstubAllGlobals();
});

describe("Hub canonical wavelength", () => {
  it("uses one read for the wavelength in both places and keeps the authority band separate", async () => {
    const fetchCanonical = openHub(response);
    const panel = await screen.findByTestId("canonical-address-panel");
    expect(screen.getByTestId("identity-channel")).toHaveTextContent("Ψ(42,18,H) · 547.3 nm");
    expect(screen.getByTestId("identity-authority-band")).toHaveTextContent("SYSTEM");
    expect(panel).toHaveTextContent("wnsp://Ψ(42,18,H)/example");
    expect(panel).toHaveTextContent("547.3 nm");
    fireEvent.click(within(panel).getByTestId("button-canonical-expand"));
    expect(panel).toHaveTextContent("Spectral bandGREEN");
    expect(panel).toHaveTextContent("547.310 nm");
    expect(fetchCanonical).toHaveBeenCalledExactlyOnceWith(path, expect.objectContaining({ credentials: "include" }));
  });

  it("never shows a different channel’s wavelength alongside the account channel", async () => {
    openHub({
      ...response, spectral: { ...response.spectral, psi: "Ψ(42,19,H)", oam: 19, uri: "wnsp://Ψ(42,19,H)/example" },
    });
    await screen.findByText("wnsp://Ψ(42,19,H)/example");
    expect(screen.getByTestId("identity-channel")).toHaveTextContent(/^Ψ\(42,18,H\)$/);
  });

  it("shows no estimated wavelength when the canonical read fails", async () => {
    openHub(null);
    await screen.findByText("Canonical address unavailable");
    expect(screen.getByTestId("identity-channel")).toHaveTextContent(/^Ψ\(42,18,H\)$/);
  });
});
