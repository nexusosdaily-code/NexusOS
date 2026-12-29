// @vitest-environment happy-dom
import "@testing-library/jest-dom/vitest";
/**
 * An amendment is written against one version. If another participant adds a
 * newer version while it is being edited, the page must not submit it against
 * the newer version; it must ask the user to review the new version first.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "owner-a" }, isAuthenticated: true, isLoading: false }) }));
vi.mock("@/components/wave-recipient-picker", () => ({ default: () => null }));
vi.mock("@/components/launch-reviewed-build", () => ({ LaunchReviewedBuild: () => null }));

import WaveAgreementPage from "../pages/wave-agreement";

const id = "11111111-1111-4111-8111-111111111111";
const version = (n: number, content: string) => ({ version: n, kind: n === 1 ? "draft" : "amendment", note: "", author: n === 1 ? "alice" : "bob",
  content, contentHash: "a".repeat(64), characters: content.length, anchorNm: 500, createdAt: "2026-12-08T10:00:00.000Z" });
let versions = [version(1, "Clause one.")];
const detail = () => ({ id, title: "Roster", status: "drafting", currentVersion: versions.length, finalVersion: null,
  createdAt: "2026-12-08T10:00:00.000Z", finalisedAt: null, lastSeenVersion: versions.length,
  me: { username: "alice", waveAddress: "wnsp://Ψ(10,1,H)/alice" },
  participants: [{ username: "alice", waveAddress: "wnsp://Ψ(10,1,H)/alice", role: "initiator", isMe: true, signature: "unsigned", signedAt: null, chainPosition: null },
    { username: "bob", waveAddress: "wnsp://Ψ(11,2,V)/bob", role: "participant", isMe: false, signature: "unsigned", signedAt: null, chainPosition: null }],
  versions, comments: [], signatureHistory: [], myLink: null });
const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
const posts: unknown[] = [];

beforeEach(() => {
  versions = [version(1, "Clause one.")];
  posts.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") { posts.push(JSON.parse(String(init.body))); return json({ version: 3, signaturesToClear: 0, clearing: "queued" }); }
    if (url.endsWith("/eligibility")) return json({ registered: true, waveAddress: "wnsp://Ψ(10,1,H)/alice", username: "alice" });
    if (url.endsWith("/api/wave-agreements")) return json({ items: [{ id, title: "Roster", status: "drafting", currentVersion: versions.length,
      participants: 2, signed: 0, signedByMe: false, newVersion: false, createdAt: "2026-12-08T10:00:00.000Z", finalisedAt: null }] });
    return json(detail());
  }));
});
afterEach(() => vi.unstubAllGlobals());

it("blocks submitting an amendment written against an older version", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><WaveAgreementPage /></QueryClientProvider>);
  fireEvent.click(await screen.findByText("Roster"));
  fireEvent.click(await screen.findByTestId("button-start-amendment"));
  fireEvent.change(screen.getByTestId("textarea-amendment"), { target: { value: "Clause one, amended." } });
  expect(screen.getByTestId("button-submit-amendment")).toBeEnabled();

  // Bob adds version 2 while Alice is still editing.
  versions = [...versions, version(2, "Clause one, by Bob.")];
  await client.invalidateQueries({ queryKey: ["wave-agreement", "owner-a", id] });
  expect(await screen.findByTestId("text-amendment-stale")).toHaveTextContent("Version 2 was added while you were editing");
  expect(screen.getByTestId("button-submit-amendment")).toBeDisabled();
  expect(screen.getByTestId("button-submit-amendment")).toHaveTextContent("Share as version 2");
  fireEvent.click(screen.getByTestId("button-submit-amendment"));
  await waitFor(() => expect(posts).toEqual([]));
});
