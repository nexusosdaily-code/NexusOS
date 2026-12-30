import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import ResearchTransparencyPage from "./research-transparency";
import { ResearchDisclosure } from "@/components/research-disclosure";
import { LIVE_ACT_ROUTES, RESEARCH_EVIDENCE } from "@shared/research-evidence";
import { researchPageMeta } from "@shared/research-page-meta";
import { PROJECT_DESCRIPTION, PRIORITY_BOUNDARY, RELATED_WORK } from "@shared/research-positioning";
import type { ReactNode } from "react";
import { HARDWARE_EVIDENCE_CORRECTION } from "@shared/hardware-readiness";
import {
  SPECTRAL_GAP_DIRECTIONS,
  SPECTRAL_GAP_ESTABLISHED_LAYERS,
  SPECTRAL_GAP_PREPRINT,
} from "@shared/wls-spectral-gap-research-record";

const routing = vi.hoisted(() => ({ path: "/research-transparency" }));
vi.mock("wouter", () => ({
  useLocation: () => [routing.path, vi.fn()],
  Link: ({ children, href, ...props }: { children?: ReactNode; href: string }) =>
    <a href={href} {...props}>{children}</a>,
}));

beforeEach(() => { routing.path = "/research-transparency"; });
afterEach(cleanup);

describe("public research transparency", () => {
  it("separates demonstrated software checks from future engineering goals and broader validation", () => {
    render(<ResearchTransparencyPage />);
    const direction = screen.getByRole("region", { name: "Current tests and future development" });
    expect(within(direction).getByRole("heading", { name: "Current tests and future development" })).toBeTruthy();
    expect(within(direction).getByRole("heading", { name: "Demonstrated development tests" })).toBeTruthy();
    expect(within(direction).getByRole("heading", { name: "Future development" })).toBeTruthy();
    expect(within(direction).getByRole("heading", { name: "What the evidence establishes" })).toBeTruthy();
    expect(within(direction).getByText(/Selected WLS file-transfer, receipt, Explorer and saved-proof checks/)).toBeTruthy();
    expect(within(direction).getByText(/not evidence of a completed WLS operating system/)).toBeTruthy();
    expect(within(direction).getByText(/ecosystem services are future development goals/)).toBeTruthy();
    expect(within(direction).getByText(/There is no promised completion date/)).toBeTruthy();
    expect(within(direction).getByText(/does not validate the wider research, establish scientific novelty or prove independent network consensus/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "WavelengthScript" }).getAttribute("href")).toBe("/wavelength-lang");
    expect(screen.getByRole("link", { name: "Blockchain" }).getAttribute("href")).toBe("/blockchain");
  });
  it("prominently acknowledges earlier hardware overstatements and links the current requirements", () => {
    render(<ResearchTransparencyPage />);
    expect(screen.getByRole("heading", { name: "Correction of earlier hardware claims" })).toBeTruthy();
    expect(screen.getByText(HARDWARE_EVIDENCE_CORRECTION)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Read the grounded hardware requirements and missing evidence" }).getAttribute("href")).toBe("/hardware-spec");
  });
  it("explains the particular combination and links every related-work source", () => {
    const { container } = render(<ResearchTransparencyPage />);
    expect(screen.getByText(PROJECT_DESCRIPTION)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "How WavelengthScript/WNSP differs" })).toBeTruthy();
    for (const work of RELATED_WORK) {
      expect(screen.getByRole("link", { name: work.title }).getAttribute("href")).toBe(work.url);
      expect(container.textContent).toContain(work.overlap);
      expect(container.textContent).toContain(work.difference);
    }
    expect(container.textContent).toContain(PRIORITY_BOUNDARY);
    expect(container.textContent).toContain("583.125 nm");
    expect(container.textContent).toContain("gateway-mediated interoperability");
    expect(container.textContent).toMatch(/direct optical/i);
  });

  it("publishes the Zenodo spectral-gap comparative preprint record, boundaries, and six next-step directions", () => {
    const { container } = render(<ResearchTransparencyPage />);
    const section = container.querySelector(`#${SPECTRAL_GAP_PREPRINT.id}`);
    expect(section).not.toBeNull();
    expect(section!.textContent).toContain(SPECTRAL_GAP_PREPRINT.doi);
    expect(section!.querySelector(`a[href="${SPECTRAL_GAP_PREPRINT.doiUrl}"]`)).not.toBeNull();
    for (const layer of SPECTRAL_GAP_ESTABLISHED_LAYERS) {
      expect(section!.textContent).toContain(layer.profile);
    }
    for (const dir of SPECTRAL_GAP_DIRECTIONS) {
      expect(section!.textContent).toContain(dir.title);
    }
    expect(section!.textContent).toContain("Encoding is not cryptography");
    expect(section!.textContent).toContain("not externally peer-reviewed");
  });

  it("renders all twenty Acts with evidence and real destination links", () => {
    const { container } = render(<ResearchTransparencyPage />);
    for (const entry of RESEARCH_EVIDENCE) {
      const act = container.querySelector(`#act-${entry.act}`);
      expect(act).not.toBeNull();
      expect(act!.textContent).toContain(entry.established);
      expect(act!.textContent).toContain(entry.proposal);
      expect(act!.textContent).toContain(entry.limitation);
      expect(act!.querySelector(`a[href="${entry.route}"]`) !== null).toBe(LIVE_ACT_ROUTES.has(entry.route));
    }
    expect(document.title).toBe(researchPageMeta("/research-transparency")!.title);
    expect(container.textContent).toContain("Replit Agent");
  });

  it("filters Acts and provides an explicit empty result", () => {
    const { container } = render(<ResearchTransparencyPage />);
    const filter = screen.getByRole("searchbox", { name: "Filter research Acts" });
    fireEvent.change(filter, { target: { value: "Bogoliubov" } });
    expect(container.querySelector("#act-20")).not.toBeNull();
    expect(container.querySelector("#act-1")).toBeNull();
    fireEvent.change(filter, { target: { value: "not-a-research-entry" } });
    expect(screen.getByText(/No Acts match/)).toBeTruthy();
    fireEvent.change(filter, { target: { value: "" } });
    expect(container.querySelectorAll('[id^="act-"]')).toHaveLength(20);
  });

  it.each(RESEARCH_EVIDENCE.filter(e => LIVE_ACT_ROUTES.has(e.route)))("shows visible evidence before Act $act content", entry => {
    routing.path = `${entry.route}/?source=test`;
    const { container } = render(<ResearchDisclosure />);
    expect(researchPageMeta(routing.path)).toBeDefined();
    expect(container.textContent).toContain(entry.established);
    expect(container.textContent).toContain(entry.proposal);
    expect(container.textContent).toContain(entry.limitation);
    expect(container.querySelector('a[href="/research-transparency"]')).not.toBeNull();
  });

  it.each(["/wallet", "/auth", "/research-transparency"])("does not add a disclosure on %s", path => {
    routing.path = path;
    const { container } = render(<ResearchDisclosure />);
    expect(container.childElementCount).toBe(0);
  });

  it.each([
    "/", "/hub", "/start", "/campaign", "/crowdfund", "/hardware-spec",
    "/wavelength-lang", "/blockchain", "/wnsp", "/photonic-ledger", "/phr1",
  ])(
    "makes evidence discoverable from %s", path => {
      routing.path = path;
      // The app uses metadata coverage to decide whether to load the banner.
      expect(researchPageMeta(path)).toBeDefined();
      const { container } = render(<ResearchDisclosure />);
      expect(container.querySelector('a[href="/research-transparency"]')).not.toBeNull();
    },
  );
});
