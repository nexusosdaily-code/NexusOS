// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import SharedWorkspaceAuditPage from "../pages/shared-workspace-audit";

vi.mock("wouter", () => ({
  Link: ({ href, ...props }: React.ComponentProps<"a">) => <a href={href} {...props} />,
}));
afterEach(cleanup);

it("renders the canonical report in an inert frame with useful return links", () => {
  render(<SharedWorkspaceAuditPage />);
  const frame = screen.getByTitle("Shared workspace audit report");
  expect(frame).toHaveAttribute("sandbox", "");
  expect(frame.getAttribute("srcdoc")).toContain("Learning Lab implementation update");
  expect(frame.getAttribute("srcdoc")).toContain("4. Connection and transfer diagnostics");
  expect(screen.getByRole("link", { name: "Back to Hub" })).toHaveAttribute("href", "/hub");
  expect(screen.getByRole("link", { name: "Open WLS Learning Lab" })).toHaveAttribute("href", "/learning-lab");
});
