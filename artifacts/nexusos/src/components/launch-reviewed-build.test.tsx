import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { prepareBuild, PORTABLE_CORE_SOURCE_COMPATIBILITY as version } from "@shared/wls-build-launch";
import { prepareReviewedBuild } from "@shared/wls-build-preparation";
import { executePortableBuild } from "@shared/wls-portable-replay";
import { LaunchReviewedBuild } from "./launch-reviewed-build";

vi.mock("@/hooks/use-auth", () => ({
  useOptionalAuth: () => ({ isAuthenticated: true, user: { id: "fixture-owner" } }),
}));
vi.mock("./export-wls-proof", () => ({ ExportWlsProof: () => null }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const review = () => screen.getByRole("checkbox", { name: /I reviewed the compiled instructions/ }) as HTMLInputElement;
const choice = () => screen.getByTestId("input-portable-source") as HTMLInputElement;
const snapshot = (profile: "WLS-CORE/1" | "WLS-CORE-LAUNCH/2" | "WLS-PY/1" = "WLS-CORE/1") => {
  const source = profile === "WLS-PY/1" ? "print(42)" : `${profile}\nprint(false and missing)`;
  return { profile, source, program: prepareBuild(profile, source).program };
};

it.each(["WLS-CORE/1", "WLS-CORE-LAUNCH/2"] as const)("requires explicit opt-in and fresh consent for %s", profile => {
  const original = snapshot(profile);
  render(<LaunchReviewedBuild snapshot={original} unavailable="Unavailable" />);
  expect(choice().checked).toBe(false);
  expect(screen.getByText(original.program)).toBeTruthy();
  fireEvent.click(review());
  fireEvent.click(choice());
  expect(review().checked).toBe(false);
  const prepared = prepareReviewedBuild(profile, original.source, version);
  expect(screen.getByText(prepared.program)).toBeTruthy();
  expect(executePortableBuild(prepared.program, profile).result.output).toEqual(["false"]);
  expect(screen.getByText(/Source-version metadata is not a signed claim/)).toBeTruthy();
  fireEvent.click(choice());
  expect(screen.getByText(original.program)).toBeTruthy();
  expect(review().checked).toBe(false);
});

it.each([false, true])("sends the exact reviewed selection and holds it fixed after a failed launch (%s)", async portable => {
  const original = snapshot();
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ error: "Try the same build again" }), { status: 503 });
  }));
  render(<LaunchReviewedBuild snapshot={original} unavailable="Unavailable" />);
  if (portable) fireEvent.click(choice());
  fireEvent.click(review());
  fireEvent.click(screen.getByRole("button", { name: "Launch build" }));
  await screen.findByRole("button", { name: "Retry same build" });
  expect(choice().disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Retry same build" }));
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[1]).toEqual(requests[0]);
  expect(requests[0].sourceCompatibility).toBe(portable ? version : undefined);
  if (!portable) expect(requests[0]).not.toHaveProperty("sourceCompatibility");
  const bytes = new TextEncoder().encode(prepareReviewedBuild(original.profile, original.source, portable ? version : undefined).program);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  expect(requests[0].programDigest).toBe(Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join(""));
});

it("does not offer portable source preparation for Python", () => {
  render(<LaunchReviewedBuild snapshot={snapshot("WLS-PY/1")} unavailable="Unavailable" />);
  expect(screen.queryByTestId("input-portable-source")).toBeNull();
});

it("fails explicitly without falling back when portable preparation is ineligible", () => {
  const source = "WLS-CORE-LAUNCH/2\n" + "print(1 + 2)\n".repeat(1400);
  const original = { profile: "WLS-CORE-LAUNCH/2" as const, source };
  render(<LaunchReviewedBuild snapshot={{ ...original, program: prepareBuild(original.profile, source).program }} unavailable="Unavailable" />);
  fireEvent.click(choice());
  expect(screen.getByRole("alert").textContent).toContain("could not be prepared");
  expect(screen.queryByRole("button", { name: "Launch build" })).toBeNull();
  fireEvent.click(choice());
  expect(screen.getByRole("button", { name: "Launch build" })).toBeTruthy();
});
