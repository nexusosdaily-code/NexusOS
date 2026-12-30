// @vitest-environment happy-dom
import "@testing-library/jest-dom/vitest";
/**
 * The Agreement Agent's prompts appear under "Needs you" with the person's
 * own agreement title. They only point to the person's step (open, or stop
 * reminders); nothing on the prompt signs or approves anything.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "owner-a" }, isAuthenticated: true, isLoading: false }) }));
vi.mock("@/components/wave-recipient-picker", () => ({ default: () => null }));
vi.mock("@/components/launch-reviewed-build", () => ({ LaunchReviewedBuild: () => null }));

import WaveAgreementPage from "../pages/wave-agreement";

const id = "11111111-1111-4111-8111-111111111111";
const foreign = "22222222-2222-4222-8222-222222222222";
const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 503, json: async () => body }) as Response;
let promptBody: unknown, promptsOk = true;
const calls: { url: string; method: string }[] = [];

beforeEach(() => {
  calls.length = 0; promptsOk = true;
  promptBody = { prompts: [
    { id: "p1", subject: "wave_agreement", agreementId: id, version: 2, code: "signatures_cleared", reminders: 1, maxReminders: 2, mergedEvents: 2, updatedAt: "2026-12-08T10:00:00.000Z" },
    { id: "p2", subject: "wave_agreement", agreementId: foreign, version: 1, code: "sign_pending", reminders: 0, maxReminders: 2, mergedEvents: 1, updatedAt: "2026-12-08T10:00:00.000Z" },
  ] };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET" });
    if (url === "/api/agent-prompts") return json(promptBody, promptsOk);
    if (url.endsWith("/dismiss")) { promptBody = { prompts: [] }; return json({ dismissed: true }); }
    if (url.endsWith("/eligibility")) return json({ registered: true, waveAddress: "wnsp://Ψ(10,1,H)/alice", username: "alice" });
    if (url.endsWith("/api/wave-agreements")) return json({ items: [{ id, title: "Roster", status: "drafting", currentVersion: 2,
      participants: 2, signed: 0, signedByMe: false, newVersion: true, createdAt: "2026-12-08T10:00:00.000Z", finalisedAt: null }] });
    return json({});
  }));
});
afterEach(() => vi.unstubAllGlobals());

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><WaveAgreementPage /></QueryClientProvider>);

it("shows the person's prompts with their own agreement title and lets them stop reminders", async () => {
  renderPage();
  const section = await screen.findByTestId("section-agent-prompts");
  const prompt = within(section).getByTestId(`agent-prompt-${id}`);
  expect(prompt).toHaveTextContent("Roster");
  expect(prompt).toHaveTextContent("your earlier signature no longer counts");
  expect(prompt).toHaveTextContent("reminder 1 of 2");
  expect(within(section).getByText(/signing is always your own step/)).toBeInTheDocument();
  // A prompt for an agreement not in the person's own list is not shown.
  expect(within(section).queryByTestId(`agent-prompt-${foreign}`)).toBeNull();
  expect(within(section).queryByRole("button", { name: /sign/i })).toBeNull();
  fireEvent.click(within(prompt).getByRole("button", { name: /Stop reminders for Roster version 2/ }));
  await waitFor(() => expect(calls).toContainEqual({ url: "/api/agent-prompts/p1/dismiss", method: "POST" }));
  await waitFor(() => expect(screen.queryByTestId("section-agent-prompts")).toBeNull());
  expect(calls.filter(c => c.method === "POST" && !c.url.endsWith("/dismiss"))).toEqual([]);
});

it("keeps the agreement list usable when prompts are unavailable", async () => {
  promptsOk = false;
  renderPage();
  expect(await screen.findByTestId("text-agent-prompts-unavailable")).toBeInTheDocument();
  expect(screen.getByTestId("list-agreements")).toHaveTextContent("Roster");
});
